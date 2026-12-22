-- 0009: Step 2 Front Desk, Kitchen KDS, Room Operational Detail, Atomic Pairing Peek & In-Flight Order Shift Tracking

-- =========================================================================
-- 1. ADDITIVE COLUMN: orders.moved_from_room_label
-- =========================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS moved_from_room_label TEXT;

-- =========================================================================
-- 2. ATOMIC PAIRING HELPERS (Refinement 1: single-use under concurrency)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.peek_pairing_code_membership(
  p_pairing_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res JSONB;
BEGIN
  SELECT jsonb_build_object(
    'membership_id', hm.id,
    'user_id', hm.user_id,
    'hotel_id', hm.hotel_id,
    'hotel_name', h.name,
    'role', hm.role,
    'status', hm.status,
    'display_name', COALESCE(NULLIF(hm.display_name, ''), CASE hm.role WHEN 'kitchen' THEN 'Kitchen' ELSE 'Front Desk' END)
  )
  INTO v_res
  FROM public.device_pairing_codes pc
  JOIN public.hotel_memberships hm ON hm.id = pc.membership_id
  JOIN public.hotels h ON h.id = hm.hotel_id
  WHERE pc.consumed_at IS NULL
    AND pc.expires_at > now()
    AND extensions.crypt(p_pairing_code, pc.code_hash) = pc.code_hash
  ORDER BY pc.created_at DESC
  LIMIT 1;

  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.peek_pairing_code_membership(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.peek_pairing_code_membership(TEXT) TO service_role;

-- Harden claim_device_pairing_code for strict single-use under concurrent claims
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
  v_hotel_name TEXT;
BEGIN
  IF p_new_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'INVALID_PIN_FORMAT' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.btrim(COALESCE(p_device_id, '')) = '' THEN
    RAISE EXCEPTION 'DEVICE_ID_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT pc.* INTO v_pc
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

  -- Strictly atomic single-use consume guard
  UPDATE public.device_pairing_codes
  SET consumed_at = now()
  WHERE id = v_pc.id
    AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_PAIRING_CODE' USING ERRCODE = 'P0001';
  END IF;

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

  SELECT h.name INTO v_hotel_name FROM public.hotels h WHERE h.id = v_membership.hotel_id;

  RETURN jsonb_build_object(
    'membership_id', v_membership.id,
    'hotel_id', v_membership.hotel_id,
    'hotel_name', COALESCE(v_hotel_name, ''),
    'user_id', v_membership.user_id,
    'role', v_membership.role,
    'display_name', COALESCE(NULLIF(v_membership.display_name, ''), CASE v_membership.role WHEN 'kitchen' THEN 'Kitchen' ELSE 'Front Desk' END),
    'status', v_membership.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_device_pairing_code(TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_pairing_code(TEXT, TEXT, TEXT, UUID) TO service_role;

-- =========================================================================
-- 3. UPDATE shift_room (reverts from_room to vacant + moves in-flight orders)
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
  v_moved_orders_count INTEGER := 0;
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

  -- Move in-flight orders to the new room and badge them "Moved: X -> Y"
  UPDATE public.orders
  SET room_id = p_to_room_id,
      moved_from_room_label = v_from_room.label,
      updated_at = now()
  WHERE hotel_id = p_hotel_id
    AND stay_id = v_stay.id
    AND status IN ('new', 'preparing', 'ready');
  GET DIAGNOSTICS v_moved_orders_count = ROW_COUNT;

  -- Revert previous room to vacant and increment qr_session_version on BOTH rooms
  UPDATE public.rooms
  SET status = 'vacant',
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
      'reason', p_reason,
      'moved_orders_count', v_moved_orders_count
    ),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'from_room_id', v_from_room.id,
    'from_room_label', v_from_room.label,
    'from_room_qr_version', v_from_room.qr_session_version + 1,
    'to_room_id', v_to_room.id,
    'to_room_label', v_to_room.label,
    'to_room_qr_version', v_to_room.qr_session_version + 1,
    'moved_orders_count', v_moved_orders_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.shift_room(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shift_room(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, UUID) TO authenticated;

-- =========================================================================
-- 4. ORDER STATUS, ROOM STATUS & DESK NUDGE RPCs
-- =========================================================================

CREATE OR REPLACE FUNCTION public.update_order_status(
  p_hotel_id UUID,
  p_order_id UUID,
  p_new_status public.order_status
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_order public.orders%ROWTYPE;
  v_now TIMESTAMPTZ := now();
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'kitchen' AND v_order.department <> 'kitchen' THEN
    RAISE EXCEPTION 'KITCHEN_DEPARTMENT_ONLY' USING ERRCODE = '42501';
  END IF;

  UPDATE public.orders
  SET status = p_new_status,
      updated_at = v_now
  WHERE id = v_order.id;

  IF p_new_status IN ('delivered', 'cancelled') THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, v_order.room_id, v_order.stay_id, auth.uid(), v_role,
      CASE WHEN p_new_status = 'delivered' THEN 'order_delivered' ELSE 'order_cancelled' END,
      'info',
      'Order marked ' || p_new_status::text,
      jsonb_build_object(
        'order_id', v_order.id,
        'department', v_order.department,
        'previous_status', v_order.status,
        'new_status', p_new_status
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'status', p_new_status,
    'department', v_order.department,
    'updated_at', public._fmt_utc_iso(v_now)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_status(UUID, UUID, public.order_status) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_order_status(UUID, UUID, public.order_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_room_status(
  p_hotel_id UUID,
  p_room_id UUID,
  p_status public.room_status
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  IF p_status = 'occupied' THEN
    RAISE EXCEPTION 'USE_CREATE_CHECKIN_RPC' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id
    AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stays s
    WHERE s.room_id = p_room_id AND s.status = 'active'
  ) THEN
    RAISE EXCEPTION 'ROOM_HAS_ACTIVE_STAY' USING ERRCODE = '23505';
  END IF;

  UPDATE public.rooms
  SET status = p_status,
      updated_at = now()
  WHERE id = v_room.id;

  RETURN jsonb_build_object(
    'room_id', v_room.id,
    'status', p_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_room_status(UUID, UUID, public.room_status) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_room_status(UUID, UUID, public.room_status) TO authenticated;

CREATE OR REPLACE FUNCTION public.acknowledge_desk_nudge(
  p_hotel_id UUID,
  p_nudge_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  UPDATE public.desk_nudges
  SET is_resolved = true,
      resolved_at = now()
  WHERE id = p_nudge_id
    AND hotel_id = p_hotel_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DESK_NUDGE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'nudge_id', p_nudge_id,
    'is_resolved', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_desk_nudge(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_desk_nudge(UUID, UUID) TO authenticated;

-- =========================================================================
-- 5. SHARED ROOM OPERATIONAL DETAIL (Owner + Front Desk ONLY; Kitchen 42501)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_room_operational_detail(
  p_hotel_id UUID,
  p_room_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_today DATE;
  v_active_stay_json JSONB := NULL;
  v_room_orders JSONB := '[]'::jsonb;
  v_upcoming_bookings JSONB := '[]'::jsonb;
BEGIN
  -- Refinement 3: Strictly Owner + Front Desk. Kitchen gets 42501.
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE id = p_room_id AND hotel_id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = p_room_id
    AND s.hotel_id = p_hotel_id
    AND s.status = 'active'
  LIMIT 1;

  IF FOUND THEN
    v_active_stay_json := jsonb_build_object(
      'id', v_stay.id,
      'guest_name', v_stay.guest_name,
      'guest_phone_e164', v_stay.guest_phone_e164,
      'guest_count', v_stay.guest_count,
      'nightly_tariff', v_stay.nightly_tariff::float8,
      'advance_paid', v_stay.advance_paid::float8,
      'advance_payment_mode', v_stay.advance_payment_mode,
      'source', v_stay.source,
      'checked_in_at', public._fmt_utc_iso(v_stay.checked_in_at),
      'planned_checkout_date', v_stay.planned_checkout_date,
      'is_backfilled', v_stay.is_backfilled
    );

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'department', o.department,
          'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind,
          'status', o.status,
          'total_amount', o.total_amount::float8,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'scheduled_slot', o.scheduled_slot,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
                'notes', NULLIF(elem->>'notes', '')
              )
            )
            FROM jsonb_array_elements(o.items) elem
          ), '[]'::jsonb),
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_room_orders
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.stay_id = v_stay.id;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'department', o.department,
          'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind,
          'status', o.status,
          'total_amount', o.total_amount::float8,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'scheduled_slot', o.scheduled_slot,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
                'notes', NULLIF(elem->>'notes', '')
              )
            )
            FROM jsonb_array_elements(o.items) elem
          ), '[]'::jsonb),
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_room_orders
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.room_id = p_room_id
      AND o.stay_id IS NULL
      AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = v_today;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'room_id', b.room_id,
        'guest_name', b.guest_name,
        'guest_phone_e164', b.guest_phone_e164,
        'check_in_date', b.check_in_date,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'planned_checkout_date', b.planned_checkout_date,
        'quoted_tariff', b.quoted_tariff::float8,
        'advance_paid', b.advance_paid::float8,
        'advance_payment_mode', b.advance_payment_mode,
        'status', b.status
      ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_upcoming_bookings
  FROM public.bookings b
  WHERE b.hotel_id = p_hotel_id
    AND b.status = 'confirmed'
    AND b.check_in_date >= v_today
    AND (b.room_id = p_room_id OR b.room_id IS NULL);

  -- NEVER includes alerts, hotel_activity_logs, or hotel-wide revenue totals
  RETURN jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'label', v_room.label,
      'tier', v_room.tier,
      'status', v_room.status,
      'grid_order', v_room.grid_order,
      'floor_rate_off_season', v_room.floor_rate_off_season::float8,
      'floor_rate_peak_season', v_room.floor_rate_peak_season::float8
    ),
    'active_season', v_hotel.active_season,
    'hotel_meta', jsonb_build_object(
      'name', v_hotel.name,
      'wifi_ssid', v_hotel.wifi_ssid,
      'upi_vpa', v_hotel.upi_vpa,
      'reception_phone', v_hotel.reception_phone
    ),
    'active_stay', v_active_stay_json,
    'room_orders', v_room_orders,
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;

-- =========================================================================
-- 6. ENRICH get_role_home_payload (strictly zero secret leakage)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_role_home_payload(
  p_hotel_id UUID,
  p_requested_role public.staff_role DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_today DATE;
  v_tomorrow DATE;
  v_total_rooms INTEGER;
  v_occ INTEGER;
  v_active_kit INTEGER;
  v_active_rm INTEGER;
  v_logged_rev NUMERIC(12, 2);
  v_menu_count INTEGER;
  v_staff_count INTEGER;
  v_rooms JSONB;
  v_owner_rooms JSONB;
  v_alerts JSONB;
  v_upcoming JSONB;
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
  v_k_late INTEGER;
  v_k_oos INTEGER;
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
    -- Kitchen: ZERO phones, ZERO guest names, ZERO tariffs, ZERO room matrix, ZERO alerts, ZERO revenue, ZERO ads
    SELECT
      COUNT(*) FILTER (WHERE o.status = 'new')::integer,
      COUNT(*) FILTER (WHERE o.status = 'preparing')::integer,
      COUNT(*) FILTER (WHERE o.status = 'delivered' AND (o.updated_at AT TIME ZONE v_hotel.timezone)::date = v_today)::integer,
      COUNT(*) FILTER (
        WHERE o.delivery_mode = 'live'
          AND o.status IN ('new', 'preparing')
          AND (now() - o.created_at) > interval '20 minutes'
      )::integer
    INTO v_k_new, v_k_prep, v_k_done, v_k_late
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen';

    SELECT COUNT(*) FILTER (WHERE mi.is_available = false)::integer
    INTO v_k_oos
    FROM public.menu_items mi
    WHERE mi.hotel_id = p_hotel_id
      AND mi.department = 'kitchen';

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'room_label', r.label,
          'department', 'kitchen',
          'delivery_mode', o.delivery_mode,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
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
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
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
          'category', COALESCE(mc.name, 'General'),
          'dietary', mi.dietary,
          'is_available', mi.is_available
        ) ORDER BY mi.sort_order, mi.name
      ),
      '[]'::jsonb
    )
    INTO v_stock
    FROM public.menu_items mi
    LEFT JOIN public.menu_categories mc ON mc.id = mi.category_id
    WHERE mi.hotel_id = p_hotel_id
      AND mi.department = 'kitchen';

    RETURN jsonb_build_object(
      'role', 'kitchen',
      'hotel_id', p_hotel_id,
      'snapshot', jsonb_build_object(
        'new_orders', v_k_new,
        'preparing_orders', v_k_prep,
        'done_today', v_k_done,
        'late_orders_over_20m', v_k_late,
        'out_of_stock_count', v_k_oos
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

  IF v_role = 'front_desk' THEN
    -- Front Desk: ZERO revenue totals, ZERO alerts, ZERO activity logs, ZERO sponsor card
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'label', r.label,
          'tier', r.tier,
          'status', r.status,
          'grid_order', r.grid_order,
          'active_stay_id', s_active.id,
          'active_guest_name', s_active.guest_name
        ) ORDER BY r.grid_order, r.label
      ),
      '[]'::jsonb
    )
    INTO v_rooms
    FROM public.rooms r
    LEFT JOIN LATERAL (
      SELECT s.id, s.guest_name
      FROM public.stays s
      WHERE s.room_id = r.id AND s.status = 'active'
      LIMIT 1
    ) s_active ON true
    WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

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
          'guest_phone_e164', b.guest_phone_e164,
          'check_in_date', b.check_in_date,
          'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
          'planned_checkout_date', b.planned_checkout_date,
          'quoted_tariff', b.quoted_tariff::float8,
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
          'request_kind', o.request_kind,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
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
      'active_season', v_hotel.active_season,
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

  SELECT COUNT(*)::integer INTO v_menu_count
  FROM public.menu_items mi WHERE mi.hotel_id = p_hotel_id;

  SELECT COUNT(*)::integer INTO v_staff_count
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id
    AND hm.role IN ('front_desk', 'kitchen')
    AND hm.status <> 'revoked';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'label', r.label,
        'tier', r.tier,
        'status', r.status,
        'grid_order', r.grid_order,
        'active_stay_id', s_active.id,
        'active_guest_name', s_active.guest_name,
        'has_open_alert', EXISTS (
          SELECT 1 FROM public.alerts a
          WHERE a.hotel_id = p_hotel_id
            AND a.room_id = r.id
            AND a.status IN ('open', 'pending_grace')
        )
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_owner_rooms
  FROM public.rooms r
  LEFT JOIN LATERAL (
    SELECT s.id, s.guest_name
    FROM public.stays s
    WHERE s.room_id = r.id AND s.status = 'active'
    LIMIT 1
  ) s_active ON true
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'room_id', b.room_id,
        'guest_name', b.guest_name,
        'guest_phone_e164', b.guest_phone_e164,
        'check_in_date', b.check_in_date,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'planned_checkout_date', b.planned_checkout_date,
        'quoted_tariff', b.quoted_tariff::float8,
        'advance_paid', b.advance_paid::float8,
        'status', b.status
      ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_upcoming
  FROM (
    SELECT * FROM public.bookings
    WHERE hotel_id = p_hotel_id
      AND status = 'confirmed'
      AND check_in_date >= v_today
    ORDER BY check_in_date ASC, expected_arrival_time ASC NULLS LAST
    LIMIT 5
  ) b;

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
    'accepting_live_orders', v_hotel.accepting_live_orders,
    'active_season', v_hotel.active_season,
    'snapshot', jsonb_build_object(
      'logged_revenue_today', v_logged_rev::float8,
      'occupied_rooms', v_occ,
      'total_rooms', v_total_rooms,
      'active_kitchen_orders', v_active_kit,
      'active_room_service_orders', v_active_rm
    ),
    'setup_counts', jsonb_build_object(
      'menu_items_count', v_menu_count,
      'non_owner_staff_count', v_staff_count
    ),
    'alerts', v_alerts,
    'upcoming_bookings', v_upcoming,
    'rooms', v_owner_rooms,
    'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;
