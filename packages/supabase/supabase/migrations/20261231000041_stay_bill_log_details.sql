-- Enrich save_stay_bill activity log summary & payload with added items/charges and discounts
-- Additive migration (CREATE OR REPLACE FUNCTION); identical signature and role checks as 000038.

CREATE OR REPLACE FUNCTION public.save_stay_bill(
  p_hotel_id UUID,
  p_stay_id UUID,
  p_gst_enabled BOOLEAN DEFAULT false,
  p_gstin TEXT DEFAULT NULL,
  p_extra_charges JSONB DEFAULT '[]'::jsonb,
  p_discount_amount NUMERIC DEFAULT 0,
  p_discount_reason TEXT DEFAULT NULL,
  p_payment_status TEXT DEFAULT 'pending',
  p_paid_amount NUMERIC DEFAULT 0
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
  v_existing public.stay_bills%ROWTYPE;
  v_bill_num TEXT;
  v_clean_gstin TEXT := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_gstin, ''))), '');
  v_clean_extras JSONB := COALESCE(p_extra_charges, '[]'::jsonb);
  v_extra_total NUMERIC(12, 2) := 0;
  v_discount NUMERIC(12, 2) := GREATEST(0, COALESCE(p_discount_amount, 0));
  v_discount_reason TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_discount_reason, '')), '');
  v_paid NUMERIC(12, 2) := GREATEST(0, COALESCE(p_paid_amount, 0));
  v_nights INTEGER;
  v_room_sub NUMERIC(12, 2);
  v_food_sub NUMERIC(12, 2);
  v_gst_amount NUMERIC(12, 2);
  v_grand_total NUMERIC(12, 2);
  v_balance_due NUMERIC(12, 2);
  v_short_gap NUMERIC(12, 2) := 0;
  v_short_pct NUMERIC(8, 2) := 0;
  v_seq INTEGER;
  v_alert_id UUID := NULL;
  v_alert_sev public.alert_severity := NULL;
  v_elem JSONB;
  v_extras_count INTEGER := 0;
  v_extras_summary TEXT := '';
  v_summary TEXT;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  IF p_payment_status NOT IN ('pending', 'paid_upi', 'paid_cash', 'partial') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_STATUS' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(v_clean_extras) <> 'array' THEN
    RAISE EXCEPTION 'EXTRA_CHARGES_MUST_BE_ARRAY' USING ERRCODE = '22023';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(v_clean_extras)
  LOOP
    IF COALESCE((v_elem->>'amount')::numeric, -1) < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_EXTRA_CHARGE_NOT_ALLOWED' USING ERRCODE = '22023';
    END IF;
    v_extra_total := v_extra_total + COALESCE((v_elem->>'amount')::numeric, 0);
    v_extras_count := v_extras_count + 1;
    IF v_extras_count <= 4 THEN
      IF v_extras_summary <> '' THEN
        v_extras_summary := v_extras_summary || ', ';
      END IF;
      v_extras_summary := v_extras_summary
        || COALESCE(NULLIF(pg_catalog.btrim(v_elem->>'label'), ''), 'Item')
        || ' (₹' || ROUND(COALESCE((v_elem->>'amount')::numeric, 0))::text || ')';
    END IF;
  END LOOP;

  IF v_extras_count > 4 THEN
    v_extras_summary := v_extras_summary || ' +' || (v_extras_count - 4)::text || ' more';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id FOR UPDATE;
  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_room FROM public.rooms WHERE id = v_stay.room_id;

  -- Save GSTIN on hotel automatically when first entered via "Add GST"
  IF v_clean_gstin IS NOT NULL AND v_hotel.gstin IS DISTINCT FROM v_clean_gstin THEN
    UPDATE public.hotels SET gstin = v_clean_gstin WHERE id = p_hotel_id;
    v_hotel.gstin := v_clean_gstin;
  END IF;

  v_nights := GREATEST(
    1,
    (COALESCE((v_stay.checked_out_at AT TIME ZONE v_hotel.timezone)::date, v_stay.planned_checkout_date)
      - (v_stay.checked_in_at AT TIME ZONE v_hotel.timezone)::date)
  );
  v_room_sub := ROUND((v_nights * v_stay.nightly_tariff)::numeric, 2);

  SELECT COALESCE(SUM(o.total_amount), 0)
  INTO v_food_sub
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND o.stay_id = v_stay.id
    AND o.status <> 'cancelled';

  v_gst_amount := CASE
    WHEN COALESCE(p_gst_enabled, false) THEN ROUND((
      GREATEST(0, v_room_sub - v_discount) * (v_hotel.default_room_gst_pct / 100.0)
      + (v_food_sub + v_extra_total) * (v_hotel.default_food_gst_pct / 100.0)
    )::numeric, 2)
    ELSE 0
  END;

  v_grand_total := GREATEST(0, ROUND((v_room_sub + v_food_sub + v_extra_total - v_discount + v_gst_amount)::numeric, 2));
  v_balance_due := GREATEST(0, ROUND((v_grand_total - COALESCE(v_stay.advance_paid, 0))::numeric, 2));

  IF p_payment_status IN ('paid_upi', 'paid_cash') THEN
    v_short_gap := GREATEST(0, ROUND((v_balance_due - v_paid)::numeric, 2));
    IF v_short_gap > 0 THEN
      v_short_pct := CASE
        WHEN v_balance_due > 0 THEN ROUND(((v_short_gap / v_balance_due) * 100.0)::numeric, 2)
        ELSE 100
      END;
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.stay_bills sb
  WHERE sb.stay_id = v_stay.id AND sb.hotel_id = p_hotel_id
  FOR UPDATE;

  IF FOUND THEN
    v_bill_num := v_existing.bill_number;
    UPDATE public.stay_bills
    SET gst_enabled = COALESCE(p_gst_enabled, false),
        gstin_snapshot = CASE WHEN COALESCE(p_gst_enabled, false) THEN COALESCE(v_clean_gstin, v_hotel.gstin) ELSE NULL END,
        room_subtotal = v_room_sub,
        food_subtotal = v_food_sub,
        extra_charges = v_clean_extras,
        extra_charges_total = v_extra_total,
        discount_amount = v_discount,
        discount_reason = v_discount_reason,
        gst_amount = v_gst_amount,
        grand_total = v_grand_total,
        advance_paid = COALESCE(v_stay.advance_paid, 0),
        balance_due = v_balance_due,
        paid_amount = v_paid,
        short_collected_amount = v_short_gap,
        payment_status = p_payment_status,
        updated_by = auth.uid(),
        updated_at = now()
    WHERE id = v_existing.id;
  ELSE
    SELECT COUNT(*)::integer + 1 INTO v_seq
    FROM public.stay_bills
    WHERE hotel_id = p_hotel_id;
    v_bill_num := 'SM-' || pg_catalog.to_char(now() AT TIME ZONE v_hotel.timezone, 'YYYY') || '-' || pg_catalog.lpad(v_seq::text, 3, '0');

    INSERT INTO public.stay_bills (
      hotel_id, stay_id, bill_number, gst_enabled, gstin_snapshot,
      room_subtotal, food_subtotal, extra_charges, extra_charges_total,
      discount_amount, discount_reason, gst_amount, grand_total,
      advance_paid, balance_due, paid_amount, short_collected_amount,
      payment_status, updated_by
    ) VALUES (
      p_hotel_id, v_stay.id, v_bill_num, COALESCE(p_gst_enabled, false),
      CASE WHEN COALESCE(p_gst_enabled, false) THEN COALESCE(v_clean_gstin, v_hotel.gstin) ELSE NULL END,
      v_room_sub, v_food_sub, v_clean_extras, v_extra_total,
      v_discount, v_discount_reason,
      v_gst_amount, v_grand_total, COALESCE(v_stay.advance_paid, 0),
      v_balance_due, v_paid, v_short_gap, p_payment_status, auth.uid()
    );
  END IF;

  -- Determine Tier 3 severity using hybrid percentage + rupee cap rule:
  -- Silent log only: gap < 5% AND gap < ₹200
  -- Yellow (amber): gap >= 5% OR gap >= ₹200
  -- Red (crimson): gap >= 20% OR gap >= ₹500
  IF v_short_gap > 0 THEN
    IF v_short_pct >= 20 OR v_short_gap >= 500 THEN
      v_alert_sev := 'crimson';
    ELSIF v_short_pct >= 5 OR v_short_gap >= 200 THEN
      v_alert_sev := 'amber';
    ELSE
      v_alert_sev := 'info';
    END IF;
  END IF;

  IF v_short_gap > 0 THEN
    v_summary := 'Bill ' || v_bill_num || ' (RM ' || v_room.label || ') short-collected ₹' || v_short_gap::text || ' (' || v_short_pct::text || '% of ₹' || v_balance_due::text || ')';
  ELSE
    v_summary := 'Bill ' || v_bill_num || ' (RM ' || v_room.label || ') updated · Total ₹' || v_grand_total::text || ' · ' || p_payment_status;
  END IF;

  IF v_extras_summary <> '' THEN
    v_summary := v_summary || ' · Added: ' || v_extras_summary;
  END IF;

  IF v_discount > 0 THEN
    v_summary := v_summary || ' · Discount ₹' || ROUND(v_discount)::text
      || CASE WHEN v_discount_reason IS NOT NULL THEN ' (' || v_discount_reason || ')' ELSE '' END;
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    CASE WHEN v_short_gap > 0 THEN 'short_collected_bill' ELSE 'stay_bill_saved' END,
    COALESCE(v_alert_sev, 'info'::public.alert_severity),
    v_summary,
    jsonb_build_object(
      'bill_number', v_bill_num,
      'grand_total', v_grand_total::float8,
      'balance_due', v_balance_due::float8,
      'paid_amount', v_paid::float8,
      'short_collected_amount', v_short_gap::float8,
      'short_collected_pct', v_short_pct::float8,
      'payment_status', p_payment_status,
      'gst_enabled', COALESCE(p_gst_enabled, false),
      'extra_charges', v_clean_extras,
      'extra_charges_total', v_extra_total::float8,
      'discount_amount', v_discount::float8,
      'discount_reason', v_discount_reason
    )
  );

  -- Quiet push ONLY for yellow/red thresholds; NEVER full-screen siren, NEVER Telegram!
  IF v_alert_sev IN ('amber', 'crimson') THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, initial_severity, status, summary, metadata
    ) VALUES (
      p_hotel_id, v_room.id, v_stay.id,
      'short_collected_bill', v_alert_sev, v_alert_sev, 'open',
      'Room ' || v_room.label || ' bill short-collected by ₹' || v_short_gap::text || ' (' || v_short_pct::text || '%)',
      jsonb_build_object(
        'bill_number', v_bill_num,
        'balance_due', v_balance_due::float8,
        'paid_amount', v_paid::float8,
        'short_collected_amount', v_short_gap::float8,
        'short_collected_pct', v_short_pct::float8
      )
    )
    RETURNING id INTO v_alert_id;

    INSERT INTO public.notification_outbox (hotel_id, alert_id, channel, payload)
    VALUES (
      p_hotel_id, v_alert_id, 'fcm_owner',
      jsonb_build_object(
        'tier', 'tier3_owner_audit',
        'fullscreen', false,
        'alert_type', 'short_collected_bill',
        'severity', v_alert_sev,
        'room_label', v_room.label,
        'bill_number', v_bill_num,
        'short_collected_amount', v_short_gap::float8,
        'short_collected_pct', v_short_pct::float8
      )
    );
  END IF;

  RETURN public.get_or_build_stay_bill(p_hotel_id, p_stay_id);
END;
$$;

REVOKE ALL ON FUNCTION public.save_stay_bill(UUID, UUID, BOOLEAN, TEXT, JSONB, NUMERIC, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_stay_bill(UUID, UUID, BOOLEAN, TEXT, JSONB, NUMERIC, TEXT, TEXT, NUMERIC) TO authenticated;
