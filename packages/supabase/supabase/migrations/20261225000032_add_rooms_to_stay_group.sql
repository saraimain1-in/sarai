-- 0032: Add room(s) to an existing active stay/group (mid-stay or fixing single-room check-in mistake)
-- Strictly additive: adds one RPC public.add_rooms_to_stay_group. Zero table alterations or deletions.

CREATE OR REPLACE FUNCTION public.add_rooms_to_stay_group(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_rooms JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_actor_name TEXT;
  v_hotel public.hotels%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_primary_room_label TEXT;
  v_group_id UUID;
  v_item JSONB;
  v_room_id UUID;
  v_room_tariff NUMERIC(10, 2);
  v_seen_rooms UUID[] := ARRAY[]::UUID[];
  v_norm_rooms JSONB := '[]'::jsonb;
  v_room public.rooms%ROWTYPE;
  v_co_guests JSONB := '[]'::jsonb;
  v_new_stay_id UUID;
  v_new_stay_token UUID;
  v_added_stays JSONB := '[]'::jsonb;
  v_added_labels TEXT[] := ARRAY[]::TEXT[];
  v_floor_rate NUMERIC(10, 2);
  v_alert_id UUID;
  v_total_rooms INTEGER;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF p_rooms IS NULL OR jsonb_typeof(p_rooms) <> 'array' OR jsonb_array_length(p_rooms) < 1 THEN
    RAISE EXCEPTION 'ROOMS_ARRAY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_rooms) > 10 THEN
    RAISE EXCEPTION 'TOO_MANY_ROOMS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id
    AND s.hotel_id = p_hotel_id
    AND s.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACTIVE_STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.label INTO v_primary_room_label FROM public.rooms r WHERE r.id = v_stay.room_id;

  SELECT COALESCE(NULLIF(pg_catalog.btrim(u.full_name), ''), initcap(replace(v_role::text, '_', ' ')))
    INTO v_actor_name
  FROM public.users u
  WHERE u.id = auth.uid();

  -- Validate requested rooms array
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rooms)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_ROOM_ENTRY' USING ERRCODE = '22023';
    END IF;
    v_room_id := (v_item->>'room_id')::uuid;
    v_room_tariff := (v_item->>'nightly_tariff')::numeric;

    IF v_room_id IS NULL THEN
      RAISE EXCEPTION 'ROOM_ID_REQUIRED' USING ERRCODE = '22023';
    END IF;
    IF v_room_tariff IS NULL OR v_room_tariff < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_AMOUNT_NOT_ALLOWED' USING ERRCODE = '22023';
    END IF;
    IF v_room_id = v_stay.room_id OR v_room_id = ANY(v_seen_rooms) THEN
      RAISE EXCEPTION 'DUPLICATE_ROOM_IN_GROUP' USING ERRCODE = '22023';
    END IF;

    v_seen_rooms := array_append(v_seen_rooms, v_room_id);
    v_norm_rooms := v_norm_rooms || jsonb_build_array(
      jsonb_build_object('room_id', v_room_id, 'nightly_tariff', v_room_tariff)
    );
  END LOOP;

  -- Lock all target rooms in deterministic UUID order
  PERFORM 1
  FROM public.rooms r
  WHERE r.id = ANY(v_seen_rooms)
    AND r.hotel_id = p_hotel_id
  ORDER BY r.id
  FOR UPDATE;

  -- Validate each room is active, not maintenance, and vacant
  FOR v_room_id IN SELECT unnest(v_seen_rooms)
  LOOP
    SELECT * INTO v_room FROM public.rooms WHERE id = v_room_id AND hotel_id = p_hotel_id;
    IF NOT FOUND OR NOT v_room.is_active THEN
      RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    IF v_room.status = 'maintenance' THEN
      RAISE EXCEPTION 'ROOM_DO_NOT_BOOK' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_room_id AND s.status = 'active') THEN
      RAISE EXCEPTION 'ROOM_ALREADY_OCCUPIED' USING ERRCODE = '23505';
    END IF;
  END LOOP;

  -- Ensure stay_group_id exists on the source stay (preserving its advance & primary flag)
  IF v_stay.stay_group_id IS NULL THEN
    v_group_id := pg_catalog.gen_random_uuid();
    UPDATE public.stays
    SET stay_group_id = v_group_id,
        is_group_primary = true
    WHERE id = v_stay.id;
  ELSE
    v_group_id := v_stay.stay_group_id;
  END IF;

  -- Snapshot co-guests from source stay to copy onto each added room
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'full_name', sag.full_name,
        'id_type', sag.id_type,
        'id_front_path', sag.id_front_path,
        'id_back_path', sag.id_back_path,
        'signature_path', sag.signature_path
      ) ORDER BY sag.sort_order, sag.created_at
    ),
    '[]'::jsonb
  )
  INTO v_co_guests
  FROM public.stay_additional_guests sag
  WHERE sag.hotel_id = p_hotel_id
    AND sag.stay_id = v_stay.id;

  -- Insert one stay per added room
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_norm_rooms)
  LOOP
    v_room_id := (v_item->>'room_id')::uuid;
    v_room_tariff := (v_item->>'nightly_tariff')::numeric;

    SELECT * INTO v_room FROM public.rooms WHERE id = v_room_id AND hotel_id = p_hotel_id;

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
      p_hotel_id, v_room.id, NULL, v_stay.guest_name, v_stay.guest_phone_e164,
      v_stay.guest_count, v_stay.men_count, v_stay.women_count, v_stay.boys_count, v_stay.girls_count,
      v_stay.source, v_room_tariff, 0, 'unpaid'::public.payment_mode,
      NULL, 'active', now(), v_stay.planned_checkout_date,
      auth.uid(), now(), now(), false,
      v_stay.father_name, v_stay.nationality, v_stay.guest_address, v_stay.checkin_datetime, v_stay.checkout_datetime,
      v_stay.coming_from, v_stay.going_to, v_stay.id_type, v_stay.id_front_path, v_stay.id_back_path,
      v_stay.vehicle_number, v_stay.signature_path,
      v_group_id, false, v_stay.staff_note
    )
    RETURNING id, stay_qr_token INTO v_new_stay_id, v_new_stay_token;

    PERFORM public._replace_stay_additional_guests(p_hotel_id, v_new_stay_id, v_co_guests);

    UPDATE public.rooms
    SET status = 'occupied', updated_at = now()
    WHERE id = v_room.id;

    UPDATE public.orders
    SET stay_id = v_new_stay_id
    WHERE hotel_id = p_hotel_id
      AND room_id = v_room.id
      AND stay_id IS NULL
      AND created_at >= now() - interval '60 minutes';

    UPDATE public.alerts
    SET status = 'resolved_auto',
        severity = 'info',
        stay_id = v_new_stay_id,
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
      AND nudge_type = 'vacant_qr_checkin'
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
        p_hotel_id, v_room.id, v_new_stay_id,
        'below_floor_tariff', 'crimson', 'open',
        'Room ' || v_room.label || ' added to group below ' || v_hotel.active_season::text || ' floor rate (₹' || v_room_tariff || ' < ₹' || v_floor_rate || ')',
        jsonb_build_object('season', v_hotel.active_season, 'tariff', v_room_tariff::float8, 'floor_rate', v_floor_rate::float8, 'stay_group_id', v_group_id)
      )
      RETURNING id INTO v_alert_id;

      PERFORM public._enqueue_owner_alert_fanout(
        p_hotel_id,
        v_alert_id,
        jsonb_build_object('alert_type', 'below_floor_tariff', 'severity', 'crimson', 'room_label', v_room.label, 'tariff', v_room_tariff::float8, 'floor_rate', v_floor_rate::float8)
      );
    END IF;

    v_added_labels := array_append(v_added_labels, v_room.label);
    v_added_stays := v_added_stays || jsonb_build_array(
      jsonb_build_object(
        'stay_id', v_new_stay_id,
        'room_id', v_room.id,
        'room_label', v_room.label,
        'nightly_tariff', v_room_tariff::float8,
        'stay_session_token', 'st_' || v_new_stay_token::text
      )
    );
  END LOOP;

  SELECT COUNT(*)::integer INTO v_total_rooms
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND s.stay_group_id = v_group_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_stay.room_id, v_stay.id, auth.uid(), v_role,
    'rooms_added_to_group', 'amber',
    COALESCE(v_actor_name, 'Staff') || ' (' || v_role::text || ') added Room ' || array_to_string(v_added_labels, ', ') || ' to ' || v_stay.guest_name || '''s group (RM ' || COALESCE(v_primary_room_label, '?') || ')',
    jsonb_build_object(
      'actor_name', COALESCE(v_actor_name, 'Staff'),
      'actor_role', v_role::text,
      'stay_group_id', v_group_id,
      'primary_room_label', v_primary_room_label,
      'added_rooms', v_added_stays,
      'total_rooms_count', v_total_rooms
    )
  );

  RETURN jsonb_build_object(
    'stay_group_id', v_group_id,
    'primary_stay_id', v_stay.id,
    'added_stays', v_added_stays,
    'total_rooms_count', v_total_rooms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.add_rooms_to_stay_group(UUID, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_rooms_to_stay_group(UUID, UUID, JSONB) TO authenticated;
