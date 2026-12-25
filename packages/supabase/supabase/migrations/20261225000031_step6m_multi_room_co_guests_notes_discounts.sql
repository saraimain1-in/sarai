-- 0031: Checkpoint 6M — Additional Guest IDs & Signatures, Multi-Room Group Check-In,
-- Cumulative & Partial Group Checkout Billing, Checkout Bill Adjustment/Discount,
-- Internal Staff Note, and Audited Check-In Record Editing (Owner + Front Desk)

-- =========================================================================
-- 1. SCHEMA ADDITIONS (100% ADDITIVE & SAFE FOR LIVE PRODUCTION DATA)
-- =========================================================================

ALTER TABLE public.stays
  ADD COLUMN IF NOT EXISTS stay_group_id UUID,
  ADD COLUMN IF NOT EXISTS is_group_primary BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS group_settlement_mode TEXT NOT NULL DEFAULT 'in_group',
  ADD COLUMN IF NOT EXISTS staff_note TEXT,
  ADD COLUMN IF NOT EXISTS bill_adjustment_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bill_adjustment_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.stays'::regclass
      AND conname = 'chk_stays_group_settlement_mode'
  ) THEN
    ALTER TABLE public.stays
      ADD CONSTRAINT chk_stays_group_settlement_mode
      CHECK (group_settlement_mode IN ('in_group', 'settled_separately'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_stays_hotel_group
  ON public.stays (hotel_id, stay_group_id)
  WHERE stay_group_id IS NOT NULL;

ALTER TABLE public.self_checkin_requests
  ADD COLUMN IF NOT EXISTS additional_guests JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.self_checkin_requests'::regclass
      AND conname = 'chk_self_checkin_additional_guests_array'
  ) THEN
    ALTER TABLE public.self_checkin_requests
      ADD CONSTRAINT chk_self_checkin_additional_guests_array
      CHECK (jsonb_typeof(additional_guests) = 'array');
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.stay_additional_guests (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  stay_id UUID NOT NULL REFERENCES public.stays(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  full_name TEXT NOT NULL,
  id_type TEXT NOT NULL CHECK (id_type IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id')),
  id_front_path TEXT,
  id_back_path TEXT,
  signature_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stay_additional_guests_stay
  ON public.stay_additional_guests (stay_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_stay_additional_guests_hotel
  ON public.stay_additional_guests (hotel_id);

ALTER TABLE public.stay_additional_guests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stay_additional_guests_owner_desk_select ON public.stay_additional_guests;
CREATE POLICY stay_additional_guests_owner_desk_select
  ON public.stay_additional_guests
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hotel_memberships hm
      WHERE hm.hotel_id = stay_additional_guests.hotel_id
        AND hm.user_id = auth.uid()
        AND hm.status = 'active'
        AND hm.role IN ('owner', 'front_desk')
    )
  );

REVOKE ALL ON public.stay_additional_guests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stay_additional_guests TO authenticated;

-- =========================================================================
-- 2. STORAGE KYC SELECT HELPER (ALLOW BOTH owner AND front_desk FOR OWN HOTEL)
--    Kitchen, revoked staff, and cross-hotel staff remain strictly denied.
-- =========================================================================

CREATE OR REPLACE FUNCTION public._can_select_guest_kyc(p_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hotel_memberships hm
    WHERE hm.user_id = auth.uid()
      AND hm.status = 'active'
      AND hm.role IN ('owner', 'front_desk')
      AND (
        pg_catalog.split_part(p_object_name, '/', 1) = hm.hotel_id::text
        OR (
          pg_catalog.split_part(p_object_name, '/', 1) = 'pending'
          AND EXISTS (
            SELECT 1
            FROM public.hotels h
            WHERE h.id = hm.hotel_id
              AND h.checkin_short_code = pg_catalog.split_part(p_object_name, '/', 2)
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public._can_select_guest_kyc(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_select_guest_kyc(TEXT) TO authenticated;

-- =========================================================================
-- 3. INTERNAL HELPERS FOR CO-GUEST VALIDATION & INSERTION
-- =========================================================================

CREATE OR REPLACE FUNCTION public._validate_additional_guests_json(
  p_guests JSONB,
  p_allowed_prefixes TEXT[],
  p_require_kyc_files BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_elem JSONB;
  v_name TEXT;
  v_id_type TEXT;
  v_front TEXT;
  v_back TEXT;
  v_sig TEXT;
  v_idx INTEGER := 0;
  v_prefix TEXT;
  v_front_ok BOOLEAN;
  v_back_ok BOOLEAN;
  v_sig_ok BOOLEAN;
  v_out JSONB := '[]'::jsonb;
BEGIN
  IF p_guests IS NULL OR p_guests = 'null'::jsonb THEN
    RETURN '[]'::jsonb;
  END IF;

  IF jsonb_typeof(p_guests) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ADDITIONAL_GUESTS' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_guests) > 10 THEN
    RAISE EXCEPTION 'TOO_MANY_ADDITIONAL_GUESTS' USING ERRCODE = '22023';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_guests)
  LOOP
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ADDITIONAL_GUESTS' USING ERRCODE = '22023';
    END IF;

    v_name := pg_catalog.btrim(COALESCE(v_elem->>'full_name', ''));
    v_id_type := pg_catalog.btrim(COALESCE(v_elem->>'id_type', 'aadhaar'));
    v_front := NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'id_front_path', '')), '');
    v_back := NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'id_back_path', '')), '');
    v_sig := NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'signature_path', '')), '');

    IF v_name = '' THEN
      RAISE EXCEPTION 'ADDITIONAL_GUEST_NAME_REQUIRED' USING ERRCODE = '22023';
    END IF;

    IF v_id_type NOT IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id') THEN
      RAISE EXCEPTION 'INVALID_ID_TYPE' USING ERRCODE = '22023';
    END IF;

    IF p_require_kyc_files THEN
      IF v_front IS NULL OR v_sig IS NULL THEN
        RAISE EXCEPTION 'ADDITIONAL_GUEST_KYC_REQUIRED' USING ERRCODE = '22023';
      END IF;
      IF v_id_type <> 'passport' AND v_back IS NULL THEN
        RAISE EXCEPTION 'ID_BACK_REQUIRED' USING ERRCODE = '22023';
      END IF;
    END IF;

    v_front_ok := (v_front IS NULL);
    v_back_ok := (v_back IS NULL);
    v_sig_ok := (v_sig IS NULL);

    IF v_front IS NOT NULL AND pg_catalog.strpos(v_front, '..') > 0 THEN
      RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
    END IF;
    IF v_back IS NOT NULL AND pg_catalog.strpos(v_back, '..') > 0 THEN
      RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
    END IF;
    IF v_sig IS NOT NULL AND pg_catalog.strpos(v_sig, '..') > 0 THEN
      RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
    END IF;

    FOREACH v_prefix IN ARRAY p_allowed_prefixes
    LOOP
      IF v_front IS NOT NULL AND pg_catalog.left(v_front, pg_catalog.length(v_prefix)) = v_prefix THEN
        v_front_ok := true;
      END IF;
      IF v_back IS NOT NULL AND pg_catalog.left(v_back, pg_catalog.length(v_prefix)) = v_prefix THEN
        v_back_ok := true;
      END IF;
      IF v_sig IS NOT NULL AND pg_catalog.left(v_sig, pg_catalog.length(v_prefix)) = v_prefix THEN
        v_sig_ok := true;
      END IF;
    END LOOP;

    IF NOT v_front_ok OR NOT v_back_ok OR NOT v_sig_ok THEN
      RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023';
    END IF;

    v_out := v_out || jsonb_build_array(
      jsonb_build_object(
        'sort_order', v_idx,
        'full_name', v_name,
        'id_type', v_id_type,
        'id_front_path', v_front,
        'id_back_path', v_back,
        'signature_path', v_sig
      )
    );
    v_idx := v_idx + 1;
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public._validate_additional_guests_json(JSONB, TEXT[], BOOLEAN) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._replace_stay_additional_guests(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_guests JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_elem JSONB;
  v_idx INTEGER := 0;
BEGIN
  DELETE FROM public.stay_additional_guests
  WHERE hotel_id = p_hotel_id
    AND stay_id = p_stay_id;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_guests, '[]'::jsonb))
  LOOP
    INSERT INTO public.stay_additional_guests (
      hotel_id, stay_id, sort_order, full_name, id_type,
      id_front_path, id_back_path, signature_path
    ) VALUES (
      p_hotel_id,
      p_stay_id,
      v_idx,
      v_elem->>'full_name',
      v_elem->>'id_type',
      NULLIF(v_elem->>'id_front_path', ''),
      NULLIF(v_elem->>'id_back_path', ''),
      NULLIF(v_elem->>'signature_path', '')
    );
    v_idx := v_idx + 1;
  END LOOP;

  RETURN v_idx;
END;
$$;

