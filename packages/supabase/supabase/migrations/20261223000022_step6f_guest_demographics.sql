-- 0022: Step 6F — Guest Demographics (men_count, women_count, boys_count, girls_count)
-- Preserves exact 15-arg create_checkin, 7-arg approve_self_checkin_request,
-- 2-arg get_room_operational_detail, and 5-arg get_owner_checkin_records signatures.
-- Drops 19-arg submit_self_checkin_request before creating 23-arg version with defaults.

-- =========================================================================
-- 1. ADD DEMOGRAPHIC COLUMNS ON public.stays & public.self_checkin_requests
-- =========================================================================

ALTER TABLE public.stays
  ADD COLUMN IF NOT EXISTS men_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS women_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS boys_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS girls_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.self_checkin_requests
  ADD COLUMN IF NOT EXISTS men_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS women_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS boys_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS girls_count INTEGER NOT NULL DEFAULT 0;

DO $$
DECLARE
  v_tbl TEXT;
  v_col TEXT;
  v_con TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['stays', 'self_checkin_requests']
  LOOP
    FOREACH v_col IN ARRAY ARRAY['men_count', 'women_count', 'boys_count', 'girls_count']
    LOOP
      v_con := 'chk_' || v_tbl || '_' || v_col;
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = ('public.' || v_tbl)::regclass
          AND conname = v_con
      ) THEN
        EXECUTE pg_catalog.format(
          'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I BETWEEN 0 AND 20)',
          v_tbl, v_con, v_col
        );
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

-- =========================================================================
-- 2. UPDATE submit_self_checkin_request (DROP 19-arg, CREATE 23-arg)
-- =========================================================================

DROP FUNCTION IF EXISTS public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN
);

CREATE OR REPLACE FUNCTION public.submit_self_checkin_request(
  p_checkin_short_code TEXT,
  p_room_id UUID,
  p_checkin_mode TEXT,
  p_guest_name TEXT,
  p_father_name TEXT,
  p_nationality TEXT,
  p_guest_address TEXT,
  p_guest_phone_e164 TEXT,
  p_checkin_datetime TIMESTAMPTZ,
  p_checkout_datetime TIMESTAMPTZ,
  p_coming_from TEXT,
  p_going_to TEXT,
  p_id_type TEXT,
  p_id_front_path TEXT,
  p_signature_path TEXT,
  p_booking_id UUID DEFAULT NULL,
  p_id_back_path TEXT DEFAULT NULL,
  p_vehicle_number TEXT DEFAULT NULL,
  p_no_vehicle BOOLEAN DEFAULT false,
  p_men_count INTEGER DEFAULT 1,
  p_women_count INTEGER DEFAULT 0,
  p_boys_count INTEGER DEFAULT 0,
  p_girls_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code TEXT := pg_catalog.btrim(COALESCE(p_checkin_short_code, ''));
  v_mode TEXT := pg_catalog.btrim(COALESCE(p_checkin_mode, ''));
  v_name TEXT := pg_catalog.btrim(COALESCE(p_guest_name, ''));
  v_father TEXT := pg_catalog.btrim(COALESCE(p_father_name, ''));
  v_nat TEXT := pg_catalog.btrim(COALESCE(p_nationality, ''));
  v_addr TEXT := pg_catalog.btrim(COALESCE(p_guest_address, ''));
  v_phone TEXT := pg_catalog.btrim(COALESCE(p_guest_phone_e164, ''));
  v_from TEXT := pg_catalog.btrim(COALESCE(p_coming_from, ''));
  v_to TEXT := pg_catalog.btrim(COALESCE(p_going_to, ''));
  v_id_type TEXT := pg_catalog.btrim(COALESCE(p_id_type, ''));
  v_front TEXT := pg_catalog.btrim(COALESCE(p_id_front_path, ''));
  v_back TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_id_back_path, '')), '');
  v_sig TEXT := pg_catalog.btrim(COALESCE(p_signature_path, ''));
  v_veh TEXT := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_vehicle_number, ''))), '');
  v_no_veh BOOLEAN := COALESCE(p_no_vehicle, false);
  v_men INTEGER := COALESCE(p_men_count, 0);
  v_women INTEGER := COALESCE(p_women_count, 0);
  v_boys INTEGER := COALESCE(p_boys_count, 0);
  v_girls INTEGER := COALESCE(p_girls_count, 0);
  v_demo_total INTEGER;
  v_prefix TEXT;
  v_hotel public.hotels%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_req_id UUID;
