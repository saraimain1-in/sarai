-- 0017: Step 6A — Room Lifecycle RPCs, Do-Not-Book Enforcement, Pending Order Room Badges & Realtime Alert Reliability

-- =========================================================================
-- 1. REALTIME RELIABILITY HARDENING
-- =========================================================================

-- Ensure Supabase Realtime emits full row values (including hotel_id) on UPDATEs
-- so alerts (pending_grace -> open) and orders are never dropped by hotel_id filters.
ALTER TABLE public.alerts REPLICA IDENTITY FULL;
ALTER TABLE public.orders REPLICA IDENTITY FULL;

-- Add bookings to supabase_realtime (strictly safe operational table; never order_contacts / platform_guests)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'bookings'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.bookings';
  END IF;
END;
$$;

-- =========================================================================
-- 2. OWNER ROOM LIFECYCLE RPCs (NO HARD DELETE; IMMUTABLE QR SHORTLINKS)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.add_hotel_room(
  p_hotel_id UUID,
  p_label TEXT,
  p_tier TEXT DEFAULT 'standard',
  p_floor_rate_off_season NUMERIC DEFAULT 0,
  p_floor_rate_peak_season NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_label TEXT := pg_catalog.btrim(COALESCE(p_label, ''));
  v_tier TEXT := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_tier, '')), ''), 'standard');
  v_off NUMERIC(10, 2) := COALESCE(p_floor_rate_off_season, 0);
  v_peak NUMERIC(10, 2) := COALESCE(p_floor_rate_peak_season, 0);
  v_next_order INTEGER;
  v_room_id UUID;
  v_short_code TEXT;
  v_qr_token UUID;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF v_label = '' THEN
    RAISE EXCEPTION 'ROOM_LABEL_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_label) > 20 THEN
    RAISE EXCEPTION 'ROOM_LABEL_TOO_LONG' USING ERRCODE = '22023';
  END IF;

  IF v_off < 0 OR v_peak < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_FLOOR_RATE_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.rooms r
    WHERE r.hotel_id = p_hotel_id
      AND pg_catalog.lower(r.label) = pg_catalog.lower(v_label)
      AND r.is_active = true
  ) THEN
    RAISE EXCEPTION 'ROOM_LABEL_EXISTS' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(MAX(r.grid_order) + 1, 0)
  INTO v_next_order
  FROM public.rooms r
  WHERE r.hotel_id = p_hotel_id
    AND r.is_active = true;

  INSERT INTO public.rooms (
    hotel_id, label, tier, grid_order, status,
    floor_rate_off_season, floor_rate_peak_season, is_active
  ) VALUES (
    p_hotel_id, v_label, v_tier, v_next_order, 'vacant',
    v_off, v_peak, true
  )
  RETURNING id INTO v_room_id;

  v_short_code := pg_catalog.encode(extensions.gen_random_bytes(5), 'hex');
  INSERT INTO public.qr_shortlinks (short_code, hotel_id, room_id)
  VALUES (v_short_code, p_hotel_id, v_room_id)
  RETURNING qr_token INTO v_qr_token;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room_id, auth.uid(), 'owner', 'room_added', 'info',
    'Added Room ' || v_label || ' (' || v_tier || ')',
    jsonb_build_object(
      'label', v_label,
      'tier', v_tier,
      'floor_rate_off_season', v_off::float8,
      'floor_rate_peak_season', v_peak::float8,
      'short_code', v_short_code
    )
  );

  RETURN jsonb_build_object(
    'id', v_room_id,
    'label', v_label,
    'tier', v_tier,
    'grid_order', v_next_order,
    'status', 'vacant',
    'floor_rate_off_season', v_off::float8,
    'floor_rate_peak_season', v_peak::float8,
    'short_code', v_short_code,
    'qr_token', v_qr_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.add_hotel_room(UUID, TEXT, TEXT, NUMERIC, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_hotel_room(UUID, TEXT, TEXT, NUMERIC, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.archive_hotel_room(
  p_hotel_id UUID,
  p_room_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
  v_old_label TEXT;
  v_archived_label TEXT;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id
    AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_room.is_active THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stays s
    WHERE s.room_id = p_room_id
      AND s.status = 'active'
  ) THEN
    RAISE EXCEPTION 'ROOM_HAS_ACTIVE_STAY' USING ERRCODE = 'P0001';
  END IF;

  v_old_label := v_room.label;
  -- Suffix archived label so owner can re-add the same room number later without UNIQUE conflict
  v_archived_label := v_old_label || ' [archived-' || pg_catalog.left(p_room_id::text, 4) || ']';

  UPDATE public.rooms
  SET is_active = false,
      status = 'maintenance',
      label = v_archived_label,
      qr_session_version = qr_session_version + 1,
      updated_at = now()
  WHERE id = p_room_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, p_room_id, auth.uid(), 'owner', 'room_archived', 'amber',
    'Archived Room ' || v_old_label,
    jsonb_build_object(
      'old_label', v_old_label,
      'reason', NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'archived', true,
    'room_id', p_room_id,
    'old_label', v_old_label
  );
END;
$$;

REVOKE ALL ON FUNCTION public.archive_hotel_room(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_hotel_room(UUID, UUID, TEXT) TO authenticated;

-- =========================================================================
-- 3. BLOCK CHECK-IN & ROOM-ASSIGNED BOOKING ON DO NOT BOOK (MAINTENANCE)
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

  IF NOT FOUND OR NOT v_room.is_active THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_room.status = 'maintenance' THEN
    RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = p_room_id AND s.status = 'active') THEN
    RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
  END IF;

  v_today_local := (now() AT TIME ZONE v_hotel.timezone)::date;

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

  UPDATE public.rooms
  SET status = 'occupied', updated_at = now()
  WHERE id = p_room_id;

  IF p_booking_id IS NOT NULL THEN
    UPDATE public.bookings
    SET status = 'checked_in'
    WHERE id = p_booking_id AND hotel_id = p_hotel_id;
  END IF;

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

  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = p_room_id
    AND nudge_type = 'vacant_qr_checkin'
    AND is_resolved = false;

  IF v_resolved_grace > 0 THEN
    UPDATE public.stays SET had_qr_activity = true WHERE id = v_stay_id;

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
  v_room public.rooms%ROWTYPE;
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

  IF p_room_id IS NOT NULL THEN
    SELECT * INTO v_room
    FROM public.rooms r
    WHERE r.id = p_room_id AND r.hotel_id = p_hotel_id;

    IF NOT FOUND OR NOT v_room.is_active THEN
      RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_room.status = 'maintenance' THEN
      RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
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

-- =========================================================================
-- 4. ENRICH get_role_home_payload WITH PER-ROOM PENDING ORDER BADGES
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
          'pending_orders_count', COALESCE(o_pending.cnt, 0),
          'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at)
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
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::integer AS cnt,
        MIN(o.created_at) AS oldest_at
      FROM public.orders o
      WHERE o.hotel_id = p_hotel_id
        AND o.room_id = r.id
        AND o.status IN ('new', 'preparing', 'ready')
    ) o_pending ON true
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
        ),
        'pending_orders_count', COALESCE(o_pending.cnt, 0),
        'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at)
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
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*)::integer AS cnt,
      MIN(o.created_at) AS oldest_at
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.room_id = r.id
      AND o.status IN ('new', 'preparing', 'ready')
  ) o_pending ON true
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'room_id', a.room_id,
        'room_label', r_alert.label,
        'trigger_phone_e164', a.trigger_phone_e164,
        'order_id', a.order_id,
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
  LEFT JOIN public.rooms r_alert ON r_alert.id = a.room_id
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
    'placement', sc.placement,
    'provider_mode', sc.provider_mode,
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  INTO v_sponsor
  FROM public.sponsor_campaigns sc
  WHERE sc.is_active = true
    AND sc.provider_mode <> 'off'
    AND sc.placement IN ('below_rooms', 'below_queue')
    AND (sc.corridor_zone = v_hotel.corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at >= now())
  ORDER BY
    CASE WHEN sc.corridor_zone = v_hotel.corridor_zone THEN 0 ELSE 1 END,
    sc.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'role', 'owner',
    'hotel_id', p_hotel_id,
    'reception_phone', v_hotel.reception_phone,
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
