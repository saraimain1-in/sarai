-- 0014: Step 4.1 — Include immutable qr_shortlinks.short_code in get_room_operational_detail
-- Strictly Owner + Front Desk ONLY (Kitchen gets 42501; zero alerts/logs exposed).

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
    'room_orders', v_room_orders,
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;