BEGIN
  SELECT * INTO v_hotel
  FROM public.hotels h
  WHERE h.checkin_short_code = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_mode NOT IN ('walk_in', 'booking') THEN
    RAISE EXCEPTION 'INVALID_CHECKIN_MODE' USING ERRCODE = '22023';
  END IF;

  IF v_phone !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  IF v_name = '' OR v_father = '' OR v_nat = '' OR v_addr = '' OR v_from = '' OR v_to = '' THEN
    RAISE EXCEPTION 'MISSING_REQUIRED_REGISTER_FIELDS' USING ERRCODE = '22023';
  END IF;

  v_demo_total := v_men + v_women + v_boys + v_girls;
  IF v_men < 0 OR v_men > 20
     OR v_women < 0 OR v_women > 20
     OR v_boys < 0 OR v_boys > 20
     OR v_girls < 0 OR v_girls > 20
     OR v_demo_total < 1 OR v_demo_total > 20
  THEN
    RAISE EXCEPTION 'INVALID_GUEST_COUNT' USING ERRCODE = '22023';
  END IF;

  IF p_checkin_datetime IS NULL OR p_checkout_datetime IS NULL OR p_checkout_datetime <= p_checkin_datetime THEN
    RAISE EXCEPTION 'INVALID_CHECKIN_DATES' USING ERRCODE = '22023';
  END IF;

  IF v_id_type NOT IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id') THEN
    RAISE EXCEPTION 'INVALID_ID_TYPE' USING ERRCODE = '22023';
  END IF;

  IF v_id_type <> 'passport' AND v_back IS NULL THEN
    RAISE EXCEPTION 'ID_BACK_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF NOT v_no_veh AND v_veh IS NULL THEN
    RAISE EXCEPTION 'VEHICLE_NUMBER_REQUIRED' USING ERRCODE = '22023';
  END IF;

  v_prefix := 'pending/' || v_hotel.checkin_short_code || '/';
  IF v_front = '' OR v_sig = ''
    OR pg_catalog.left(v_front, pg_catalog.length(v_prefix)) <> v_prefix
    OR pg_catalog.left(v_sig, pg_catalog.length(v_prefix)) <> v_prefix
    OR (v_back IS NOT NULL AND pg_catalog.left(v_back, pg_catalog.length(v_prefix)) <> v_prefix)
    OR pg_catalog.strpos(v_front, '..') > 0
    OR pg_catalog.strpos(v_sig, '..') > 0
    OR (v_back IS NOT NULL AND pg_catalog.strpos(v_back, '..') > 0)
  THEN
    RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id
    AND r.hotel_id = v_hotel.id
  FOR SHARE;

  IF NOT FOUND OR NOT v_room.is_active OR v_room.status NOT IN ('vacant', 'cleaning') THEN
    RAISE EXCEPTION 'ROOM_NOT_AVAILABLE' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stays s
    WHERE s.room_id = v_room.id AND s.status = 'active'
  ) THEN
    RAISE EXCEPTION 'ROOM_NOT_AVAILABLE' USING ERRCODE = 'P0001';
  END IF;

  IF v_mode = 'booking' AND p_booking_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = p_booking_id
        AND b.hotel_id = v_hotel.id
        AND b.status = 'confirmed'
    ) THEN
      RAISE EXCEPTION 'BOOKING_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  INSERT INTO public.self_checkin_requests (
    hotel_id, room_id, booking_id, checkin_mode, status,
    guest_name, father_name, nationality, guest_address, guest_phone_e164,
    men_count, women_count, boys_count, girls_count,
    checkin_datetime, checkout_datetime, coming_from, going_to,
    id_type, id_front_path, id_back_path,
    vehicle_number, no_vehicle, signature_path
  ) VALUES (
    v_hotel.id, v_room.id,
    CASE WHEN v_mode = 'booking' THEN p_booking_id ELSE NULL END,
    v_mode, 'pending',
    v_name, v_father, v_nat, v_addr, v_phone,
    v_men, v_women, v_boys, v_girls,
    p_checkin_datetime, p_checkout_datetime, v_from, v_to,
    v_id_type, v_front, v_back,
    CASE WHEN v_no_veh THEN NULL ELSE v_veh END,
    v_no_veh, v_sig
  )
  RETURNING id INTO v_req_id;

  INSERT INTO public.desk_nudges (
    hotel_id, room_id, nudge_type, message
  ) VALUES (
    v_hotel.id, v_room.id, 'self_checkin_approval',
    'Room ' || v_room.label || ' self check-in awaiting approval (' || v_name || ')'
  );

  RETURN jsonb_build_object(
    'request_id', v_req_id,
    'status', 'pending',
    'room_label', v_room.label
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER
) TO anon, authenticated;

