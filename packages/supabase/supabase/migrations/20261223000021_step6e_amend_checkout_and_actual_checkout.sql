-- 0021: Step 6E — Amend Stay Checkout Date, Actual Checkout Timestamp on checkout_stay,
-- and Offline Sync Forwarding for register_data & new_planned_checkout_date

-- =========================================================================
-- 1. DROP 6-ARG OVERLOAD & RECREATE amend_stay_financials (7 ARGS)
-- =========================================================================

DROP FUNCTION IF EXISTS public.amend_stay_financials(
  UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT
);

CREATE OR REPLACE FUNCTION public.amend_stay_financials(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_new_nightly_tariff NUMERIC DEFAULT NULL,
  p_new_advance_paid NUMERIC DEFAULT NULL,
  p_new_advance_mode public.payment_mode DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_new_planned_checkout_date DATE DEFAULT NULL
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
  v_old_checkout_date DATE;
  v_tariff_after NUMERIC(10, 2);
  v_advance_after NUMERIC(10, 2);
  v_checkout_date_after DATE;
  v_checkin_date DATE;
  v_checkout_time TIME;
  v_new_checkout_dt TIMESTAMPTZ := NULL;
  v_reduced BOOLEAN := false;
  v_checkout_changed BOOLEAN := false;
  v_alert_id UUID;
  v_summary TEXT;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  IF pg_catalog.length(pg_catalog.btrim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'AMENDMENT_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF p_new_nightly_tariff IS NULL
     AND p_new_advance_paid IS NULL
     AND p_new_advance_mode IS NULL
     AND p_new_planned_checkout_date IS NULL THEN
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
  v_old_checkout_date := v_stay.planned_checkout_date;
  v_tariff_after := COALESCE(p_new_nightly_tariff, v_old_tariff);
  v_advance_after := COALESCE(p_new_advance_paid, v_old_advance);
  v_checkout_date_after := COALESCE(p_new_planned_checkout_date, v_old_checkout_date);

  IF p_new_planned_checkout_date IS NOT NULL THEN
    v_checkin_date := (COALESCE(v_stay.checkin_datetime, v_stay.checked_in_at) AT TIME ZONE v_hotel.timezone)::date;
    IF p_new_planned_checkout_date < v_checkin_date THEN
      RAISE EXCEPTION 'INVALID_CHECKOUT_DATE' USING ERRCODE = '22023';
    END IF;

    v_checkout_time := CASE
      WHEN v_stay.checkout_datetime IS NOT NULL
        THEN (v_stay.checkout_datetime AT TIME ZONE v_hotel.timezone)::time
      ELSE v_hotel.checkout_cutoff_time
    END;
    v_new_checkout_dt := (p_new_planned_checkout_date + v_checkout_time) AT TIME ZONE v_hotel.timezone;
    v_checkout_changed := (p_new_planned_checkout_date IS DISTINCT FROM v_old_checkout_date);
  END IF;

  UPDATE public.stays
  SET nightly_tariff = v_tariff_after,
      advance_paid = v_advance_after,
      advance_payment_mode = COALESCE(p_new_advance_mode, advance_payment_mode),
      planned_checkout_date = v_checkout_date_after,
      checkout_datetime = CASE
        WHEN p_new_planned_checkout_date IS NOT NULL THEN v_new_checkout_dt
        ELSE checkout_datetime
      END
  WHERE id = v_stay.id;

  -- Changing checkout date alone does NOT trigger tariff/advance reduction crimson alert
  v_reduced := (v_tariff_after < v_old_tariff) OR (v_advance_after < v_old_advance);

  IF v_checkout_changed THEN
    v_summary := 'Amended Room ' || v_room.label || ' stay (checkout ' || v_old_checkout_date || ' -> ' || v_checkout_date_after || '): ' || pg_catalog.btrim(p_reason);
  ELSE
    v_summary := 'Amended Room ' || v_room.label || ' financials: ' || pg_catalog.btrim(p_reason);
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    CASE WHEN v_reduced THEN 'tariff_or_advance_reduced' ELSE 'stay_financials_amended' END,
    CASE WHEN v_reduced THEN 'crimson'::public.alert_severity ELSE 'amber'::public.alert_severity END,
    v_summary,
    jsonb_build_object(
      'old_tariff', v_old_tariff::float8,
      'new_tariff', v_tariff_after::float8,
      'old_advance', v_old_advance::float8,
      'new_advance', v_advance_after::float8,
      'old_planned_checkout_date', v_old_checkout_date,
      'new_planned_checkout_date', v_checkout_date_after,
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
        'old_planned_checkout_date', v_old_checkout_date,
        'new_planned_checkout_date', v_checkout_date_after,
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
    'planned_checkout_date', v_checkout_date_after,
    'checkout_datetime', public._fmt_utc_iso(CASE WHEN p_new_planned_checkout_date IS NOT NULL THEN v_new_checkout_dt ELSE v_stay.checkout_datetime END),
    'reduced', v_reduced
  );
END;
$$;

REVOKE ALL ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT, DATE) TO authenticated;

-- =========================================================================
-- 2. UPDATE checkout_stay TO RECORD ACTUAL checkout_datetime TIMESTAMP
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

  v_duration := v_checkout_ts - v_stay.checked_in_at;
  v_is_backfilled := (v_checkout_ts - v_client_ts) > interval '5 minutes';
  v_issued_date := (v_checkout_ts AT TIME ZONE v_hotel.timezone)::date;

  UPDATE public.stays
  SET status = 'checked_out',
      checked_out_at = v_checkout_ts,
      checkout_datetime = v_checkout_ts,
      checked_out_by = auth.uid()
  WHERE id = v_stay.id;

  -- Increment qr_session_version to invalidate guest's stale QR tab
  UPDATE public.rooms
  SET status = p_next_room_status,
      qr_session_version = qr_session_version + 1,
      updated_at = v_checkout_ts
  WHERE id = v_room.id;

  -- Resolve any open overstay nudge for this stay
  UPDATE public.desk_nudges
  SET is_resolved = true, resolved_at = v_checkout_ts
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
    v_hotel.return_code_discount_pct, v_issued_date, v_checkout_ts + interval '180 days'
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
    'checked_out_at', public._fmt_utc_iso(v_checkout_ts),
    'qr_session_version', v_room.qr_session_version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_stay(UUID, UUID, public.room_status, TIMESTAMPTZ, UUID) TO authenticated;

-- =========================================================================
-- 3. UPDATE sync_offline_mutations TO FORWARD register_data & new_planned_checkout_date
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
          v_uuid,
          CASE
            WHEN jsonb_typeof(v_payload->'register_data') = 'object' THEN v_payload->'register_data'
            ELSE NULL
          END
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
          v_payload->>'reason',
          NULLIF(v_payload->>'new_planned_checkout_date', '')::date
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
