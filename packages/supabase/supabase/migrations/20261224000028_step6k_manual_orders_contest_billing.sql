-- 0028: Step 6K — Manual Orders (Desk/Owner), Stay-Linked Guest Order Feed,
-- Guest Contest/Dispute Flow, and Operational Checkout Billing Summary

-- =========================================================================
-- 1. SCHEMA ADDITIONS
-- =========================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'guest_qr',
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS created_by_role public.staff_role,
  ADD COLUMN IF NOT EXISTS contest_status TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS contest_reason TEXT,
  ADD COLUMN IF NOT EXISTS contested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contest_resolution_note TEXT,
  ADD COLUMN IF NOT EXISTS contest_resolved_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS contest_resolved_at TIMESTAMPTZ;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_source,
  DROP CONSTRAINT IF EXISTS chk_orders_contest_status;

ALTER TABLE public.orders
  ADD CONSTRAINT chk_orders_source
    CHECK (source IN ('guest_qr', 'staff_manual')),
  ADD CONSTRAINT chk_orders_contest_status
    CHECK (contest_status IN ('none', 'contested', 'resolved_cancelled', 'resolved_kept'));

ALTER TABLE public.desk_nudges
  DROP CONSTRAINT IF EXISTS desk_nudges_nudge_type_check,
  DROP CONSTRAINT IF EXISTS chk_desk_nudges_nudge_type;

ALTER TABLE public.desk_nudges
  ADD CONSTRAINT chk_desk_nudges_nudge_type
    CHECK (nudge_type IN (
      'vacant_qr_checkin',
      'overstay_checkout_due',
      'order_late_nudge',
      'self_checkin_approval',
      'order_contested'
    ));

