-- 0019: Step 6C — Digital Guest Register, Private guest-kyc Storage Bucket, Hotel Self-Check-in QR & Owner Records

-- =========================================================================
-- 1. HOTEL SELF-CHECK-IN SHORT CODE (IMMUTABLE RECEPTION COUNTER QR)
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS checkin_short_code TEXT;

UPDATE public.hotels
SET checkin_short_code = 'h-' || pg_catalog.encode(extensions.gen_random_bytes(4), 'hex')
WHERE checkin_short_code IS NULL;

ALTER TABLE public.hotels
  ALTER COLUMN checkin_short_code SET DEFAULT ('h-' || pg_catalog.encode(extensions.gen_random_bytes(4), 'hex')),
  ALTER COLUMN checkin_short_code SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.hotels'::regclass
      AND conname = 'uq_hotels_checkin_short_code'
  ) THEN
    ALTER TABLE public.hotels
      ADD CONSTRAINT uq_hotels_checkin_short_code UNIQUE (checkin_short_code);
  END IF;
END;
$$;

-- =========================================================================
-- 2. GUEST / POLICE REGISTER COLUMNS ON public.stays
-- =========================================================================

ALTER TABLE public.stays
  ADD COLUMN IF NOT EXISTS father_name TEXT,
  ADD COLUMN IF NOT EXISTS nationality TEXT DEFAULT 'Indian',
  ADD COLUMN IF NOT EXISTS guest_address TEXT,
  ADD COLUMN IF NOT EXISTS checkin_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS checkout_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS coming_from TEXT,
  ADD COLUMN IF NOT EXISTS going_to TEXT,
  ADD COLUMN IF NOT EXISTS id_type TEXT,
  ADD COLUMN IF NOT EXISTS id_front_path TEXT,
  ADD COLUMN IF NOT EXISTS id_back_path TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_number TEXT,
  ADD COLUMN IF NOT EXISTS signature_path TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.stays'::regclass
      AND conname = 'chk_stays_id_type'
  ) THEN
    ALTER TABLE public.stays
      ADD CONSTRAINT chk_stays_id_type CHECK (
        id_type IS NULL OR id_type IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id')
      );
  END IF;
END;
$$;

-- =========================================================================
-- 3. SELF CHECK-IN REQUESTS TABLE & desk_nudges UPDATE
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.self_checkin_requests (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id),
  booking_id UUID REFERENCES public.bookings(id),
  checkin_mode TEXT NOT NULL CHECK (checkin_mode IN ('walk_in', 'booking')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  guest_name TEXT NOT NULL,
  father_name TEXT NOT NULL,
  nationality TEXT NOT NULL,
  guest_address TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  checkin_datetime TIMESTAMPTZ NOT NULL,
  checkout_datetime TIMESTAMPTZ NOT NULL,
  coming_from TEXT NOT NULL,
  going_to TEXT NOT NULL,
  id_type TEXT NOT NULL CHECK (id_type IN ('aadhaar', 'passport', 'driving_licence', 'voter_id', 'govt_id')),
  id_front_path TEXT NOT NULL,
  id_back_path TEXT,
  vehicle_number TEXT,
  no_vehicle BOOLEAN NOT NULL DEFAULT false,
  signature_path TEXT NOT NULL,
  approved_stay_id UUID REFERENCES public.stays(id),
  reviewed_by UUID REFERENCES public.users(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_self_checkin_id_back CHECK (
    id_type = 'passport' OR NULLIF(pg_catalog.btrim(COALESCE(id_back_path, '')), '') IS NOT NULL
  ),
  CONSTRAINT chk_self_checkin_vehicle CHECK (
    no_vehicle = true OR NULLIF(pg_catalog.btrim(COALESCE(vehicle_number, '')), '') IS NOT NULL
  ),
  CONSTRAINT chk_self_checkin_dates CHECK (checkout_datetime > checkin_datetime)
);

CREATE INDEX IF NOT EXISTS idx_self_checkin_hotel_status
  ON public.self_checkin_requests (hotel_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_self_checkin_room_pending
  ON public.self_checkin_requests (room_id, created_at DESC)
  WHERE status = 'pending';

ALTER TABLE public.self_checkin_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS self_checkin_owner_desk_select ON public.self_checkin_requests;
CREATE POLICY self_checkin_owner_desk_select
  ON public.self_checkin_requests
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hotel_memberships hm
      WHERE hm.hotel_id = self_checkin_requests.hotel_id
        AND hm.user_id = auth.uid()
        AND hm.status = 'active'
        AND hm.role IN ('owner', 'front_desk')
    )
  );