REVOKE ALL ON FUNCTION public._replace_stay_additional_guests(UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 4. UPDATE purge_expired_guest_kyc_metadata TO INCLUDE stay_additional_guests
--    & self_checkin_requests.additional_guests
-- =========================================================================

CREATE OR REPLACE FUNCTION public.purge_expired_guest_kyc_metadata(p_retention_days INTEGER DEFAULT 180)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days INTEGER := GREATEST(COALESCE(p_retention_days, 180), 1);
  v_stay_ids UUID[] := ARRAY[]::UUID[];
  v_stay_paths TEXT[] := ARRAY[]::TEXT[];
  v_co_guest_paths TEXT[] := ARRAY[]::TEXT[];
  v_abandoned_paths TEXT[] := ARRAY[]::TEXT[];
  v_abandoned_co_paths TEXT[] := ARRAY[]::TEXT[];
  v_all_paths TEXT[] := ARRAY[]::TEXT[];
  v_queued_objects INTEGER := 0;
  v_purged_stays INTEGER := 0;
  v_purged_co_guests INTEGER := 0;
BEGIN
  SELECT
    COALESCE(array_agg(DISTINCT s.id), ARRAY[]::UUID[]),
    COALESCE(
      array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
      ARRAY[]::TEXT[]
    )
  INTO v_stay_ids, v_stay_paths
  FROM public.stays s
  CROSS JOIN LATERAL (
    VALUES (s.id_front_path), (s.id_back_path), (s.signature_path)
  ) AS p(obj_path)
  WHERE s.status = 'checked_out'
    AND COALESCE(s.checked_out_at, s.checkout_datetime, s.checked_in_at) < now() - make_interval(days => v_days)
    AND (
      s.id_front_path IS NOT NULL
      OR s.id_back_path IS NOT NULL
      OR s.signature_path IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.stay_additional_guests sag WHERE sag.stay_id = s.id)
    );

  IF array_length(v_stay_ids, 1) > 0 THEN
    SELECT COALESCE(
      array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
      ARRAY[]::TEXT[]
    )
    INTO v_co_guest_paths
    FROM public.stay_additional_guests sag
    CROSS JOIN LATERAL (
      VALUES (sag.id_front_path), (sag.id_back_path), (sag.signature_path)
    ) AS p(obj_path)
    WHERE sag.stay_id = ANY(v_stay_ids);
  END IF;

  SELECT COALESCE(
    array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  INTO v_abandoned_paths
  FROM public.self_checkin_requests scr
  CROSS JOIN LATERAL (
    VALUES (scr.id_front_path), (scr.id_back_path), (scr.signature_path)
  ) AS p(obj_path)
  WHERE scr.status IN ('pending', 'rejected')
    AND scr.created_at < now() - interval '7 days';

  SELECT COALESCE(
    array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  INTO v_abandoned_co_paths
  FROM public.self_checkin_requests scr
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(scr.additional_guests, '[]'::jsonb)) elem
  CROSS JOIN LATERAL (
    VALUES (elem->>'id_front_path'), (elem->>'id_back_path'), (elem->>'signature_path')
  ) AS p(obj_path)
  WHERE scr.status IN ('pending', 'rejected')
    AND scr.created_at < now() - interval '7 days';

  v_all_paths := COALESCE(v_stay_paths, ARRAY[]::TEXT[])
    || COALESCE(v_co_guest_paths, ARRAY[]::TEXT[])
    || COALESCE(v_abandoned_paths, ARRAY[]::TEXT[])
    || COALESCE(v_abandoned_co_paths, ARRAY[]::TEXT[]);

  IF array_length(v_all_paths, 1) > 0 THEN
    INSERT INTO public.kyc_deletion_queue (path, reason)
    SELECT DISTINCT path_item,
           CASE
             WHEN path_item = ANY(COALESCE(v_stay_paths, ARRAY[]::TEXT[]) || COALESCE(v_co_guest_paths, ARRAY[]::TEXT[]))
               THEN 'stay_retention_expired'
             ELSE 'abandoned_self_checkin'
           END
    FROM unnest(v_all_paths) AS path_item
    ON CONFLICT (path) DO NOTHING;
    GET DIAGNOSTICS v_queued_objects = ROW_COUNT;
  END IF;

  IF array_length(v_stay_ids, 1) > 0 THEN
    DELETE FROM public.stay_additional_guests
    WHERE stay_id = ANY(v_stay_ids);
    GET DIAGNOSTICS v_purged_co_guests = ROW_COUNT;

    UPDATE public.stays
    SET id_front_path = NULL,
        id_back_path = NULL,
        signature_path = NULL
    WHERE id = ANY(v_stay_ids);
    GET DIAGNOSTICS v_purged_stays = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'retention_days', v_days,
    'purged_stays', v_purged_stays,
    'purged_co_guests', v_purged_co_guests,
    'queued_storage_objects', v_queued_objects,
    'paths_to_delete', to_jsonb(COALESCE(v_all_paths, ARRAY[]::TEXT[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) TO service_role;

-- =========================================================================
-- 5. UPDATE submit_self_checkin_request (DROP 23-arg, CREATE 24-arg)
-- =========================================================================

DROP FUNCTION IF EXISTS public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER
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
  p_girls_count INTEGER DEFAULT 0,
  p_additional_guests JSONB DEFAULT '[]'::jsonb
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
  v_additional JSONB;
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

  v_additional := public._validate_additional_guests_json(
    p_additional_guests,
    ARRAY[v_prefix],
    true
  );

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
    vehicle_number, no_vehicle, signature_path,
    additional_guests
  ) VALUES (
    v_hotel.id, v_room.id,
    CASE WHEN v_mode = 'booking' THEN p_booking_id ELSE NULL END,
    v_mode, 'pending',
    v_name, v_father, v_nat, v_addr, v_phone,
    v_men, v_women, v_boys, v_girls,
    p_checkin_datetime, p_checkout_datetime, v_from, v_to,
    v_id_type, v_front, v_back,
    CASE WHEN v_no_veh THEN NULL ELSE v_veh END,
    v_no_veh, v_sig,
    v_additional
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
    'room_label', v_room.label,
    'additional_guests_count', jsonb_array_length(v_additional)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_self_checkin_request(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER, JSONB
) TO anon, authenticated;

-- =========================================================================
-- 6. UPDATE approve_self_checkin_request (DROP 7-arg, CREATE 10-arg)
--    Supports changing primary room, adding multiple rooms with independent
--    per-room nightly tariffs, ONE combined advance on primary room only,
--    staff_note, and co-guests KYC copied onto every stay in the group.
-- =========================================================================

DROP FUNCTION IF EXISTS public.approve_self_checkin_request(
  UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, INTEGER, TEXT
);

CREATE OR REPLACE FUNCTION public.approve_self_checkin_request(
  p_hotel_id UUID,
  p_request_id UUID,
  p_nightly_tariff NUMERIC,
  p_advance_paid NUMERIC DEFAULT 0,
  p_advance_payment_mode public.payment_mode DEFAULT 'unpaid',
  p_guest_count INTEGER DEFAULT 2,
  p_return_code TEXT DEFAULT NULL,
  p_room_allocations JSONB DEFAULT NULL,
  p_staff_note TEXT DEFAULT NULL,
  p_additional_guests JSONB DEFAULT NULL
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
  v_alloc_list JSONB := '[]'::jsonb;
  v_alloc JSONB;
  v_seen_rooms UUID[] := ARRAY[]::UUID[];
  v_room_id UUID;
  v_room_tariff NUMERIC(10, 2);
  v_room public.rooms%ROWTYPE;
  v_return_code public.return_codes%ROWTYPE;
  v_return_code_id UUID := NULL;
  v_stay_group_id UUID := NULL;
  v_primary_stay_id UUID;
  v_primary_stay_token UUID;
  v_primary_room_id UUID;
  v_primary_room_label TEXT;
  v_primary_tariff NUMERIC(10, 2);
  v_stay_id UUID;
  v_stay_qr_token UUID;
  v_stay_ids UUID[] := ARRAY[]::UUID[];
  v_room_labels TEXT[] := ARRAY[]::TEXT[];
  v_created_stays JSONB := '[]'::jsonb;
  v_idx INTEGER := 0;
  v_is_primary BOOLEAN;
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
  v_clean_note TEXT := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_staff_note, '')), 1000), '');
  v_co_guests JSONB := '[]'::jsonb;
  v_pending_prefix TEXT;
  v_hotel_prefix TEXT := p_hotel_id::text || '/';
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

  v_pending_prefix := 'pending/' || v_hotel.checkin_short_code || '/';
  IF p_additional_guests IS NOT NULL THEN
    v_co_guests := public._validate_additional_guests_json(
      p_additional_guests,
      ARRAY[v_pending_prefix, v_hotel_prefix],
      false
    );
  ELSE
    v_co_guests := COALESCE(v_req.additional_guests, '[]'::jsonb);
  END IF;

  -- Build normalized room allocations list
  IF p_room_allocations IS NOT NULL AND jsonb_typeof(p_room_allocations) = 'array' AND jsonb_array_length(p_room_allocations) > 0 THEN
    FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_room_allocations)
    LOOP
      v_room_id := (v_alloc->>'room_id')::uuid;
      v_room_tariff := COALESCE((v_alloc->>'nightly_tariff')::numeric, p_nightly_tariff);
      IF v_room_tariff < 0 THEN
        RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
      END IF;
      IF v_room_id = ANY(v_seen_rooms) THEN
        RAISE EXCEPTION 'DUPLICATE_ROOM_IN_GROUP' USING ERRCODE = '22023';
      END IF;
      v_seen_rooms := array_append(v_seen_rooms, v_room_id);
      v_alloc_list := v_alloc_list || jsonb_build_array(
        jsonb_build_object('room_id', v_room_id, 'nightly_tariff', v_room_tariff)
      );
    END LOOP;
  ELSE
    v_seen_rooms := ARRAY[v_req.room_id];
    v_alloc_list := jsonb_build_array(
      jsonb_build_object('room_id', v_req.room_id, 'nightly_tariff', p_nightly_tariff)
    );
  END IF;

  IF jsonb_array_length(v_alloc_list) > 1 THEN
    v_stay_group_id := pg_catalog.gen_random_uuid();
  END IF;

  -- Lock all target rooms in deterministic UUID order
  PERFORM 1
  FROM public.rooms r
  WHERE r.id = ANY(v_seen_rooms)
    AND r.hotel_id = p_hotel_id
  ORDER BY r.id
  FOR UPDATE;

  -- Validate every room before writing any row
  FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_alloc_list)
  LOOP
    v_room_id := (v_alloc->>'room_id')::uuid;
    SELECT * INTO v_room FROM public.rooms WHERE id = v_room_id AND hotel_id = p_hotel_id;
    IF NOT FOUND OR NOT v_room.is_active THEN
      RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    IF v_room.status = 'maintenance' THEN
      RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_room.id AND s.status = 'active') THEN
      RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
    END IF;
  END LOOP;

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

  FOR v_alloc IN SELECT * FROM jsonb_array_elements(v_alloc_list)
  LOOP
    v_is_primary := (v_idx = 0);
    v_room_id := (v_alloc->>'room_id')::uuid;
    v_room_tariff := (v_alloc->>'nightly_tariff')::numeric;

    SELECT * INTO v_room FROM public.rooms WHERE id = v_room_id AND hotel_id = p_hotel_id;

    INSERT INTO public.stays (
      hotel_id, room_id, booking_id, guest_name, guest_phone_e164,
      guest_count, men_count, women_count, boys_count, girls_count,
      source, nightly_tariff, advance_paid, advance_payment_mode,
      return_code_id, status, checked_in_at, planned_checkout_date,
      checked_in_by, client_recorded_at, server_received_at, is_backfilled,
      father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
      coming_from, going_to, id_type, id_front_path, id_back_path,
      vehicle_number, signature_path, had_qr_activity,
      stay_group_id, is_group_primary, staff_note
    ) VALUES (
      p_hotel_id, v_room.id,
      CASE WHEN v_is_primary THEN v_req.booking_id ELSE NULL END,
      v_req.guest_name, v_req.guest_phone_e164,
      v_final_guest_count, COALESCE(v_req.men_count, 0), COALESCE(v_req.women_count, 0),
      COALESCE(v_req.boys_count, 0), COALESCE(v_req.girls_count, 0),
      v_source, v_room_tariff,
      CASE WHEN v_is_primary THEN p_advance_paid ELSE 0 END,
      CASE WHEN v_is_primary THEN p_advance_payment_mode ELSE 'unpaid'::public.payment_mode END,
      CASE WHEN v_is_primary THEN v_return_code_id ELSE NULL END,
      'active', now(), v_checkout_date,
      auth.uid(), v_req.created_at, now(), false,
      v_req.father_name, v_req.nationality, v_req.guest_address, v_req.checkin_datetime, v_req.checkout_datetime,
      v_req.coming_from, v_req.going_to, v_req.id_type, v_req.id_front_path, v_req.id_back_path,
      v_req.vehicle_number, v_req.signature_path, true,
      v_stay_group_id, v_is_primary, v_clean_note
    )
    RETURNING id, stay_qr_token INTO v_stay_id, v_stay_qr_token;

    PERFORM public._replace_stay_additional_guests(p_hotel_id, v_stay_id, v_co_guests);

    UPDATE public.rooms
    SET status = 'occupied', updated_at = now()
    WHERE id = v_room.id;

    UPDATE public.orders
    SET stay_id = v_stay_id
    WHERE hotel_id = p_hotel_id
      AND room_id = v_room.id
      AND stay_id IS NULL
      AND created_at >= now() - interval '60 minutes';
    v_linked_orders := v_linked_orders + 0;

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

    IF v_room_tariff < v_floor_rate THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        p_hotel_id, v_room.id, v_stay_id,
        'below_floor_tariff', 'crimson', 'open',
        'Room ' || v_room.label || ' self check-in approved below ' || v_hotel.active_season::text || ' floor rate (₹' || v_room_tariff || ' < ₹' || v_floor_rate || ')',
        jsonb_build_object('season', v_hotel.active_season, 'tariff', v_room_tariff::float8, 'floor_rate', v_floor_rate::float8, 'stay_group_id', v_stay_group_id)
      )
      RETURNING id INTO v_alert_id;

      PERFORM public._enqueue_owner_alert_fanout(
        p_hotel_id,
        v_alert_id,
        jsonb_build_object('alert_type', 'below_floor_tariff', 'severity', 'crimson', 'room_label', v_room.label, 'tariff', v_room_tariff::float8, 'floor_rate', v_floor_rate::float8)
      );
    END IF;

    v_stay_ids := array_append(v_stay_ids, v_stay_id);
    v_room_labels := array_append(v_room_labels, v_room.label);
    v_created_stays := v_created_stays || jsonb_build_array(
      jsonb_build_object(
        'stay_id', v_stay_id,
        'room_id', v_room.id,
        'room_label', v_room.label,
        'nightly_tariff', v_room_tariff::float8,
        'is_group_primary', v_is_primary,
        'stay_session_token', 'st_' || v_stay_qr_token::text
      )
    );

    IF v_is_primary THEN
      v_primary_stay_id := v_stay_id;
      v_primary_stay_token := v_stay_qr_token;
      v_primary_room_id := v_room.id;
      v_primary_room_label := v_room.label;
      v_primary_tariff := v_room_tariff;
    END IF;

    v_idx := v_idx + 1;
  END LOOP;

  -- Also clear self_checkin_approval nudge on the originally requested room if reassigned
  IF v_req.room_id <> v_primary_room_id THEN
    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = now()
    WHERE hotel_id = p_hotel_id
      AND room_id = v_req.room_id
      AND nudge_type = 'self_checkin_approval'
      AND is_resolved = false;
  END IF;

  IF v_req.booking_id IS NOT NULL THEN
    UPDATE public.bookings
    SET status = 'checked_in'
    WHERE id = v_req.booking_id AND hotel_id = p_hotel_id;
  END IF;

  IF v_return_code_id IS NOT NULL THEN
    UPDATE public.return_codes
    SET redeemed_at = now(),
        redeemed_by_stay_id = v_primary_stay_id,
        redeemed_by_user_id = auth.uid()
    WHERE id = v_return_code_id;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, v_primary_room_id, v_primary_stay_id, auth.uid(), v_role,
      'return_code_redeemed', 'amber',
      'Return code ' || v_return_code.code || ' redeemed on Room ' || v_primary_room_label,
      jsonb_build_object('code', v_return_code.code, 'discount_pct', v_return_code.discount_pct)
    );
  END IF;

  UPDATE public.self_checkin_requests
  SET status = 'approved',
      approved_stay_id = v_primary_stay_id,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = v_req.id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_primary_room_id, v_primary_stay_id, auth.uid(), v_role,
    'self_checkin_approved', 'info',
    'Approved self check-in for ' || v_req.guest_name || ' in Room ' || array_to_string(v_room_labels, ', '),
    jsonb_build_object(
      'request_id', v_req.id,
      'checkin_mode', v_req.checkin_mode,
      'stay_group_id', v_stay_group_id,
      'room_labels', to_jsonb(v_room_labels),
      'nightly_tariff', v_primary_tariff::float8,
      'advance_paid', p_advance_paid::float8,
      'guest_count', v_final_guest_count,
      'additional_guests_count', jsonb_array_length(v_co_guests),
      'staff_note', v_clean_note,
      'reassigned_from_room_id', CASE WHEN v_req.room_id <> v_primary_room_id THEN v_req.room_id ELSE NULL END
    )
  );

  SELECT qs.short_code INTO v_short_code
  FROM public.qr_shortlinks qs
  WHERE qs.room_id = v_primary_room_id
    AND qs.hotel_id = p_hotel_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'stay_id', v_primary_stay_id,
    'stay_ids', to_jsonb(v_stay_ids),
    'stay_group_id', v_stay_group_id,
    'stays', v_created_stays,
    'stay_session_token', 'st_' || v_primary_stay_token::text,
    'room_id', v_primary_room_id,
    'room_label', v_primary_room_label,
    'room_labels', to_jsonb(v_room_labels),
    'room_short_code', v_short_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_self_checkin_request(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, INTEGER, TEXT, JSONB, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_self_checkin_request(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, INTEGER, TEXT, JSONB, TEXT, JSONB) TO authenticated;

-- =========================================================================
-- 7. UPDATE create_checkin (DROP 15-arg, CREATE 18-arg)
--    Supports optional extra rooms (shared stay_group_id, combined advance
--    on primary only), staff_note, and additional_guests.
-- =========================================================================

DROP FUNCTION IF EXISTS public.create_checkin(
  UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB
);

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
  p_register_data JSONB DEFAULT NULL,
  p_extra_rooms JSONB DEFAULT '[]'::jsonb,
  p_staff_note TEXT DEFAULT NULL,
  p_additional_guests JSONB DEFAULT '[]'::jsonb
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
  v_stay_group_id UUID := NULL;
  v_stay_id UUID;
  v_stay_qr_token UUID;
  v_stay_ids UUID[] := ARRAY[]::UUID[];
  v_room_labels TEXT[] := ARRAY[]::TEXT[];
  v_all_room_ids UUID[] := ARRAY[p_room_id];
  v_extra JSONB;
  v_extra_room_id UUID;
  v_extra_tariff NUMERIC(10, 2);
  v_today_local DATE;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, now());
  v_is_backfilled BOOLEAN;
  v_floor_rate NUMERIC(10, 2);
  v_linked_orders INTEGER := 0;
  v_resolved_grace INTEGER := 0;
  v_alert_id UUID;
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
  v_men INTEGER := 0;
  v_women INTEGER := 0;
  v_boys INTEGER := 0;
  v_girls INTEGER := 0;
  v_demo_total INTEGER := 0;
  v_guest_count INTEGER := GREATEST(1, LEAST(20, COALESCE(p_guest_count, 2)));
  v_clean_note TEXT := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_staff_note, '')), 1000), '');
  v_co_guests JSONB := '[]'::jsonb;
  v_extra_list JSONB := '[]'::jsonb;
  v_sub_stay_id UUID;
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

    IF v_clean_note IS NULL AND p_register_data ? 'staff_note' THEN
      v_clean_note := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_register_data->>'staff_note', '')), 1000), '');
    END IF;
  END IF;

  v_co_guests := public._validate_additional_guests_json(
    p_additional_guests,
    ARRAY[v_hotel_prefix],
    false
  );

  IF p_extra_rooms IS NOT NULL AND jsonb_typeof(p_extra_rooms) = 'array' AND jsonb_array_length(p_extra_rooms) > 0 THEN
    FOR v_extra IN SELECT * FROM jsonb_array_elements(p_extra_rooms)
    LOOP
      v_extra_room_id := (v_extra->>'room_id')::uuid;
      v_extra_tariff := COALESCE((v_extra->>'nightly_tariff')::numeric, p_nightly_tariff);
      IF v_extra_tariff < 0 THEN
        RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
      END IF;
      IF v_extra_room_id = ANY(v_all_room_ids) THEN
        RAISE EXCEPTION 'DUPLICATE_ROOM_IN_GROUP' USING ERRCODE = '22023';
      END IF;
      v_all_room_ids := array_append(v_all_room_ids, v_extra_room_id);
      v_extra_list := v_extra_list || jsonb_build_array(
        jsonb_build_object('room_id', v_extra_room_id, 'nightly_tariff', v_extra_tariff)
      );
    END LOOP;
    v_stay_group_id := pg_catalog.gen_random_uuid();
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
        'stay_group_id', v_existing.stay_group_id,
        'stay_session_token', 'st_' || v_existing.stay_qr_token::text,
        'room_id', v_existing.room_id,
        'is_backfilled', v_existing.is_backfilled
      );
    END IF;
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Lock all rooms in deterministic order
  PERFORM 1
  FROM public.rooms r
  WHERE r.id = ANY(v_all_room_ids)
    AND r.hotel_id = p_hotel_id
  ORDER BY r.id
  FOR UPDATE;

  -- Validate every room before insert
  FOR v_extra_room_id IN SELECT unnest(v_all_room_ids)
  LOOP
    SELECT * INTO v_room FROM public.rooms WHERE id = v_extra_room_id AND hotel_id = p_hotel_id;
    IF NOT FOUND OR NOT v_room.is_active THEN
      RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    IF v_room.status = 'maintenance' THEN
      RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_extra_room_id AND s.status = 'active') THEN
      RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
    END IF;
  END LOOP;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id AND hotel_id = p_hotel_id;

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
    vehicle_number, signature_path,
    stay_group_id, is_group_primary, staff_note
  ) VALUES (
    p_hotel_id, p_room_id, p_booking_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    v_guest_count, v_men, v_women, v_boys, v_girls,
    p_source, p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
    v_return_code_id, 'active', now(), p_planned_checkout_date,
    auth.uid(), v_client_ts, now(), v_is_backfilled, p_mutation_uuid,
    v_father_name, COALESCE(v_nationality, 'Indian'), v_guest_address, v_checkin_dt, v_checkout_dt,
    v_coming_from, v_going_to, v_id_type, v_id_front, v_id_back,
    v_vehicle_no, v_sig_path,
    v_stay_group_id, true, v_clean_note
  )
  RETURNING id, stay_qr_token INTO v_stay_id, v_stay_qr_token;

  PERFORM public._replace_stay_additional_guests(p_hotel_id, v_stay_id, v_co_guests);
  v_stay_ids := array_append(v_stay_ids, v_stay_id);
  v_room_labels := array_append(v_room_labels, v_room.label);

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

  -- Create linked extra room stays (advance stays on primary only)
  FOR v_extra IN SELECT * FROM jsonb_array_elements(v_extra_list)
  LOOP
    v_extra_room_id := (v_extra->>'room_id')::uuid;
    v_extra_tariff := (v_extra->>'nightly_tariff')::numeric;

    SELECT * INTO v_room FROM public.rooms WHERE id = v_extra_room_id AND hotel_id = p_hotel_id;

    INSERT INTO public.stays (
      hotel_id, room_id, booking_id, guest_name, guest_phone_e164,
      guest_count, men_count, women_count, boys_count, girls_count,
      source, nightly_tariff, advance_paid, advance_payment_mode,
      return_code_id, status, checked_in_at, planned_checkout_date,
      checked_in_by, client_recorded_at, server_received_at, is_backfilled,
      father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
      coming_from, going_to, id_type, id_front_path, id_back_path,
      vehicle_number, signature_path,
      stay_group_id, is_group_primary, staff_note
    ) VALUES (
      p_hotel_id, v_extra_room_id, NULL, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
      v_guest_count, v_men, v_women, v_boys, v_girls,
      p_source, v_extra_tariff, 0, 'unpaid'::public.payment_mode,
      NULL, 'active', now(), p_planned_checkout_date,
      auth.uid(), v_client_ts, now(), v_is_backfilled,
      v_father_name, COALESCE(v_nationality, 'Indian'), v_guest_address, v_checkin_dt, v_checkout_dt,
      v_coming_from, v_going_to, v_id_type, v_id_front, v_id_back,
      v_vehicle_no, v_sig_path,
      v_stay_group_id, false, v_clean_note
    )
    RETURNING id INTO v_sub_stay_id;

    PERFORM public._replace_stay_additional_guests(p_hotel_id, v_sub_stay_id, v_co_guests);
    v_stay_ids := array_append(v_stay_ids, v_sub_stay_id);
    v_room_labels := array_append(v_room_labels, v_room.label);

    UPDATE public.rooms
    SET status = 'occupied', updated_at = now()
    WHERE id = v_extra_room_id;

    UPDATE public.orders
    SET stay_id = v_sub_stay_id
    WHERE hotel_id = p_hotel_id AND room_id = v_extra_room_id AND stay_id IS NULL AND created_at >= now() - interval '60 minutes';

    UPDATE public.alerts
    SET status = 'resolved_auto', severity = 'info', stay_id = v_sub_stay_id, resolved_at = now(), updated_at = now()
    WHERE hotel_id = p_hotel_id AND room_id = v_extra_room_id AND alert_type = 'unregistered_qr_activity' AND status = 'pending_grace';

    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = now()
    WHERE hotel_id = p_hotel_id AND room_id = v_extra_room_id AND nudge_type = 'vacant_qr_checkin' AND is_resolved = false;

    v_floor_rate := CASE
      WHEN v_hotel.active_season = 'peak_season' THEN v_room.floor_rate_peak_season
      ELSE v_room.floor_rate_off_season
    END;

    IF v_extra_tariff < v_floor_rate THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        p_hotel_id, v_extra_room_id, v_sub_stay_id,
        'below_floor_tariff', 'crimson', 'open',
        'Room ' || v_room.label || ' checked in below ' || v_hotel.active_season::text || ' floor rate (₹' || v_extra_tariff || ' < ₹' || v_floor_rate || ')',
        jsonb_build_object('season', v_hotel.active_season, 'tariff', v_extra_tariff::float8, 'floor_rate', v_floor_rate::float8, 'stay_group_id', v_stay_group_id)
      )
      RETURNING id INTO v_alert_id;

      PERFORM public._enqueue_owner_alert_fanout(
        p_hotel_id,
        v_alert_id,
        jsonb_build_object('alert_type', 'below_floor_tariff', 'severity', 'crimson', 'room_label', v_room.label, 'tariff', v_extra_tariff::float8, 'floor_rate', v_floor_rate::float8)
      );
    END IF;
  END LOOP;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, p_room_id, v_stay_id, auth.uid(), v_role,
    'checkin_created', CASE WHEN v_is_backfilled THEN 'amber'::public.alert_severity ELSE 'info'::public.alert_severity END,
    'Checked in ' || pg_catalog.btrim(p_guest_name) || ' to Room ' || array_to_string(v_room_labels, ', '),
    jsonb_build_object(
      'nightly_tariff', p_nightly_tariff::float8,
      'advance_paid', p_advance_paid::float8,
      'source', p_source,
      'guest_count', v_guest_count,
      'stay_group_id', v_stay_group_id,
      'room_labels', to_jsonb(v_room_labels),
      'additional_guests_count', jsonb_array_length(v_co_guests),
      'staff_note', v_clean_note
    ),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'stay_id', v_stay_id,
    'stay_ids', to_jsonb(v_stay_ids),
    'stay_group_id', v_stay_group_id,
    'stay_session_token', 'st_' || v_stay_qr_token::text,
    'room_id', p_room_id,
    'is_backfilled', v_is_backfilled,
    'linked_orders', v_linked_orders,
    'resolved_grace_alerts', v_resolved_grace
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB, JSONB, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB, JSONB, TEXT, JSONB) TO authenticated;

