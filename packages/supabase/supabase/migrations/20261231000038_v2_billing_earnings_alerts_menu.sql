-- 0038: Sarai Desk v2 Foundations
-- 1. Hotel GST & bill header fields
-- 2. 3-state Owner alert progression (🔴 open -> 🟡 review_later -> 🟢 resolved) + initial_severity snapshot
-- 3. stay_bills table (RLS owner/front_desk SELECT only; zero DELETE; kitchen/cross-hotel denied)
-- 4. RPCs: get_or_build_stay_bill, save_stay_bill (hybrid 5%/₹200 & 20%/₹500 short-collection rule),
--    mark_alert_review_later, get_owner_earnings_summary (owner-only),
--    get_order_history (hides food_total from front_desk),
--    update_menu_category, delete_menu_category, delete_menu_item, update_hotel_gst_settings
-- 5. Alert preferences: fullscreen_ring_enabled defaults to true for all roles (toggleable)

-- =========================================================================
-- 1. SCHEMA ADDITIONS (100% additive & safe for live pilot data)
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS gstin TEXT,
  ADD COLUMN IF NOT EXISTS bill_header_note TEXT,
  ADD COLUMN IF NOT EXISTS default_room_gst_pct NUMERIC(5, 2) NOT NULL DEFAULT 12
    CHECK (default_room_gst_pct BETWEEN 0 AND 28),
  ADD COLUMN IF NOT EXISTS default_food_gst_pct NUMERIC(5, 2) NOT NULL DEFAULT 5
    CHECK (default_food_gst_pct BETWEEN 0 AND 28);

ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS snoozed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS snoozed_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS initial_severity public.alert_severity;

UPDATE public.alerts
SET initial_severity = severity
WHERE initial_severity IS NULL;

CREATE OR REPLACE FUNCTION public._set_alert_initial_severity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.initial_severity IS NULL THEN
    NEW.initial_severity := NEW.severity;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_alerts_initial_severity ON public.alerts;
CREATE TRIGGER trg_alerts_initial_severity
  BEFORE INSERT ON public.alerts
  FOR EACH ROW
  EXECUTE FUNCTION public._set_alert_initial_severity();

-- =========================================================================
-- 2. STAY BILLS TABLE + STRICT RLS
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.stay_bills (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  stay_id UUID NOT NULL UNIQUE REFERENCES public.stays(id),
  bill_number TEXT NOT NULL,
  gst_enabled BOOLEAN NOT NULL DEFAULT false,
  gstin_snapshot TEXT,
  room_subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (room_subtotal >= 0),
  food_subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (food_subtotal >= 0),
  extra_charges JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(extra_charges) = 'array'),
  extra_charges_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (extra_charges_total >= 0),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  discount_reason TEXT,
  gst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
  grand_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
  advance_paid NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
  balance_due NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance_due >= 0),
  paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  short_collected_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (short_collected_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid_upi', 'paid_cash', 'partial')),
  updated_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_stay_bills_hotel_updated
  ON public.stay_bills (hotel_id, updated_at DESC);

ALTER TABLE public.stay_bills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stay_bills_owner_desk_select ON public.stay_bills;
CREATE POLICY stay_bills_owner_desk_select
  ON public.stay_bills
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hotel_memberships hm
      WHERE hm.hotel_id = stay_bills.hotel_id
        AND hm.user_id = auth.uid()
        AND hm.status = 'active'
        AND hm.role IN ('owner', 'front_desk')
    )
  );

REVOKE ALL ON public.stay_bills FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stay_bills TO authenticated;

