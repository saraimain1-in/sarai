-- 0033: Date-overlap guard on create_booking (allows same-day checkout -> check-in turnover)
-- Strictly additive/replace of RPC logic with identical 13-arg signature. Zero table changes.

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
  v_tz TEXT;
  v_conflict_start DATE;
  v_conflict_end DATE;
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

  IF p_check_in_date IS NULL OR p_planned_checkout_date IS NULL OR p_planned_checkout_date <= p_check_in_date THEN
    RAISE EXCEPTION 'INVALID_BOOKING_DATES' USING ERRCODE = '22023';
  END IF;

  IF p_room_id IS NOT NULL THEN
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

    SELECT COALESCE(NULLIF(h.timezone, ''), 'Asia/Kolkata')
      INTO v_tz
    FROM public.hotels h
    WHERE h.id = p_hotel_id;

    -- Prevent overlap with active stay (half-open [check_in, checkout); same-day turnover allowed)
    SELECT s.planned_checkout_date
      INTO v_conflict_end
    FROM public.stays s
    WHERE s.hotel_id = p_hotel_id
      AND s.room_id = p_room_id
      AND s.status = 'active'
      AND p_check_in_date < s.planned_checkout_date
      AND p_planned_checkout_date > (s.checked_in_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'ROOM_DATES_CONFLICT_STAY: Room % is occupied until %', v_room.label, v_conflict_end
        USING ERRCODE = '23P01';
    END IF;

    -- Prevent overlap with existing confirmed booking (same-day turnover allowed)
    SELECT b.check_in_date, b.planned_checkout_date
      INTO v_conflict_start, v_conflict_end
    FROM public.bookings b
    WHERE b.hotel_id = p_hotel_id
      AND b.room_id = p_room_id
      AND b.status = 'confirmed'
      AND p_check_in_date < b.planned_checkout_date
      AND p_planned_checkout_date > b.check_in_date
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'ROOM_DATES_CONFLICT_BOOKING: Room % is already booked % to %', v_room.label, v_conflict_start, v_conflict_end
        USING ERRCODE = '23P01';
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