-- =========================================================================
-- 8. UPDATE checkout_stay (DROP 5-arg, CREATE 9-arg)
--    Supports group checkout ('group') vs single-room checkout ('single'
--    with 'in_group' vs 'settled_separately'), plus bill adjustment/discount
--    with mandatory reason & Crimson Owner alert on discounts (< 0).
-- =========================================================================

DROP FUNCTION IF EXISTS public.checkout_stay(
  UUID, UUID, public.room_status, TIMESTAMPTZ, UUID
);

CREATE OR REPLACE FUNCTION public.checkout_stay(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_next_room_status public.room_status DEFAULT 'vacant',
  p_client_recorded_at TIMESTAMPTZ DEFAULT now(),
  p_mutation_uuid UUID DEFAULT NULL,
  p_checkout_scope TEXT DEFAULT 'single',
  p_group_settlement_mode TEXT DEFAULT 'in_group',
  p_bill_adjustment_amount NUMERIC DEFAULT 0,
  p_bill_adjustment_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_target_stay public.stays%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_checkout_ts TIMESTAMPTZ := now();
  v_duration INTERVAL;
  v_new_streak INTEGER;
  v_total_recent INTEGER;
  v_zero_recent INTEGER;
  v_return_code TEXT;
  v_issued_date DATE;
  v_alert_id UUID;
  v_client_ts TIMESTAMPTZ := COALESCE(p_client_recorded_at, v_checkout_ts);
  v_is_backfilled BOOLEAN;
  v_scope TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_checkout_scope), ''), 'single');
  v_settlement TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_group_settlement_mode), ''), 'in_group');
  v_adj_amount NUMERIC(10, 2) := COALESCE(p_bill_adjustment_amount, 0);
  v_adj_reason TEXT := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_bill_adjustment_reason, '')), 500), '');
  v_target_stay_ids UUID[] := ARRAY[]::UUID[];
  v_checked_out_labels TEXT[] := ARRAY[]::TEXT[];
  v_primary_return_room_label TEXT := '';
  v_new_qr_version INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_next_room_status NOT IN ('vacant', 'cleaning') THEN
    RAISE EXCEPTION 'INVALID_NEXT_ROOM_STATUS' USING ERRCODE = '22023';
  END IF;

  IF v_scope NOT IN ('single', 'group') THEN
    RAISE EXCEPTION 'INVALID_CHECKOUT_SCOPE' USING ERRCODE = '22023';
  END IF;

  IF v_settlement NOT IN ('in_group', 'settled_separately') THEN
    RAISE EXCEPTION 'INVALID_SETTLEMENT_MODE' USING ERRCODE = '22023';
  END IF;

  IF v_adj_amount <> 0 AND pg_catalog.length(COALESCE(v_adj_reason, '')) < 3 THEN
    RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;

  SELECT * INTO v_target_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id AND s.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_scope = 'group' AND v_target_stay.stay_group_id IS NOT NULL THEN
    SELECT COALESCE(array_agg(s.id ORDER BY s.room_id), ARRAY[]::UUID[])
      INTO v_target_stay_ids
    FROM public.stays s
    WHERE s.hotel_id = p_hotel_id
      AND s.stay_group_id = v_target_stay.stay_group_id
      AND s.status = 'active';
  ELSE
    v_target_stay_ids := ARRAY[v_target_stay.id];
  END IF;

  -- Lock all involved stays & rooms deterministically
  PERFORM 1
  FROM public.stays s
  WHERE s.id = ANY(v_target_stay_ids)
  ORDER BY s.room_id
  FOR UPDATE;

  PERFORM 1
  FROM public.rooms r
  WHERE r.id IN (SELECT s.room_id FROM public.stays s WHERE s.id = ANY(v_target_stay_ids))
  ORDER BY r.id
  FOR UPDATE;

  v_is_backfilled := (v_checkout_ts - v_client_ts) > interval '5 minutes';
  v_issued_date := (v_checkout_ts AT TIME ZONE v_hotel.timezone)::date;

  FOR v_stay IN
    SELECT * FROM public.stays s
    WHERE s.id = ANY(v_target_stay_ids)
    ORDER BY (s.id = v_target_stay.id) DESC, s.is_group_primary DESC, s.checked_in_at ASC
  LOOP
    SELECT * INTO v_room
    FROM public.rooms r
    WHERE r.id = v_stay.room_id AND r.hotel_id = p_hotel_id;

    v_duration := v_checkout_ts - v_stay.checked_in_at;

    UPDATE public.stays
    SET status = 'checked_out',
        checked_out_at = v_checkout_ts,
        checkout_datetime = v_checkout_ts,
        checked_out_by = auth.uid(),
        group_settlement_mode = CASE
          WHEN v_scope = 'group' THEN 'in_group'
          ELSE v_settlement
        END,
        bill_adjustment_amount = CASE
          WHEN v_stay.id = v_target_stay.id THEN v_adj_amount
          ELSE bill_adjustment_amount
        END,
        bill_adjustment_reason = CASE
          WHEN v_stay.id = v_target_stay.id AND v_adj_amount <> 0 THEN v_adj_reason
          ELSE bill_adjustment_reason
        END
    WHERE id = v_stay.id;

    UPDATE public.rooms
    SET status = p_next_room_status,
        qr_session_version = qr_session_version + 1,
        updated_at = v_checkout_ts
    WHERE id = v_room.id;

    IF v_stay.id = v_target_stay.id THEN
      v_new_qr_version := v_room.qr_session_version + 1;
      v_primary_return_room_label := v_room.label;
    END IF;

    v_checked_out_labels := array_append(v_checked_out_labels, v_room.label);

    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = v_checkout_ts
    WHERE hotel_id = p_hotel_id
      AND stay_id = v_stay.id
      AND nudge_type = 'overstay_checkout_due'
      AND is_resolved = false;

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

    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload, client_recorded_at, is_backfilled
    ) VALUES (
      p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
      'stay_checked_out', 'info',
      'Checked out Room ' || v_room.label || CASE WHEN v_scope = 'single' AND v_stay.stay_group_id IS NOT NULL THEN ' (' || v_settlement || ')' ELSE '' END,
      jsonb_build_object(
        'duration_minutes', ROUND(EXTRACT(EPOCH FROM v_duration) / 60.0),
        'had_qr_activity', v_stay.had_qr_activity,
        'checkout_scope', v_scope,
        'group_settlement_mode', CASE WHEN v_scope = 'group' THEN 'in_group' ELSE v_settlement END,
        'stay_group_id', v_stay.stay_group_id
      ),
      v_client_ts, v_is_backfilled
    );
  END LOOP;

  -- Log bill adjustment / discount and alert Owner on discounts (< 0)
  IF v_adj_amount <> 0 THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload, client_recorded_at, is_backfilled
    ) VALUES (
      p_hotel_id, v_target_stay.room_id, v_target_stay.id, auth.uid(), v_role,
      'checkout_bill_adjusted',
      CASE WHEN v_adj_amount < 0 THEN 'crimson'::public.alert_severity ELSE 'amber'::public.alert_severity END,
      CASE
        WHEN v_adj_amount < 0 THEN
          'Room ' || v_primary_return_room_label || ' checkout discount −₹' || ABS(v_adj_amount)::float8 || ' (reason: ' || v_adj_reason || ')'
        ELSE
          'Room ' || v_primary_return_room_label || ' checkout extra charge +₹' || v_adj_amount::float8 || ' (reason: ' || v_adj_reason || ')'
      END,
      jsonb_build_object(
        'bill_adjustment_amount', v_adj_amount::float8,
        'bill_adjustment_reason', v_adj_reason,
        'checkout_scope', v_scope,
        'stay_group_id', v_target_stay.stay_group_id,
        'checked_out_rooms', to_jsonb(v_checked_out_labels)
      ),
      v_client_ts, v_is_backfilled
    );

    IF v_adj_amount < 0 THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        p_hotel_id, v_target_stay.room_id, v_target_stay.id,
        'tariff_or_advance_reduced', 'crimson', 'open',
        'Room ' || v_primary_return_room_label || ' checkout discount −₹' || ABS(v_adj_amount)::float8 || ' (reason: ' || v_adj_reason || ')',
        jsonb_build_object(
          'bill_adjustment_amount', v_adj_amount::float8,
          'bill_adjustment_reason', v_adj_reason,
          'checkout_scope', v_scope,
          'stay_group_id', v_target_stay.stay_group_id,
          'actor_role', v_role
        )
      )
      RETURNING id INTO v_alert_id;

      PERFORM public._enqueue_owner_alert_fanout(
        p_hotel_id,
        v_alert_id,
        jsonb_build_object(
          'alert_type', 'tariff_or_advance_reduced',
          'severity', 'crimson',
          'room_label', v_primary_return_room_label,
          'discount_amount', ABS(v_adj_amount)::float8,
          'reason', v_adj_reason
        )
      );
    END IF;
  END IF;

  -- Issue one Return Code on the target stay
  v_return_code := 'SARAI-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(3), 'hex'));
  INSERT INTO public.return_codes (
    hotel_id, issued_from_stay_id, code, guest_phone_e164,
    discount_pct, issued_on_date, expires_at
  ) VALUES (
    p_hotel_id, v_target_stay.id, v_return_code, v_target_stay.guest_phone_e164,
    v_hotel.return_code_discount_pct, v_issued_date, v_checkout_ts + interval '180 days'
  );

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload, client_recorded_at, is_backfilled
  ) VALUES (
    p_hotel_id, v_target_stay.room_id, v_target_stay.id, auth.uid(), v_role,
    'return_code_issued', 'info',
    'Issued Return Code ' || v_return_code || ' for Room ' || array_to_string(v_checked_out_labels, ', '),
    jsonb_build_object('code', v_return_code, 'issued_on_date', v_issued_date),
    v_client_ts, v_is_backfilled
  );

  RETURN jsonb_build_object(
    'stay_id', v_target_stay.id,
    'checked_out_stay_ids', to_jsonb(v_target_stay_ids),
    'checked_out_room_labels', to_jsonb(v_checked_out_labels),
    'checkout_scope', v_scope,
    'bill_adjustment_amount', v_adj_amount::float8,
    'room_id', v_target_stay.room_id,
    'return_code', v_return_code,
    'issued_on_date', v_issued_date,
    'checked_out_at', public._fmt_utc_iso(v_checkout_ts),
    'qr_session_version', v_new_qr_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

-- =========================================================================
-- 9. UPDATE get_room_operational_detail (2-arg signature preserved)
--    Adds register/note/co-guests to active_stay & pending_self_checkin,
--    available_rooms list for multi-room assignment/reassignment,
--    and group_billing_summary with per-room full bill + itemized orders.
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
  v_stay_co_guests JSONB := '[]'::jsonb;
  v_room_orders JSONB := '[]'::jsonb;
  v_upcoming_bookings JSONB := '[]'::jsonb;
  v_hotel_menu_items JSONB := '[]'::jsonb;
  v_available_rooms JSONB := '[]'::jsonb;
  v_billing_summary JSONB := NULL;
  v_group_billing JSONB := NULL;
  v_nights INTEGER := 1;
  v_deliv_cnt INTEGER := 0;
  v_deliv_tot NUMERIC(12, 2) := 0;
  v_pend_cnt INTEGER := 0;
  v_pend_tot NUMERIC(12, 2) := 0;
  v_contest_cnt INTEGER := 0;
  v_grp_rec RECORD;
  v_grp_rooms JSONB := '[]'::jsonb;
  v_grp_orders JSONB := '[]'::jsonb;
  v_grp_tariff NUMERIC(12, 2) := 0;
  v_grp_deliv NUMERIC(12, 2) := 0;
  v_grp_pend NUMERIC(12, 2) := 0;
  v_grp_adj NUMERIC(12, 2) := 0;
  v_grp_adv NUMERIC(12, 2) := 0;
  v_grp_sep NUMERIC(12, 2) := 0;
  v_grp_total_cnt INTEGER := 0;
  v_grp_active_cnt INTEGER := 0;
  v_grp_contest_cnt INTEGER := 0;
  v_rm_nights INTEGER;
  v_rm_tariff NUMERIC(12, 2);
  v_rm_deliv_cnt INTEGER;
  v_rm_deliv_tot NUMERIC(12, 2);
  v_rm_pend_cnt INTEGER;
  v_rm_pend_tot NUMERIC(12, 2);
  v_rm_contest_cnt INTEGER;
  v_rm_total NUMERIC(12, 2);
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id AND hotel_id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT qs.short_code INTO v_short_code
  FROM public.qr_shortlinks qs
  WHERE qs.room_id = p_room_id AND qs.hotel_id = p_hotel_id
  LIMIT 1;

  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id,
        'name', mi.name,
        'price', mi.price::float8,
        'department', mi.department,
        'is_available', mi.is_available
      ) ORDER BY mi.sort_order, mi.name
    ),
    '[]'::jsonb
  )
  INTO v_hotel_menu_items
  FROM public.menu_items mi
  WHERE mi.hotel_id = p_hotel_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'label', r.label,
        'tier', r.tier,
        'status', r.status,
        'floor_rate_off_season', r.floor_rate_off_season::float8,
        'floor_rate_peak_season', r.floor_rate_peak_season::float8
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_available_rooms
  FROM public.rooms r
  WHERE r.hotel_id = p_hotel_id
    AND r.is_active = true
    AND r.status IN ('vacant', 'cleaning')
    AND NOT EXISTS (
      SELECT 1 FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active'
    );

  SELECT * INTO v_pending
  FROM public.self_checkin_requests scr
  WHERE scr.hotel_id = p_hotel_id AND scr.room_id = p_room_id AND scr.status = 'pending'
  ORDER BY scr.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_pending_json := jsonb_build_object(
      'id', v_pending.id, 'room_id', v_pending.room_id, 'booking_id', v_pending.booking_id,
      'checkin_mode', v_pending.checkin_mode, 'guest_name', v_pending.guest_name,
      'father_name', v_pending.father_name, 'nationality', v_pending.nationality,
      'guest_address', v_pending.guest_address, 'guest_phone_e164', v_pending.guest_phone_e164,
      'men_count', v_pending.men_count, 'women_count', v_pending.women_count,
      'boys_count', v_pending.boys_count, 'girls_count', v_pending.girls_count,
      'checkin_datetime', public._fmt_utc_iso(v_pending.checkin_datetime),
      'checkout_datetime', public._fmt_utc_iso(v_pending.checkout_datetime),
      'coming_from', v_pending.coming_from, 'going_to', v_pending.going_to,
      'id_type', v_pending.id_type, 'id_front_path', v_pending.id_front_path,
      'id_back_path', v_pending.id_back_path, 'vehicle_number', v_pending.vehicle_number,
      'no_vehicle', v_pending.no_vehicle, 'signature_path', v_pending.signature_path,
      'additional_guests', COALESCE(v_pending.additional_guests, '[]'::jsonb),
      'created_at', public._fmt_utc_iso(v_pending.created_at)
    );
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = p_room_id AND s.hotel_id = p_hotel_id AND s.status = 'active'
  LIMIT 1;

  IF FOUND THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', sag.id,
          'full_name', sag.full_name,
          'id_type', sag.id_type,
          'id_front_path', sag.id_front_path,
          'id_back_path', sag.id_back_path,
          'signature_path', sag.signature_path
        ) ORDER BY sag.sort_order, sag.created_at
      ),
      '[]'::jsonb
    )
    INTO v_stay_co_guests
    FROM public.stay_additional_guests sag
    WHERE sag.stay_id = v_stay.id AND sag.hotel_id = p_hotel_id;

    v_active_stay_json := jsonb_build_object(
      'id', v_stay.id, 'guest_name', v_stay.guest_name, 'guest_phone_e164', v_stay.guest_phone_e164,
      'guest_count', v_stay.guest_count, 'men_count', v_stay.men_count, 'women_count', v_stay.women_count,
      'boys_count', v_stay.boys_count, 'girls_count', v_stay.girls_count,
      'nightly_tariff', v_stay.nightly_tariff::float8, 'advance_paid', v_stay.advance_paid::float8,
      'advance_payment_mode', v_stay.advance_payment_mode, 'source', v_stay.source,
      'checked_in_at', public._fmt_utc_iso(v_stay.checked_in_at),
      'planned_checkout_date', v_stay.planned_checkout_date,
      'is_backfilled', v_stay.is_backfilled,
      'stay_session_token', 'st_' || v_stay.stay_qr_token::text,
      'father_name', v_stay.father_name,
      'nationality', v_stay.nationality,
      'guest_address', v_stay.guest_address,
      'coming_from', v_stay.coming_from,
      'going_to', v_stay.going_to,
      'vehicle_number', v_stay.vehicle_number,
      'id_type', v_stay.id_type,
      'id_front_path', v_stay.id_front_path,
      'id_back_path', v_stay.id_back_path,
      'signature_path', v_stay.signature_path,
      'stay_group_id', v_stay.stay_group_id,
      'is_group_primary', v_stay.is_group_primary,
      'group_settlement_mode', v_stay.group_settlement_mode,
      'staff_note', v_stay.staff_note,
      'bill_adjustment_amount', COALESCE(v_stay.bill_adjustment_amount, 0)::float8,
      'bill_adjustment_reason', v_stay.bill_adjustment_reason,
      'additional_guests', v_stay_co_guests
    );

    v_nights := GREATEST(1, (v_stay.planned_checkout_date - (v_stay.checked_in_at AT TIME ZONE v_hotel.timezone)::date));

    SELECT
      COUNT(*) FILTER (WHERE o.status = 'delivered')::integer,
      COALESCE(SUM(o.total_amount) FILTER (WHERE o.status = 'delivered'), 0),
      COUNT(*) FILTER (WHERE o.status IN ('new', 'preparing', 'ready'))::integer,
      COALESCE(SUM(o.total_amount) FILTER (WHERE o.status IN ('new', 'preparing', 'ready')), 0),
      COUNT(*) FILTER (WHERE o.contest_status = 'contested')::integer
    INTO v_deliv_cnt, v_deliv_tot, v_pend_cnt, v_pend_tot, v_contest_cnt
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id AND o.stay_id = v_stay.id;

    v_billing_summary := jsonb_build_object(
      'nights', v_nights,
      'room_tariff_total', (v_stay.nightly_tariff * v_nights)::float8,
      'delivered_orders_count', v_deliv_cnt,
      'delivered_orders_total', v_deliv_tot::float8,
      'pending_orders_count', v_pend_cnt,
      'pending_orders_total', v_pend_tot::float8,
      'contested_orders_count', v_contest_cnt,
      'advance_paid', v_stay.advance_paid::float8,
      'bill_adjustment_amount', COALESCE(v_stay.bill_adjustment_amount, 0)::float8,
      'bill_adjustment_reason', v_stay.bill_adjustment_reason,
      'estimated_balance_due', GREATEST(0, (v_stay.nightly_tariff * v_nights) + v_deliv_tot + COALESCE(v_stay.bill_adjustment_amount, 0) - v_stay.advance_paid)::float8
    );

    -- Build cumulative group billing summary when stay belongs to a multi-room group
    IF v_stay.stay_group_id IS NOT NULL THEN
      SELECT COUNT(*)::integer, COUNT(*) FILTER (WHERE s.status = 'active')::integer
        INTO v_grp_total_cnt, v_grp_active_cnt
      FROM public.stays s
      WHERE s.hotel_id = p_hotel_id AND s.stay_group_id = v_stay.stay_group_id;

      IF v_grp_total_cnt > 1 THEN
        FOR v_grp_rec IN
          SELECT s.*, r.label AS room_label
          FROM public.stays s
          JOIN public.rooms r ON r.id = s.room_id
          WHERE s.hotel_id = p_hotel_id AND s.stay_group_id = v_stay.stay_group_id
          ORDER BY s.is_group_primary DESC, r.grid_order ASC, r.label ASC
        LOOP
          v_rm_nights := GREATEST(1, (v_grp_rec.planned_checkout_date - (v_grp_rec.checked_in_at AT TIME ZONE v_hotel.timezone)::date));
          v_rm_tariff := v_grp_rec.nightly_tariff * v_rm_nights;

          SELECT
            COUNT(*) FILTER (WHERE o.status = 'delivered')::integer,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status = 'delivered'), 0),
            COUNT(*) FILTER (WHERE o.status IN ('new', 'preparing', 'ready'))::integer,
            COALESCE(SUM(o.total_amount) FILTER (WHERE o.status IN ('new', 'preparing', 'ready')), 0),
            COUNT(*) FILTER (WHERE o.contest_status = 'contested')::integer
          INTO v_rm_deliv_cnt, v_rm_deliv_tot, v_rm_pend_cnt, v_rm_pend_tot, v_rm_contest_cnt
          FROM public.orders o
          WHERE o.hotel_id = p_hotel_id AND o.stay_id = v_grp_rec.id;

          SELECT COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'id', o.id,
                'status', o.status,
                'total_amount', o.total_amount::float8,
                'created_at', public._fmt_utc_iso(o.created_at),
                'items', COALESCE((
                  SELECT jsonb_agg(
                    jsonb_build_object(
                      'name', COALESCE(elem->>'name', 'Item'),
                      'quantity', COALESCE((elem->>'quantity')::integer, 1),
                      'unit_price', COALESCE((elem->>'unit_price')::float8, 0)
                    )
                  )
                  FROM jsonb_array_elements(o.items) elem
                ), '[]'::jsonb)
              ) ORDER BY o.created_at ASC
            ),
            '[]'::jsonb
          )
          INTO v_grp_orders
          FROM public.orders o
          WHERE o.hotel_id = p_hotel_id AND o.stay_id = v_grp_rec.id AND o.status <> 'cancelled';

          v_rm_total := v_rm_tariff + v_rm_deliv_tot + COALESCE(v_grp_rec.bill_adjustment_amount, 0);

          v_grp_tariff := v_grp_tariff + v_rm_tariff;
          v_grp_deliv := v_grp_deliv + v_rm_deliv_tot;
          v_grp_pend := v_grp_pend + v_rm_pend_tot;
          v_grp_adj := v_grp_adj + COALESCE(v_grp_rec.bill_adjustment_amount, 0);
          v_grp_adv := v_grp_adv + v_grp_rec.advance_paid;
          v_grp_contest_cnt := v_grp_contest_cnt + v_rm_contest_cnt;

          IF v_grp_rec.status = 'checked_out' AND v_grp_rec.group_settlement_mode = 'settled_separately' THEN
            v_grp_sep := v_grp_sep + v_rm_total;
          END IF;

          v_grp_rooms := v_grp_rooms || jsonb_build_array(
            jsonb_build_object(
              'stay_id', v_grp_rec.id,
              'room_id', v_grp_rec.room_id,
              'room_label', v_grp_rec.room_label,
              'status', v_grp_rec.status,
              'is_group_primary', v_grp_rec.is_group_primary,
              'group_settlement_mode', v_grp_rec.group_settlement_mode,
              'nightly_tariff', v_grp_rec.nightly_tariff::float8,
              'nights', v_rm_nights,
              'room_tariff_total', v_rm_tariff::float8,
              'delivered_orders_count', v_rm_deliv_cnt,
              'delivered_orders_total', v_rm_deliv_tot::float8,
              'pending_orders_count', v_rm_pend_cnt,
              'pending_orders_total', v_rm_pend_tot::float8,
              'bill_adjustment_amount', COALESCE(v_grp_rec.bill_adjustment_amount, 0)::float8,
              'bill_adjustment_reason', v_grp_rec.bill_adjustment_reason,
              'room_total', v_rm_total::float8,
              'orders', v_grp_orders
            )
          );
        END LOOP;

        v_group_billing := jsonb_build_object(
          'stay_group_id', v_stay.stay_group_id,
          'total_rooms_count', v_grp_total_cnt,
          'active_rooms_count', v_grp_active_cnt,
          'combined_room_tariff_total', v_grp_tariff::float8,
          'combined_delivered_orders_total', v_grp_deliv::float8,
          'combined_pending_orders_total', v_grp_pend::float8,
          'combined_adjustments_total', v_grp_adj::float8,
          'combined_advance_paid', v_grp_adv::float8,
          'separately_settled_total', v_grp_sep::float8,
          'contested_orders_count', v_grp_contest_cnt,
          'estimated_group_balance_due', GREATEST(0, v_grp_tariff + v_grp_deliv + v_grp_adj - v_grp_sep - v_grp_adv)::float8,
          'rooms', v_grp_rooms
        );
      END IF;
    END IF;

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id, 'department', o.department, 'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind, 'status', o.status,
          'source', o.source,
          'contest_status', o.contest_status,
          'contest_reason', o.contest_reason,
          'contest_resolution_note', o.contest_resolution_note,
          'total_amount', o.total_amount::float8, 'note', o.note,
          'moved_from_room_label', o.moved_from_room_label, 'scheduled_slot', o.scheduled_slot,
          'eta_minutes', o.eta_minutes,
          'estimated_ready_at', public._fmt_utc_iso(o.estimated_ready_at),
          'is_held', COALESCE(o.is_held, false),
          'removed_items', COALESCE(o.removed_items, '[]'::jsonb),
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'menu_item_id', NULLIF(elem->>'menu_item_id', ''),
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
                'unit_price', COALESCE((elem->>'unit_price')::float8, 0),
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
    WHERE o.hotel_id = p_hotel_id AND o.stay_id = v_stay.id;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id, 'department', o.department, 'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind, 'status', o.status,
          'source', o.source,
          'contest_status', o.contest_status,
          'contest_reason', o.contest_reason,
          'contest_resolution_note', o.contest_resolution_note,
          'total_amount', o.total_amount::float8, 'note', o.note,
          'moved_from_room_label', o.moved_from_room_label, 'scheduled_slot', o.scheduled_slot,
          'eta_minutes', o.eta_minutes,
          'estimated_ready_at', public._fmt_utc_iso(o.estimated_ready_at),
          'is_held', COALESCE(o.is_held, false),
          'removed_items', COALESCE(o.removed_items, '[]'::jsonb),
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'menu_item_id', NULLIF(elem->>'menu_item_id', ''),
                'name', COALESCE(elem->>'name', 'Item'),
                'quantity', COALESCE((elem->>'quantity')::integer, 1),
                'unit_price', COALESCE((elem->>'unit_price')::float8, 0),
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
    WHERE o.hotel_id = p_hotel_id AND o.room_id = p_room_id AND o.stay_id IS NULL
      AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = v_today;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id, 'room_id', b.room_id, 'guest_name', b.guest_name,
        'guest_phone_e164', b.guest_phone_e164, 'check_in_date', b.check_in_date,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'planned_checkout_date', b.planned_checkout_date,
        'quoted_tariff', b.quoted_tariff::float8, 'advance_paid', b.advance_paid::float8,
        'advance_payment_mode', b.advance_payment_mode, 'status', b.status
      ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_upcoming_bookings
  FROM public.bookings b
  WHERE b.hotel_id = p_hotel_id AND b.status = 'confirmed' AND b.check_in_date >= v_today
    AND (b.room_id = p_room_id OR b.room_id IS NULL);

  RETURN jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id, 'label', v_room.label, 'tier', v_room.tier, 'status', v_room.status,
      'grid_order', v_room.grid_order,
      'floor_rate_off_season', v_room.floor_rate_off_season::float8,
      'floor_rate_peak_season', v_room.floor_rate_peak_season::float8,
      'short_code', v_short_code
    ),
    'active_season', v_hotel.active_season,
    'hotel_meta', jsonb_build_object(
      'name', v_hotel.name, 'wifi_ssid', v_hotel.wifi_ssid,
      'upi_vpa', v_hotel.upi_vpa, 'reception_phone', v_hotel.reception_phone
    ),
    'active_stay', v_active_stay_json,
    'pending_self_checkin', v_pending_json,
    'room_orders', v_room_orders,
    'hotel_menu_items', v_hotel_menu_items,
    'available_rooms', v_available_rooms,
    'billing_summary', v_billing_summary,
    'group_billing_summary', v_group_billing,
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;