-- =========================================================================
-- 2. NEW RPC: create_manual_order (Owner / Front Desk ONLY)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.create_manual_order(
  p_hotel_id UUID,
  p_room_id UUID,
  p_items JSONB,
  p_department public.order_department DEFAULT 'kitchen',
  p_note TEXT DEFAULT NULL,
  p_initial_status public.order_status DEFAULT 'new',
  p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_existing public.orders%ROWTYPE;
  v_room public.rooms%ROWTYPE;
  v_stay public.stays%ROWTYPE;
  v_elem JSONB;
  v_menu_id_raw TEXT;
  v_menu_item public.menu_items%ROWTYPE;
  v_qty INTEGER;
  v_custom_name TEXT;
  v_custom_price NUMERIC(10, 2);
  v_resolved_items JSONB := '[]'::jsonb;
  v_dept public.order_department := p_department;
  v_dept_locked BOOLEAN := false;
  v_total NUMERIC(10, 2) := 0;
  v_order_id UUID;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  IF p_initial_status NOT IN ('new', 'delivered') THEN
    RAISE EXCEPTION 'INVALID_MANUAL_ORDER_STATUS' USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
      AND o.hotel_id = p_hotel_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'replayed', true,
        'order_id', v_existing.id,
        'stay_id', v_existing.stay_id,
        'department', v_existing.department,
        'status', v_existing.status,
        'source', v_existing.source,
        'total_amount', v_existing.total_amount::float8
      );
    END IF;
  END IF;

  SELECT * INTO v_room
  FROM public.rooms r
  WHERE r.id = p_room_id
    AND r.hotel_id = p_hotel_id
    AND r.is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = p_room_id
    AND s.hotel_id = p_hotel_id
    AND s.status = 'active'
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_OCCUPIED' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array'
     OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_elem->>'quantity')::integer, 0);
    IF v_qty < 1 OR v_qty > 50 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY' USING ERRCODE = '22023';
    END IF;

    v_menu_id_raw := NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'menu_item_id', '')), '');
    IF v_menu_id_raw IS NOT NULL
       AND v_menu_id_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN
      SELECT * INTO v_menu_item
      FROM public.menu_items mi
      WHERE mi.id = v_menu_id_raw::uuid
        AND mi.hotel_id = p_hotel_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
      END IF;

      IF NOT v_dept_locked THEN
        v_dept := v_menu_item.department;
        v_dept_locked := true;
      END IF;

      v_total := v_total + (v_menu_item.price * v_qty);
      v_resolved_items := v_resolved_items || jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', v_menu_item.id,
          'name', v_menu_item.name,
          'quantity', v_qty,
          'unit_price', v_menu_item.price::float8,
          'notes', NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'notes', '')), '')
        )
      );
    ELSE
      v_custom_name := pg_catalog.btrim(COALESCE(v_elem->>'name', ''));
      IF v_custom_name = '' THEN
        RAISE EXCEPTION 'CUSTOM_ITEM_NAME_REQUIRED' USING ERRCODE = '22023';
      END IF;
      v_custom_price := COALESCE((v_elem->>'unit_price')::numeric, -1);
      IF v_custom_price < 0 OR v_custom_price > 50000 THEN
        RAISE EXCEPTION 'INVALID_ITEM_PRICE' USING ERRCODE = '22023';
      END IF;

      v_total := v_total + (v_custom_price * v_qty);
      v_resolved_items := v_resolved_items || jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', NULL,
          'name', pg_catalog.left(v_custom_name, 120),
          'quantity', v_qty,
          'unit_price', v_custom_price::float8,
          'notes', NULLIF(pg_catalog.btrim(COALESCE(v_elem->>'notes', '')), '')
        )
      );
    END IF;
  END LOOP;

  INSERT INTO public.orders (
    hotel_id, room_id, stay_id, department, delivery_mode, request_kind,
    status, items, note, total_amount, idempotency_key,
    eta_minutes, estimated_ready_at,
    source, created_by_user_id, created_by_role
  ) VALUES (
    p_hotel_id,
    p_room_id,
    v_stay.id,
    v_dept,
    'live',
    CASE WHEN v_dept = 'kitchen' THEN 'food_order' ELSE 'room_service_request' END,
    p_initial_status,
    v_resolved_items,
    NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
    v_total,
    p_idempotency_key,
    NULL,
    NULL,
    'staff_manual',
    auth.uid(),
    v_role
  )
  RETURNING id INTO v_order_id;

  IF p_initial_status = 'new' AND v_dept = 'kitchen' THEN
    INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
    VALUES (
      p_hotel_id, v_order_id, 'fcm_kitchen',
      jsonb_build_object(
        'order_id', v_order_id,
        'room_label', v_room.label,
        'department', v_dept,
        'delivery_mode', 'live',
        'source', 'staff_manual'
      )
    );
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id,
    p_room_id,
    v_stay.id,
    auth.uid(),
    v_role,
    'manual_order_created',
    'info',
    'Room ' || v_room.label || ' manual order added (₹' || v_total::integer || ' · ' || p_initial_status::text || ')',
    jsonb_build_object(
      'order_id', v_order_id,
      'department', v_dept,
      'status', p_initial_status,
      'total_amount', v_total::float8,
      'item_count', jsonb_array_length(v_resolved_items),
      'note', NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object(
    'replayed', false,
    'order_id', v_order_id,
    'stay_id', v_stay.id,
    'department', v_dept,
    'status', p_initial_status,
    'source', 'staff_manual',
    'total_amount', v_total::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_manual_order(UUID, UUID, JSONB, public.order_department, TEXT, public.order_status, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_manual_order(UUID, UUID, JSONB, public.order_department, TEXT, public.order_status, UUID) TO authenticated;

-- =========================================================================
-- 3. NEW RPC: contest_guest_order (Guest QR — anon + authenticated)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.contest_guest_order(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_order public.orders%ROWTYPE;
  v_clean_reason TEXT := pg_catalog.left(pg_catalog.btrim(COALESCE(p_reason, '')), 240);
BEGIN
  IF pg_catalog.length(v_clean_reason) < 2 THEN
    RAISE EXCEPTION 'CONTEST_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT qs.hotel_id, qs.room_id, r.label AS room_label, r.qr_session_version
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = v_ctx.hotel_id
    AND o.room_id = v_ctx.room_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status = 'cancelled' OR v_order.contest_status <> 'none' THEN
    RAISE EXCEPTION 'ORDER_NOT_CONTESTABLE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
  SET contest_status = 'contested',
      contest_reason = v_clean_reason,
      contested_at = now(),
      updated_at = now()
  WHERE id = v_order.id;

  INSERT INTO public.desk_nudges (hotel_id, room_id, stay_id, order_id, nudge_type, message)
  VALUES (
    v_ctx.hotel_id,
    v_ctx.room_id,
    v_order.stay_id,
    v_order.id,
    'order_contested',
    'Room ' || v_ctx.room_label || ' contested an order: ' || v_clean_reason
  );

  INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
  VALUES (
    v_ctx.hotel_id,
    v_order.id,
    'fcm_desk',
    jsonb_build_object(
      'type', 'guest_order_contested',
      'order_id', v_order.id,
      'room_label', v_ctx.room_label,
      'reason', v_clean_reason
    )
  );

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, event_type, severity, summary, payload
  ) VALUES (
    v_ctx.hotel_id,
    v_ctx.room_id,
    v_order.stay_id,
    'order_contested',
    'amber',
    'Room ' || v_ctx.room_label || ' contested order (₹' || v_order.total_amount::integer || '): ' || v_clean_reason,
    jsonb_build_object(
      'order_id', v_order.id,
      'reason', v_clean_reason,
      'total_amount', v_order.total_amount::float8,
      'source', v_order.source
    )
  );

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'contest_status', 'contested',
    'contest_reason', v_clean_reason,
    'contested_at', public._fmt_utc_iso(now())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.contest_guest_order(UUID, INTEGER, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.contest_guest_order(UUID, INTEGER, UUID, TEXT) TO anon, authenticated;

-- =========================================================================
-- 4. NEW RPC: resolve_order_contest (Owner / Front Desk ONLY)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.resolve_order_contest(
  p_hotel_id UUID,
  p_order_id UUID,
  p_resolution TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_order public.orders%ROWTYPE;
  v_room_label TEXT;
  v_old_total NUMERIC(10, 2);
  v_new_total NUMERIC(10, 2);
  v_new_status public.order_status;
  v_new_contest TEXT;
  v_clean_note TEXT := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_note, '')), 240), '');
  v_severity public.alert_severity;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  IF p_resolution NOT IN ('cancel_order', 'keep_order') THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.contest_status <> 'contested' THEN
    RAISE EXCEPTION 'ORDER_NOT_CONTESTED' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.label INTO v_room_label
  FROM public.rooms r
  WHERE r.id = v_order.room_id;

  v_old_total := v_order.total_amount;

  IF p_resolution = 'cancel_order' THEN
    v_new_status := 'cancelled';
    v_new_total := 0;
    v_new_contest := 'resolved_cancelled';
    v_severity := 'amber';
  ELSE
    v_new_status := v_order.status;
    v_new_total := v_old_total;
    v_new_contest := 'resolved_kept';
    v_severity := 'info';
  END IF;

  UPDATE public.orders
  SET status = v_new_status,
      total_amount = v_new_total,
      contest_status = v_new_contest,
      contest_resolution_note = v_clean_note,
      contest_resolved_by = auth.uid(),
      contest_resolved_at = now(),
      updated_at = now()
  WHERE id = v_order.id;

  UPDATE public.desk_nudges
  SET is_resolved = true,
      resolved_at = now()
  WHERE order_id = v_order.id
    AND nudge_type = 'order_contested'
    AND is_resolved = false;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id,
    v_order.room_id,
    v_order.stay_id,
    auth.uid(),
    v_role,
    'order_contest_resolved',
    v_severity,
    CASE
      WHEN p_resolution = 'cancel_order' THEN
        'Room ' || COALESCE(v_room_label, '?') || ' contested order cancelled (₹' || v_old_total::integer || ' -> ₹0)'
      ELSE
        'Room ' || COALESCE(v_room_label, '?') || ' contested order kept on bill (₹' || v_old_total::integer || ')'
    END,
    jsonb_build_object(
      'order_id', v_order.id,
      'resolution', p_resolution,
      'note', v_clean_note,
      'old_total', v_old_total::float8,
      'new_total', v_new_total::float8,
      'contest_reason', v_order.contest_reason
    )
  );

  IF p_resolution = 'cancel_order'
     AND v_role = 'front_desk'
     AND v_order.status = 'delivered'
     AND v_old_total > 0 THEN
    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, order_id, alert_type, severity, status, summary, metadata
    ) VALUES (
      p_hotel_id,
      v_order.room_id,
      v_order.stay_id,
      v_order.id,
      'tariff_or_advance_reduced',
      'amber',
      'open',
      'Room ' || COALESCE(v_room_label, '?') || ' contested delivered order cancelled by Desk (₹' || v_old_total::integer || ' -> ₹0)',
      jsonb_build_object(
        'order_id', v_order.id,
        'contest_reason', v_order.contest_reason,
        'resolution_note', v_clean_note,
        'old_total', v_old_total::float8,
        'new_total', 0
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'status', v_new_status,
    'contest_status', v_new_contest,
    'old_total', v_old_total::float8,
    'new_total', v_new_total::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_order_contest(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_order_contest(UUID, UUID, TEXT, TEXT) TO authenticated;

-- =========================================================================
-- 5. UPDATE get_guest_order_status (stay-linked feed + source + contest)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_guest_order_status(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_active_stay_id UUID;
  v_orders JSONB;
  v_eff_delay INTEGER;
BEGIN
  SELECT
    qs.hotel_id, qs.room_id, r.label AS room_label, r.qr_session_version,
    h.accepting_live_orders, h.corridor_zone,
    h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  SELECT s.id INTO v_active_stay_id
  FROM public.stays s
  WHERE s.hotel_id = v_ctx.hotel_id
    AND s.room_id = v_ctx.room_id
    AND s.status = 'active'
  LIMIT 1;

  v_eff_delay := public._effective_kitchen_delay(v_ctx.kitchen_delay_minutes, v_ctx.kitchen_delay_expires_at);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'department', o.department,
        'delivery_mode', o.delivery_mode,
        'request_kind', o.request_kind,
        'status', o.status,
        'source', o.source,
        'contest_status', o.contest_status,
        'contest_reason', o.contest_reason,
        'contest_resolution_note', o.contest_resolution_note,
        'scheduled_slot', o.scheduled_slot,
        'total_amount', o.total_amount::float8,
        'items', o.items,
        'removed_items', COALESCE(o.removed_items, '[]'::jsonb),
        'note', o.note,
        'eta_minutes', o.eta_minutes,
        'estimated_ready_at', public._fmt_utc_iso(o.estimated_ready_at),
        'is_held', COALESCE(o.is_held, false),
        'nudge_count', o.nudge_count,
        'last_nudged_at', public._fmt_utc_iso(o.last_nudged_at),
        'created_at', public._fmt_utc_iso(o.created_at),
        'can_nudge', (
          o.delivery_mode = 'live'
          AND o.status IN ('new', 'preparing')
          AND (now() - o.created_at >= make_interval(mins => GREATEST(20, COALESCE(o.eta_minutes, 20))))
          AND (o.last_nudged_at IS NULL OR now() - o.last_nudged_at >= interval '10 minutes')
        )
      ) ORDER BY o.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_orders
  FROM public.orders o
  WHERE o.hotel_id = v_ctx.hotel_id
    AND o.room_id = v_ctx.room_id
    AND (
      o.id = ANY(COALESCE(p_order_ids, ARRAY[]::uuid[]))
      OR (v_active_stay_id IS NOT NULL AND o.stay_id = v_active_stay_id)
    );

  RETURN jsonb_build_object(
    'room_label', v_ctx.room_label,
    'qr_session_version', v_ctx.qr_session_version,
    'accepting_live_orders', v_ctx.accepting_live_orders,
    'base_prep_minutes', v_ctx.base_prep_minutes,
    'kitchen_delay_minutes', v_eff_delay,
    'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_ctx.kitchen_delay_expires_at) ELSE NULL END,
    'orders', v_orders,
    'post_order_sponsor', public._get_active_guest_post_order_sponsor(v_ctx.corridor_zone)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) TO anon, authenticated;

-- =========================================================================
-- 6. UPDATE get_role_home_payload (include source + contest fields)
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
  v_eff_delay INTEGER;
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
  v_eff_delay := public._effective_kitchen_delay(v_hotel.kitchen_delay_minutes, v_hotel.kitchen_delay_expires_at);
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
          AND (now() - o.created_at) > make_interval(mins => GREATEST(20, COALESCE(o.eta_minutes, 20)))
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
          'source', o.source,
          'contest_status', o.contest_status,
          'contest_reason', o.contest_reason,
          'contest_resolution_note', o.contest_resolution_note,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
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
        ) ORDER BY COALESCE(o.is_held, false) ASC, o.created_at ASC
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
          'source', o.source,
          'contest_status', o.contest_status,
          'contest_reason', o.contest_reason,
          'contest_resolution_note', o.contest_resolution_note,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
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
          'id', mi.id, 'name', mi.name,
          'category', COALESCE(mc.name, 'General'),
          'dietary', mi.dietary, 'is_available', mi.is_available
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
      'base_prep_minutes', v_hotel.base_prep_minutes,
      'kitchen_delay_minutes', v_eff_delay,
      'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_hotel.kitchen_delay_expires_at) ELSE NULL END,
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
        'id', scr.id, 'room_id', scr.room_id, 'room_label', r_sc.label,
        'guest_name', scr.guest_name, 'checkin_mode', scr.checkin_mode,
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
          'id', r.id, 'label', r.label, 'tier', r.tier,
          'status', r.status, 'grid_order', r.grid_order,
          'active_stay_id', s_active.id, 'active_guest_name', s_active.guest_name,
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
      SELECT s.id, s.guest_name FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
    ) s_active ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS cnt, MIN(o.created_at) AS oldest_at
      FROM public.orders o WHERE o.hotel_id = p_hotel_id AND o.room_id = r.id AND o.status IN ('new', 'preparing', 'ready')
    ) o_pending ON true
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS cnt FROM public.self_checkin_requests scr
      WHERE scr.hotel_id = p_hotel_id AND scr.room_id = r.id AND scr.status = 'pending'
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
          'id', dn.id, 'room_id', dn.room_id, 'message', dn.message,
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
          'id', b.id, 'room_id', b.room_id, 'guest_name', b.guest_name,
          'guest_phone_e164', b.guest_phone_e164, 'check_in_date', b.check_in_date,
          'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
          'planned_checkout_date', b.planned_checkout_date,
          'quoted_tariff', b.quoted_tariff::float8, 'advance_paid', b.advance_paid::float8,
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
          'id', o.id, 'room_label', r.label, 'department', o.department,
          'delivery_mode', o.delivery_mode, 'request_kind', o.request_kind,
          'note', o.note, 'moved_from_room_label', o.moved_from_room_label,
          'scheduled_slot', o.scheduled_slot, 'status', o.status,
          'source', o.source,
          'contest_status', o.contest_status,
          'contest_reason', o.contest_reason,
          'contest_resolution_note', o.contest_resolution_note,
          'total_amount', o.total_amount::float8,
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
        ) ORDER BY (o.contest_status = 'contested') DESC, COALESCE(o.is_held, false) ASC, o.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_orders
    FROM public.orders o
    JOIN public.rooms r ON r.id = o.room_id
    WHERE o.hotel_id = p_hotel_id
      AND (o.status IN ('new', 'preparing', 'ready') OR o.contest_status = 'contested');

    RETURN jsonb_build_object(
      'role', 'front_desk',
      'hotel_id', p_hotel_id,
      'checkin_short_code', v_hotel.checkin_short_code,
      'active_season', v_hotel.active_season,
      'base_prep_minutes', v_hotel.base_prep_minutes,
      'kitchen_delay_minutes', v_eff_delay,
      'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_hotel.kitchen_delay_expires_at) ELSE NULL END,
      'snapshot', jsonb_build_object(
        'occupied_rooms', v_occ, 'total_rooms', v_total_rooms,
        'upcoming_bookings_today', v_today_bookings, 'next_arrival_time', v_next_arrival,
        'upcoming_bookings_tomorrow', v_tomorrow_bookings,
        'active_kitchen_orders', v_active_kit, 'active_room_service_orders', v_active_rm
      ),
      'rooms', v_rooms, 'desk_nudges', v_nudges, 'bookings', v_bookings,
      'orders', v_orders, 'pending_checkins', v_pending_checkins,
      'accepting_live_orders', v_hotel.accepting_live_orders
    );
  END IF;

  -- Owner payload
  SELECT COALESCE(SUM(s.nightly_tariff), 0) INTO v_logged_rev
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COUNT(*)::integer INTO v_menu_count FROM public.menu_items mi WHERE mi.hotel_id = p_hotel_id;

  SELECT COUNT(*)::integer INTO v_staff_count
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id AND hm.role IN ('front_desk', 'kitchen') AND hm.status <> 'revoked';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'label', r.label, 'tier', r.tier, 'status', r.status, 'grid_order', r.grid_order,
        'active_stay_id', s_active.id, 'active_guest_name', s_active.guest_name,
        'has_open_alert', EXISTS (
          SELECT 1 FROM public.alerts a WHERE a.hotel_id = p_hotel_id AND a.room_id = r.id AND a.status IN ('open', 'pending_grace')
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
    SELECT s.id, s.guest_name FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
  ) s_active ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS cnt, MIN(o.created_at) AS oldest_at
    FROM public.orders o WHERE o.hotel_id = p_hotel_id AND o.room_id = r.id AND o.status IN ('new', 'preparing', 'ready')
  ) o_pending ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS cnt FROM public.self_checkin_requests scr
    WHERE scr.hotel_id = p_hotel_id AND scr.room_id = r.id AND scr.status = 'pending'
  ) sc_pending ON true
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id, 'room_id', a.room_id, 'room_label', r_alert.label,
        'trigger_phone_e164', a.trigger_phone_e164, 'order_id', a.order_id,
        'alert_type', a.alert_type, 'severity', a.severity, 'status', a.status,
        'summary', a.summary, 'action_count', a.action_count,
        'grace_expires_at', public._fmt_utc_iso(a.grace_expires_at),
        'created_at', public._fmt_utc_iso(a.created_at)
      ) ORDER BY CASE a.severity WHEN 'crimson' THEN 1 WHEN 'amber' THEN 2 ELSE 3 END, a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_alerts
  FROM public.alerts a
  LEFT JOIN public.rooms r_alert ON r_alert.id = a.room_id
  WHERE a.hotel_id = p_hotel_id AND a.status IN ('open', 'pending_grace');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id, 'room_id', b.room_id, 'guest_name', b.guest_name,
        'guest_phone_e164', b.guest_phone_e164, 'check_in_date', b.check_in_date,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'planned_checkout_date', b.planned_checkout_date,
        'quoted_tariff', b.quoted_tariff::float8, 'advance_paid', b.advance_paid::float8,
        'status', b.status
      ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_upcoming
  FROM (
    SELECT * FROM public.bookings
    WHERE hotel_id = p_hotel_id AND status = 'confirmed' AND check_in_date >= v_today
    ORDER BY check_in_date ASC, expected_arrival_time ASC NULLS LAST
    LIMIT 5
  ) b;

  SELECT jsonb_build_object(
    'campaign_id', sc.id, 'placement', sc.placement, 'provider_mode', sc.provider_mode,
    'headline', sc.headline, 'body', sc.body, 'cta_label', sc.cta_label, 'cta_url', sc.cta_url
  )
  INTO v_sponsor
  FROM public.sponsor_campaigns sc
  WHERE sc.is_active = true AND sc.provider_mode <> 'off'
    AND sc.placement IN ('below_rooms', 'below_queue')
    AND (sc.corridor_zone = v_hotel.corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now() AND (sc.ends_at IS NULL OR sc.ends_at >= now())
  ORDER BY CASE WHEN sc.corridor_zone = v_hotel.corridor_zone THEN 0 ELSE 1 END, sc.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'role', 'owner',
    'hotel_id', p_hotel_id,
    'checkin_short_code', v_hotel.checkin_short_code,
    'reception_phone', v_hotel.reception_phone,
    'accepting_live_orders', v_hotel.accepting_live_orders,
    'active_season', v_hotel.active_season,
    'base_prep_minutes', v_hotel.base_prep_minutes,
    'kitchen_delay_minutes', v_eff_delay,
    'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_hotel.kitchen_delay_expires_at) ELSE NULL END,
    'snapshot', jsonb_build_object(
      'logged_revenue_today', v_logged_rev::float8, 'occupied_rooms', v_occ,
      'total_rooms', v_total_rooms, 'active_kitchen_orders', v_active_kit,
      'active_room_service_orders', v_active_rm
    ),
    'setup_counts', jsonb_build_object(
      'menu_items_count', v_menu_count, 'non_owner_staff_count', v_staff_count
    ),
    'alerts', v_alerts, 'upcoming_bookings', v_upcoming, 'rooms', v_owner_rooms,
    'pending_checkins', v_pending_checkins, 'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;

-- =========================================================================
-- 7. UPDATE get_room_operational_detail (source + contest + menu + billing_summary)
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
  v_hotel_menu_items JSONB := '[]'::jsonb;
  v_billing_summary JSONB := NULL;
  v_nights INTEGER := 1;
  v_deliv_cnt INTEGER := 0;
  v_deliv_tot NUMERIC(12, 2) := 0;
  v_pend_cnt INTEGER := 0;
  v_pend_tot NUMERIC(12, 2) := 0;
  v_contest_cnt INTEGER := 0;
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
      'created_at', public._fmt_utc_iso(v_pending.created_at)
    );
  END IF;

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = p_room_id AND s.hotel_id = p_hotel_id AND s.status = 'active'
  LIMIT 1;

  IF FOUND THEN
    v_active_stay_json := jsonb_build_object(
      'id', v_stay.id, 'guest_name', v_stay.guest_name, 'guest_phone_e164', v_stay.guest_phone_e164,
      'guest_count', v_stay.guest_count, 'men_count', v_stay.men_count, 'women_count', v_stay.women_count,
      'boys_count', v_stay.boys_count, 'girls_count', v_stay.girls_count,
      'nightly_tariff', v_stay.nightly_tariff::float8, 'advance_paid', v_stay.advance_paid::float8,
      'advance_payment_mode', v_stay.advance_payment_mode, 'source', v_stay.source,
      'checked_in_at', public._fmt_utc_iso(v_stay.checked_in_at),
      'planned_checkout_date', v_stay.planned_checkout_date,
      'is_backfilled', v_stay.is_backfilled,
      'stay_session_token', 'st_' || v_stay.stay_qr_token::text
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
      'estimated_balance_due', GREATEST(0, (v_stay.nightly_tariff * v_nights) + v_deliv_tot - v_stay.advance_paid)::float8
    );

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
    'billing_summary', v_billing_summary,
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;
