-- 0006: Atomic SECURITY DEFINER RPCs & Anti-Pilferage State Machines
-- Every SECURITY DEFINER function pins SET search_path = public, pg_temp and
-- schema-qualifies extensions.* and pg_catalog.* calls.

-- =========================================================================
-- INTERNAL HELPERS (NOT callable by anon / authenticated)
-- =========================================================================

CREATE OR REPLACE FUNCTION public._fmt_utc_iso(p_ts TIMESTAMPTZ)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_ts IS NULL THEN NULL
    ELSE pg_catalog.to_char(p_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  END;
$$;

CREATE OR REPLACE FUNCTION public._require_hotel_role(
  p_hotel_id UUID,
  p_roles public.staff_role[]
)
RETURNS public.staff_role
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT hm.role
    INTO v_role
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id
    AND hm.user_id = auth.uid()
    AND hm.status = 'active'
    AND hm.role = ANY (p_roles)
  ORDER BY CASE hm.role
    WHEN 'owner' THEN 1
    WHEN 'front_desk' THEN 2
    WHEN 'kitchen' THEN 3
  END
  LIMIT 1;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ROLE' USING ERRCODE = '42501';
  END IF;

  RETURN v_role;
END;
$$;

CREATE OR REPLACE FUNCTION public._is_phone_whitelisted(
  p_hotel_id UUID,
  p_phone_e164 TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.whitelisted_phones wp
    WHERE wp.hotel_id = p_hotel_id
      AND wp.phone_e164 = p_phone_e164
  ) OR EXISTS (
    SELECT 1
    FROM public.hotel_memberships hm
    LEFT JOIN public.users u ON u.id = hm.user_id
    WHERE hm.hotel_id = p_hotel_id
      AND hm.status = 'active'
      AND (hm.staff_phone_e164 = p_phone_e164 OR u.phone_e164 = p_phone_e164)
  );
$$;

CREATE OR REPLACE FUNCTION public._enqueue_owner_alert_fanout(
  p_hotel_id UUID,
  p_alert_id UUID,
  p_payload JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner RECORD;
  v_count INTEGER := 0;
BEGIN
  FOR v_owner IN
    SELECT hm.user_id, hm.alert_prefs
    FROM public.hotel_memberships hm
    WHERE hm.hotel_id = p_hotel_id
      AND hm.role = 'owner'
      AND hm.status = 'active'
      AND hm.user_id IS NOT NULL
  LOOP
    IF COALESCE((v_owner.alert_prefs->>'fcm')::boolean, true) THEN
      INSERT INTO public.notification_outbox (
        hotel_id, alert_id, channel, recipient_user_id, payload
      ) VALUES (
        p_hotel_id, p_alert_id, 'fcm_owner', v_owner.user_id, p_payload
      );
      v_count := v_count + 1;
    END IF;

    IF COALESCE((v_owner.alert_prefs->>'telegram')::boolean, true) THEN
      INSERT INTO public.notification_outbox (
        hotel_id, alert_id, channel, recipient_user_id, payload
      ) VALUES (
        p_hotel_id, p_alert_id, 'telegram_owner', v_owner.user_id, p_payload
      );
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public._upsert_platform_guest(
  p_hotel_id UUID,
  p_phone_e164 TEXT,
  p_guest_name TEXT,
  p_opt_in BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pepper TEXT;
  v_hash TEXT;
BEGIN
  SELECT value INTO v_pepper
  FROM public.private_config
  WHERE key = 'phone_hash_pepper';

  v_pepper := COALESCE(v_pepper, 'local-dev-sarai-pepper-change-in-production');
  v_hash := pg_catalog.encode(
    extensions.digest(v_pepper || ':' || p_phone_e164, 'sha256'),
    'hex'
  );

  INSERT INTO public.platform_guests (
    phone_sha256,
    raw_phone_e164,
    guest_name,
    sarai_marketing_opt_in,
    opt_in_recorded_at,
    opt_in_hotel_id,
    corridor_stay_count,
    last_seen_at
  ) VALUES (
    v_hash,
    CASE WHEN COALESCE(p_opt_in, false) THEN p_phone_e164 ELSE NULL END,
    NULLIF(pg_catalog.btrim(p_guest_name), ''),
    COALESCE(p_opt_in, false),
    CASE WHEN COALESCE(p_opt_in, false) THEN now() ELSE NULL END,
    CASE WHEN COALESCE(p_opt_in, false) THEN p_hotel_id ELSE NULL END,
    1,
    now()
  )
  ON CONFLICT (phone_sha256) DO UPDATE SET
    corridor_stay_count = public.platform_guests.corridor_stay_count + 1,
    last_seen_at = now(),
    guest_name = COALESCE(NULLIF(pg_catalog.btrim(p_guest_name), ''), public.platform_guests.guest_name),
    sarai_marketing_opt_in = (public.platform_guests.sarai_marketing_opt_in OR COALESCE(p_opt_in, false)),
    raw_phone_e164 = CASE
      WHEN public.platform_guests.sarai_marketing_opt_in OR COALESCE(p_opt_in, false)
        THEN COALESCE(public.platform_guests.raw_phone_e164, p_phone_e164)
      ELSE NULL
    END,
    opt_in_recorded_at = CASE
      WHEN public.platform_guests.opt_in_recorded_at IS NOT NULL THEN public.platform_guests.opt_in_recorded_at
      WHEN COALESCE(p_opt_in, false) THEN now()
      ELSE NULL
    END,
    opt_in_hotel_id = COALESCE(
      public.platform_guests.opt_in_hotel_id,
      CASE WHEN COALESCE(p_opt_in, false) THEN p_hotel_id ELSE NULL END
    );
END;
$$;

REVOKE ALL ON FUNCTION public._fmt_utc_iso(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._require_hotel_role(UUID, public.staff_role[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._is_phone_whitelisted(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._enqueue_owner_alert_fanout(UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._upsert_platform_guest(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 1. READ-ONLY WALL QR RESOLUTION (zero alerts/nudges on vacant rooms)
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
BEGIN
  SELECT
    qs.short_code,
    qs.qr_token,
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version,
    h.name AS hotel_name,
    h.reception_phone,
    h.accepting_live_orders,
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

  -- Never exposes wifi_password, guest names/phones, or tariffs on read-only scan.
  RETURN jsonb_build_object(
    'short_code', v_qr.short_code,
    'hotel_name', v_qr.hotel_name,
    'room_label', v_qr.room_label,
    'qr_token', v_qr.qr_token,
    'qr_session_version', v_qr.qr_session_version,
    'accepting_live_orders', v_qr.accepting_live_orders,
    'reception_phone', v_qr.reception_phone,
    'wifi_ssid', v_qr.wifi_ssid,
    'morning_slots', jsonb_build_array('07:30-08:00', '08:00-08:30', '08:30-09:00', '09:00-09:30'),
    'categories', v_categories,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_readonly(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_readonly(TEXT) TO anon, authenticated;

-- =========================================================================
-- 2. INTERACTIVE GUEST QR ACTION (non-blocking + tripwire checks)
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

  IF p_action_type = 'food_order'
     AND p_delivery_mode = 'morning_scheduled'
     AND (p_scheduled_slot IS NULL OR pg_catalog.btrim(p_scheduled_slot) = '') THEN
    RAISE EXCEPTION 'MORNING_SLOT_REQUIRED' USING ERRCODE = '22023';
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
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_dept := 'room_service';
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
      CASE WHEN p_action_type = 'food_order' THEN p_delivery_mode ELSE 'live'::public.delivery_mode END,
      p_action_type,
      'new',
      v_resolved_items,
      NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
      v_total,
      CASE WHEN p_action_type = 'food_order' AND p_delivery_mode = 'morning_scheduled' THEN p_scheduled_slot ELSE NULL END,
      p_idempotency_key
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_contacts (order_id, hotel_id, guest_name, guest_phone_e164)
    VALUES (v_order_id, v_ctx.hotel_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164);

    -- Route notifications strictly by department:
    -- kitchen -> fcm_kitchen + fcm_desk; room_service -> fcm_desk ONLY.
    INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
    VALUES (
      v_ctx.hotel_id,
      v_order_id,
      'fcm_desk',
      jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', p_delivery_mode)
    );

    IF v_dept = 'kitchen' THEN
      INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
      VALUES (
        v_ctx.hotel_id,
        v_order_id,
        'fcm_kitchen',
        jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', p_delivery_mode)
      );
    END IF;
  END IF;

  -- =====================================================================
  -- ANTI-PILFERAGE TRIPWIRE CHECK (runs for ALL actions incl. wifi_unlock)
  -- =====================================================================
  v_is_whitelisted := public._is_phone_whitelisted(v_ctx.hotel_id, p_guest_phone_e164);

  IF NOT v_is_whitelisted THEN
    IF v_stay.id IS NULL THEN
      -- Vacant room: deduplicate into ONE pending_grace/open alert + ONE desk nudge.
      -- Zero Owner outbox until grace window expires without check-in!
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
      -- Active stay exists: record QR engagement
      UPDATE public.stays
      SET had_qr_activity = true,
          qr_scan_count = qr_scan_count + 1
      WHERE id = v_stay.id;

      -- Phone mismatch check on occupied room
      IF p_guest_phone_e164 <> v_stay.guest_phone_e164 THEN
        v_local_now := now() AT TIME ZONE v_ctx.timezone;
        v_cutoff := v_stay.planned_checkout_date + v_ctx.checkout_cutoff_time;

        IF v_local_now >= v_cutoff THEN
          -- Past planned checkout cutoff -> CRITICAL Crimson overstay_or_resold_room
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
          -- Within planned stay dates -> soft Amber notice (no crimson fan-out)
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
    'delivery_mode', CASE WHEN p_action_type = 'food_order' THEN p_delivery_mode ELSE 'live'::public.delivery_mode END,
    'status', 'new',
    'total_amount', v_total::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) TO anon, authenticated;

-- =========================================================================
-- 3. CHECK-IN (return code same-day block, grace auto-resolve, floor rates)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.create_checkin(
  p_hotel_id UUID,
  p_room_id UUID,
  p_guest_name TEXT,
  p_guest_phone_e164 TEXT,
  p_nightly_tariff NUMERIC,
  p_planned_checkout_date DATE,
  p_source public.stay_source DEFAULT 'walk_in',
  p_guest_count INTEGER DEFAULT 2,
  p_advance_paid NUMERIC DEFAULT 0,
  p_advance_payment_mode public.payment_mode DEFAULT 'unpaid',
  p_booking_id UUID DEFAULT NULL,
  p_return_code TEXT DEFAULT NULL,
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_existing public.stays%ROWTYPE;
  v_return_code public.return_codes%ROWTYPE;
  v_return_code_id UUID := NULL;
  v_stay_id UUID;
  v_today_local DATE;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
  v_floor_rate NUMERIC(10, 2);
  v_linked_orders INTEGER := 0;
  v_resolved_grace INTEGER := 0;
  v_alert_id UUID;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_nightly_tariff < 0 OR p_advance_paid < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  IF p_guest_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  -- Idempotency via mutation_uuid
  IF p_mutation_uuid IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.stays s
    WHERE s.mutation_uuid = p_mutation_uuid
      AND s.hotel_id = p_hotel_id;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'replayed', true,
        'stay_id', v_existing.id,
        'room_id', v_existing.room_id,
        'is_backfilled', v_existing.is_backfilled
      );
    END IF;
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = p_room_id AND s.status = 'active') THEN
    RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
  END IF;

  v_today_local := (now() AT TIME ZONE v_hotel.timezone)::date;

  -- Return code validation (blocks same-day IST redemption & reuse)
  IF p_return_code IS NOT NULL AND pg_catalog.btrim(p_return_code) <> '' THEN
    SELECT * INTO v_return_code
    FROM public.return_codes rc
    WHERE rc.hotel_id = p_hotel_id
      AND pg_catalog.upper(rc.code) = pg_catalog.upper(pg_catalog.btrim(p_return_code))
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RETURN_CODE_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_return_code.redeemed_at IS NOT NULL THEN
      RAISE EXCEPTION 'RETURN_CODE_ALREADY_REDEEMED' USING ERRCODE = 'P0001';
    END IF;

    IF v_return_code.expires_at < now() THEN
      RAISE EXCEPTION 'RETURN_CODE_EXPIRED' USING ERRCODE = 'P0001';
    END IF;

    IF v_return_code.issued_on_date >= v_today_local THEN
      RAISE EXCEPTION 'SAME_DAY_RETURN_CODE_BLOCKED' USING ERRCODE = 'P0001';
    END IF;

    v_return_code_id := v_return_code.id;
  END IF;

  v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';

  INSERT INTO public.stays (
    hotel_id, room_id, booking_id, guest_name, guest_phone_e164,
    guest_count, source, nightly_tariff, advance_paid, advance_payment_mode,
    return_code_id, status, checked_in_at, planned_checkout_date,
    checked_in_by, client_recorded_at, server_received_at, is_backfilled, mutation_uuid
  ) VALUES (
    p_hotel_id, p_room_id, p_booking_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    p_guest_count, p_source, p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
    v_return_code_id, 'active', now(), p_planned_checkout_date,
    auth.uid(), v_client_ts, now(), v_is_backfilled, p_mutation_uuid
  )
  RETURNING id INTO v_stay_id;

  -- Mark room occupied
  UPDATE public.rooms
  SET status = 'occupied', updated_at = now()
  WHERE id = p_room_id;

  -- Mark booking checked_in if linked
  IF p_booking_id IS NOT NULL THEN
    UPDATE public.bookings
    SET status = 'checked_in'
    WHERE id = p_booking_id AND hotel_id = p_hotel_id;
  END IF;

  -- Finalize return code redemption & log
  IF v_return_code_id IS NOT NULL THEN
    UPDATE public.return_codes
    SET redeemed_at = now(),
        redeemed_by_stay_id = v_stay_id,
        redeemed_by_user_id = auth.uid()
    WHERE id = v_return_code_id;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload, client_recorded_at, is_backfilled
    ) VALUES (
      p_hotel_id, p_room_id, v_stay_id, auth.uid(), v_role,
      'return_code_redeemed', 'amber',
      'Return code ' || v_return_code.code || ' redeemed on Room ' || v_room.label,
      jsonb_build_object('code', v_return_code.code, 'discount_pct', v_return_code.discount_pct),
      v_client_ts, v_is_backfilled
    );
  END IF;

  -- Link any recent unattached room orders (e.g., placed during 10-min grace window)
  UPDATE public.orders
  SET stay_id = v_stay_id
  WHERE hotel_id = p_hotel_id
    AND room_id = p_room_id
    AND stay_id IS NULL
    AND created_at >= now() - interval '60 minutes';
  GET DIAGNOSTICS v_linked_orders = ROW_COUNT;

  IF v_linked_orders > 0 THEN
    UPDATE public.stays SET had_qr_activity = true WHERE id = v_stay_id;
  END IF;

  -- Auto-resolve any pending_grace unregistered QR alert quietly as info
  UPDATE public.alerts
  SET status = 'resolved_auto',
      severity = 'info',
      stay_id = v_stay_id,
      resolved_at = now(),
      updated_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = p_room_id
    AND alert_type = 'unregistered_qr_activity'
    AND status = 'pending_grace';
  GET DIAGNOSTICS v_resolved_grace = ROW_COUNT;

  IF v_resolved_grace > 0 THEN
    UPDATE public.stays SET had_qr_activity = true WHERE id = v_stay_id;

    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = now()
    WHERE hotel_id = p_hotel_id
      AND room_id = p_room_id
      AND nudge_type = 'vacant_qr_checkin'
      AND is_resolved = false;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload, client_recorded_at, is_backfilled
    ) VALUES (
      p_hotel_id, p_room_id, v_stay_id, auth.uid(), v_role,
      'qr_grace_resolved_info', 'info',
      'Room ' || v_room.label || ' checked in within grace window — alert cleared quietly',
      jsonb_build_object('linked_orders', v_linked_orders),
      v_client_ts, v_is_backfilled
    );
  END IF;

  -- Seasonal floor rate check (non-blocking for Front Desk; silent Crimson alert for Owner)
  v_floor_rate := CASE
    WHEN v_hotel.active_season = 'peak_season' THEN v_room.floor_rate_peak_season
    ELSE v_room.floor_rate_off_season
  END;

  IF p_nightly_tariff < v_floor_rate THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, p_room_id, v_stay_id,
      'below_floor_tariff', 'crimson', 'open',
      'Room ' || v_room.label || ' checked in below ' || v_hotel.active_season::text || ' floor rate (₹' || p_nightly_tariff || ' < ₹' || v_floor_rate || ')',
      jsonb_build_object('season', v_hotel.active_season, 'tariff', p_nightly_tariff::float8, 'floor_rate', v_floor_rate::float8)
    )
    RETURNING id INTO v_alert_id;

    PERFORM public._enqueue_owner_alert_fanout(
      p_hotel_id,
      v_alert_id,
      jsonb_build_object('alert_type', 'below_floor_tariff', 'severity', 'crimson', 'room_label', v_room.label, 'tariff', p_nightly_tariff::float8, 'floor_rate', v_floor_rate::float8)
    );
  END IF;

  -- Offline backfill audit flag (>5 minute delta)
  IF v_is_backfilled THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, p_room_id, v_stay_id,
      'offline_backfill_detected', 'amber', 'open',
      'Room ' || v_room.label || ' check-in synced >5 min after client timestamp',
      jsonb_build_object('client_recorded_at', public._fmt_utc_iso(v_client_ts), 'server_received_at', public._fmt_utc_iso(now()))
    );
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, p_room_id, v_stay_id, auth.uid(), v_role,
    'checkin_created', CASE WHEN v_is_backfilled THEN 'amber'::public.alert_severity ELSE 'info'::public.alert_severity END,
    'Checked in ' || pg_catalog.btrim(p_guest_name) || ' to Room ' || v_room.label,
    jsonb_build_object('nightly_tariff', p_nightly_tariff::float8, 'advance_paid', p_advance_paid::float8, 'source', p_source),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'stay_id', v_stay_id,
    'room_id', p_room_id,
    'is_backfilled', v_is_backfilled,
    'linked_orders', v_linked_orders,
    'resolved_grace_alerts', v_resolved_grace
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

-- =========================================================================
-- 4. SHIFT ROOM (deadlock-safe dual lock + QR session invalidation on BOTH)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.shift_room(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_to_room_id UUID,
  p_reason TEXT DEFAULT NULL,
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_stay public.stays%ROWTYPE;
  v_from_room public.rooms%ROWTYPE;
  v_to_room public.rooms%ROWTYPE;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id AND s.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_stay.room_id = p_to_room_id THEN
    RAISE EXCEPTION 'SAME_ROOM_SHIFT_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  -- Lock both rooms in deterministic UUID order to avoid deadlocks
  PERFORM 1
  FROM public.rooms r
  WHERE r.id IN (v_stay.room_id, p_to_room_id)
    AND r.hotel_id = p_hotel_id
  ORDER BY r.id
  FOR UPDATE;

  SELECT * INTO v_from_room FROM public.rooms WHERE id = v_stay.room_id AND hotel_id = p_hotel_id;
  SELECT * INTO v_to_room FROM public.rooms WHERE id = p_to_room_id AND hotel_id = p_hotel_id;

  IF v_to_room.id IS NULL THEN
    RAISE EXCEPTION 'TARGET_ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = p_to_room_id AND s.status = 'active') THEN
    RAISE EXCEPTION 'TARGET_ROOM_OCCUPIED' USING ERRCODE = '23505';
  END IF;

  v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';

  UPDATE public.stays SET room_id = p_to_room_id WHERE id = v_stay.id;

  -- Increment qr_session_version on BOTH rooms to invalidate stale QR tabs
  UPDATE public.rooms
  SET status = 'cleaning',
      qr_session_version = qr_session_version + 1,
      updated_at = now()
  WHERE id = v_from_room.id;

  UPDATE public.rooms
  SET status = 'occupied',
      qr_session_version = qr_session_version + 1,
      updated_at = now()
  WHERE id = v_to_room.id;

  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = v_to_room.id
    AND nudge_type = 'vacant_qr_checkin'
    AND is_resolved = false;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, p_to_room_id, v_stay.id, auth.uid(), v_role,
    'room_shifted', 'amber',
    'Shifted stay from Room ' || v_from_room.label || ' to Room ' || v_to_room.label,
    jsonb_build_object(
      'from_room_id', v_from_room.id,
      'from_room_label', v_from_room.label,
      'to_room_id', v_to_room.id,
      'to_room_label', v_to_room.label,
      'reason', p_reason
    ),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'from_room_id', v_from_room.id,
    'from_room_qr_version', v_from_room.qr_session_version + 1,
    'to_room_id', v_to_room.id,
    'to_room_qr_version', v_to_room.qr_session_version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.shift_room(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shift_room(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

-- =========================================================================
-- 5. CHECKOUT STAY (short stay <8h, zero-scan streaks/ratio, return code)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.checkout_stay(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_next_room_status public.room_status DEFAULT 'vacant',
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_duration INTERVAL;
  v_new_streak INTEGER;
  v_total_recent INTEGER;
  v_zero_recent INTEGER;
  v_return_code TEXT;
  v_issued_date DATE;
  v_alert_id UUID;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_next_room_status NOT IN ('vacant', 'cleaning') THEN
    RAISE EXCEPTION 'INVALID_NEXT_ROOM_STATUS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id AND s.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = v_stay.room_id AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  v_duration := now() - v_stay.checked_in_at;
  v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';
  v_issued_date := (now() AT TIME ZONE v_hotel.timezone)::date;

  UPDATE public.stays
  SET status = 'checked_out',
      checked_out_at = now(),
      checked_out_by = auth.uid()
  WHERE id = v_stay.id;

  -- Increment qr_session_version to invalidate guest's stale QR tab
  UPDATE public.rooms
  SET status = p_next_room_status,
      qr_session_version = qr_session_version + 1,
      updated_at = now()
  WHERE id = v_room.id;

  -- Resolve any open overstay nudge for this stay
  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = now()
  WHERE hotel_id = p_hotel_id
    AND stay_id = v_stay.id
    AND nudge_type = 'overstay_checkout_due'
    AND is_resolved = false;

  -- Short-stay <8h tripwire
  IF v_duration < interval '8 hours' THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, v_room.id, v_stay.id,
      'short_stay_under_8h', 'crimson', 'open',
      'Room ' || v_room.label || ' checked out in under 8 hours',
      jsonb_build_object('duration_minutes', ROUND(EXTRACT(EPOCH FROM v_duration) / 60.0))
    )
    RETURNING id INTO v_alert_id;

    PERFORM public._enqueue_owner_alert_fanout(
      p_hotel_id,
      v_alert_id,
      jsonb_build_object('alert_type', 'short_stay_under_8h', 'severity', 'crimson', 'room_label', v_room.label)
    );
  END IF;

  -- Zero-scan sticker tamper checks (for stays >= 12 hours)
  IF v_duration >= interval '12 hours' THEN
    IF v_stay.had_qr_activity = false THEN
      v_new_streak := v_room.consecutive_zero_scan_stays + 1;
      UPDATE public.rooms SET consecutive_zero_scan_stays = v_new_streak WHERE id = v_room.id;

      IF v_new_streak >= 3 THEN
        INSERT INTO public.alerts (
          hotel_id, room_id, stay_id, alert_type, severity, status,
          summary, metadata
        ) VALUES (
          p_hotel_id, v_room.id, v_stay.id,
          'zero_scan_room_streak', 'amber', 'open',
          'Room ' || v_room.label || ' has ' || v_new_streak || ' consecutive >=12h stays with zero QR scans',
          jsonb_build_object('consecutive_zero_scan_stays', v_new_streak)
        )
        RETURNING id INTO v_alert_id;

        PERFORM public._enqueue_owner_alert_fanout(
          p_hotel_id,
          v_alert_id,
          jsonb_build_object('alert_type', 'zero_scan_room_streak', 'severity', 'amber', 'room_label', v_room.label, 'streak', v_new_streak)
        );
      END IF;
    ELSE
      UPDATE public.rooms SET consecutive_zero_scan_stays = 0 WHERE id = v_room.id;
    END IF;

    -- Staff >70% zero-scan ratio across last 10 checked-out >=12h stays (sample >= 5)
    SELECT
      COUNT(*)::integer,
      COUNT(*) FILTER (WHERE recent.had_qr_activity = false)::integer
    INTO v_total_recent, v_zero_recent
    FROM (
      SELECT s.had_qr_activity
      FROM public.stays s
      WHERE s.hotel_id = p_hotel_id
        AND s.checked_in_by = v_stay.checked_in_by
        AND s.status = 'checked_out'
        AND s.checked_out_at IS NOT NULL
        AND (s.checked_out_at - s.checked_in_at) >= interval '12 hours'
      ORDER BY s.checked_out_at DESC
      LIMIT 10
    ) recent;

    IF v_total_recent >= 5 AND (v_zero_recent::numeric / v_total_recent::numeric) > 0.70 THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        p_hotel_id, v_room.id, v_stay.id,
        'zero_scan_staff_ratio', 'amber', 'open',
        'Staff shift exceeds 70% zero-scan stays (' || v_zero_recent || '/' || v_total_recent || ')',
        jsonb_build_object('staff_user_id', v_stay.checked_in_by, 'zero_scan_count', v_zero_recent, 'sample_size', v_total_recent)
      )
      RETURNING id INTO v_alert_id;

      PERFORM public._enqueue_owner_alert_fanout(
        p_hotel_id,
        v_alert_id,
        jsonb_build_object('alert_type', 'zero_scan_staff_ratio', 'severity', 'amber', 'zero_scan_count', v_zero_recent, 'sample_size', v_total_recent)
      );
    END IF;
  END IF;

  -- Issue unique Return Code for next visit (same-day IST redemption blocked)
  v_return_code := 'SARAI-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(3), 'hex'));
  INSERT INTO public.return_codes (
    hotel_id, issued_from_stay_id, code, guest_phone_e164,
    discount_pct, issued_on_date, expires_at
  ) VALUES (
    p_hotel_id, v_stay.id, v_return_code, v_stay.guest_phone_e164,
    v_hotel.return_code_discount_pct, v_issued_date, now() + interval '180 days'
  );

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES
  (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    'stay_checked_out', 'info',
    'Checked out Room ' || v_room.label,
    jsonb_build_object('duration_minutes', ROUND(EXTRACT(EPOCH FROM v_duration) / 60.0), 'had_qr_activity', v_stay.had_qr_activity),
    v_client_ts, v_is_backfilled
  ),
  (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    'return_code_issued', 'info',
    'Issued Return Code ' || v_return_code || ' for Room ' || v_room.label,
    jsonb_build_object('code', v_return_code, 'issued_on_date', v_issued_date),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'room_id', v_room.id,
    'return_code', v_return_code,
    'issued_on_date', v_issued_date,
    'qr_session_version', v_room.qr_session_version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID) TO authenticated;

-- =========================================================================
-- 6. AMEND STAY FINANCIALS (guarded edits + crimson reduction alert)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.amend_stay_financials(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_new_nightly_tariff NUMERIC DEFAULT NULL,
  p_new_advance_paid NUMERIC DEFAULT NULL,
  p_new_advance_mode public.payment_mode DEFAULT NULL,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_stay public.stays%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_hotel public.hotels%ROWTYPE;
  v_old_tariff NUMERIC(10, 2);
  v_old_advance NUMERIC(10, 2);
  v_tariff_after NUMERIC(10, 2);
  v_advance_after NUMERIC(10, 2);
  v_reduced BOOLEAN := false;
  v_alert_id UUID;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'AMENDMENT_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF p_new_nightly_tariff IS NULL AND p_new_advance_paid IS NULL AND p_new_advance_mode IS NULL THEN
    RAISE EXCEPTION 'NO_FINANCIAL_FIELD_PROVIDED' USING ERRCODE = '22023';
  END IF;

  IF (p_new_nightly_tariff IS NOT NULL AND p_new_nightly_tariff < 0)
     OR (p_new_advance_paid IS NOT NULL AND p_new_advance_paid < 0) THEN
    RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = v_stay.room_id;
  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;

  v_old_tariff := v_stay.nightly_tariff;
  v_old_advance := v_stay.advance_paid;
  v_tariff_after := COALESCE(p_new_nightly_tariff, v_old_tariff);
  v_advance_after := COALESCE(p_new_advance_paid, v_old_advance);

  UPDATE public.stays
  SET nightly_tariff = v_tariff_after,
      advance_paid = v_advance_after,
      advance_payment_mode = COALESCE(p_new_advance_mode, advance_payment_mode)
  WHERE id = v_stay.id;

  v_reduced := (v_tariff_after < v_old_tariff) OR (v_advance_after < v_old_advance);

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    CASE WHEN v_reduced THEN 'tariff_or_advance_reduced' ELSE 'stay_financials_amended' END,
    CASE WHEN v_reduced THEN 'crimson'::public.alert_severity ELSE 'amber'::public.alert_severity END,
    'Amended Room ' || v_room.label || ' financials: ' || pg_catalog.btrim(p_reason),
    jsonb_build_object(
      'old_tariff', v_old_tariff::float8,
      'new_tariff', v_tariff_after::float8,
      'old_advance', v_old_advance::float8,
      'new_advance', v_advance_after::float8,
      'reason', pg_catalog.btrim(p_reason)
    )
  );

  IF v_reduced THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, v_room.id, v_stay.id,
      'tariff_or_advance_reduced', 'crimson', 'open',
      'Room ' || v_room.label || ' tariff/advance lowered (reason: ' || pg_catalog.btrim(p_reason) || ')',
      jsonb_build_object(
        'old_tariff', v_old_tariff::float8,
        'new_tariff', v_tariff_after::float8,
        'old_advance', v_old_advance::float8,
        'new_advance', v_advance_after::float8,
        'reason', pg_catalog.btrim(p_reason)
      )
    )
    RETURNING id INTO v_alert_id;

    PERFORM public._enqueue_owner_alert_fanout(
      p_hotel_id,
      v_alert_id,
      jsonb_build_object('alert_type', 'tariff_or_advance_reduced', 'severity', 'crimson', 'room_label', v_room.label)
    );
  END IF;

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'nightly_tariff', v_tariff_after::float8,
    'advance_paid', v_advance_after::float8,
    'reduced', v_reduced
  );
END;
$$;

REVOKE ALL ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT) TO authenticated;

-- =========================================================================
-- 7. SUPPORTING AUDITED RPCs
-- =========================================================================

CREATE OR REPLACE FUNCTION public.create_booking(
  p_hotel_id UUID,
  p_guest_name TEXT,
  p_guest_phone_e164 TEXT,
  p_check_in_date DATE,
  p_planned_checkout_date DATE,
  p_quoted_tariff NUMERIC,
  p_room_id UUID DEFAULT NULL,
  p_expected_arrival_time TIME DEFAULT NULL,
  p_advance_paid NUMERIC DEFAULT 0,
  p_advance_payment_mode public.payment_mode DEFAULT 'unpaid',
  p_source public.stay_source DEFAULT 'booking',
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_booking public.bookings%ROWTYPE;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_mutation_uuid IS NOT NULL THEN
    SELECT * INTO v_booking FROM public.bookings WHERE mutation_uuid = p_mutation_uuid AND hotel_id = p_hotel_id;
    IF FOUND THEN
      RETURN jsonb_build_object('replayed', true, 'booking_id', v_booking.id, 'is_backfilled', v_booking.is_backfilled);
    END IF;
  END IF;

  v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';

  INSERT INTO public.bookings (
    hotel_id, room_id, guest_name, guest_phone_e164,
    check_in_date, expected_arrival_time, planned_checkout_date,
    quoted_tariff, advance_paid, advance_payment_mode, source,
    created_by, client_recorded_at, server_received_at, is_backfilled, mutation_uuid
  ) VALUES (
    p_hotel_id, p_room_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    p_check_in_date, p_expected_arrival_time, p_planned_checkout_date,
    p_quoted_tariff, p_advance_paid, p_advance_payment_mode, p_source,
    auth.uid(), v_client_ts, now(), v_is_backfilled, p_mutation_uuid
  )
  RETURNING * INTO v_booking;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role, event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, p_room_id, auth.uid(), v_role, 'booking_created', 'info',
    'Booking added for ' || v_booking.guest_name || ' (' || v_booking.check_in_date || ')',
    jsonb_build_object('booking_id', v_booking.id, 'advance_paid', v_booking.advance_paid::float8),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object('replayed', false, 'booking_id', v_booking.id, 'is_backfilled', v_is_backfilled);
END;
$$;

REVOKE ALL ON FUNCTION public.create_booking(UUID, TEXT, TEXT, DATE, DATE, NUMERIC, UUID, TIME, NUMERIC, public.payment_mode, public.stay_source, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_booking(UUID, TEXT, TEXT, DATE, DATE, NUMERIC, UUID, TIME, NUMERIC, public.payment_mode, public.stay_source, TIMESTAMPTZ, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_night_lock(
  p_hotel_id UUID,
  p_accepting_live_orders BOOLEAN,
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);
  v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';

  UPDATE public.hotels
  SET accepting_live_orders = p_accepting_live_orders,
      night_lock_updated_at = now(),
      night_lock_updated_by = auth.uid()
  WHERE id = p_hotel_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, auth.uid(), v_role, 'night_lock_toggled', 'info',
    'Accepting live orders set to ' || CASE WHEN p_accepting_live_orders THEN 'ON' ELSE 'OFF' END,
    jsonb_build_object('accepting_live_orders', p_accepting_live_orders),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object('accepting_live_orders', p_accepting_live_orders, 'is_backfilled', v_is_backfilled);
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_night_lock(UUID, BOOLEAN, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_night_lock(UUID, BOOLEAN, TIMESTAMPTZ, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.rename_room_label(
  p_hotel_id UUID,
  p_room_id UUID,
  p_new_label TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_old_label TEXT;
  v_short_code TEXT;
  v_clean TEXT := pg_catalog.btrim(COALESCE(p_new_label, ''));
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF v_clean = '' THEN
    RAISE EXCEPTION 'ROOM_LABEL_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT r.label INTO v_old_label
  FROM public.rooms r
  WHERE r.id = p_room_id AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Preserves room_id & qr_shortlinks.short_code permanently
  UPDATE public.rooms SET label = v_clean, updated_at = now() WHERE id = p_room_id;

  SELECT short_code INTO v_short_code FROM public.qr_shortlinks WHERE room_id = p_room_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, p_room_id, auth.uid(), v_role, 'room_renamed', 'amber',
    'Room label renamed from ' || v_old_label || ' to ' || v_clean,
    jsonb_build_object('old_label', v_old_label, 'new_label', v_clean, 'short_code', v_short_code)
  );

  IF v_role = 'front_desk' THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, alert_type, severity, status, summary, metadata
    ) VALUES (
      p_hotel_id, p_room_id, 'room_renamed', 'amber', 'open',
      'Front Desk renamed room ' || v_old_label || ' to ' || v_clean,
      jsonb_build_object('old_label', v_old_label, 'new_label', v_clean, 'short_code', v_short_code)
    );
  END IF;

  RETURN jsonb_build_object('room_id', p_room_id, 'old_label', v_old_label, 'new_label', v_clean, 'short_code', v_short_code);
END;
$$;

REVOKE ALL ON FUNCTION public.rename_room_label(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_room_label(UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.resolve_alert_whitelist_phone(
  p_hotel_id UUID,
  p_alert_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert public.alerts%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_alert
  FROM public.alerts a
  WHERE a.id = p_alert_id AND a.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALERT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.alerts
  SET status = 'false_alarm_whitelisted',
      resolved_by = auth.uid(),
      resolved_at = now(),
      updated_at = now()
  WHERE id = v_alert.id;

  IF v_alert.trigger_phone_e164 IS NOT NULL THEN
    INSERT INTO public.whitelisted_phones (hotel_id, phone_e164, reason, added_by)
    VALUES (p_hotel_id, v_alert.trigger_phone_e164, 'False alarm whitelisted from alert ' || v_alert.id, auth.uid())
    ON CONFLICT (hotel_id, phone_e164) DO NOTHING;
  END IF;

  IF v_alert.room_id IS NOT NULL THEN
    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = now()
    WHERE hotel_id = p_hotel_id
      AND room_id = v_alert.room_id
      AND nudge_type = 'vacant_qr_checkin'
      AND is_resolved = false;
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_alert.room_id, auth.uid(), 'owner', 'alert_whitelisted', 'info',
    'Marked false alarm and whitelisted ' || COALESCE(v_alert.trigger_phone_e164, 'unknown'),
    jsonb_build_object('alert_id', v_alert.id, 'phone_e164', v_alert.trigger_phone_e164)
  );

  RETURN jsonb_build_object('alert_id', v_alert.id, 'whitelisted_phone', v_alert.trigger_phone_e164);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_alert_whitelist_phone(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_alert_whitelist_phone(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_menu_item_price_or_stock(
  p_hotel_id UUID,
  p_menu_item_id UUID DEFAULT NULL,
  p_is_available BOOLEAN DEFAULT NULL,
  p_new_price NUMERIC DEFAULT NULL,
  p_turn_all_on BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_item public.menu_items%ROWTYPE;
  v_count INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]);

  -- Kitchen can ONLY toggle stock on kitchen items; NEVER edit prices.
  IF v_role = 'kitchen' AND p_new_price IS NOT NULL THEN
    RAISE EXCEPTION 'KITCHEN_CANNOT_EDIT_PRICE' USING ERRCODE = '42501';
  END IF;

  IF p_turn_all_on THEN
    UPDATE public.menu_items
    SET is_available = true, updated_at = now()
    WHERE hotel_id = p_hotel_id
      AND (v_role <> 'kitchen' OR department = 'kitchen');
    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN jsonb_build_object('updated_count', v_count, 'turn_all_on', true);
  END IF;

  IF p_menu_item_id IS NULL THEN
    RAISE EXCEPTION 'MENU_ITEM_ID_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_item
  FROM public.menu_items mi
  WHERE mi.id = p_menu_item_id AND mi.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'kitchen' AND v_item.department <> 'kitchen' THEN
    RAISE EXCEPTION 'KITCHEN_STOCK_SCOPE_VIOLATION' USING ERRCODE = '42501';
  END IF;

  IF p_new_price IS NOT NULL AND p_new_price < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_PRICE_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  UPDATE public.menu_items
  SET is_available = COALESCE(p_is_available, is_available),
      price = COALESCE(p_new_price, price),
      updated_at = now()
  WHERE id = v_item.id;

  IF p_new_price IS NOT NULL AND p_new_price IS DISTINCT FROM v_item.price THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), v_role, 'menu_price_changed', 'amber',
      'Menu price changed for ' || v_item.name || ' (₹' || v_item.price || ' -> ₹' || p_new_price || ')',
      jsonb_build_object('menu_item_id', v_item.id, 'old_price', v_item.price::float8, 'new_price', p_new_price::float8)
    );

    IF v_role = 'front_desk' THEN
      INSERT INTO public.alerts (
        hotel_id, alert_type, severity, status, summary, metadata
      ) VALUES (
        p_hotel_id, 'menu_price_changed', 'amber', 'open',
        'Front Desk changed ' || v_item.name || ' price from ₹' || v_item.price || ' to ₹' || p_new_price,
        jsonb_build_object('menu_item_id', v_item.id, 'old_price', v_item.price::float8, 'new_price', p_new_price::float8)
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'menu_item_id', v_item.id,
    'is_available', COALESCE(p_is_available, v_item.is_available),
    'price', COALESCE(p_new_price, v_item.price)::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_menu_item_price_or_stock(UUID, UUID, BOOLEAN, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_menu_item_price_or_stock(UUID, UUID, BOOLEAN, NUMERIC, BOOLEAN) TO authenticated;

-- =========================================================================
-- 8. OFFLINE FIFO SYNC (idempotency + is_backfilled > 5 min delta)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.sync_offline_mutations(
  p_hotel_id UUID,
  p_mutations JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_type TEXT;
  v_uuid UUID;
  v_client_ts TIMESTAMPTZ;
  v_payload JSONB;
  v_receipt public.offline_mutation_receipts%ROWTYPE;
  v_is_backfilled BOOLEAN;
  v_res JSONB;
  v_results JSONB := '[]'::jsonb;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF jsonb_typeof(COALESCE(p_mutations, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'MUTATIONS_MUST_BE_ARRAY' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_mutations)
  LOOP
    v_type := v_item->>'type';
    v_uuid := (v_item->>'mutation_uuid')::uuid;
    v_client_ts := COALESCE((v_item->>'client_recorded_at')::timestamptz, now());
    v_payload := COALESCE(v_item->'payload', '{}'::jsonb);

    SELECT * INTO v_receipt
    FROM public.offline_mutation_receipts r
    WHERE r.mutation_uuid = v_uuid AND r.hotel_id = p_hotel_id;

    IF FOUND THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'mutation_uuid', v_uuid,
          'type', v_type,
          'status', 'replayed',
          'replayed', true,
          'is_backfilled', v_receipt.is_backfilled,
          'server_received_at', public._fmt_utc_iso(v_receipt.server_received_at),
          'result', v_receipt.result_payload
        )
      );
      CONTINUE;
    END IF;

    v_is_backfilled := (now() - v_client_ts) > interval '5 minutes';

    BEGIN
      IF v_type = 'create_checkin' THEN
        v_res := public.create_checkin(
          p_hotel_id,
          (v_payload->>'room_id')::uuid,
          v_payload->>'guest_name',
          v_payload->>'guest_phone_e164',
          (v_payload->>'nightly_tariff')::numeric,
          (v_payload->>'planned_checkout_date')::date,
          COALESCE((v_payload->>'source')::public.stay_source, 'walk_in'),
          COALESCE((v_payload->>'guest_count')::integer, 2),
          COALESCE((v_payload->>'advance_paid')::numeric, 0),
          COALESCE((v_payload->>'advance_payment_mode')::public.payment_mode, 'unpaid'),
          NULLIF(v_payload->>'booking_id', '')::uuid,
          NULLIF(v_payload->>'return_code', ''),
          v_client_ts,
          v_uuid
        );
      ELSIF v_type = 'create_booking' THEN
        v_res := public.create_booking(
          p_hotel_id,
          v_payload->>'guest_name',
          v_payload->>'guest_phone_e164',
          (v_payload->>'check_in_date')::date,
          (v_payload->>'planned_checkout_date')::date,
          (v_payload->>'quoted_tariff')::numeric,
          NULLIF(v_payload->>'room_id', '')::uuid,
          NULLIF(v_payload->>'expected_arrival_time', '')::time,
          COALESCE((v_payload->>'advance_paid')::numeric, 0),
          COALESCE((v_payload->>'advance_payment_mode')::public.payment_mode, 'unpaid'),
          COALESCE((v_payload->>'source')::public.stay_source, 'booking'),
          v_client_ts,
          v_uuid
        );
      ELSIF v_type = 'shift_room' THEN
        v_res := public.shift_room(
          p_hotel_id,
          (v_payload->>'stay_id')::uuid,
          (v_payload->>'to_room_id')::uuid,
          v_payload->>'reason',
          v_client_ts,
          v_uuid
        );
      ELSIF v_type = 'checkout_stay' THEN
        v_res := public.checkout_stay(
          p_hotel_id,
          (v_payload->>'stay_id')::uuid,
          COALESCE((v_payload->>'next_room_status')::public.room_status, 'cleaning'),
          v_client_ts,
          v_uuid
        );
      ELSIF v_type = 'amend_stay_financials' THEN
        v_res := public.amend_stay_financials(
          p_hotel_id,
          (v_payload->>'stay_id')::uuid,
          NULLIF(v_payload->>'new_nightly_tariff', '')::numeric,
          NULLIF(v_payload->>'new_advance_paid', '')::numeric,
          NULLIF(v_payload->>'new_advance_mode', '')::public.payment_mode,
          v_payload->>'reason'
        );
      ELSIF v_type = 'toggle_night_lock' THEN
        v_res := public.toggle_night_lock(
          p_hotel_id,
          (v_payload->>'accepting_live_orders')::boolean,
          v_client_ts,
          v_uuid
        );
      ELSE
        RAISE EXCEPTION 'UNSUPPORTED_MUTATION_TYPE: %', v_type USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.offline_mutation_receipts (
        mutation_uuid, hotel_id, actor_user_id, mutation_type,
        client_recorded_at, server_received_at, is_backfilled, result_payload
      ) VALUES (
        v_uuid, p_hotel_id, auth.uid(), v_type,
        v_client_ts, now(), v_is_backfilled, v_res
      );

      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'mutation_uuid', v_uuid,
          'type', v_type,
          'status', 'applied',
          'replayed', false,
          'is_backfilled', v_is_backfilled,
          'server_received_at', public._fmt_utc_iso(now()),
          'result', v_res
        )
      );
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object(
          'mutation_uuid', v_uuid,
          'type', v_type,
          'status', 'rejected',
          'error', SQLERRM
        )
      );
    END;
  END LOOP;

  RETURN jsonb_build_object('results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.sync_offline_mutations(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_offline_mutations(UUID, JSONB) TO authenticated;

-- =========================================================================
-- 9. ADDITIVE MEMBERSHIPS, PRE-INVITES & PIN-TO-RLS AUTH BRIDGE
-- =========================================================================

CREATE OR REPLACE FUNCTION public.manage_hotel_membership(
  p_hotel_id UUID,
  p_action TEXT,
  p_role public.staff_role DEFAULT NULL,
  p_user_id UUID DEFAULT NULL,
  p_phone_e164 TEXT DEFAULT NULL,
  p_display_name TEXT DEFAULT '',
  p_membership_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_membership public.hotel_memberships%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_action = 'invite' THEN
    IF p_role IS NULL THEN
      RAISE EXCEPTION 'ROLE_REQUIRED' USING ERRCODE = '22023';
    END IF;

    IF p_user_id IS NULL THEN
      IF p_phone_e164 IS NULL OR p_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
        RAISE EXCEPTION 'PHONE_REQUIRED_FOR_PRE_INVITE' USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.hotel_memberships (
        hotel_id, user_id, invited_phone_e164, staff_phone_e164,
        display_name, role, status, invited_by
      ) VALUES (
        p_hotel_id, NULL, p_phone_e164, p_phone_e164,
        COALESCE(pg_catalog.btrim(p_display_name), ''), p_role, 'invited', auth.uid()
      )
      RETURNING * INTO v_membership;
    ELSE
      -- Additive invite: NEVER modifies memberships on any other hotel
      INSERT INTO public.hotel_memberships (
        hotel_id, user_id, invited_phone_e164, staff_phone_e164,
        display_name, role, status, invited_by
      ) VALUES (
        p_hotel_id, p_user_id, p_phone_e164, p_phone_e164,
        COALESCE(pg_catalog.btrim(p_display_name), ''), p_role, 'active', auth.uid()
      )
      ON CONFLICT (hotel_id, user_id, role) WHERE user_id IS NOT NULL
      DO UPDATE SET
        status = 'active',
        revoked_at = NULL,
        revoked_by = NULL,
        staff_phone_e164 = COALESCE(EXCLUDED.staff_phone_e164, public.hotel_memberships.staff_phone_e164)
      RETURNING * INTO v_membership;
    END IF;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), 'owner', 'membership_invited', 'info',
      'Invited ' || v_membership.role::text || ' (' || v_membership.status::text || ')',
      jsonb_build_object('membership_id', v_membership.id, 'role', v_membership.role, 'status', v_membership.status)
    );

    RETURN jsonb_build_object(
      'membership_id', v_membership.id,
      'hotel_id', v_membership.hotel_id,
      'user_id', v_membership.user_id,
      'role', v_membership.role,
      'status', v_membership.status
    );
  ELSIF p_action = 'revoke' THEN
    IF p_membership_id IS NULL THEN
      RAISE EXCEPTION 'MEMBERSHIP_ID_REQUIRED' USING ERRCODE = '22023';
    END IF;

    -- Non-destructive revoke scoped strictly to THIS hotel_id
    UPDATE public.hotel_memberships
    SET status = 'revoked',
        device_id = NULL,
        pin_hash = NULL,
        revoked_at = now(),
        revoked_by = auth.uid()
    WHERE id = p_membership_id AND hotel_id = p_hotel_id
    RETURNING * INTO v_membership;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), 'owner', 'membership_revoked', 'amber',
      'Revoked ' || v_membership.role::text || ' membership',
      jsonb_build_object('membership_id', v_membership.id, 'user_id', v_membership.user_id, 'role', v_membership.role)
    );

    RETURN jsonb_build_object('membership_id', v_membership.id, 'status', v_membership.status);
  ELSE
    RAISE EXCEPTION 'INVALID_MEMBERSHIP_ACTION' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_hotel_membership(UUID, TEXT, public.staff_role, UUID, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.manage_hotel_membership(UUID, TEXT, public.staff_role, UUID, TEXT, TEXT, UUID) TO authenticated;

-- Claim pre-invited memberships after Owner's first OTP login
CREATE OR REPLACE FUNCTION public.claim_invited_memberships()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT;
  v_claimed INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT phone_e164 INTO v_phone FROM public.users WHERE id = auth.uid();
  IF v_phone IS NULL THEN
    RETURN jsonb_build_object('claimed_count', 0);
  END IF;

  UPDATE public.hotel_memberships
  SET user_id = auth.uid(),
      status = 'active'
  WHERE status = 'invited'
    AND user_id IS NULL
    AND invited_phone_e164 = v_phone;
  GET DIAGNOSTICS v_claimed = ROW_COUNT;

  RETURN jsonb_build_object('claimed_count', v_claimed);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_invited_memberships() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_invited_memberships() TO authenticated;

-- Owner creates a 15-minute 6-digit device pairing code
CREATE OR REPLACE FUNCTION public.create_device_pairing_code(
  p_hotel_id UUID,
  p_membership_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw_int INTEGER;
  v_code TEXT;
  v_expires TIMESTAMPTZ := now() + interval '15 minutes';
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF NOT EXISTS (
    SELECT 1 FROM public.hotel_memberships hm
    WHERE hm.id = p_membership_id AND hm.hotel_id = p_hotel_id AND hm.status <> 'revoked'
  ) THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Generate 6-digit numeric code using pgcrypto randomness
  v_raw_int := (
    ('x' || pg_catalog.encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::integer
    & 2147483647
  ) % 900000 + 100000;
  v_code := v_raw_int::text;

  INSERT INTO public.device_pairing_codes (
    hotel_id, membership_id, code_hash, expires_at, created_by
  ) VALUES (
    p_hotel_id,
    p_membership_id,
    extensions.crypt(v_code, extensions.gen_salt('bf')),
    v_expires,
    auth.uid()
  );

  RETURN jsonb_build_object(
    'membership_id', p_membership_id,
    'pairing_code', v_code,
    'expires_at', public._fmt_utc_iso(v_expires)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_device_pairing_code(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_device_pairing_code(UUID, UUID) TO authenticated;

-- Service-role auth bridge consumes pairing code, binds device + hashed 4-digit PIN + auth user_id
CREATE OR REPLACE FUNCTION public.claim_device_pairing_code(
  p_pairing_code TEXT,
  p_device_id TEXT,
  p_new_pin TEXT,
  p_auth_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pc RECORD;
  v_membership public.hotel_memberships%ROWTYPE;
BEGIN
  IF p_new_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'INVALID_PIN_FORMAT' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_pc
  FROM public.device_pairing_codes pc
  WHERE pc.consumed_at IS NULL
    AND pc.expires_at > now()
    AND extensions.crypt(p_pairing_code, pc.code_hash) = pc.code_hash
  ORDER BY pc.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_PAIRING_CODE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.device_pairing_codes SET consumed_at = now() WHERE id = v_pc.id;

  UPDATE public.hotel_memberships
  SET user_id = COALESCE(user_id, p_auth_user_id),
      device_id = p_device_id,
      pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf')),
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      status = 'active'
  WHERE id = v_pc.membership_id
    AND status <> 'revoked'
  RETURNING * INTO v_membership;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_REVOKED' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'membership_id', v_membership.id,
    'hotel_id', v_membership.hotel_id,
    'user_id', v_membership.user_id,
    'role', v_membership.role,
    'status', v_membership.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_device_pairing_code(TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_pairing_code(TEXT, TEXT, TEXT, UUID) TO service_role;

-- Daily 4-digit PIN verification with 5-attempt -> 15-minute lockout
CREATE OR REPLACE FUNCTION public.verify_staff_pin(
  p_membership_id UUID,
  p_device_id TEXT,
  p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m public.hotel_memberships%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_m
  FROM public.hotel_memberships hm
  WHERE hm.id = p_membership_id
    AND hm.user_id = auth.uid()
    AND hm.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;

  IF v_m.device_id IS DISTINCT FROM p_device_id THEN
    RAISE EXCEPTION 'DEVICE_MISMATCH' USING ERRCODE = '42501';
  END IF;

  IF v_m.pin_locked_until IS NOT NULL AND v_m.pin_locked_until > now() THEN
    RETURN jsonb_build_object(
      'verified', false,
      'locked', true,
      'locked_until', public._fmt_utc_iso(v_m.pin_locked_until)
    );
  END IF;

  IF v_m.pin_hash IS NOT NULL AND extensions.crypt(p_pin, v_m.pin_hash) = v_m.pin_hash THEN
    UPDATE public.hotel_memberships
    SET pin_failed_attempts = 0, pin_locked_until = NULL
    WHERE id = v_m.id;

    RETURN jsonb_build_object('verified', true, 'locked', false, 'role', v_m.role, 'hotel_id', v_m.hotel_id);
  END IF;

  IF v_m.pin_failed_attempts + 1 >= 5 THEN
    UPDATE public.hotel_memberships
    SET pin_failed_attempts = v_m.pin_failed_attempts + 1,
        pin_locked_until = now() + interval '15 minutes'
    WHERE id = v_m.id;

    RETURN jsonb_build_object(
      'verified', false,
      'locked', true,
      'locked_until', public._fmt_utc_iso(now() + interval '15 minutes')
    );
  END IF;

  UPDATE public.hotel_memberships
  SET pin_failed_attempts = v_m.pin_failed_attempts + 1
  WHERE id = v_m.id;

  RETURN jsonb_build_object(
    'verified', false,
    'locked', false,
    'remaining_attempts', 5 - (v_m.pin_failed_attempts + 1)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_staff_pin(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_staff_pin(UUID, TEXT, TEXT) TO authenticated;

-- =========================================================================
-- 10. STRICT ROLE-ISOLATED HOME PAYLOAD RPC
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_role_home_payload(
  p_hotel_id UUID,
  p_requested_role public.staff_role DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_today DATE;
  v_tomorrow DATE;
  v_logged_rev NUMERIC(12, 2);
  v_occ INTEGER;
  v_total_rooms INTEGER;
  v_active_kit INTEGER;
  v_active_rm INTEGER;
  v_rooms JSONB;
  v_alerts JSONB;
  v_sponsor JSONB;
  v_nudges JSONB;
  v_bookings JSONB;
  v_orders JSONB;
  v_today_bookings INTEGER;
  v_next_arrival TEXT;
  v_tomorrow_bookings INTEGER;
  v_k_new INTEGER;
  v_k_prep INTEGER;
  v_k_done INTEGER;
  v_live_orders JSONB;
  v_morning_orders JSONB;
  v_stock JSONB;
BEGIN
  IF p_requested_role IS NOT NULL THEN
    v_role := public._require_hotel_role(p_hotel_id, ARRAY[p_requested_role]::public.staff_role[]);
  ELSE
    v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]);
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;
  v_tomorrow := v_today + 1;

  IF v_role = 'kitchen' THEN
    -- Kitchen: ZERO phones, ZERO tariffs, ZERO room matrix, ZERO alerts, ZERO revenue, ZERO ads
    SELECT
      COUNT(*) FILTER (WHERE o.status = 'new')::integer,
      COUNT(*) FILTER (WHERE o.status = 'preparing')::integer,
      COUNT(*) FILTER (WHERE o.status = 'delivered' AND (o.updated_at AT TIME ZONE v_hotel.timezone)::date = v_today)::integer
    INTO v_k_new, v_k_prep, v_k_done
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen';

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'room_label', r.label,
          'department', 'kitchen',
          'delivery_mode', o.delivery_mode,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', elem->>'name',
                'quantity', (elem->>'quantity')::integer,
                'notes', NULLIF(elem->>'notes', '')
              )
            )
            FROM jsonb_array_elements(o.items) elem
          ), '[]'::jsonb),
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_live_orders
    FROM public.orders o
    JOIN public.rooms r ON r.id = o.room_id
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen'
      AND o.delivery_mode = 'live'
      AND o.status IN ('new', 'preparing', 'ready');

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'room_label', r.label,
          'department', 'kitchen',
          'delivery_mode', o.delivery_mode,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', elem->>'name',
                'quantity', (elem->>'quantity')::integer,
                'notes', NULLIF(elem->>'notes', '')
              )
            )
            FROM jsonb_array_elements(o.items) elem
          ), '[]'::jsonb),
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.scheduled_slot ASC, o.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_morning_orders
    FROM public.orders o
    JOIN public.rooms r ON r.id = o.room_id
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen'
      AND o.delivery_mode = 'morning_scheduled'
      AND o.status IN ('new', 'preparing', 'ready');

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', mi.id,
          'name', mi.name,
          'dietary', mi.dietary,
          'is_available', mi.is_available
        ) ORDER BY mi.sort_order, mi.name
      ),
      '[]'::jsonb
    )
    INTO v_stock
    FROM public.menu_items mi
    WHERE mi.hotel_id = p_hotel_id
      AND mi.department = 'kitchen';

    RETURN jsonb_build_object(
      'role', 'kitchen',
      'hotel_id', p_hotel_id,
      'snapshot', jsonb_build_object(
        'new_orders', v_k_new,
        'preparing_orders', v_k_prep,
        'done_today', v_k_done
      ),
      'live_orders', v_live_orders,
      'morning_preorders', v_morning_orders,
      'menu_stock', v_stock
    );
  END IF;

  -- Shared room & order counts for Owner and Front Desk
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE r.status = 'occupied')::integer
  INTO v_total_rooms, v_occ
  FROM public.rooms r
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  SELECT
    COUNT(*) FILTER (WHERE o.department = 'kitchen' AND o.status IN ('new', 'preparing', 'ready'))::integer,
    COUNT(*) FILTER (WHERE o.department = 'room_service' AND o.status IN ('new', 'preparing', 'ready'))::integer
  INTO v_active_kit, v_active_rm
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'label', r.label,
        'tier', r.tier,
        'status', r.status,
        'grid_order', r.grid_order,
        'active_stay_id', (
          SELECT s.id FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
        )
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_rooms
  FROM public.rooms r
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  IF v_role = 'front_desk' THEN
    -- Front Desk: ZERO revenue totals, ZERO alerts, ZERO activity logs, ZERO sponsor card
    SELECT
      COUNT(*) FILTER (WHERE b.check_in_date = v_today AND b.status = 'confirmed')::integer,
      pg_catalog.to_char(MIN(b.expected_arrival_time) FILTER (WHERE b.check_in_date = v_today AND b.status = 'confirmed'), 'HH24:MI'),
      COUNT(*) FILTER (WHERE b.check_in_date = v_tomorrow AND b.status = 'confirmed')::integer
    INTO v_today_bookings, v_next_arrival, v_tomorrow_bookings
    FROM public.bookings b
    WHERE b.hotel_id = p_hotel_id;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', dn.id,
          'room_id', dn.room_id,
          'message', dn.message,
          'created_at', public._fmt_utc_iso(dn.created_at)
        ) ORDER BY dn.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_nudges
    FROM public.desk_nudges dn
    WHERE dn.hotel_id = p_hotel_id AND dn.is_resolved = false;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'room_id', b.room_id,
          'guest_name', b.guest_name,
          'check_in_date', b.check_in_date,
          'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
          'planned_checkout_date', b.planned_checkout_date,
          'advance_paid', b.advance_paid::float8,
          'status', b.status
        ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
      ),
      '[]'::jsonb
    )
    INTO v_bookings
    FROM public.bookings b
    WHERE b.hotel_id = p_hotel_id AND b.status = 'confirmed';

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'room_label', r.label,
          'department', o.department,
          'delivery_mode', o.delivery_mode,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'total_amount', o.total_amount::float8,
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_orders
    FROM public.orders o
    JOIN public.rooms r ON r.id = o.room_id
    WHERE o.hotel_id = p_hotel_id
      AND o.status IN ('new', 'preparing', 'ready');

    RETURN jsonb_build_object(
      'role', 'front_desk',
      'hotel_id', p_hotel_id,
      'snapshot', jsonb_build_object(
        'occupied_rooms', v_occ,
        'total_rooms', v_total_rooms,
        'upcoming_bookings_today', v_today_bookings,
        'next_arrival_time', v_next_arrival,
        'upcoming_bookings_tomorrow', v_tomorrow_bookings,
        'active_kitchen_orders', v_active_kit,
        'active_room_service_orders', v_active_rm
      ),
      'rooms', v_rooms,
      'desk_nudges', v_nudges,
      'bookings', v_bookings,
      'orders', v_orders,
      'accepting_live_orders', v_hotel.accepting_live_orders
    );
  END IF;

  -- Owner payload
  SELECT COALESCE(SUM(s.nightly_tariff), 0)
    INTO v_logged_rev
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'room_id', a.room_id,
        'alert_type', a.alert_type,
        'severity', a.severity,
        'status', a.status,
        'summary', a.summary,
        'action_count', a.action_count,
        'grace_expires_at', public._fmt_utc_iso(a.grace_expires_at),
        'created_at', public._fmt_utc_iso(a.created_at)
      ) ORDER BY
        CASE a.severity WHEN 'crimson' THEN 1 WHEN 'amber' THEN 2 ELSE 3 END,
        a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_alerts
  FROM public.alerts a
  WHERE a.hotel_id = p_hotel_id
    AND a.status IN ('open', 'pending_grace');

  SELECT jsonb_build_object(
    'campaign_id', sc.id,
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  INTO v_sponsor
  FROM public.sponsor_campaigns sc
  WHERE sc.is_active = true
    AND sc.placement = 'below_rooms'
    AND (sc.corridor_zone = v_hotel.corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at >= now())
  ORDER BY sc.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'role', 'owner',
    'hotel_id', p_hotel_id,
    'snapshot', jsonb_build_object(
      'logged_revenue_today', v_logged_rev::float8,
      'occupied_rooms', v_occ,
      'total_rooms', v_total_rooms,
      'active_kitchen_orders', v_active_kit,
      'active_room_service_orders', v_active_rm
    ),
    'alerts', v_alerts,
    'rooms', v_rooms,
    'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;

-- =========================================================================
-- 11. PG_CRON ESCALATOR: 10-MIN GRACE WINDOW + NO-SCAN UNRESOLVED OVERSTAY
-- =========================================================================

CREATE OR REPLACE FUNCTION public.escalate_expired_grace_alerts()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert RECORD;
  v_stay RECORD;
  v_escalated_grace INTEGER := 0;
  v_resolved_grace INTEGER := 0;
  v_overstay_nudges INTEGER := 0;
  v_overstay_alerts INTEGER := 0;
  v_new_alert_id UUID;
  v_inserted BOOLEAN;
BEGIN
  -- Pass 1: Pending 10-minute grace-window alerts on vacant rooms
  FOR v_alert IN
    SELECT a.*, r.label AS room_label
    FROM public.alerts a
    JOIN public.rooms r ON r.id = a.room_id
    WHERE a.alert_type = 'unregistered_qr_activity'
      AND a.status = 'pending_grace'
      AND a.grace_expires_at <= now()
    FOR UPDATE OF a
  LOOP
    IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_alert.room_id AND s.status = 'active') THEN
      UPDATE public.alerts
      SET status = 'resolved_auto', severity = 'info', resolved_at = now(), updated_at = now()
      WHERE id = v_alert.id;
      v_resolved_grace := v_resolved_grace + 1;
    ELSE
      UPDATE public.alerts
      SET status = 'open',
          severity = 'crimson',
          summary = 'Room ' || v_alert.room_label || ' QR activity remained unchecked-in past grace window',
          updated_at = now()
      WHERE id = v_alert.id;

      INSERT INTO public.hotel_activity_logs (
        hotel_id, room_id, event_type, severity, summary, payload
      ) VALUES (
        v_alert.hotel_id, v_alert.room_id, 'qr_grace_escalated', 'crimson',
        'Escalated vacant-room QR incident for Room ' || v_alert.room_label || ' to Crimson alert',
        jsonb_build_object('alert_id', v_alert.id, 'action_count', v_alert.action_count, 'trigger_phone', v_alert.trigger_phone_e164)
      );

      PERFORM public._enqueue_owner_alert_fanout(
        v_alert.hotel_id,
        v_alert.id,
        jsonb_build_object(
          'alert_type', 'unregistered_qr_activity',
          'severity', 'crimson',
          'room_label', v_alert.room_label,
          'action_count', v_alert.action_count
        )
      );

      v_escalated_grace := v_escalated_grace + 1;
    END IF;
  END LOOP;

  -- Pass 2 (Refinement 3): No-scan overstay check for active stays stuck in 'occupied'
  FOR v_stay IN
    SELECT
      s.id AS stay_id,
      s.hotel_id,
      s.room_id,
      s.planned_checkout_date,
      r.label AS room_label,
      h.checkout_cutoff_time,
      h.overstay_escalation_time,
      h.timezone,
      (now() AT TIME ZONE h.timezone) AS local_now
    FROM public.stays s
    JOIN public.rooms r ON r.id = s.room_id
    JOIN public.hotels h ON h.id = s.hotel_id
    WHERE s.status = 'active'
      AND (now() AT TIME ZONE h.timezone) >= (s.planned_checkout_date + h.checkout_cutoff_time)
  LOOP
    -- Stage 1: Polite Front Desk nudge after checkout cutoff (e.g., 11:00 IST)
    INSERT INTO public.desk_nudges (
      hotel_id, room_id, stay_id, nudge_type, message
    ) VALUES (
      v_stay.hotel_id,
      v_stay.room_id,
      v_stay.stay_id,
      'overstay_checkout_due',
      'Room ' || v_stay.room_label || ' past checkout cutoff — please mark checkout or extend stay'
    )
    ON CONFLICT (hotel_id, stay_id)
      WHERE nudge_type = 'overstay_checkout_due' AND is_resolved = false
    DO NOTHING;

    IF FOUND THEN
      INSERT INTO public.notification_outbox (hotel_id, channel, payload)
      VALUES (
        v_stay.hotel_id,
        'fcm_desk',
        jsonb_build_object('nudge_type', 'overstay_checkout_due', 'room_label', v_stay.room_label, 'stay_id', v_stay.stay_id)
      );
      v_overstay_nudges := v_overstay_nudges + 1;
    END IF;

    -- Stage 2: Escalate to Owner Crimson unresolved_overstay after afternoon cutoff (e.g., 14:00 IST)
    IF v_stay.local_now >= (v_stay.planned_checkout_date + v_stay.overstay_escalation_time) THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        v_stay.hotel_id,
        v_stay.room_id,
        v_stay.stay_id,
        'unresolved_overstay',
        'crimson',
        'open',
        'Room ' || v_stay.room_label || ' still occupied past afternoon overstay cutoff (zero QR scan required)',
        jsonb_build_object('planned_checkout_date', v_stay.planned_checkout_date, 'escalation_time', v_stay.overstay_escalation_time)
      )
      ON CONFLICT (hotel_id, stay_id)
        WHERE alert_type = 'unresolved_overstay' AND status = 'open'
      DO NOTHING
      RETURNING id, (xmax = 0) INTO v_new_alert_id, v_inserted;

      IF v_new_alert_id IS NOT NULL AND v_inserted THEN
        INSERT INTO public.hotel_activity_logs (
          hotel_id, room_id, stay_id, event_type, severity, summary, payload
        ) VALUES (
          v_stay.hotel_id, v_stay.room_id, v_stay.stay_id,
          'unresolved_overstay', 'crimson',
          'Room ' || v_stay.room_label || ' unresolved overstay escalated to Owner',
          jsonb_build_object('planned_checkout_date', v_stay.planned_checkout_date)
        );

        PERFORM public._enqueue_owner_alert_fanout(
          v_stay.hotel_id,
          v_new_alert_id,
          jsonb_build_object('alert_type', 'unresolved_overstay', 'severity', 'crimson', 'room_label', v_stay.room_label)
        );

        v_overstay_alerts := v_overstay_alerts + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'escalated_grace', v_escalated_grace,
    'resolved_grace', v_resolved_grace,
    'overstay_nudges', v_overstay_nudges,
    'overstay_alerts', v_overstay_alerts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.escalate_expired_grace_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_expired_grace_alerts() TO service_role;