-- =========================================================================
-- 10. UPDATE get_owner_checkin_records (Owner ONLY) +
--     NEW get_checkin_register_records (Owner + Front Desk; financials masked for Desk)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_checkin_register_records(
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
  v_role public.staff_role;
  v_is_owner BOOLEAN;
  v_search TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_search, '')), '');
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_tz TEXT;
  v_records JSONB;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);
  v_is_owner := (v_role = 'owner');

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
        'stay_group_id', s.stay_group_id,
        'is_group_primary', s.is_group_primary,
        'group_rooms_count', CASE
          WHEN s.stay_group_id IS NULL THEN 1
          ELSE (SELECT COUNT(*)::integer FROM public.stays sg WHERE sg.hotel_id = p_hotel_id AND sg.stay_group_id = s.stay_group_id)
        END,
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
        'staff_note', s.staff_note,
        'additional_guests', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', sag.id,
              'full_name', sag.full_name,
              'id_type', sag.id_type,
              'id_front_path', sag.id_front_path,
              'id_back_path', sag.id_back_path,
              'signature_path', sag.signature_path
            ) ORDER BY sag.sort_order, sag.created_at
          )
          FROM public.stay_additional_guests sag
          WHERE sag.stay_id = s.id AND sag.hotel_id = p_hotel_id
        ), '[]'::jsonb),
        'nightly_tariff', CASE WHEN v_is_owner THEN s.nightly_tariff::float8 ELSE NULL END,
        'advance_paid', CASE WHEN v_is_owner THEN s.advance_paid::float8 ELSE NULL END,
        'advance_payment_mode', CASE WHEN v_is_owner THEN s.advance_payment_mode::text ELSE NULL END,
        'bill_adjustment_amount', CASE WHEN v_is_owner THEN COALESCE(s.bill_adjustment_amount, 0)::float8 ELSE NULL END,
        'bill_adjustment_reason', CASE WHEN v_is_owner THEN s.bill_adjustment_reason ELSE NULL END,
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
        OR COALESCE(st.staff_note, '') ILIKE '%' || v_search || '%'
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