-- =========================================================================
-- 3. STAY BILL RPCs (get_or_build_stay_bill & save_stay_bill)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_or_build_stay_bill(
  p_hotel_id UUID,
  p_stay_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_bill public.stay_bills%ROWTYPE;
  v_has_bill BOOLEAN := false;
  v_nights INTEGER;
  v_room_sub NUMERIC(12, 2);
  v_food_sub NUMERIC(12, 2);
  v_food_items JSONB;
  v_extra_charges JSONB;
  v_extra_total NUMERIC(12, 2);
  v_discount NUMERIC(12, 2);
  v_discount_reason TEXT;
  v_gst_enabled BOOLEAN;
  v_gst_amount NUMERIC(12, 2);
  v_grand_total NUMERIC(12, 2);
  v_balance_due NUMERIC(12, 2);
  v_paid_amount NUMERIC(12, 2);
  v_short_collected NUMERIC(12, 2);
  v_payment_status TEXT;
BEGIN
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.id = p_stay_id AND s.hotel_id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'STAY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_room FROM public.rooms WHERE id = v_stay.room_id;

  SELECT * INTO v_bill
  FROM public.stay_bills sb
  WHERE sb.stay_id = v_stay.id AND sb.hotel_id = p_hotel_id;
  v_has_bill := FOUND;

  v_nights := GREATEST(
    1,
    (COALESCE((v_stay.checked_out_at AT TIME ZONE v_hotel.timezone)::date, v_stay.planned_checkout_date)
      - (v_stay.checked_in_at AT TIME ZONE v_hotel.timezone)::date)
  );
  v_room_sub := ROUND((v_nights * v_stay.nightly_tariff)::numeric, 2);

  SELECT
    COALESCE(SUM(o.total_amount), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'order_id', o.id,
          'name', COALESCE(elem->>'name', 'Item'),
          'quantity', GREATEST(1, COALESCE((elem->>'quantity')::integer, 1)),
          'unit_price', COALESCE((elem->>'unit_price')::float8, 0),
          'line_total', ROUND(
            (GREATEST(1, COALESCE((elem->>'quantity')::integer, 1))
              * COALESCE((elem->>'unit_price')::numeric, 0))::numeric, 2
          )::float8
        )
        ORDER BY o.created_at ASC
      ),
      '[]'::jsonb
    )
  INTO v_food_sub, v_food_items
  FROM public.orders o
  LEFT JOIN LATERAL jsonb_array_elements(COALESCE(o.items, '[]'::jsonb)) elem ON true
  WHERE o.hotel_id = p_hotel_id
    AND o.stay_id = v_stay.id
    AND o.status <> 'cancelled'
    AND elem IS NOT NULL;

  -- Recompute food subtotal strictly from order rows (avoids multiplying by item count)
  SELECT COALESCE(SUM(o.total_amount), 0)
  INTO v_food_sub
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND o.stay_id = v_stay.id
    AND o.status <> 'cancelled';

  v_extra_charges := CASE WHEN v_has_bill THEN v_bill.extra_charges ELSE '[]'::jsonb END;
  SELECT COALESCE(SUM(COALESCE((e->>'amount')::numeric, 0)), 0)
  INTO v_extra_total
  FROM jsonb_array_elements(v_extra_charges) e;

  v_discount := CASE WHEN v_has_bill THEN v_bill.discount_amount ELSE COALESCE(v_stay.bill_adjustment_amount, 0) END;
  v_discount_reason := CASE WHEN v_has_bill THEN v_bill.discount_reason ELSE v_stay.bill_adjustment_reason END;
  v_gst_enabled := CASE WHEN v_has_bill THEN v_bill.gst_enabled ELSE false END;

  v_gst_amount := CASE
    WHEN v_gst_enabled THEN ROUND((
      GREATEST(0, v_room_sub - v_discount) * (v_hotel.default_room_gst_pct / 100.0)
      + (v_food_sub + v_extra_total) * (v_hotel.default_food_gst_pct / 100.0)
    )::numeric, 2)
    ELSE 0
  END;

  v_grand_total := GREATEST(0, ROUND((v_room_sub + v_food_sub + v_extra_total - v_discount + v_gst_amount)::numeric, 2));
  v_balance_due := GREATEST(0, ROUND((v_grand_total - COALESCE(v_stay.advance_paid, 0))::numeric, 2));
  v_paid_amount := CASE WHEN v_has_bill THEN v_bill.paid_amount ELSE 0 END;
  v_payment_status := CASE WHEN v_has_bill THEN v_bill.payment_status ELSE 'pending' END;
  v_short_collected := CASE
    WHEN v_payment_status IN ('paid_upi', 'paid_cash') THEN GREATEST(0, ROUND((v_balance_due - v_paid_amount)::numeric, 2))
    ELSE 0
  END;

  RETURN jsonb_build_object(
    'bill_id', CASE WHEN v_has_bill THEN v_bill.id ELSE NULL END,
    'stay_id', v_stay.id,
    'hotel_id', p_hotel_id,
    'bill_number', CASE WHEN v_has_bill THEN v_bill.bill_number ELSE NULL END,
    'hotel_name', v_hotel.name,
    'hotel_city', v_hotel.city,
    'hotel_phone', v_hotel.reception_phone,
    'hotel_gstin', COALESCE(CASE WHEN v_has_bill THEN v_bill.gstin_snapshot ELSE NULL END, v_hotel.gstin),
    'bill_header_note', v_hotel.bill_header_note,
    'room_label', v_room.label,
    'room_tier', v_room.tier,
    'guest_name', v_stay.guest_name,
    'guest_phone_e164', v_stay.guest_phone_e164,
    'guest_count', v_stay.guest_count,
    'nights', v_nights,
    'nightly_tariff', v_stay.nightly_tariff::float8,
    'checked_in_at', public._fmt_utc_iso(v_stay.checked_in_at),
    'planned_checkout_date', v_stay.planned_checkout_date,
    'room_subtotal', v_room_sub::float8,
    'food_items', v_food_items,
    'food_subtotal', v_food_sub::float8,
    'extra_charges', v_extra_charges,
    'extra_charges_total', v_extra_total::float8,
    'discount_amount', v_discount::float8,
    'discount_reason', v_discount_reason,
    'gst_enabled', v_gst_enabled,
    'room_gst_pct', v_hotel.default_room_gst_pct::float8,
    'food_gst_pct', v_hotel.default_food_gst_pct::float8,
    'gst_amount', v_gst_amount::float8,
    'grand_total', v_grand_total::float8,
    'advance_paid', COALESCE(v_stay.advance_paid, 0)::float8,
    'balance_due', v_balance_due::float8,
    'paid_amount', v_paid_amount::float8,
    'short_collected_amount', v_short_collected::float8,
    'payment_status', v_payment_status,
    'updated_at', CASE WHEN v_has_bill THEN public._fmt_utc_iso(v_bill.updated_at) ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_build_stay_bill(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_build_stay_bill(UUID, UUID) TO authenticated;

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
  END LOOP;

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
        discount_reason = NULLIF(pg_catalog.btrim(COALESCE(p_discount_reason, '')), ''),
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
      v_discount, NULLIF(pg_catalog.btrim(COALESCE(p_discount_reason, '')), ''),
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

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_room.id, v_stay.id, auth.uid(), v_role,
    CASE WHEN v_short_gap > 0 THEN 'short_collected_bill' ELSE 'stay_bill_saved' END,
    COALESCE(v_alert_sev, 'info'::public.alert_severity),
    CASE
      WHEN v_short_gap > 0 THEN
        'Bill ' || v_bill_num || ' (RM ' || v_room.label || ') short-collected ₹' || v_short_gap::text || ' (' || v_short_pct::text || '% of ₹' || v_balance_due::text || ')'
      ELSE
        'Bill ' || v_bill_num || ' (RM ' || v_room.label || ') updated · Total ₹' || v_grand_total::text || ' · ' || p_payment_status
    END,
    jsonb_build_object(
      'bill_number', v_bill_num,
      'grand_total', v_grand_total::float8,
      'balance_due', v_balance_due::float8,
      'paid_amount', v_paid::float8,
      'short_collected_amount', v_short_gap::float8,
      'short_collected_pct', v_short_pct::float8,
      'payment_status', p_payment_status,
      'gst_enabled', COALESCE(p_gst_enabled, false)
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

-- =========================================================================
-- 4. OWNER GST SETTINGS & 3-STATE ALERT "REVIEW LATER" (🔴 -> 🟡 -> 🟢)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.update_hotel_gst_settings(
  p_hotel_id UUID,
  p_gstin TEXT DEFAULT NULL,
  p_bill_header_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_gstin TEXT := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_gstin, ''))), '');
  v_clean_note TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_bill_header_note, '')), '');
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  UPDATE public.hotels
  SET gstin = v_clean_gstin,
      bill_header_note = v_clean_note
  WHERE id = p_hotel_id;

  RETURN jsonb_build_object(
    'hotel_id', p_hotel_id,
    'gstin', v_clean_gstin,
    'bill_header_note', v_clean_note
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_hotel_gst_settings(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_hotel_gst_settings(UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_alert_review_later(
  p_hotel_id UUID,
  p_alert_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert public.alerts%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  UPDATE public.alerts a
  SET status = 'review_later',
      snoozed_at = now(),
      snoozed_by = auth.uid(),
      owner_note = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''), a.owner_note),
      updated_at = now()
  WHERE a.id = p_alert_id
    AND a.hotel_id = p_hotel_id
  RETURNING * INTO v_alert;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALERT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, v_alert.room_id, v_alert.stay_id, auth.uid(), 'owner',
    'alert_review_later', 'amber',
    'Owner marked alert for later review: ' || v_alert.summary,
    jsonb_build_object('alert_id', v_alert.id, 'note', NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''))
  );

  RETURN jsonb_build_object(
    'id', v_alert.id,
    'status', v_alert.status,
    'initial_severity', COALESCE(v_alert.initial_severity, v_alert.severity),
    'snoozed_at', public._fmt_utc_iso(v_alert.snoozed_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_alert_review_later(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_alert_review_later(UUID, UUID, TEXT) TO authenticated;

-- =========================================================================
-- 5. OWNER EARNINGS SUMMARY (STRICTLY OWNER ONLY)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_earnings_summary(
  p_hotel_id UUID,
  p_period TEXT DEFAULT 'month',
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
  v_hotel public.hotels%ROWTYPE;
  v_today DATE;
  v_from DATE;
  v_to DATE;
  v_today_rooms NUMERIC(12, 2) := 0;
  v_today_orders NUMERIC(12, 2) := 0;
  v_due_rooms NUMERIC(12, 2) := 0;
  v_due_orders NUMERIC(12, 2) := 0;
  v_due_count INTEGER := 0;
  v_rooms_total NUMERIC(12, 2) := 0;
  v_room_nights INTEGER := 0;
  v_orders_total NUMERIC(12, 2) := 0;
  v_orders_count INTEGER := 0;
  v_cash NUMERIC(12, 2) := 0;
  v_upi NUMERIC(12, 2) := 0;
  v_ota NUMERIC(12, 2) := 0;
  v_short NUMERIC(12, 2) := 0;
  v_daily JSONB := '[]'::jsonb;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;

  IF p_period = 'today' THEN
    v_from := v_today; v_to := v_today;
  ELSIF p_period = 'week' THEN
    v_from := v_today - 6; v_to := v_today;
  ELSIF p_period = 'custom' AND p_from_date IS NOT NULL AND p_to_date IS NOT NULL THEN
    v_from := p_from_date; v_to := p_to_date;
  ELSE
    v_from := pg_catalog.date_trunc('month', v_today)::date;
    v_to := v_today;
  END IF;

  -- Today snapshot
  SELECT COALESCE(SUM(s.nightly_tariff), 0) INTO v_today_rooms
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COALESCE(SUM(o.total_amount), 0) INTO v_today_orders
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  -- Live in-house balance due (Snapshot 2 on Owner Home)
  SELECT
    COALESCE(SUM(GREATEST(0, (GREATEST(1, s.planned_checkout_date - (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date) * s.nightly_tariff) - s.advance_paid)), 0),
    COUNT(*)::integer
  INTO v_due_rooms, v_due_count
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id AND s.status = 'active';

  SELECT COALESCE(SUM(o.total_amount), 0)
  INTO v_due_orders
  FROM public.orders o
  JOIN public.stays s ON s.id = o.stay_id
  WHERE o.hotel_id = p_hotel_id
    AND s.status = 'active'
    AND o.status <> 'cancelled';

  -- Period totals
  SELECT
    COALESCE(SUM(GREATEST(1, COALESCE((s.checked_out_at AT TIME ZONE v_hotel.timezone)::date, s.planned_checkout_date) - (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date) * s.nightly_tariff), 0),
    COALESCE(SUM(GREATEST(1, COALESCE((s.checked_out_at AT TIME ZONE v_hotel.timezone)::date, s.planned_checkout_date) - (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date)), 0)::integer,
    COALESCE(SUM(s.advance_paid) FILTER (WHERE s.advance_payment_mode = 'cash'), 0),
    COALESCE(SUM(s.advance_paid) FILTER (WHERE s.advance_payment_mode = 'upi'), 0),
    COALESCE(SUM(s.advance_paid) FILTER (WHERE s.advance_payment_mode = 'ota_prepaid'), 0)
  INTO v_rooms_total, v_room_nights, v_cash, v_upi, v_ota
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_from AND v_to;

  SELECT
    COALESCE(SUM(o.total_amount), 0),
    COUNT(*)::integer
  INTO v_orders_total, v_orders_count
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_from AND v_to;

  SELECT COALESCE(SUM(sb.short_collected_amount), 0)
  INTO v_short
  FROM public.stay_bills sb
  WHERE sb.hotel_id = p_hotel_id
    AND (sb.updated_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_from AND v_to;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'date', d::date,
        'rooms_total', COALESCE(rt.amt, 0)::float8,
        'orders_total', COALESCE(ot.amt, 0)::float8,
        'logged_total', (COALESCE(rt.amt, 0) + COALESCE(ot.amt, 0))::float8,
        'short_collected', COALESCE(st.amt, 0)::float8
      )
      ORDER BY d::date DESC
    ),
    '[]'::jsonb
  )
  INTO v_daily
  FROM generate_series(v_from, v_to, interval '1 day') d
  LEFT JOIN LATERAL (
    SELECT SUM(s.nightly_tariff) AS amt
    FROM public.stays s
    WHERE s.hotel_id = p_hotel_id AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = d::date
  ) rt ON true
  LEFT JOIN LATERAL (
    SELECT SUM(o.total_amount) AS amt
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id AND o.status <> 'cancelled' AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = d::date
  ) ot ON true
  LEFT JOIN LATERAL (
    SELECT SUM(sb.short_collected_amount) AS amt
    FROM public.stay_bills sb
    WHERE sb.hotel_id = p_hotel_id AND (sb.updated_at AT TIME ZONE v_hotel.timezone)::date = d::date
  ) st ON true;

  RETURN jsonb_build_object(
    'period', COALESCE(p_period, 'month'),
    'from_date', v_from,
    'to_date', v_to,
    'today', jsonb_build_object(
      'logged_total', (v_today_rooms + v_today_orders)::float8,
      'rooms_total', v_today_rooms::float8,
      'orders_total', v_today_orders::float8
    ),
    'balance_due_now', jsonb_build_object(
      'total', (v_due_rooms + v_due_orders)::float8,
      'rooms_due', v_due_rooms::float8,
      'orders_due', v_due_orders::float8,
      'open_rooms_count', v_due_count
    ),
    'total_logged', (v_rooms_total + v_orders_total)::float8,
    'collected_cash', v_cash::float8,
    'collected_upi', v_upi::float8,
    'collected_ota', v_ota::float8,
    'balance_due', (v_due_rooms + v_due_orders)::float8,
    'short_collected', v_short::float8,
    'rooms_total', v_rooms_total::float8,
    'room_nights', v_room_nights,
    'orders_total', v_orders_total::float8,
    'orders_count', v_orders_count,
    'daily_series', v_daily
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_earnings_summary(UUID, TEXT, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_earnings_summary(UUID, TEXT, DATE, DATE) TO authenticated;

-- =========================================================================
-- 6. ORDER HISTORY RPC (Owner sees food_total; Front Desk gets NULL)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_order_history(
  p_hotel_id UUID,
  p_from_date DATE DEFAULT NULL,
  p_to_date DATE DEFAULT NULL,
  p_room_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_from DATE;
  v_to DATE;
  v_orders JSONB;
  v_count INTEGER := 0;
  v_cancelled INTEGER := 0;
  v_food_total NUMERIC(12, 2) := 0;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_to := COALESCE(p_to_date, (now() AT TIME ZONE v_hotel.timezone)::date);
  v_from := COALESCE(p_from_date, v_to);

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE o.status = 'cancelled')::integer,
    COALESCE(SUM(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0)
  INTO v_count, v_cancelled, v_food_total
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_from AND v_to
    AND (p_room_id IS NULL OR o.room_id = p_room_id);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'room_id', o.room_id,
        'room_label', r.label,
        'guest_name', COALESCE(s.guest_name, oc.guest_name),
        'department', o.department,
        'delivery_mode', o.delivery_mode,
        'status', o.status,
        'total_amount', o.total_amount::float8,
        'items', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'name', COALESCE(elem->>'name', 'Item'),
              'quantity', GREATEST(1, COALESCE((elem->>'quantity')::integer, 1)),
              'unit_price', COALESCE((elem->>'unit_price')::float8, 0)
            )
          )
          FROM jsonb_array_elements(COALESCE(o.items, '[]'::jsonb)) elem
        ), '[]'::jsonb),
        'note', o.note,
        'created_at', public._fmt_utc_iso(o.created_at),
        'updated_at', public._fmt_utc_iso(o.updated_at)
      )
      ORDER BY o.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_orders
  FROM public.orders o
  JOIN public.rooms r ON r.id = o.room_id
  LEFT JOIN public.stays s ON s.id = o.stay_id
  LEFT JOIN public.order_contacts oc ON oc.order_id = o.id
  WHERE o.hotel_id = p_hotel_id
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_from AND v_to
    AND (p_room_id IS NULL OR o.room_id = p_room_id);

  RETURN jsonb_build_object(
    'orders_count', v_count,
    'cancelled_count', v_cancelled,
    'food_total', CASE WHEN v_role = 'owner' THEN v_food_total::float8 ELSE NULL END,
    'orders', v_orders
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_order_history(UUID, DATE, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_order_history(UUID, DATE, DATE, UUID) TO authenticated;

-- =========================================================================
-- 7. MENU CATEGORY & ITEM EDIT / DELETE RPCs (audited, zero unlogged wipes)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.update_menu_category(
  p_hotel_id UUID,
  p_category_id UUID,
  p_name TEXT,
  p_available_from_time TIME DEFAULT NULL,
  p_available_to_time TIME DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_clean_name TEXT := pg_catalog.btrim(COALESCE(p_name, ''));
  v_cat public.menu_categories%ROWTYPE;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);
  IF pg_catalog.length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'CATEGORY_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF (p_available_from_time IS NULL) <> (p_available_to_time IS NULL) THEN
    RAISE EXCEPTION 'INVALID_TIME_WINDOW' USING ERRCODE = '22023';
  END IF;

  UPDATE public.menu_categories
  SET name = v_clean_name,
      available_from_time = p_available_from_time,
      available_to_time = p_available_to_time
  WHERE id = p_category_id AND hotel_id = p_hotel_id
  RETURNING * INTO v_cat;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), v_role, 'menu_category_updated', 'info',
    'Updated menu category: ' || v_cat.name,
    jsonb_build_object('category_id', v_cat.id, 'name', v_cat.name)
  );

  RETURN jsonb_build_object(
    'id', v_cat.id,
    'name', v_cat.name,
    'available_from_time', v_cat.available_from_time,
    'available_to_time', v_cat.available_to_time
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_menu_category(UUID, UUID, TEXT, TIME, TIME) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_menu_category(UUID, UUID, TEXT, TIME, TIME) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_menu_category(
  p_hotel_id UUID,
  p_category_id UUID,
  p_delete_items BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_cat public.menu_categories%ROWTYPE;
  v_item_count INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  SELECT * INTO v_cat
  FROM public.menu_categories
  WHERE id = p_category_id AND hotel_id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT COUNT(*)::integer INTO v_item_count
  FROM public.menu_items
  WHERE hotel_id = p_hotel_id AND category_id = p_category_id;

  IF v_item_count > 0 AND NOT COALESCE(p_delete_items, false) THEN
    RAISE EXCEPTION 'CATEGORY_HAS_ITEMS' USING ERRCODE = '23503';
  END IF;

  IF COALESCE(p_delete_items, false) THEN
    DELETE FROM public.menu_items
    WHERE hotel_id = p_hotel_id AND category_id = p_category_id;
  END IF;

  DELETE FROM public.menu_categories
  WHERE id = p_category_id AND hotel_id = p_hotel_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), v_role, 'menu_category_deleted', 'amber',
    'Deleted menu category: ' || v_cat.name,
    jsonb_build_object('category_id', v_cat.id, 'name', v_cat.name, 'deleted_items', v_item_count)
  );

  RETURN jsonb_build_object('deleted', true, 'deleted_items', v_item_count);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_menu_category(UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_menu_category(UUID, UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_menu_item(
  p_hotel_id UUID,
  p_item_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_item public.menu_items%ROWTYPE;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]);

  DELETE FROM public.menu_items
  WHERE id = p_item_id AND hotel_id = p_hotel_id
  RETURNING * INTO v_item;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), v_role, 'menu_item_deleted', 'info',
    'Deleted menu item: ' || v_item.name || ' (₹' || v_item.price::text || ')',
    jsonb_build_object('item_id', v_item.id, 'name', v_item.name, 'price', v_item.price::float8)
  );

  RETURN jsonb_build_object('deleted', true, 'item_id', v_item.id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_menu_item(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_menu_item(UUID, UUID) TO authenticated;

-- =========================================================================
-- 8. DEFAULT FULL-SCREEN RING = TRUE FOR ALL ROLES (incl. Owner)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_member_alert_preferences(
  p_hotel_id UUID,
  p_role public.staff_role DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mem public.hotel_memberships%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_mem
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id
    AND hm.user_id = auth.uid()
    AND hm.status = 'active'
    AND (p_role IS NULL OR hm.role = p_role)
  ORDER BY CASE hm.role WHEN 'owner' THEN 1 WHEN 'front_desk' THEN 2 ELSE 3 END
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'membership_id', v_mem.id,
    'hotel_id', v_mem.hotel_id,
    'role', v_mem.role,
    'muted', COALESCE((v_mem.alert_prefs->>'muted')::boolean, false),
    'fullscreen_ring_enabled', COALESCE((v_mem.alert_prefs->>'fullscreen_ring_enabled')::boolean, true),
    'alert_scope', CASE
      WHEN v_mem.role = 'owner' THEN COALESCE(NULLIF(v_mem.alert_prefs->>'alert_scope', ''), 'all_alerts')
      ELSE 'desk_only'
    END,
    'crimson_alarm', false
  );
END;
$$;