REVOKE ALL ON public.self_checkin_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.self_checkin_requests TO authenticated;

ALTER TABLE public.self_checkin_requests REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'self_checkin_requests'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.self_checkin_requests';
  END IF;
END;
$$;

-- Widen desk_nudges.nudge_type CHECK constraint to include self_checkin_approval
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.desk_nudges'::regclass
      AND c.contype = 'c'
      AND a.attname = 'nudge_type'
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE public.desk_nudges DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.desk_nudges
    ADD CONSTRAINT chk_desk_nudges_nudge_type
    CHECK (nudge_type IN ('vacant_qr_checkin', 'overstay_checkout_due', 'order_late_nudge', 'self_checkin_approval'));
END;
$$;

-- =========================================================================
-- 4. PRIVATE guest-kyc STORAGE BUCKET & STRICT RLS ON storage.objects
-- =========================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'guest-kyc',
  'guest-kyc',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- SECURITY DEFINER boolean helpers so storage.objects RLS works cleanly even though
-- anon intentionally has zero direct SELECT privileges on public.hotels.
CREATE OR REPLACE FUNCTION public._is_valid_hotel_checkin_code(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.hotels h WHERE h.checkin_short_code = p_code
  );
$$;

REVOKE ALL ON FUNCTION public._is_valid_hotel_checkin_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._is_valid_hotel_checkin_code(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public._can_insert_staff_kyc(p_object_name TEXT)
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
      AND hm.hotel_id::text = pg_catalog.split_part(p_object_name, '/', 1)
  );
$$;

REVOKE ALL ON FUNCTION public._can_insert_staff_kyc(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_insert_staff_kyc(TEXT) TO authenticated;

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
      AND hm.role = 'owner'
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
  )
  OR EXISTS (
    SELECT 1
    FROM public.hotel_memberships hm
    JOIN public.self_checkin_requests scr ON scr.hotel_id = hm.hotel_id
    WHERE hm.user_id = auth.uid()
      AND hm.status = 'active'
      AND hm.role = 'front_desk'
      AND scr.status = 'pending'
      AND p_object_name IN (scr.id_front_path, scr.id_back_path, scr.signature_path)
  );
$$;

REVOKE ALL ON FUNCTION public._can_select_guest_kyc(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_select_guest_kyc(TEXT) TO authenticated;

DROP POLICY IF EXISTS guest_kyc_anon_insert ON storage.objects;
CREATE POLICY guest_kyc_anon_insert
  ON storage.objects
  FOR INSERT
  TO anon
  WITH CHECK (
    bucket_id = 'guest-kyc'
    AND name ~ '^pending/h-[0-9a-f]{8}/[0-9a-f-]+/(id-front|id-back|signature)(-[a-z0-9]+)?\.(jpg|jpeg|png|webp)$'
    AND public._is_valid_hotel_checkin_code(pg_catalog.split_part(name, '/', 2))
  );

DROP POLICY IF EXISTS guest_kyc_staff_insert ON storage.objects;
CREATE POLICY guest_kyc_staff_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'guest-kyc'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]+/(id-front|id-back|signature)(-[a-z0-9]+)?\.(jpg|jpeg|png|webp)$'
    AND public._can_insert_staff_kyc(name)
  );

DROP POLICY IF EXISTS guest_kyc_owner_select ON storage.objects;
DROP POLICY IF EXISTS guest_kyc_desk_pending_select ON storage.objects;
DROP POLICY IF EXISTS guest_kyc_auth_select ON storage.objects;
CREATE POLICY guest_kyc_auth_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'guest-kyc'
    AND public._can_select_guest_kyc(name)
  );