-- =========================================================================
-- 3. UPDATE approve_self_checkin_request (7-arg signature preserved)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.approve_self_checkin_request(
  p_hotel_id UUID,
  p_request_id UUID,
  p_nightly_tariff NUMERIC,
  p_advance_paid NUMERIC DEFAULT 0,
  p_advance_payment_mode public.payment_mode DEFAULT 'unpaid',
  p_guest_count INTEGER DEFAULT 2,
  p_return_code TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_req public.self_checkin_requests%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_return_code public.return_codes%ROWTYPE;
  v_return_code_id UUID := NULL;
  v_stay_id UUID;
  v_today_local DATE;
  v_checkout_date DATE;
  v_floor_rate NUMERIC(10, 2);
  v_linked_orders INTEGER := 0;
  v_resolved_grace INTEGER := 0;
  v_alert_id UUID;
  v_short_code TEXT;
  v_source public.stay_source;
  v_demo_total INTEGER := 0;
  v_final_guest_count INTEGER;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_nightly_tariff < 0 OR p_advance_paid < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_req
  FROM public.self_checkin_requests scr
  WHERE scr.id = p_request_id
    AND scr.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SELF_CHECKIN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'SELF_CHECKIN_ALREADY_PROCESSED' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = v_req.room_id AND r.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_room.is_active THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_room.status = 'maintenance' THEN
    RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_room.id AND s.status = 'active') THEN
    RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
  END IF;

  v_today_local := (now() AT TIME ZONE v_hotel.timezone)::date;
  v_checkout_date := GREATEST(v_today_local, (v_req.checkout_datetime AT TIME ZONE v_hotel.timezone)::date);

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

  v_source := CASE WHEN v_req.checkin_mode = 'booking' THEN 'booking'::public.stay_source ELSE 'walk_in'::public.stay_source END;
  v_demo_total := COALESCE(v_req.men_count, 0) + COALESCE(v_req.women_count, 0) + COALESCE(v_req.boys_count, 0) + COALESCE(v_req.girls_count, 0);
  v_final_guest_count := GREATEST(1, LEAST(20, CASE WHEN v_demo_total > 0 THEN v_demo_total ELSE COALESCE(p_guest_count, 2) END));

  INSERT INTO public.stays (
    hotel_id, room_id, booking_id, guest_name, guest_phone_e164,
    guest_count, men_count, women_count, boys_count, girls_count,
    source, nightly_tariff, advance_paid, advance_payment_mode,
    return_code_id, status, checked_in_at, planned_checkout_date,
    checked_in_by, client_recorded_at, server_received_at, is_backfilled,
    father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
    coming_from, going_to, id_type, id_front_path, id_back_path,
    vehicle_number, signature_path, had_qr_activity
  ) VALUES (
    p_hotel_id, v_room.id, v_req.booking_id, v_req.guest_name, v_req.guest_phone_e164,
    v_final_guest_count, COALESCE(v_req.men_count, 0), COALESCE(v_req.women_count, 0),
    COALESCE(v_req.boys_count, 0), COALESCE(v_req.girls_count, 0),
    v_source, p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
    v_return_code_id, 'active', now(), v_checkout_date,
    auth.uid(), v_req.created_at, now(), false,
    v_req.father_name, v_req.nationality, v_req.guest_address, v_req.checkin_datetime, v_req.checkout_datetime,
    v_req.coming_from, v_req.going_to, v_req.id_type, v_req.id_front_path, v_req.id_back_path,
    v_req.vehicle_number, v_req.signature_path, true
  )
  RETURNING id INTO v_stay_id;

  UPDATE public.rooms
  SET status = 'occupied', updated_at = now()
  WHERE id = v_room.id;

  IF v_req.booking_id IS NOT NULL THEN
    UPDATE public.bookings
    SET status = 'checked_in'
    WHERE id = v_req.booking_id AND hotel_id = p_hotel_id;
  END IF;

  IF v_return_code_id IS NOT NULL THEN
    UPDATE public.return_codes
    SET redeemed_at = now(),
        redeemed_by_stay_id = v_stay_id,
        redeemed_by_user_id = auth.uid()
    WHERE id = v_return_code_id;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, v_room.id, v_stay_id, auth.uid(), v_role,
      'return_code_redeemed', 'amber',
      'Return code ' || v_return_code.code || ' redeemed on Room ' || v_room.label,
      jsonb_build_object('code', v_return_code.code, 'discount_pct', v_return_code.discount_pct)
    );
  END IF;

  UPDATE public.orders
  SET stay_id = v_stay_id
  WHERE hotel_id = p_hotel_id
    AND room_id = v_room.id
    AND stay_id IS NULL
    AND created_at >= now() - interval '60 minutes';
  GET DIAGNOSTICS v_linked_orders = ROW_COUNT;

  UPDATE public.alerts
  SET status = 'resolved_auto',
      severity = 'info',
      stay_id = v_stay_id,
      resolved_at = now(),
      updated_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = v_room.id
    AND alert_type = 'unregistered_qr_activity'
    AND status = 'pending_grace';
  GET DIAGNOSTICS v_resolved_grace = ROW_COUNT;

  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = v_room.id
    AND nudge_type IN ('vacant_qr_checkin', 'self_checkin_approval')
    AND is_resolved = false;

  v_floor_rate := CASE
    WHEN v_hotel.active_season = 'peak_season' THEN v_room.floor_rate_peak_season
    ELSE v_room.floor_rate_off_season
  END;

  IF p_nightly_tariff < v_floor_rate THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, v_room.id, v_stay_id,
      'below_floor_tariff', 'crimson', 'open',
      'Room ' || v_room.label || ' self check-in approved below ' || v_hotel.active_season::text || ' floor rate (₹' || p_nightly_tariff || ' < ₹' || v_floor_rate || ')',
      jsonb_build_object('season', v_hotel.active_season, 'tariff', p_nightly_tariff::float8, 'floor_rate', v_floor_rate::float8)
    )
    RETURNING id INTO v_alert_id;

    PERFORM public._enqueue_owner_alert_fanout(
      p_hotel_id,
      v_alert_id,
      jsonb_build_object('alert_type', 'below_floor_tariff', 'severity', 'crimson', 'room_label', v_room.label, 'tariff', p_nightly_tariff::float8, 'floor_rate', v_floor_rate::float8)
    );
  END IF;

  UPDATE public.self_checkin_requests
  SET status = 'approved',
      approved_stay_id = v_stay_id,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = v_req.id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room.id, v_stay_id, auth.uid(), v_role,
    'self_checkin_approved', 'info',
    'Approved self check-in for ' || v_req.guest_name || ' in Room ' || v_room.label,
    jsonb_build_object(
      'request_id', v_req.id,
      'checkin_mode', v_req.checkin_mode,
      'nightly_tariff', p_nightly_tariff::float8,
      'advance_paid', p_advance_paid::float8,
      'guest_count', v_final_guest_count,
      'men_count', COALESCE(v_req.men_count, 0),
      'women_count', COALESCE(v_req.women_count, 0),
      'boys_count', COALESCE(v_req.boys_count, 0),
      'girls_count', COALESCE(v_req.girls_count, 0),
      'linked_orders', v_linked_orders,
      'resolved_grace_alerts', v_resolved_grace
    )
  );

  SELECT qs.short_code INTO v_short_code
  FROM public.qr_shortlinks qs
  WHERE qs.room_id = v_room.id
    AND qs.hotel_id = p_hotel_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'stay_id', v_stay_id,
    'room_id', v_room.id,
    'room_label', v_room.label,
    'room_short_code', v_short_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_self_checkin_request(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_self_checkin_request(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, INTEGER, TEXT) TO authenticated;

-- =========================================================================
-- 4. UPDATE create_checkin (15-arg signature preserved)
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
  p_mutation_uuid UUID DEFAULT NULL,
  p_register_data JSONB DEFAULT NULL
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
  -- Optional Police/Guest Register fields
  v_father_name TEXT := NULL;
  v_nationality TEXT := NULL;
  v_guest_address TEXT := NULL;
  v_checkin_dt TIMESTAMPTZ := NULL;
  v_checkout_dt TIMESTAMPTZ := NULL;
  v_coming_from TEXT := NULL;
  v_going_to TEXT := NULL;
  v_id_type TEXT := NULL;
  v_id_front TEXT := NULL;
  v_id_back TEXT := NULL;
  v_vehicle_no TEXT := NULL;
  v_sig_path TEXT := NULL;
  v_hotel_prefix TEXT := p_hotel_id::text || '/';
  -- Demographics
  v_men INTEGER := 0;
  v_women INTEGER := 0;
  v_boys INTEGER := 0;
  v_girls INTEGER := 0;
  v_demo_total INTEGER := 0;
  v_guest_count INTEGER := GREATEST(1, LEAST(20, COALESCE(p_guest_count, 2)));
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_nightly_tariff < 0 OR p_advance_paid < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  IF p_guest_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  IF p_register_data IS NOT NULL AND jsonb_typeof(p_register_data) = 'object' THEN
    v_father_name := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'father_name', '')), '');
    v_nationality := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'nationality', '')), '');
    v_guest_address := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'guest_address', '')), '');
    v_coming_from := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'coming_from', '')), '');
    v_going_to := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'going_to', '')), '');
    v_vehicle_no := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_register_data->>'vehicle_number', ''))), '');
    v_id_type := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'id_type', '')), '');
    v_id_front := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'id_front_path', '')), '');
    v_id_back := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'id_back_path', '')), '');
    v_sig_path := NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'signature_path', '')), '');

    IF NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'checkin_datetime', '')), '') IS NOT NULL THEN
      v_checkin_dt := (p_register_data->>'checkin_datetime')::timestamptz;
    END IF;
    IF NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'checkout_datetime', '')), '') IS NOT NULL THEN
      v_checkout_dt := (p_register_data->>'checkout_datetime')::timestamptz;
    END IF;

    IF v_id_type IS NOT NULL AND v_id_type NOT IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id') THEN
      RAISE EXCEPTION 'INVALID_ID_TYPE' USING ERRCODE = '22023';
    END IF;

    IF (v_id_front IS NOT NULL AND pg_catalog.left(v_id_front, pg_catalog.length(v_hotel_prefix)) <> v_hotel_prefix)
      OR (v_id_back IS NOT NULL AND pg_catalog.left(v_id_back, pg_catalog.length(v_hotel_prefix)) <> v_hotel_prefix)
      OR (v_sig_path IS NOT NULL AND pg_catalog.left(v_sig_path, pg_catalog.length(v_hotel_prefix)) <> v_hotel_prefix)
    THEN
      RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
    END IF;

    IF p_register_data ? 'men_count'
       OR p_register_data ? 'women_count'
       OR p_register_data ? 'boys_count'
       OR p_register_data ? 'girls_count'
    THEN
      v_men := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'men_count', '')), '')::integer, 0);
      v_women := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'women_count', '')), '')::integer, 0);
      v_boys := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'boys_count', '')), '')::integer, 0);
      v_girls := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_register_data->>'girls_count', '')), '')::integer, 0);
      v_demo_total := v_men + v_women + v_boys + v_girls;

      IF v_men < 0 OR v_men > 20
         OR v_women < 0 OR v_women > 20
         OR v_boys < 0 OR v_boys > 20
         OR v_girls < 0 OR v_girls > 20
         OR v_demo_total < 1 OR v_demo_total > 20
      THEN
        RAISE EXCEPTION 'INVALID_GUEST_COUNT' USING ERRCODE = '22023';
      END IF;

      v_guest_count := v_demo_total;
    END IF;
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
    guest_count, men_count, women_count, boys_count, girls_count,
    source, nightly_tariff, advance_paid, advance_payment_mode,
    return_code_id, status, checked_in_at, planned_checkout_date,
    checked_in_by, client_recorded_at, server_received_at, is_backfilled, mutation_uuid,
    father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
    coming_from, going_to, id_type, id_front_path, id_back_path,
    vehicle_number, signature_path
  ) VALUES (
    p_hotel_id, p_room_id, p_booking_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    v_guest_count, v_men, v_women, v_boys, v_girls,
    p_source, p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
    v_return_code_id, 'active', now(), p_planned_checkout_date,
    auth.uid(), v_client_ts, now(), v_is_backfilled, p_mutation_uuid,
    v_father_name, COALESCE(v_nationality, 'Indian'), v_guest_address, v_checkin_dt, v_checkout_dt,
    v_coming_from, v_going_to, v_id_type, v_id_front, v_id_back,
    v_vehicle_no, v_sig_path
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
    jsonb_build_object('nightly_tariff', p_nightly_tariff::float8, 'advance_paid', p_advance_paid::float8, 'source', p_source, 'guest_count', v_guest_count),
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

REVOKE ALL ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB) TO authenticated;

