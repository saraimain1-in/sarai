-- 0011: Step 3 Guest Wall QR RPCs, Morning Slot Cap, Out-of-Stock Guard,
-- Night Lock Siren Suppression, Guest Order Status & 20-Min Late Nudge

-- =========================================================================
-- 1. WIDEN desk_nudges FOR 20-MINUTE LATE ORDER NUDGES
-- =========================================================================

ALTER TABLE public.desk_nudges
  ADD COLUMN IF NOT EXISTS order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE;

ALTER TABLE public.desk_nudges
  DROP CONSTRAINT IF EXISTS desk_nudges_nudge_type_check;

ALTER TABLE public.desk_nudges
  ADD CONSTRAINT desk_nudges_nudge_type_check
  CHECK (nudge_type IN ('vacant_qr_checkin', 'overstay_checkout_due', 'order_late_nudge'));

CREATE INDEX IF NOT EXISTS idx_desk_nudges_order
  ON public.desk_nudges (order_id)
  WHERE order_id IS NOT NULL;

-- =========================================================================
-- 2. INTERNAL HELPERS (NOT callable by anon / authenticated)
-- =========================================================================

CREATE OR REPLACE FUNCTION public._filter_morning_slots(p_checkout_cutoff TIME)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_agg(s.slot ORDER BY s.slot_end),
    '[]'::jsonb
  )
  FROM (
    VALUES
      ('07:30-08:00', TIME '08:00:00'),
      ('08:00-08:30', TIME '08:30:00'),
      ('08:30-09:00', TIME '09:00:00'),
      ('09:00-09:30', TIME '09:30:00')
  ) AS s(slot, slot_end)
  WHERE s.slot_end <= p_checkout_cutoff;
$$;