-- =========================================================================
-- 5. PUBLIC / GUEST SELF-CHECK-IN RPCs (anon + authenticated)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.resolve_hotel_checkin_qr(
  p_checkin_short_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code TEXT := pg_catalog.btrim(COALESCE(p_checkin_short_code, ''));
  v_hotel public.hotels%ROWTYPE;
  v_today DATE;
  v_rooms JSONB;
BEGIN
  IF v_code = '' THEN
    RAISE EXCEPTION 'HOTEL_QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_hotel
  FROM public.hotels h
  WHERE h.checkin_short_code = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'label', r.label,
        'tier', r.tier,
        'status', r.status,
        'has_confirmed_booking', (bk.id IS NOT NULL),
        'booking_preview', CASE
          WHEN bk.id IS NOT NULL THEN jsonb_build_object(
            'booking_id', bk.id,
            'guest_name', bk.guest_name,
            'masked_phone', '******' || pg_catalog.right(bk.guest_phone_e164, 4),
            'check_in_date', bk.check_in_date,
            'planned_checkout_date', bk.planned_checkout_date
          )
          ELSE NULL
        END
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_rooms
  FROM public.rooms r
  LEFT JOIN LATERAL (
    SELECT b.id, b.guest_name, b.guest_phone_e164, b.check_in_date, b.planned_checkout_date
    FROM public.bookings b
    WHERE b.hotel_id = v_hotel.id
      AND b.room_id = r.id
      AND b.status = 'confirmed'
      AND b.check_in_date <= v_today + 1
      AND b.planned_checkout_date >= v_today
    ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    LIMIT 1
  ) bk ON true
  WHERE r.hotel_id = v_hotel.id
    AND r.is_active = true
    AND r.status IN ('vacant', 'cleaning')
    AND NOT EXISTS (
      SELECT 1 FROM public.stays s
      WHERE s.room_id = r.id AND s.status = 'active'
    );

  RETURN jsonb_build_object(
    'hotel_id', v_hotel.id,
    'hotel_name', v_hotel.name,
    'city', v_hotel.city,
    'checkin_short_code', v_hotel.checkin_short_code,
    'reception_phone', v_hotel.reception_phone,
    'rooms', v_rooms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_hotel_checkin_qr(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_hotel_checkin_qr(TEXT) TO anon, authenticated;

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
  p_no_vehicle BOOLEAN DEFAULT false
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
    checkin_datetime, checkout_datetime, coming_from, going_to,
    id_type, id_front_path, id_back_path,
    vehicle_number, no_vehicle, signature_path
  ) VALUES (
    v_hotel.id, v_room.id,
    CASE WHEN v_mode = 'booking' THEN p_booking_id ELSE NULL END,
    v_mode, 'pending',
    v_name, v_father, v_nat, v_addr, v_phone,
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

REVOKE ALL ON FUNCTION public.submit_self_checkin_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_self_checkin_request(TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, BOOLEAN) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_self_checkin_status(
  p_checkin_short_code TEXT,
  p_request_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code TEXT := pg_catalog.btrim(COALESCE(p_checkin_short_code, ''));
  v_hotel public.hotels%ROWTYPE;
  v_req public.self_checkin_requests%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_short_code TEXT := NULL;
  v_qr_ver INTEGER := NULL;
BEGIN
  SELECT * INTO v_hotel
  FROM public.hotels h
  WHERE h.checkin_short_code = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_req
  FROM public.self_checkin_requests scr
  WHERE scr.id = p_request_id
    AND scr.hotel_id = v_hotel.id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SELF_CHECKIN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = v_req.room_id;

  IF v_req.status = 'approved' THEN
    SELECT qs.short_code INTO v_short_code
    FROM public.qr_shortlinks qs
    WHERE qs.room_id = v_req.room_id
      AND qs.hotel_id = v_hotel.id
    LIMIT 1;
    v_qr_ver := v_room.qr_session_version;
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'status', v_req.status,
    'room_label', COALESCE(v_room.label, ''),
    'room_short_code', v_short_code,
    'room_qr_session_version', v_qr_ver,
    'rejection_reason', v_req.rejection_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_self_checkin_status(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_self_checkin_status(TEXT, UUID) TO anon, authenticated;

-- =========================================================================
-- 6. STAFF APPROVAL / REJECTION RPCs (OWNER & FRONT DESK ONLY)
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

  INSERT INTO public.stays (
    hotel_id, room_id, booking_id, guest_name, guest_phone_e164,
    guest_count, source, nightly_tariff, advance_paid, advance_payment_mode,
    return_code_id, status, checked_in_at, planned_checkout_date,
    checked_in_by, client_recorded_at, server_received_at, is_backfilled,
    father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
    coming_from, going_to, id_type, id_front_path, id_back_path,
    vehicle_number, signature_path, had_qr_activity
  ) VALUES (
    p_hotel_id, v_room.id, v_req.booking_id, v_req.guest_name, v_req.guest_phone_e164,
    GREATEST(1, LEAST(20, COALESCE(p_guest_count, 2))), v_source,
    p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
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

CREATE OR REPLACE FUNCTION public.reject_self_checkin_request(
  p_hotel_id UUID,
  p_request_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_req public.self_checkin_requests%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_clean_reason TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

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

  SELECT * INTO v_room FROM public.rooms WHERE id = v_req.room_id;

  UPDATE public.self_checkin_requests
  SET status = 'rejected',
      rejection_reason = v_clean_reason,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = v_req.id;

  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = now()
  WHERE hotel_id = p_hotel_id
    AND room_id = v_req.room_id
    AND nudge_type = 'self_checkin_approval'
    AND is_resolved = false;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_req.room_id, auth.uid(), v_role,
    'self_checkin_rejected', 'info',
    'Rejected self check-in for ' || v_req.guest_name || ' in Room ' || COALESCE(v_room.label, ''),
    jsonb_build_object('request_id', v_req.id, 'reason', v_clean_reason)
  );

  RETURN jsonb_build_object(
    'rejected', true,
    'request_id', v_req.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_self_checkin_request(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_self_checkin_request(UUID, UUID, TEXT) TO authenticated;

-- =========================================================================
-- 7. UPDATE create_checkin (DROP 14-arg overload, recreate with optional p_register_data JSONB)
-- =========================================================================

DROP FUNCTION IF EXISTS public.create_checkin(
  UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID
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
    checked_in_by, client_recorded_at, server_received_at, is_backfilled, mutation_uuid,
    father_name, nationality, guest_address, checkin_datetime, checkout_datetime,
    coming_from, going_to, id_type, id_front_path, id_back_path,
    vehicle_number, signature_path
  ) VALUES (
    p_hotel_id, p_room_id, p_booking_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    p_guest_count, p_source, p_nightly_tariff, p_advance_paid, p_advance_payment_mode,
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

REVOKE ALL ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_checkin(UUID, UUID, TEXT, TEXT, NUMERIC, DATE, public.stay_source, INTEGER, NUMERIC, public.payment_mode, UUID, TEXT, TIMESTAMPTZ, UUID, JSONB) TO authenticated;

-- =========================================================================
-- 8. OWNER-ONLY DIGITAL GUEST REGISTER RPC (Desk & Kitchen get 42501)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_checkin_records(
  p_hotel_id UUID,
  p_search TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50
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
  v_records JSONB;
BEGIN
  -- STRICTLY Owner ONLY — Front Desk, Kitchen & other hotels receive 42501
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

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
      ) ORDER BY s.checked_in_at DESC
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
        v_search IS NULL
        OR st.guest_name ILIKE '%' || v_search || '%'
        OR st.guest_phone_e164 ILIKE '%' || v_search || '%'
        OR rm.label ILIKE '%' || v_search || '%'
        OR COALESCE(st.father_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(st.vehicle_number, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY st.checked_in_at DESC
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

REVOKE ALL ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_checkin_records(UUID, TEXT, INTEGER) TO authenticated;

-- =========================================================================
-- 9. ENRICH get_room_operational_detail WITH pending_self_checkin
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

-- =========================================================================
-- 10. ENRICH get_role_home_payload WITH checkin_short_code & pending_checkins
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
  v_pending_checkins JSONB;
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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', scr.id,
        'room_id', scr.room_id,
        'room_label', r_sc.label,
        'guest_name', scr.guest_name,
        'checkin_mode', scr.checkin_mode,
        'created_at', public._fmt_utc_iso(scr.created_at)
      ) ORDER BY scr.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_pending_checkins
  FROM public.self_checkin_requests scr
  JOIN public.rooms r_sc ON r_sc.id = scr.room_id
  WHERE scr.hotel_id = p_hotel_id
    AND scr.status = 'pending';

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
          'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at),
          'pending_checkin_count', COALESCE(sc_pending.cnt, 0)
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
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS cnt
      FROM public.self_checkin_requests scr
      WHERE scr.hotel_id = p_hotel_id
        AND scr.room_id = r.id
        AND scr.status = 'pending'
    ) sc_pending ON true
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
      'checkin_short_code', v_hotel.checkin_short_code,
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
      'pending_checkins', v_pending_checkins,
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
        'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at),
        'pending_checkin_count', COALESCE(sc_pending.cnt, 0)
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
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS cnt
    FROM public.self_checkin_requests scr
    WHERE scr.hotel_id = p_hotel_id
      AND scr.room_id = r.id
      AND scr.status = 'pending'
  ) sc_pending ON true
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
    'checkin_short_code', v_hotel.checkin_short_code,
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
    'pending_checkins', v_pending_checkins,
    'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;