REVOKE ALL ON FUNCTION public.get_checkin_register_records(UUID, TEXT, INTEGER, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_checkin_register_records(UUID, TEXT, INTEGER, DATE, DATE) TO authenticated;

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
BEGIN
  -- STRICTLY Owner ONLY — Front Desk, Kitchen & other hotels receive 42501
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);
  RETURN public.get_checkin_register_records(p_hotel_id, p_search, p_limit, p_from_date, p_to_date);
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER, DATE, DATE) TO authenticated;

-- =========================================================================
-- 11. NEW RPC: update_stay_register_record (Owner + Front Desk)
--     Edits non-financial guest register details, IDs/signature, co-guests,
--     and internal staff_note. Always appends immutable before->after diff
--     with actor name & role to hotel_activity_logs.
-- =========================================================================

CREATE OR REPLACE FUNCTION public.update_stay_register_record(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_patch JSONB,
  p_additional_guests JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_actor_name TEXT;
  v_stay public.stays%ROWTYPE;
  v_room_label TEXT;
  v_hotel_prefix TEXT := p_hotel_id::text || '/';
  v_pending_prefix TEXT;
  v_changes JSONB := '{}'::jsonb;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
  v_new_name TEXT;
  v_new_father TEXT;
  v_new_phone TEXT;
  v_new_nat TEXT;
  v_new_addr TEXT;
  v_new_from TEXT;
  v_new_to TEXT;
  v_new_veh TEXT;
  v_new_id_type TEXT;
  v_new_front TEXT;
  v_new_back TEXT;
  v_new_sig TEXT;
  v_new_note TEXT;
  v_new_men INTEGER;
  v_new_women INTEGER;
  v_new_boys INTEGER;
  v_new_girls INTEGER;
  v_new_guest_count INTEGER;
  v_old_co_count INTEGER := 0;
  v_new_co_count INTEGER := 0;
  v_valid_co JSONB := NULL;
  v_front_ok BOOLEAN;
  v_back_ok BOOLEAN;
  v_sig_ok BOOLEAN;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_PATCH' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.label INTO v_room_label FROM public.rooms r WHERE r.id = v_stay.room_id;
  SELECT 'pending/' || h.checkin_short_code || '/' INTO v_pending_prefix FROM public.hotels h WHERE h.id = p_hotel_id;
  SELECT COALESCE(NULLIF(pg_catalog.btrim(u.full_name), ''), initcap(replace(v_role::text, '_', ' ')))
    INTO v_actor_name
  FROM public.users u
  WHERE u.id = auth.uid();

  v_new_name := CASE WHEN p_patch ? 'guest_name' THEN pg_catalog.btrim(COALESCE(p_patch->>'guest_name', '')) ELSE v_stay.guest_name END;
  IF v_new_name = '' THEN
    RAISE EXCEPTION 'GUEST_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;

  v_new_phone := CASE WHEN p_patch ? 'guest_phone_e164' THEN pg_catalog.btrim(COALESCE(p_patch->>'guest_phone_e164', '')) ELSE v_stay.guest_phone_e164 END;
  IF v_new_phone !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  v_new_father := CASE WHEN p_patch ? 'father_name' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'father_name', '')), '') ELSE v_stay.father_name END;
  v_new_nat := CASE WHEN p_patch ? 'nationality' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'nationality', '')), '') ELSE v_stay.nationality END;
  v_new_addr := CASE WHEN p_patch ? 'guest_address' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'guest_address', '')), '') ELSE v_stay.guest_address END;
  v_new_from := CASE WHEN p_patch ? 'coming_from' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'coming_from', '')), '') ELSE v_stay.coming_from END;
  v_new_to := CASE WHEN p_patch ? 'going_to' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'going_to', '')), '') ELSE v_stay.going_to END;
  v_new_veh := CASE WHEN p_patch ? 'vehicle_number' THEN NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_patch->>'vehicle_number', ''))), '') ELSE v_stay.vehicle_number END;
  v_new_id_type := CASE WHEN p_patch ? 'id_type' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'id_type', '')), '') ELSE v_stay.id_type END;
  v_new_front := CASE WHEN p_patch ? 'id_front_path' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'id_front_path', '')), '') ELSE v_stay.id_front_path END;
  v_new_back := CASE WHEN p_patch ? 'id_back_path' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'id_back_path', '')), '') ELSE v_stay.id_back_path END;
  v_new_sig := CASE WHEN p_patch ? 'signature_path' THEN NULLIF(pg_catalog.btrim(COALESCE(p_patch->>'signature_path', '')), '') ELSE v_stay.signature_path END;
  v_new_note := CASE WHEN p_patch ? 'staff_note' THEN NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_patch->>'staff_note', '')), 1000), '') ELSE v_stay.staff_note END;

  IF v_new_id_type IS NOT NULL AND v_new_id_type NOT IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id') THEN
    RAISE EXCEPTION 'INVALID_ID_TYPE' USING ERRCODE = '22023';
  END IF;

  -- Validate updated KYC paths belong to this hotel
  IF p_patch ? 'id_front_path' AND v_new_front IS NOT NULL THEN
    v_front_ok := (pg_catalog.strpos(v_new_front, '..') = 0) AND (
      pg_catalog.left(v_new_front, pg_catalog.length(v_hotel_prefix)) = v_hotel_prefix
      OR pg_catalog.left(v_new_front, pg_catalog.length(v_pending_prefix)) = v_pending_prefix
    );
    IF NOT v_front_ok THEN RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023'; END IF;
  END IF;
  IF p_patch ? 'id_back_path' AND v_new_back IS NOT NULL THEN
    v_back_ok := (pg_catalog.strpos(v_new_back, '..') = 0) AND (
      pg_catalog.left(v_new_back, pg_catalog.length(v_hotel_prefix)) = v_hotel_prefix
      OR pg_catalog.left(v_new_back, pg_catalog.length(v_pending_prefix)) = v_pending_prefix
    );
    IF NOT v_back_ok THEN RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023'; END IF;
  END IF;
  IF p_patch ? 'signature_path' AND v_new_sig IS NOT NULL THEN
    v_sig_ok := (pg_catalog.strpos(v_new_sig, '..') = 0) AND (
      pg_catalog.left(v_new_sig, pg_catalog.length(v_hotel_prefix)) = v_hotel_prefix
      OR pg_catalog.left(v_new_sig, pg_catalog.length(v_pending_prefix)) = v_pending_prefix
    );
    IF NOT v_sig_ok THEN RAISE EXCEPTION 'INVALID_KYC_PATH' USING ERRCODE = '22023'; END IF;
  END IF;

  v_new_men := CASE WHEN p_patch ? 'men_count' THEN COALESCE((p_patch->>'men_count')::integer, 0) ELSE v_stay.men_count END;
  v_new_women := CASE WHEN p_patch ? 'women_count' THEN COALESCE((p_patch->>'women_count')::integer, 0) ELSE v_stay.women_count END;
  v_new_boys := CASE WHEN p_patch ? 'boys_count' THEN COALESCE((p_patch->>'boys_count')::integer, 0) ELSE v_stay.boys_count END;
  v_new_girls := CASE WHEN p_patch ? 'girls_count' THEN COALESCE((p_patch->>'girls_count')::integer, 0) ELSE v_stay.girls_count END;

  IF v_new_men < 0 OR v_new_men > 20 OR v_new_women < 0 OR v_new_women > 20 OR v_new_boys < 0 OR v_new_boys > 20 OR v_new_girls < 0 OR v_new_girls > 20 THEN
    RAISE EXCEPTION 'INVALID_GUEST_COUNT' USING ERRCODE = '22023';
  END IF;

  v_new_guest_count := CASE
    WHEN (v_new_men + v_new_women + v_new_boys + v_new_girls) > 0 THEN (v_new_men + v_new_women + v_new_boys + v_new_girls)
    ELSE v_stay.guest_count
  END;

  -- Build immutable before -> after diff
  IF v_new_name IS DISTINCT FROM v_stay.guest_name THEN
    v_changes := v_changes || jsonb_build_object('guest_name', jsonb_build_object('from', v_stay.guest_name, 'to', v_new_name));
    v_changed_fields := array_append(v_changed_fields, 'guest_name');
  END IF;
  IF v_new_phone IS DISTINCT FROM v_stay.guest_phone_e164 THEN
    v_changes := v_changes || jsonb_build_object('guest_phone_e164', jsonb_build_object('from', v_stay.guest_phone_e164, 'to', v_new_phone));
    v_changed_fields := array_append(v_changed_fields, 'guest_phone_e164');
  END IF;
  IF v_new_father IS DISTINCT FROM v_stay.father_name THEN
    v_changes := v_changes || jsonb_build_object('father_name', jsonb_build_object('from', v_stay.father_name, 'to', v_new_father));
    v_changed_fields := array_append(v_changed_fields, 'father_name');
  END IF;
  IF v_new_nat IS DISTINCT FROM v_stay.nationality THEN
    v_changes := v_changes || jsonb_build_object('nationality', jsonb_build_object('from', v_stay.nationality, 'to', v_new_nat));
    v_changed_fields := array_append(v_changed_fields, 'nationality');
  END IF;
  IF v_new_addr IS DISTINCT FROM v_stay.guest_address THEN
    v_changes := v_changes || jsonb_build_object('guest_address', jsonb_build_object('from', v_stay.guest_address, 'to', v_new_addr));
    v_changed_fields := array_append(v_changed_fields, 'guest_address');
  END IF;
  IF v_new_from IS DISTINCT FROM v_stay.coming_from THEN
    v_changes := v_changes || jsonb_build_object('coming_from', jsonb_build_object('from', v_stay.coming_from, 'to', v_new_from));
    v_changed_fields := array_append(v_changed_fields, 'coming_from');
  END IF;
  IF v_new_to IS DISTINCT FROM v_stay.going_to THEN
    v_changes := v_changes || jsonb_build_object('going_to', jsonb_build_object('from', v_stay.going_to, 'to', v_new_to));
    v_changed_fields := array_append(v_changed_fields, 'going_to');
  END IF;
  IF v_new_veh IS DISTINCT FROM v_stay.vehicle_number THEN
    v_changes := v_changes || jsonb_build_object('vehicle_number', jsonb_build_object('from', v_stay.vehicle_number, 'to', v_new_veh));
    v_changed_fields := array_append(v_changed_fields, 'vehicle_number');
  END IF;
  IF v_new_id_type IS DISTINCT FROM v_stay.id_type THEN
    v_changes := v_changes || jsonb_build_object('id_type', jsonb_build_object('from', v_stay.id_type, 'to', v_new_id_type));
    v_changed_fields := array_append(v_changed_fields, 'id_type');
  END IF;
  IF v_new_front IS DISTINCT FROM v_stay.id_front_path THEN
    v_changes := v_changes || jsonb_build_object('id_front_path', jsonb_build_object('from', v_stay.id_front_path, 'to', v_new_front));
    v_changed_fields := array_append(v_changed_fields, 'id_front_path');
  END IF;
  IF v_new_back IS DISTINCT FROM v_stay.id_back_path THEN
    v_changes := v_changes || jsonb_build_object('id_back_path', jsonb_build_object('from', v_stay.id_back_path, 'to', v_new_back));
    v_changed_fields := array_append(v_changed_fields, 'id_back_path');
  END IF;
  IF v_new_sig IS DISTINCT FROM v_stay.signature_path THEN
    v_changes := v_changes || jsonb_build_object('signature_path', jsonb_build_object('from', v_stay.signature_path, 'to', v_new_sig));
    v_changed_fields := array_append(v_changed_fields, 'signature_path');
  END IF;
  IF v_new_note IS DISTINCT FROM v_stay.staff_note THEN
    v_changes := v_changes || jsonb_build_object('staff_note', jsonb_build_object('from', v_stay.staff_note, 'to', v_new_note));
    v_changed_fields := array_append(v_changed_fields, 'staff_note');
  END IF;
  IF v_new_men IS DISTINCT FROM v_stay.men_count OR v_new_women IS DISTINCT FROM v_stay.women_count
     OR v_new_boys IS DISTINCT FROM v_stay.boys_count OR v_new_girls IS DISTINCT FROM v_stay.girls_count THEN
    v_changes := v_changes || jsonb_build_object(
      'demographics', jsonb_build_object(
        'from', jsonb_build_object('men', v_stay.men_count, 'women', v_stay.women_count, 'boys', v_stay.boys_count, 'girls', v_stay.girls_count),
        'to', jsonb_build_object('men', v_new_men, 'women', v_new_women, 'boys', v_new_boys, 'girls', v_new_girls)
      )
    );
    v_changed_fields := array_append(v_changed_fields, 'demographics');
  END IF;

  IF p_additional_guests IS NOT NULL THEN
    v_valid_co := public._validate_additional_guests_json(
      p_additional_guests,
      ARRAY[v_hotel_prefix, v_pending_prefix],
      false
    );
    SELECT COUNT(*)::integer INTO v_old_co_count
    FROM public.stay_additional_guests WHERE stay_id = v_stay.id AND hotel_id = p_hotel_id;

    v_new_co_count := public._replace_stay_additional_guests(p_hotel_id, v_stay.id, v_valid_co);
    v_changes := v_changes || jsonb_build_object(
      'additional_guests', jsonb_build_object(
        'from_count', v_old_co_count,
        'to_count', v_new_co_count,
        'names', COALESCE((SELECT jsonb_agg(e->>'full_name') FROM jsonb_array_elements(v_valid_co) e), '[]'::jsonb)
      )
    );
    v_changed_fields := array_append(v_changed_fields, 'additional_guests');
  END IF;

  UPDATE public.stays
  SET guest_name = v_new_name,
      guest_phone_e164 = v_new_phone,
      father_name = v_new_father,
      nationality = v_new_nat,
      guest_address = v_new_addr,
      coming_from = v_new_from,
      going_to = v_new_to,
      vehicle_number = v_new_veh,
      id_type = v_new_id_type,
      id_front_path = v_new_front,
      id_back_path = v_new_back,
      signature_path = v_new_sig,
      staff_note = v_new_note,
      men_count = v_new_men,
      women_count = v_new_women,
      boys_count = v_new_boys,
      girls_count = v_new_girls,
      guest_count = v_new_guest_count
  WHERE id = v_stay.id;

  IF array_length(v_changed_fields, 1) > 0 THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, v_stay.room_id, v_stay.id, auth.uid(), v_role,
      'stay_register_edited', 'amber',
      COALESCE(v_actor_name, 'Staff') || ' (' || v_role::text || ') edited Room ' || COALESCE(v_room_label, '?') || ' record: ' || array_to_string(v_changed_fields, ', '),
      jsonb_build_object(
        'actor_name', COALESCE(v_actor_name, 'Staff'),
        'actor_role', v_role::text,
        'changed_fields', to_jsonb(v_changed_fields),
        'diff', v_changes
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'changed_fields', to_jsonb(v_changed_fields),
    'actor_name', COALESCE(v_actor_name, 'Staff'),
    'actor_role', v_role::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_stay_register_record(UUID, UUID, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_stay_register_record(UUID, UUID, JSONB, JSONB) TO authenticated;
