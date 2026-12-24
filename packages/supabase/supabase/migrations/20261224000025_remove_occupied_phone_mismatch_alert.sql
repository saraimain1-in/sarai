-- 0025: Allow companion phones in occupied rooms without firing phone_mismatch_occupied alerts.
-- Multiple guests staying in the same occupied room can unlock Wi-Fi and place orders freely.
-- Post-checkout-cutoff phone mismatch (overstay_or_resold_room) remains strictly enforced as Crimson.

CREATE OR REPLACE FUNCTION public.handle_qr_action(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_action_type TEXT,
  p_guest_name TEXT,
  p_guest_phone_e164 TEXT,
  p_sarai_marketing_opt_in BOOLEAN DEFAULT false,
  p_delivery_mode public.delivery_mode DEFAULT 'live',
  p_scheduled_slot TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_note TEXT DEFAULT NULL,
  p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_existing_order RECORD;
  v_stay RECORD;
  v_order_id UUID;
  v_dept public.order_department;
  v_effective_delivery_mode public.delivery_mode;
  v_total NUMERIC(10, 2) := 0;
  v_resolved_items JSONB := '[]'::jsonb;
  v_item JSONB;
  v_menu_item RECORD;
  v_qty INTEGER;
  v_is_whitelisted BOOLEAN;
  v_alert_id UUID;
  v_alert_summary TEXT;
  v_local_now TIMESTAMP;
  v_cutoff TIMESTAMP;
  v_inserted_alert BOOLEAN := false;
  v_allowed_slots JSONB;
BEGIN
  IF p_action_type NOT IN ('wifi_unlock', 'food_order', 'room_service_request', 'waiter_call') THEN
    RAISE EXCEPTION 'INVALID_QR_ACTION_TYPE' USING ERRCODE = '22023';
  END IF;

  IF p_guest_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.btrim(COALESCE(p_guest_name, '')) = '' THEN
    RAISE EXCEPTION 'GUEST_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version,
    h.accepting_live_orders,
    h.grace_window_minutes,
    h.checkout_cutoff_time,
    h.timezone,
    h.wifi_ssid,
    h.wifi_password
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Stale-tab & room-shift session invalidation
  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  -- Order double-tap idempotency check (must NOT create duplicate order or alert)
  IF p_idempotency_key IS NOT NULL AND p_action_type <> 'wifi_unlock' THEN
    SELECT o.id, o.department, o.delivery_mode, o.status, o.total_amount
      INTO v_existing_order
    FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
      AND o.hotel_id = v_ctx.hotel_id;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'replayed', true,
        'action_type', p_action_type,
        'order_id', v_existing_order.id,
        'department', v_existing_order.department,
        'delivery_mode', v_existing_order.delivery_mode,
        'status', v_existing_order.status,
        'total_amount', v_existing_order.total_amount::float8
      );
    END IF;
  END IF;

  -- Master Night Lock enforcement (blocks live food_order; allows morning_scheduled & wifi_unlock)
  IF p_action_type = 'food_order'
     AND p_delivery_mode = 'live'
     AND v_ctx.accepting_live_orders = false THEN
    RAISE EXCEPTION 'NIGHT_LOCK_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  IF p_action_type = 'food_order' AND p_delivery_mode = 'morning_scheduled' THEN
    IF p_scheduled_slot IS NULL OR pg_catalog.btrim(p_scheduled_slot) = '' THEN
      RAISE EXCEPTION 'MORNING_SLOT_REQUIRED' USING ERRCODE = '22023';
    END IF;

    v_allowed_slots := public._filter_morning_slots(v_ctx.checkout_cutoff_time);
    IF NOT (v_allowed_slots ? p_scheduled_slot) THEN
      RAISE EXCEPTION 'SLOT_AFTER_CHECKOUT_CUTOFF' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_action_type = 'food_order' AND p_delivery_mode = 'live' AND p_scheduled_slot IS NOT NULL THEN
    RAISE EXCEPTION 'LIVE_ORDER_CANNOT_HAVE_SLOT' USING ERRCODE = '22023';
  END IF;

  -- Upsert guest QR session
  INSERT INTO public.qr_sessions (
    hotel_id,
    room_id,
    qr_session_version,
    guest_name,
    guest_phone_e164,
    sarai_marketing_opt_in,
    wifi_unlocked_at,
    wifi_unlock_count,
    last_action_at
  ) VALUES (
    v_ctx.hotel_id,
    v_ctx.room_id,
    v_ctx.qr_session_version,
    pg_catalog.btrim(p_guest_name),
    p_guest_phone_e164,
    COALESCE(p_sarai_marketing_opt_in, false),
    CASE WHEN p_action_type = 'wifi_unlock' THEN now() ELSE NULL END,
    CASE WHEN p_action_type = 'wifi_unlock' THEN 1 ELSE 0 END,
    now()
  )
  ON CONFLICT (room_id, qr_session_version, guest_phone_e164) DO UPDATE SET
    guest_name = EXCLUDED.guest_name,
    sarai_marketing_opt_in = (public.qr_sessions.sarai_marketing_opt_in OR EXCLUDED.sarai_marketing_opt_in),
    wifi_unlocked_at = CASE
      WHEN p_action_type = 'wifi_unlock' THEN COALESCE(public.qr_sessions.wifi_unlocked_at, now())
      ELSE public.qr_sessions.wifi_unlocked_at
    END,
    wifi_unlock_count = public.qr_sessions.wifi_unlock_count + CASE WHEN p_action_type = 'wifi_unlock' THEN 1 ELSE 0 END,
    last_action_at = now();

  -- DPDP-compliant platform guest upsert (salted SHA-256 hash; raw phone NULL unless opt-in)
  PERFORM public._upsert_platform_guest(
    v_ctx.hotel_id,
    p_guest_phone_e164,
    p_guest_name,
    COALESCE(p_sarai_marketing_opt_in, false)
  );

  -- Look up active stay on this room
  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = v_ctx.room_id
    AND s.status = 'active'
  FOR UPDATE;

  -- Execute action (non-blocking — guest is always served immediately)
  IF p_action_type <> 'wifi_unlock' THEN
    IF p_action_type = 'food_order' THEN
      v_dept := 'kitchen';
      v_effective_delivery_mode := p_delivery_mode;
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_dept := 'room_service';
      v_effective_delivery_mode := 'live'::public.delivery_mode;
      IF p_delivery_mode <> 'live' THEN
        RAISE EXCEPTION 'ROOM_SERVICE_MUST_BE_LIVE' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF p_action_type IN ('food_order', 'room_service_request') THEN
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;

      FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
      LOOP
        v_qty := COALESCE((v_item->>'quantity')::integer, 0);
        IF v_qty < 1 OR v_qty > 20 THEN
          RAISE EXCEPTION 'INVALID_ITEM_QUANTITY' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_menu_item
        FROM public.menu_items mi
        WHERE mi.id = (v_item->>'menu_item_id')::uuid
          AND mi.hotel_id = v_ctx.hotel_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
        END IF;

        IF NOT v_menu_item.is_available THEN
          RAISE EXCEPTION 'MENU_ITEM_OUT_OF_STOCK' USING ERRCODE = 'P0001';
        END IF;

        IF p_action_type = 'food_order' AND v_menu_item.department <> 'kitchen' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        IF p_action_type = 'room_service_request' AND v_menu_item.department <> 'room_service' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        v_total := v_total + (v_menu_item.price * v_qty);
        v_resolved_items := v_resolved_items || jsonb_build_array(
          jsonb_build_object(
            'menu_item_id', v_menu_item.id,
            'name', v_menu_item.name,
            'quantity', v_qty,
            'unit_price', v_menu_item.price::float8,
            'notes', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'notes', '')), '')
          )
        );
      END LOOP;
    END IF;

    INSERT INTO public.orders (
      hotel_id,
      room_id,
      stay_id,
      department,
      delivery_mode,
      request_kind,
      status,
      items,
      note,
      total_amount,
      scheduled_slot,
      idempotency_key
    ) VALUES (
      v_ctx.hotel_id,
      v_ctx.room_id,
      v_stay.id,
      v_dept,
      v_effective_delivery_mode,
      p_action_type,
      'new',
      v_resolved_items,
      NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
      v_total,
      CASE WHEN p_action_type = 'food_order' AND v_effective_delivery_mode = 'morning_scheduled' THEN p_scheduled_slot ELSE NULL END,
      p_idempotency_key
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_contacts (order_id, hotel_id, guest_name, guest_phone_e164)
    VALUES (v_order_id, v_ctx.hotel_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164);

    -- Route notifications strictly by department AND delivery_mode:
    -- live kitchen -> fcm_desk + fcm_kitchen; live room_service -> fcm_desk ONLY.
    -- morning_scheduled pre-orders suppress live siren outbox rows completely.
    IF v_effective_delivery_mode = 'live' THEN
      INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
      VALUES (
        v_ctx.hotel_id,
        v_order_id,
        'fcm_desk',
        jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode)
      );

      IF v_dept = 'kitchen' THEN
        INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
        VALUES (
          v_ctx.hotel_id,
          v_order_id,
          'fcm_kitchen',
          jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode)
        );
      END IF;
    END IF;
  END IF;

  -- =====================================================================
  -- ANTI-PILFERAGE TRIPWIRE CHECK
  -- =====================================================================
  v_is_whitelisted := public._is_phone_whitelisted(v_ctx.hotel_id, p_guest_phone_e164);

  IF NOT v_is_whitelisted THEN
    IF v_stay.id IS NULL THEN
      IF p_action_type = 'wifi_unlock' THEN
        -- Case A: Wi-Fi unlocks deduplicate into ONE pending_grace alert per vacant room.
        INSERT INTO public.alerts (
          hotel_id,
          room_id,
          order_id,
          alert_type,
          severity,
          status,
          trigger_phone_e164,
          grace_expires_at,
          action_count,
          summary,
          metadata
        ) VALUES (
          v_ctx.hotel_id,
          v_ctx.room_id,
          NULL,
          'unregistered_qr_activity',
          'amber',
          'pending_grace',
          p_guest_phone_e164,
          now() + make_interval(mins => v_ctx.grace_window_minutes),
          1,
          'Room ' || v_ctx.room_label || ' active on QR while vacant (wifi_unlock)',
          jsonb_build_object('last_action', p_action_type, 'actions', jsonb_build_array(p_action_type))
        )
        ON CONFLICT (hotel_id, room_id)
          WHERE alert_type = 'unregistered_qr_activity' AND order_id IS NULL AND status IN ('pending_grace', 'open')
        DO UPDATE SET
          action_count = public.alerts.action_count + 1,
          metadata = jsonb_build_object(
            'last_action', p_action_type,
            'actions', COALESCE(public.alerts.metadata->'actions', '[]'::jsonb) || jsonb_build_array(p_action_type)
          ),
          updated_at = now()
        RETURNING id INTO v_alert_id;
      ELSE
        -- Case B: Every order, room-service request, or waiter call on a vacant room
        -- creates its OWN Crimson alert + immediate Owner push fan-out.
        v_alert_summary := CASE
          WHEN p_action_type = 'food_order' AND v_effective_delivery_mode = 'morning_scheduled' THEN
            'Room ' || v_ctx.room_label || ' scheduled morning order (₹' || v_total::integer || ') while vacant'
          WHEN p_action_type = 'food_order' THEN
            'Room ' || v_ctx.room_label || ' placed kitchen order (₹' || v_total::integer || ') while vacant'
          WHEN p_action_type = 'room_service_request' THEN
            'Room ' || v_ctx.room_label || ' requested room service while vacant'
          ELSE
            'Room ' || v_ctx.room_label || ' called waiter while vacant'
        END;

        INSERT INTO public.alerts (
          hotel_id,
          room_id,
          order_id,
          alert_type,
          severity,
          status,
          trigger_phone_e164,
          grace_expires_at,
          action_count,
          summary,
          metadata
        ) VALUES (
          v_ctx.hotel_id,
          v_ctx.room_id,
          v_order_id,
          'unregistered_qr_activity',
          'crimson',
          'open',
          p_guest_phone_e164,
          NULL,
          1,
          v_alert_summary,
          jsonb_build_object(
            'action_type', p_action_type,
            'order_id', v_order_id,
            'department', v_dept,
            'delivery_mode', v_effective_delivery_mode,
            'total_amount', v_total::float8
          )
        )
        RETURNING id INTO v_alert_id;

        INSERT INTO public.hotel_activity_logs (
          hotel_id, room_id, event_type, severity, summary, payload
        ) VALUES (
          v_ctx.hotel_id,
          v_ctx.room_id,
          'unregistered_qr_order',
          'crimson',
          v_alert_summary,
          jsonb_build_object(
            'alert_id', v_alert_id,
            'order_id', v_order_id,
            'action_type', p_action_type,
            'trigger_phone', p_guest_phone_e164,
            'total_amount', v_total::float8
          )
        );

        PERFORM public._enqueue_owner_alert_fanout(
          v_ctx.hotel_id,
          v_alert_id,
          jsonb_build_object(
            'alert_type', 'unregistered_qr_activity',
            'severity', 'crimson',
            'room_label', v_ctx.room_label,
            'action_type', p_action_type,
            'order_id', v_order_id,
            'total_amount', v_total::float8
          )
        );
      END IF;

      INSERT INTO public.desk_nudges (
        hotel_id, room_id, nudge_type, message
      ) VALUES (
        v_ctx.hotel_id,
        v_ctx.room_id,
        'vacant_qr_checkin',
        'Room ' || v_ctx.room_label || ' active on QR — complete check-in'
      )
      ON CONFLICT (hotel_id, room_id)
        WHERE nudge_type = 'vacant_qr_checkin' AND is_resolved = false
      DO NOTHING;
    ELSE
      UPDATE public.stays
      SET had_qr_activity = true,
          qr_scan_count = qr_scan_count + 1
      WHERE id = v_stay.id;

      -- Companion/family phones ordering during active stay dates are normal and
      -- do NOT raise phone_mismatch_occupied alerts. Only escalate to Crimson
      -- overstay_or_resold_room when a different phone acts PAST checkout cutoff.
      IF p_guest_phone_e164 <> v_stay.guest_phone_e164 THEN
        v_local_now := now() AT TIME ZONE v_ctx.timezone;
        v_cutoff := v_stay.planned_checkout_date + v_ctx.checkout_cutoff_time;

        IF v_local_now >= v_cutoff THEN
          INSERT INTO public.alerts (
            hotel_id, room_id, stay_id, alert_type, severity, status,
            trigger_phone_e164, action_count, summary, metadata
          ) VALUES (
            v_ctx.hotel_id,
            v_ctx.room_id,
            v_stay.id,
            'overstay_or_resold_room',
            'crimson',
            'open',
            p_guest_phone_e164,
            1,
            'Room ' || v_ctx.room_label || ' QR phone mismatch past checkout cutoff',
            jsonb_build_object(
              'registered_phone', v_stay.guest_phone_e164,
              'trigger_phone', p_guest_phone_e164,
              'action_type', p_action_type
            )
          )
          ON CONFLICT (hotel_id, stay_id)
            WHERE alert_type = 'overstay_or_resold_room' AND status = 'open'
          DO UPDATE SET
            action_count = public.alerts.action_count + 1,
            trigger_phone_e164 = EXCLUDED.trigger_phone_e164,
            updated_at = now()
          RETURNING id, (xmax = 0) INTO v_alert_id, v_inserted_alert;

          IF v_inserted_alert THEN
            INSERT INTO public.hotel_activity_logs (
              hotel_id, room_id, stay_id, event_type, severity, summary, payload
            ) VALUES (
              v_ctx.hotel_id, v_ctx.room_id, v_stay.id,
              'overstay_or_resold_room', 'crimson',
              'Room ' || v_ctx.room_label || ' phone mismatch past checkout cutoff',
              jsonb_build_object('trigger_phone', p_guest_phone_e164, 'action_type', p_action_type)
            );

            PERFORM public._enqueue_owner_alert_fanout(
              v_ctx.hotel_id,
              v_alert_id,
              jsonb_build_object('alert_type', 'overstay_or_resold_room', 'severity', 'crimson', 'room_label', v_ctx.room_label)
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF p_action_type = 'wifi_unlock' THEN
    RETURN jsonb_build_object(
      'replayed', false,
      'action_type', 'wifi_unlock',
      'wifi_ssid', v_ctx.wifi_ssid,
      'wifi_password', v_ctx.wifi_password
    );
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'action_type', p_action_type,
    'order_id', v_order_id,
    'department', v_dept,
    'delivery_mode', v_effective_delivery_mode,
    'status', 'new',
    'total_amount', v_total::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) TO anon, authenticated;

-- Auto-resolve any existing open phone_mismatch_occupied alerts immediately
UPDATE public.alerts
SET status = 'resolved_auto',
    severity = 'info',
    resolved_at = now(),
    updated_at = now()
WHERE alert_type = 'phone_mismatch_occupied'
  AND status IN ('open', 'pending_grace');