-- =========================================================================
-- 5. UPDATE get_owner_checkin_records (5-arg signature from 0020 preserved)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_checkin_records(
  p_hotel_id UUID,
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_from_date DATE DEFAULT NULL,
  p_to_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_search TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_search, '')), '');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_tz TEXT;
  v_records JSONB;
BEGIN
  -- STRICTLY Owner ONLY — Front Desk, Kitchen & other hotels receive 42501
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT COALESCE(NULLIF(h.timezone, ''), 'Asia/Kolkata')
    INTO v_tz
  FROM public.hotels h
  WHERE h.id = p_hotel_id;

  IF v_tz IS NULL THEN
    v_tz := 'Asia/Kolkata';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'stay_id', s.id,
        'room_id', s.room_id,
        'room_label', COALESCE(r.label, ''),
        'status', s.status,
        'guest_name', s.guest_name,
        'father_name', s.father_name,
        'nationality', s.nationality,
        'guest_address', s.guest_address,
        'guest_phone_e164', s.guest_phone_e164,
        'guest_count', s.guest_count,
        'men_count', s.men_count,
        'women_count', s.women_count,
        'boys_count', s.boys_count,
        'girls_count', s.girls_count,
        'checkin_datetime', public._fmt_utc_iso(s.checkin_datetime),
        'checkout_datetime', public._fmt_utc_iso(s.checkout_datetime),
        'checked_in_at', public._fmt_utc_iso(s.checked_in_at),
        'planned_checkout_date', s.planned_checkout_date,
        'checked_out_at', public._fmt_utc_iso(s.checked_out_at),
        'coming_from', s.coming_from,
        'going_to', s.going_to,
        'vehicle_number', s.vehicle_number,
        'id_type', s.id_type,
        'id_front_path', s.id_front_path,
        'id_back_path', s.id_back_path,
        'signature_path', s.signature_path,
        'nightly_tariff', s.nightly_tariff::float8,
        'advance_paid', s.advance_paid::float8,
        'advance_payment_mode', s.advance_payment_mode,
        'source', s.source,
        'checked_in_by_name', COALESCE(NULLIF(u.full_name, ''), 'Staff')
      ) ORDER BY COALESCE(s.checkin_datetime, s.checked_in_at) DESC
    ),
    '[]'::jsonb
  )
  INTO v_records
  FROM (
    SELECT st.*
    FROM public.stays st
    JOIN public.rooms rm ON rm.id = st.room_id
    WHERE st.hotel_id = p_hotel_id
      AND (
        p_from_date IS NULL
        OR (COALESCE(st.checkin_datetime, st.checked_in_at) AT TIME ZONE v_tz)::date >= p_from_date
      )
      AND (
        p_to_date IS NULL
        OR (COALESCE(st.checkin_datetime, st.checked_in_at) AT TIME ZONE v_tz)::date <= p_to_date
      )
      AND (
        v_search IS NULL
        OR st.guest_name ILIKE '%' || v_search || '%'
        OR st.guest_phone_e164 ILIKE '%' || v_search || '%'
        OR rm.label ILIKE '%' || v_search || '%'
        OR COALESCE(st.father_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(st.vehicle_number, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY COALESCE(st.checkin_datetime, st.checked_in_at) DESC
    LIMIT v_limit
  ) s
  JOIN public.rooms r ON r.id = s.room_id
  LEFT JOIN public.users u ON u.id = s.checked_in_by;

  RETURN jsonb_build_object(
    'hotel_id', p_hotel_id,
    'records', v_records
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER, DATE, DATE) TO authenticated;

-- =========================================================================
-- 6. UPDATE get_room_operational_detail (2-arg signature preserved)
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
  v_short_code TEXT;
  v_stay public.stays%ROWTYPE;
  v_pending public.self_checkin_requests%ROWTYPE;
  v_pending_json JSONB := NULL;
  v_today DATE;
  v_active_stay_json JSONB := NULL;
  v_room_orders JSONB := '[]'::jsonb;
  v_upcoming_bookings JSONB := '[]'::jsonb;
BEGIN
  -- Strictly Owner + Front Desk. Kitchen gets 42501.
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

  SELECT qs.short_code INTO v_short_code
  FROM public.qr_shortlinks qs
  WHERE qs.room_id = p_room_id
    AND qs.hotel_id = p_hotel_id
  LIMIT 1;

  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;

  SELECT * INTO v_pending
  FROM public.self_checkin_requests scr
  WHERE scr.hotel_id = p_hotel_id
    AND scr.room_id = p_room_id
    AND scr.status = 'pending'
  ORDER BY scr.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_pending_json := jsonb_build_object(
      'id', v_pending.id,
      'room_id', v_pending.room_id,
      'booking_id', v_pending.booking_id,
      'checkin_mode', v_pending.checkin_mode,
      'guest_name', v_pending.guest_name,
      'father_name', v_pending.father_name,
      'nationality', v_pending.nationality,
      'guest_address', v_pending.guest_address,
      'guest_phone_e164', v_pending.guest_phone_e164,
      'men_count', v_pending.men_count,
      'women_count', v_pending.women_count,
      'boys_count', v_pending.boys_count,
      'girls_count', v_pending.girls_count,
      'checkin_datetime', public._fmt_utc_iso(v_pending.checkin_datetime),
      'checkout_datetime', public._fmt_utc_iso(v_pending.checkout_datetime),
      'coming_from', v_pending.coming_from,
      'going_to', v_pending.going_to,
      'id_type', v_pending.id_type,
      'id_front_path', v_pending.id_front_path,
      'id_back_path', v_pending.id_back_path,
      'vehicle_number', v_pending.vehicle_number,
      'no_vehicle', v_pending.no_vehicle,
      'signature_path', v_pending.signature_path,
      'created_at', public._fmt_utc_iso(v_pending.created_at)
    );
  END IF;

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
      'men_count', v_stay.men_count,
      'women_count', v_stay.women_count,
      'boys_count', v_stay.boys_count,
      'girls_count', v_stay.girls_count,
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

  RETURN jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'label', v_room.label,
      'tier', v_room.tier,
      'status', v_room.status,
      'grid_order', v_room.grid_order,
      'floor_rate_off_season', v_room.floor_rate_off_season::float8,
      'floor_rate_peak_season', v_room.floor_rate_peak_season::float8,
      'short_code', v_short_code
    ),
    'active_season', v_hotel.active_season,
    'hotel_meta', jsonb_build_object(
      'name', v_hotel.name,
      'wifi_ssid', v_hotel.wifi_ssid,
      'upi_vpa', v_hotel.upi_vpa,
      'reception_phone', v_hotel.reception_phone
    ),
    'active_stay', v_active_stay_json,
    'pending_self_checkin', v_pending_json,
    'room_orders', v_room_orders,
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;
