-- 0020: Step 6D — Date Range Filter (p_from_date / p_to_date) on get_owner_checkin_records
-- Drop previous 3-arg signature to prevent PostgreSQL overload ambiguity (42725).

DROP FUNCTION IF EXISTS public.get_owner_checkin_records(UUID, TEXT, INTEGER);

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