CREATE OR REPLACE FUNCTION public._get_active_guest_post_order_sponsor(p_corridor_zone TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'campaign_id', sc.id,
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  FROM public.sponsor_campaigns sc
  WHERE sc.placement = 'guest_post_order'
    AND sc.is_active = true
    AND sc.corridor_zone = p_corridor_zone
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at > now())
  ORDER BY sc.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._filter_morning_slots(TIME) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._get_active_guest_post_order_sponsor(TEXT) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 3. ENHANCE resolve_qr_readonly (same 1-arg signature; strictly additive)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.resolve_qr_readonly(p_short_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_qr RECORD;
  v_categories JSONB;
  v_items JSONB;
  v_slots JSONB;
  v_sponsor JSONB;
BEGIN
  SELECT
    qs.short_code,
    qs.qr_token,
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version,
    h.name AS hotel_name,
    h.corridor_zone,
    h.reception_phone,
    h.accepting_live_orders,
    h.checkout_cutoff_time,
    h.wifi_ssid
  INTO v_qr
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.short_code = p_short_code
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Increment QR scan tracking ONLY when an active stay exists.
  -- Vacant room scans create ZERO alerts, ZERO nudges, and ZERO outbox rows.
  UPDATE public.stays
  SET had_qr_activity = true,
      qr_scan_count = qr_scan_count + 1
  WHERE room_id = v_qr.room_id
    AND status = 'active';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mc.id,
        'name', mc.name,
        'sort_order', mc.sort_order
      ) ORDER BY mc.sort_order, mc.name
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = v_qr.hotel_id
    AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id,
        'category_id', mi.category_id,
        'name', mi.name,
        'description', mi.description,
        'price', mi.price::float8,
        'dietary', mi.dietary,
        'department', mi.department,
        'is_available', mi.is_available,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible
      ) ORDER BY mi.sort_order, mi.name
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM public.menu_items mi
  WHERE mi.hotel_id = v_qr.hotel_id;

  v_slots := public._filter_morning_slots(v_qr.checkout_cutoff_time);
  v_sponsor := public._get_active_guest_post_order_sponsor(v_qr.corridor_zone);

  -- Never exposes wifi_password, guest names/phones, room status, or tariffs.
  RETURN jsonb_build_object(
    'short_code', v_qr.short_code,
    'hotel_name', v_qr.hotel_name,
    'room_label', v_qr.room_label,
    'qr_token', v_qr.qr_token,
    'qr_session_version', v_qr.qr_session_version,
    'accepting_live_orders', v_qr.accepting_live_orders,
    'reception_phone', v_qr.reception_phone,
    'wifi_ssid', v_qr.wifi_ssid,
    'checkout_cutoff_time', pg_catalog.to_char(v_qr.checkout_cutoff_time, 'HH24:MI'),
    'morning_slots', v_slots,
    'categories', v_categories,
    'items', v_items,
    'post_order_sponsor', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_readonly(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_readonly(TEXT) TO anon, authenticated;

-- =========================================================================
-- 4. REFINE handle_qr_action (same 11-arg signature)
--    - Rejects out-of-stock menu items (MENU_ITEM_OUT_OF_STOCK)
--    - Rejects morning_scheduled slots ending after checkout_cutoff_time
--    - Suppresses live fcm_desk/fcm_kitchen outbox rows for morning_scheduled
--      while STILL running vacant-room tripwire alerts/nudges unconditionally
-- =========================================================================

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

  -- Order double-tap idempotency check (must NOT increment alert action_count)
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
  -- ANTI-PILFERAGE TRIPWIRE CHECK (runs for ALL actions incl. wifi_unlock
  -- and morning_scheduled pre-orders)
  -- =====================================================================
  v_is_whitelisted := public._is_phone_whitelisted(v_ctx.hotel_id, p_guest_phone_e164);

  IF NOT v_is_whitelisted THEN
    IF v_stay.id IS NULL THEN
      INSERT INTO public.alerts (
        hotel_id,
        room_id,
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
        'unregistered_qr_activity',
        'amber',
        'pending_grace',
        p_guest_phone_e164,
        now() + make_interval(mins => v_ctx.grace_window_minutes),
        1,
        'Room ' || v_ctx.room_label || ' active on QR while vacant (' || p_action_type || ')',
        jsonb_build_object('last_action', p_action_type, 'actions', jsonb_build_array(p_action_type))
      )
      ON CONFLICT (hotel_id, room_id)
        WHERE alert_type = 'unregistered_qr_activity' AND status IN ('pending_grace', 'open')
      DO UPDATE SET
        action_count = public.alerts.action_count + 1,
        metadata = jsonb_build_object(
          'last_action', p_action_type,
          'actions', COALESCE(public.alerts.metadata->'actions', '[]'::jsonb) || jsonb_build_array(p_action_type)
        ),
        updated_at = now()
      RETURNING id INTO v_alert_id;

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
        ELSE
          INSERT INTO public.alerts (
            hotel_id, room_id, stay_id, alert_type, severity, status,
            trigger_phone_e164, action_count, summary, metadata
          ) VALUES (
            v_ctx.hotel_id,
            v_ctx.room_id,
            v_stay.id,
            'phone_mismatch_occupied',
            'amber',
            'open',
            p_guest_phone_e164,
            1,
            'Room ' || v_ctx.room_label || ' QR used by different phone during stay',
            jsonb_build_object(
              'registered_phone', v_stay.guest_phone_e164,
              'trigger_phone', p_guest_phone_e164,
              'action_type', p_action_type
            )
          )
          ON CONFLICT (hotel_id, stay_id, trigger_phone_e164)
            WHERE alert_type = 'phone_mismatch_occupied' AND status = 'open'
          DO UPDATE SET
            action_count = public.alerts.action_count + 1,
            updated_at = now()
          RETURNING id, (xmax = 0) INTO v_alert_id, v_inserted_alert;

          IF v_inserted_alert THEN
            INSERT INTO public.hotel_activity_logs (
              hotel_id, room_id, stay_id, event_type, severity, summary, payload
            ) VALUES (
              v_ctx.hotel_id, v_ctx.room_id, v_stay.id,
              'phone_mismatch_occupied', 'amber',
              'Room ' || v_ctx.room_label || ' QR phone mismatch during stay',
              jsonb_build_object('trigger_phone', p_guest_phone_e164, 'action_type', p_action_type)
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

-- =========================================================================
-- 5. GUEST ORDER STATUS TRACKER (zero PII, room + session version scoped)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_guest_order_status(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_orders JSONB;
BEGIN
  SELECT
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version,
    h.accepting_live_orders,
    h.corridor_zone
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'department', o.department,
        'delivery_mode', o.delivery_mode,
        'request_kind', o.request_kind,
        'status', o.status,
        'scheduled_slot', o.scheduled_slot,
        'total_amount', o.total_amount::float8,
        'items', o.items,
        'note', o.note,
        'nudge_count', o.nudge_count,
        'last_nudged_at', public._fmt_utc_iso(o.last_nudged_at),
        'created_at', public._fmt_utc_iso(o.created_at),
        'can_nudge', (
          o.delivery_mode = 'live'
          AND o.status IN ('new', 'preparing')
          AND (now() - o.created_at >= interval '20 minutes')
          AND (o.last_nudged_at IS NULL OR now() - o.last_nudged_at >= interval '10 minutes')
        )
      ) ORDER BY o.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_orders
  FROM public.orders o
  WHERE o.hotel_id = v_ctx.hotel_id
    AND o.room_id = v_ctx.room_id
    AND o.id = ANY(COALESCE(p_order_ids, ARRAY[]::uuid[]));

  RETURN jsonb_build_object(
    'room_label', v_ctx.room_label,
    'qr_session_version', v_ctx.qr_session_version,
    'accepting_live_orders', v_ctx.accepting_live_orders,
    'orders', v_orders,
    'post_order_sponsor', public._get_active_guest_post_order_sponsor(v_ctx.corridor_zone)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) TO anon, authenticated;

-- =========================================================================
-- 6. GUEST 20-MINUTE LATE ORDER NUDGE
-- =========================================================================

CREATE OR REPLACE FUNCTION public.nudge_guest_order(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_order public.orders%ROWTYPE;
  v_nudge_count INTEGER;
  v_last_nudged_at TIMESTAMPTZ;
BEGIN
  SELECT
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = v_ctx.hotel_id
    AND o.room_id = v_ctx.room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.delivery_mode <> 'live' OR v_order.status NOT IN ('new', 'preparing') THEN
    RAISE EXCEPTION 'ORDER_NOT_NUDGEABLE' USING ERRCODE = 'P0001';
  END IF;

  IF now() - v_order.created_at < interval '20 minutes' THEN
    RAISE EXCEPTION 'NUDGE_TOO_EARLY' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.last_nudged_at IS NOT NULL AND now() - v_order.last_nudged_at < interval '10 minutes' THEN
    RAISE EXCEPTION 'NUDGE_COOLDOWN_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
  SET nudge_count = nudge_count + 1,
      last_nudged_at = now(),
      updated_at = now()
  WHERE id = v_order.id
  RETURNING nudge_count, last_nudged_at
    INTO v_nudge_count, v_last_nudged_at;

  INSERT INTO public.desk_nudges (
    hotel_id, room_id, stay_id, order_id, nudge_type, message
  ) VALUES (
    v_ctx.hotel_id,
    v_ctx.room_id,
    v_order.stay_id,
    v_order.id,
    'order_late_nudge',
    'Room ' || v_ctx.room_label || ' nudged Front Desk for late order (#' || v_nudge_count || ')'
  );

  INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
  VALUES (
    v_ctx.hotel_id,
    v_order.id,
    'fcm_desk',
    jsonb_build_object(
      'type', 'guest_order_nudge',
      'order_id', v_order.id,
      'room_label', v_ctx.room_label,
      'nudge_count', v_nudge_count
    )
  );

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'nudge_count', v_nudge_count,
    'last_nudged_at', public._fmt_utc_iso(v_last_nudged_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.nudge_guest_order(UUID, INTEGER, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nudge_guest_order(UUID, INTEGER, UUID) TO anon, authenticated;
