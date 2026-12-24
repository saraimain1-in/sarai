-- 0026: Step 6J — Rush-Hour Order Management, Kitchen Busy Delay,
-- Hold/Queue Toggle, Guest Approx. ETA & Per-Item OOS Adjustment

-- =========================================================================
-- 1. SCHEMA ADDITIONS
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS base_prep_minutes INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS kitchen_delay_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS kitchen_delay_expires_at TIMESTAMPTZ;

ALTER TABLE public.hotels
  DROP CONSTRAINT IF EXISTS chk_hotels_base_prep_minutes,
  DROP CONSTRAINT IF EXISTS chk_hotels_kitchen_delay_minutes;

ALTER TABLE public.hotels
  ADD CONSTRAINT chk_hotels_base_prep_minutes CHECK (base_prep_minutes BETWEEN 5 AND 120),
  ADD CONSTRAINT chk_hotels_kitchen_delay_minutes CHECK (kitchen_delay_minutes BETWEEN 0 AND 180);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS eta_minutes INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS estimated_ready_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS removed_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS is_held BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_eta_minutes;

ALTER TABLE public.orders
  ADD CONSTRAINT chk_orders_eta_minutes CHECK (eta_minutes BETWEEN 5 AND 240);

-- Internal helper: effective active delay (auto-expires cleanly without cron)
CREATE OR REPLACE FUNCTION public._effective_kitchen_delay(
  p_delay_minutes INTEGER,
  p_expires_at TIMESTAMPTZ
)
RETURNS INTEGER
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN COALESCE(p_delay_minutes, 0) > 0
         AND (p_expires_at IS NULL OR p_expires_at > now())
    THEN p_delay_minutes
    ELSE 0
  END;
$$;

REVOKE ALL ON FUNCTION public._effective_kitchen_delay(INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 2. NEW RPC: set_kitchen_busy_delay (Owner / Front Desk / Kitchen)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.set_kitchen_busy_delay(
  p_hotel_id UUID,
  p_delay_minutes INTEGER,
  p_duration_minutes INTEGER DEFAULT 60,
  p_apply_to_active_orders BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_clean_delay INTEGER := COALESCE(p_delay_minutes, 0);
  v_clean_duration INTEGER := COALESCE(p_duration_minutes, 60);
  v_expires_at TIMESTAMPTZ := NULL;
  v_updated_orders INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF v_clean_delay < 0 OR v_clean_delay > 120 THEN
    RAISE EXCEPTION 'INVALID_DELAY_MINUTES' USING ERRCODE = '22023';
  END IF;

  IF v_clean_duration < 15 OR v_clean_duration > 360 THEN
    RAISE EXCEPTION 'INVALID_DELAY_DURATION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel
  FROM public.hotels
  WHERE id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_clean_delay > 0 THEN
    v_expires_at := now() + make_interval(mins => v_clean_duration);
  END IF;

  UPDATE public.hotels
  SET kitchen_delay_minutes = v_clean_delay,
      kitchen_delay_expires_at = v_expires_at
  WHERE id = p_hotel_id;

  IF COALESCE(p_apply_to_active_orders, false) AND v_clean_delay > 0 THEN
    UPDATE public.orders o
    SET eta_minutes = LEAST(240, GREATEST(o.eta_minutes, v_hotel.base_prep_minutes + v_clean_delay)),
        estimated_ready_at = o.created_at + make_interval(
          mins => LEAST(240, GREATEST(o.eta_minutes, v_hotel.base_prep_minutes + v_clean_delay))
        ),
        updated_at = now()
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen'
      AND o.delivery_mode = 'live'
      AND o.status IN ('new', 'preparing');
    GET DIAGNOSTICS v_updated_orders = ROW_COUNT;
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id,
    auth.uid(),
    v_role,
    'kitchen_delay_updated',
    'info',
    CASE
      WHEN v_clean_delay = 0 THEN 'Kitchen delay reset to Normal'
      ELSE 'Kitchen busy delay set to +' || v_clean_delay || ' min (auto-reset in ' || v_clean_duration || ' min)'
    END,
    jsonb_build_object(
      'delay_minutes', v_clean_delay,
      'duration_minutes', v_clean_duration,
      'expires_at', public._fmt_utc_iso(v_expires_at),
      'applied_to_active_orders', COALESCE(p_apply_to_active_orders, false),
      'updated_orders_count', v_updated_orders
    )
  );

  RETURN jsonb_build_object(
    'hotel_id', p_hotel_id,
    'base_prep_minutes', v_hotel.base_prep_minutes,
    'kitchen_delay_minutes', v_clean_delay,
    'kitchen_delay_expires_at', public._fmt_utc_iso(v_expires_at),
    'updated_orders_count', v_updated_orders
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_kitchen_busy_delay(UUID, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_kitchen_busy_delay(UUID, INTEGER, INTEGER, BOOLEAN) TO authenticated;

-- =========================================================================
-- 3. NEW RPC: toggle_order_hold (Waiter / Kitchen Queued Hold State)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.toggle_order_hold(
  p_hotel_id UUID,
  p_order_id UUID,
  p_is_held BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_order public.orders%ROWTYPE;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'kitchen' AND v_order.department <> 'kitchen' THEN
    RAISE EXCEPTION 'KITCHEN_DEPARTMENT_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_order.status NOT IN ('new', 'preparing') THEN
    RAISE EXCEPTION 'ORDER_NOT_HOLDABLE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
  SET is_held = COALESCE(p_is_held, false),
      updated_at = now()
  WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'is_held', COALESCE(p_is_held, false),
    'status', v_order.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_order_hold(UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_order_hold(UUID, UUID, BOOLEAN) TO authenticated;

-- =========================================================================
-- 4. NEW RPC: adjust_order_items (Partial OOS Removal / Substitute)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.adjust_order_items(
  p_hotel_id UUID,
  p_order_id UUID,
  p_remove_item_ref TEXT,
  p_remove_quantity INTEGER DEFAULT NULL,
  p_reason TEXT DEFAULT 'Out of stock',
  p_mark_menu_item_oos BOOLEAN DEFAULT false,
  p_substitute_menu_item_id UUID DEFAULT NULL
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
  v_ref TEXT := pg_catalog.btrim(COALESCE(p_remove_item_ref, ''));
  v_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_elem JSONB;
  v_matched BOOLEAN := false;
  v_item_qty INTEGER;
  v_removed_qty INTEGER := 0;
  v_remaining_qty INTEGER;
  v_removed_menu_id UUID := NULL;
  v_removed_name TEXT := '';
  v_removed_price NUMERIC(10, 2) := 0;
  v_new_items JSONB := '[]'::jsonb;
  v_new_removed JSONB;
  v_sub_item public.menu_items%ROWTYPE;
  v_old_total NUMERIC(10, 2);
  v_new_total NUMERIC(10, 2) := 0;
  v_new_status public.order_status;
  v_marked_oos BOOLEAN := false;
  v_severity public.alert_severity;
  v_alert_id UUID;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF v_ref = '' THEN
    RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_reason = '' THEN
    RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT r.label INTO v_room_label
  FROM public.rooms r
  WHERE r.id = v_order.room_id;

  IF v_role = 'kitchen' THEN
    IF v_order.department <> 'kitchen' OR v_order.status NOT IN ('new', 'preparing') THEN
      RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF v_order.status = 'cancelled' THEN
      RAISE EXCEPTION 'ORDER_ALREADY_CANCELLED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  v_old_total := v_order.total_amount;
  v_new_removed := COALESCE(v_order.removed_items, '[]'::jsonb);

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_order.items, '[]'::jsonb))
  LOOP
    IF NOT v_matched
       AND (
         COALESCE(v_elem->>'menu_item_id', '') = v_ref
         OR pg_catalog.lower(COALESCE(v_elem->>'name', '')) = pg_catalog.lower(v_ref)
       )
    THEN
      v_matched := true;
      v_item_qty := GREATEST(1, COALESCE((v_elem->>'quantity')::integer, 1));
      v_removed_qty := LEAST(v_item_qty, GREATEST(1, COALESCE(p_remove_quantity, v_item_qty)));
      v_remaining_qty := v_item_qty - v_removed_qty;
      v_removed_name := COALESCE(v_elem->>'name', 'Item');
      v_removed_price := GREATEST(0, COALESCE((v_elem->>'unit_price')::numeric, 0));

      IF NULLIF(v_elem->>'menu_item_id', '') IS NOT NULL
         AND (v_elem->>'menu_item_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN
        v_removed_menu_id := (v_elem->>'menu_item_id')::uuid;
      END IF;

      v_new_removed := v_new_removed || jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', v_removed_menu_id,
          'name', v_removed_name,
          'quantity', v_removed_qty,
          'unit_price', v_removed_price::float8,
          'reason', v_reason,
          'removed_at', public._fmt_utc_iso(now())
        )
      );

      IF v_remaining_qty > 0 THEN
        v_new_items := v_new_items || jsonb_build_array(
          jsonb_set(v_elem, '{quantity}', to_jsonb(v_remaining_qty))
        );
      END IF;
    ELSE
      v_new_items := v_new_items || jsonb_build_array(v_elem);
    END IF;
  END LOOP;

  IF NOT v_matched THEN
    RAISE EXCEPTION 'ORDER_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_substitute_menu_item_id IS NOT NULL THEN
    SELECT * INTO v_sub_item
    FROM public.menu_items mi
    WHERE mi.id = p_substitute_menu_item_id
      AND mi.hotel_id = p_hotel_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_sub_item.is_available THEN
      RAISE EXCEPTION 'MENU_ITEM_OUT_OF_STOCK' USING ERRCODE = 'P0001';
    END IF;

    v_new_items := v_new_items || jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', v_sub_item.id,
        'name', v_sub_item.name,
        'quantity', v_removed_qty,
        'unit_price', v_sub_item.price::float8,
        'notes', 'Substituted'
      )
    );
  END IF;

  SELECT COALESCE(
    SUM(GREATEST(0, COALESCE((elem->>'unit_price')::numeric, 0)) * GREATEST(1, COALESCE((elem->>'quantity')::integer, 1))),
    0
  )
    INTO v_new_total
  FROM jsonb_array_elements(v_new_items) elem;

  IF jsonb_array_length(v_new_items) = 0 THEN
    v_new_status := 'cancelled';
    v_new_total := 0;
  ELSE
    v_new_status := v_order.status;
  END IF;

  UPDATE public.orders
  SET items = v_new_items,
      removed_items = v_new_removed,
      total_amount = v_new_total,
      status = v_new_status,
      updated_at = now()
  WHERE id = v_order.id;

  IF COALESCE(p_mark_menu_item_oos, false) AND v_removed_menu_id IS NOT NULL THEN
    UPDATE public.menu_items
    SET is_available = false,
        updated_at = now()
    WHERE id = v_removed_menu_id
      AND hotel_id = p_hotel_id;
    IF FOUND THEN
      v_marked_oos := true;
    END IF;
  END IF;

  v_severity := CASE
    WHEN v_new_total < v_old_total AND v_order.status IN ('preparing', 'ready', 'delivered') THEN 'amber'::public.alert_severity
    ELSE 'info'::public.alert_severity
  END;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id,
    v_order.room_id,
    v_order.stay_id,
    auth.uid(),
    v_role,
    'order_items_adjusted',
    v_severity,
    'Room ' || COALESCE(v_room_label, '?') || ' order adjusted: removed ' || v_removed_qty || 'x ' || v_removed_name || ' (' || v_reason || ')',
    jsonb_build_object(
      'order_id', v_order.id,
      'removed_item', v_removed_name,
      'removed_quantity', v_removed_qty,
      'reason', v_reason,
      'marked_menu_oos', v_marked_oos,
      'substituted_with', CASE WHEN p_substitute_menu_item_id IS NOT NULL THEN v_sub_item.name ELSE NULL END,
      'old_total', v_old_total::float8,
      'new_total', v_new_total::float8,
      'previous_status', v_order.status,
      'new_status', v_new_status
    )
  );

  -- Silent Owner alert when Front Desk reduces a delivered order total
  IF v_order.status = 'delivered' AND v_role = 'front_desk' AND v_new_total < v_old_total THEN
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
      'Room ' || COALESCE(v_room_label, '?') || ' delivered order adjusted by Desk (₹' || v_old_total::integer || ' -> ₹' || v_new_total::integer || ')',
      jsonb_build_object(
        'order_id', v_order.id,
        'removed_item', v_removed_name,
        'reason', v_reason,
        'old_total', v_old_total::float8,
        'new_total', v_new_total::float8
      )
    )
    RETURNING id INTO v_alert_id;
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'status', v_new_status,
    'items', v_new_items,
    'removed_items', v_new_removed,
    'old_total', v_old_total::float8,
    'new_total', v_new_total::float8,
    'marked_menu_oos', v_marked_oos
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_order_items(UUID, UUID, TEXT, INTEGER, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_order_items(UUID, UUID, TEXT, INTEGER, TEXT, BOOLEAN, UUID) TO authenticated;

-- =========================================================================
-- 5. UPDATE handle_qr_action (11 args; preserves 0025 + stamps ETA)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.handle_qr_action(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_action_type TEXT,
  p_guest_name TEXT,
  p_guest_phone_e164 TEXT,
  p_sarai_marketing_opt_in BOOLEAN DEFAULT false,
  p_delivery_mode public.delivery_mode DEFAULT 'live',
  p_scheduled_slot TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_note TEXT DEFAULT NULL,
  p_idempotency_key UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_existing_order RECORD;
  v_stay RECORD;
  v_order_id UUID;
  v_dept public.order_department;
  v_effective_delivery_mode public.delivery_mode;
  v_total NUMERIC(10, 2) := 0;
  v_resolved_items JSONB := '[]'::jsonb;
  v_item JSONB;
  v_menu_item RECORD;
  v_qty INTEGER;
  v_is_whitelisted BOOLEAN;
  v_alert_id UUID;
  v_alert_summary TEXT;
  v_local_now TIMESTAMP;
  v_cutoff TIMESTAMP;
  v_inserted_alert BOOLEAN := false;
  v_allowed_slots JSONB;
  v_effective_delay INTEGER := 0;
  v_eta_mins INTEGER := 20;
BEGIN
  IF p_action_type NOT IN ('wifi_unlock', 'food_order', 'room_service_request', 'waiter_call') THEN
    RAISE EXCEPTION 'INVALID_QR_ACTION_TYPE' USING ERRCODE = '22023';
  END IF;

  IF p_guest_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
    RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.btrim(COALESCE(p_guest_name, '')) = '' THEN
    RAISE EXCEPTION 'GUEST_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT
    qs.hotel_id,
    qs.room_id,
    r.label AS room_label,
    r.qr_session_version,
    h.accepting_live_orders,
    h.grace_window_minutes,
    h.checkout_cutoff_time,
    h.timezone,
    h.wifi_ssid,
    h.wifi_password,
    h.base_prep_minutes,
    h.kitchen_delay_minutes,
    h.kitchen_delay_expires_at
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.qr_token = p_qr_token
    AND r.is_active = true
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  IF p_idempotency_key IS NOT NULL AND p_action_type <> 'wifi_unlock' THEN
    SELECT o.id, o.department, o.delivery_mode, o.status, o.total_amount, o.eta_minutes
      INTO v_existing_order
    FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
      AND o.hotel_id = v_ctx.hotel_id;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'replayed', true,
        'action_type', p_action_type,
        'order_id', v_existing_order.id,
        'department', v_existing_order.department,
        'delivery_mode', v_existing_order.delivery_mode,
        'status', v_existing_order.status,
        'total_amount', v_existing_order.total_amount::float8,
        'eta_minutes', v_existing_order.eta_minutes
      );
    END IF;
  END IF;

  IF p_action_type = 'food_order'
     AND p_delivery_mode = 'live'
     AND v_ctx.accepting_live_orders = false THEN
    RAISE EXCEPTION 'NIGHT_LOCK_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  IF p_action_type = 'food_order' AND p_delivery_mode = 'morning_scheduled' THEN
    IF p_scheduled_slot IS NULL OR pg_catalog.btrim(p_scheduled_slot) = '' THEN
      RAISE EXCEPTION 'MORNING_SLOT_REQUIRED' USING ERRCODE = '22023';
    END IF;

    v_allowed_slots := public._filter_morning_slots(v_ctx.checkout_cutoff_time);
    IF NOT (v_allowed_slots ? p_scheduled_slot) THEN
      RAISE EXCEPTION 'SLOT_AFTER_CHECKOUT_CUTOFF' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_action_type = 'food_order' AND p_delivery_mode = 'live' AND p_scheduled_slot IS NOT NULL THEN
    RAISE EXCEPTION 'LIVE_ORDER_CANNOT_HAVE_SLOT' USING ERRCODE = '22023';
  END IF;

  v_effective_delay := public._effective_kitchen_delay(
    v_ctx.kitchen_delay_minutes,
    v_ctx.kitchen_delay_expires_at
  );

  INSERT INTO public.qr_sessions (
    hotel_id, room_id, qr_session_version, guest_name, guest_phone_e164,
    sarai_marketing_opt_in, wifi_unlocked_at, wifi_unlock_count, last_action_at
  ) VALUES (
    v_ctx.hotel_id, v_ctx.room_id, v_ctx.qr_session_version,
    pg_catalog.btrim(p_guest_name), p_guest_phone_e164,
    COALESCE(p_sarai_marketing_opt_in, false),
    CASE WHEN p_action_type = 'wifi_unlock' THEN now() ELSE NULL END,
    CASE WHEN p_action_type = 'wifi_unlock' THEN 1 ELSE 0 END,
    now()
  )
  ON CONFLICT (room_id, qr_session_version, guest_phone_e164) DO UPDATE SET
    guest_name = EXCLUDED.guest_name,
    sarai_marketing_opt_in = (public.qr_sessions.sarai_marketing_opt_in OR EXCLUDED.sarai_marketing_opt_in),
    wifi_unlocked_at = CASE
      WHEN p_action_type = 'wifi_unlock' THEN COALESCE(public.qr_sessions.wifi_unlocked_at, now())
      ELSE public.qr_sessions.wifi_unlocked_at
    END,
    wifi_unlock_count = public.qr_sessions.wifi_unlock_count + CASE WHEN p_action_type = 'wifi_unlock' THEN 1 ELSE 0 END,
    last_action_at = now();

  PERFORM public._upsert_platform_guest(
    v_ctx.hotel_id,
    p_guest_phone_e164,
    p_guest_name,
    COALESCE(p_sarai_marketing_opt_in, false)
  );

  SELECT * INTO v_stay
  FROM public.stays s
  WHERE s.room_id = v_ctx.room_id
    AND s.status = 'active'
  FOR UPDATE;

  IF p_action_type <> 'wifi_unlock' THEN
    IF p_action_type = 'food_order' THEN
      v_dept := 'kitchen';
      v_effective_delivery_mode := p_delivery_mode;
      v_eta_mins := LEAST(240, GREATEST(5, v_ctx.base_prep_minutes + v_effective_delay));
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_dept := 'room_service';
      v_effective_delivery_mode := 'live'::public.delivery_mode;
      v_eta_mins := 15;
      IF p_delivery_mode <> 'live' THEN
        RAISE EXCEPTION 'ROOM_SERVICE_MUST_BE_LIVE' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF p_action_type IN ('food_order', 'room_service_request') THEN
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;

      FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
      LOOP
        v_qty := COALESCE((v_item->>'quantity')::integer, 0);
        IF v_qty < 1 OR v_qty > 20 THEN
          RAISE EXCEPTION 'INVALID_ITEM_QUANTITY' USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_menu_item
        FROM public.menu_items mi
        WHERE mi.id = (v_item->>'menu_item_id')::uuid
          AND mi.hotel_id = v_ctx.hotel_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
        END IF;

        IF NOT v_menu_item.is_available THEN
          RAISE EXCEPTION 'MENU_ITEM_OUT_OF_STOCK' USING ERRCODE = 'P0001';
        END IF;

        IF p_action_type = 'food_order' AND v_menu_item.department <> 'kitchen' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        IF p_action_type = 'room_service_request' AND v_menu_item.department <> 'room_service' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        v_total := v_total + (v_menu_item.price * v_qty);
        v_resolved_items := v_resolved_items || jsonb_build_array(
          jsonb_build_object(
            'menu_item_id', v_menu_item.id,
            'name', v_menu_item.name,
            'quantity', v_qty,
            'unit_price', v_menu_item.price::float8,
            'notes', NULLIF(pg_catalog.btrim(COALESCE(v_item->>'notes', '')), '')
          )
        );
      END LOOP;
    END IF;

    INSERT INTO public.orders (
      hotel_id, room_id, stay_id, department, delivery_mode, request_kind,
      status, items, note, total_amount, scheduled_slot, idempotency_key,
      eta_minutes, estimated_ready_at
    ) VALUES (
      v_ctx.hotel_id,
      v_ctx.room_id,
      v_stay.id,
      v_dept,
      v_effective_delivery_mode,
      p_action_type,
      'new',
      v_resolved_items,
      NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
      v_total,
      CASE WHEN p_action_type = 'food_order' AND v_effective_delivery_mode = 'morning_scheduled' THEN p_scheduled_slot ELSE NULL END,
      p_idempotency_key,
      v_eta_mins,
      CASE WHEN v_effective_delivery_mode = 'live' THEN now() + make_interval(mins => v_eta_mins) ELSE NULL END
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_contacts (order_id, hotel_id, guest_name, guest_phone_e164)
    VALUES (v_order_id, v_ctx.hotel_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164);

    IF v_effective_delivery_mode = 'live' THEN
      INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
      VALUES (
        v_ctx.hotel_id, v_order_id, 'fcm_desk',
        jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode)
      );

      IF v_dept = 'kitchen' THEN
        INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
        VALUES (
          v_ctx.hotel_id, v_order_id, 'fcm_kitchen',
          jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode)
        );
      END IF;
    END IF;
  END IF;

  v_is_whitelisted := public._is_phone_whitelisted(v_ctx.hotel_id, p_guest_phone_e164);

  IF NOT v_is_whitelisted THEN
    IF v_stay.id IS NULL THEN
      IF p_action_type = 'wifi_unlock' THEN
        INSERT INTO public.alerts (
          hotel_id, room_id, order_id, alert_type, severity, status,
          trigger_phone_e164, grace_expires_at, action_count, summary, metadata
        ) VALUES (
          v_ctx.hotel_id, v_ctx.room_id, NULL, 'unregistered_qr_activity',
          'amber', 'pending_grace', p_guest_phone_e164,
          now() + make_interval(mins => v_ctx.grace_window_minutes), 1,
          'Room ' || v_ctx.room_label || ' active on QR while vacant (wifi_unlock)',
          jsonb_build_object('last_action', p_action_type, 'actions', jsonb_build_array(p_action_type))
        )
        ON CONFLICT (hotel_id, room_id)
          WHERE alert_type = 'unregistered_qr_activity' AND order_id IS NULL AND status IN ('pending_grace', 'open')
        DO UPDATE SET
          action_count = public.alerts.action_count + 1,
          metadata = jsonb_build_object(
            'last_action', p_action_type,
            'actions', COALESCE(public.alerts.metadata->'actions', '[]'::jsonb) || jsonb_build_array(p_action_type)
          ),
          updated_at = now()
        RETURNING id INTO v_alert_id;
      ELSE
        v_alert_summary := CASE
          WHEN p_action_type = 'food_order' AND v_effective_delivery_mode = 'morning_scheduled' THEN
            'Room ' || v_ctx.room_label || ' scheduled morning order (₹' || v_total::integer || ') while vacant'
          WHEN p_action_type = 'food_order' THEN
            'Room ' || v_ctx.room_label || ' placed kitchen order (₹' || v_total::integer || ') while vacant'
          WHEN p_action_type = 'room_service_request' THEN
            'Room ' || v_ctx.room_label || ' requested room service while vacant'
          ELSE
            'Room ' || v_ctx.room_label || ' called waiter while vacant'
        END;

        INSERT INTO public.alerts (
          hotel_id, room_id, order_id, alert_type, severity, status,
          trigger_phone_e164, grace_expires_at, action_count, summary, metadata
        ) VALUES (
          v_ctx.hotel_id, v_ctx.room_id, v_order_id, 'unregistered_qr_activity',
          'crimson', 'open', p_guest_phone_e164, NULL, 1, v_alert_summary,
          jsonb_build_object(
            'action_type', p_action_type, 'order_id', v_order_id,
            'department', v_dept, 'delivery_mode', v_effective_delivery_mode,
            'total_amount', v_total::float8
          )
        )
        RETURNING id INTO v_alert_id;

        INSERT INTO public.hotel_activity_logs (
          hotel_id, room_id, event_type, severity, summary, payload
        ) VALUES (
          v_ctx.hotel_id, v_ctx.room_id, 'unregistered_qr_order', 'crimson', v_alert_summary,
          jsonb_build_object(
            'alert_id', v_alert_id, 'order_id', v_order_id,
            'action_type', p_action_type, 'trigger_phone', p_guest_phone_e164,
            'total_amount', v_total::float8
          )
        );

        PERFORM public._enqueue_owner_alert_fanout(
          v_ctx.hotel_id, v_alert_id,
          jsonb_build_object(
            'alert_type', 'unregistered_qr_activity', 'severity', 'crimson',
            'room_label', v_ctx.room_label, 'action_type', p_action_type,
            'order_id', v_order_id, 'total_amount', v_total::float8
          )
        );
      END IF;

      INSERT INTO public.desk_nudges (hotel_id, room_id, nudge_type, message)
      VALUES (
        v_ctx.hotel_id, v_ctx.room_id, 'vacant_qr_checkin',
        'Room ' || v_ctx.room_label || ' active on QR — complete check-in'
      )
      ON CONFLICT (hotel_id, room_id)
        WHERE nudge_type = 'vacant_qr_checkin' AND is_resolved = false
      DO NOTHING;
    ELSE
      UPDATE public.stays
      SET had_qr_activity = true,
          qr_scan_count = qr_scan_count + 1
      WHERE id = v_stay.id;

      -- Companion/family phones during active stay dates are allowed silently (per 0025).
      IF p_guest_phone_e164 <> v_stay.guest_phone_e164 THEN
        v_local_now := now() AT TIME ZONE v_ctx.timezone;
        v_cutoff := v_stay.planned_checkout_date + v_ctx.checkout_cutoff_time;

        IF v_local_now >= v_cutoff THEN
          INSERT INTO public.alerts (
            hotel_id, room_id, stay_id, alert_type, severity, status,
            trigger_phone_e164, action_count, summary, metadata
          ) VALUES (
            v_ctx.hotel_id, v_ctx.room_id, v_stay.id, 'overstay_or_resold_room',
            'crimson', 'open', p_guest_phone_e164, 1,
            'Room ' || v_ctx.room_label || ' QR phone mismatch past checkout cutoff',
            jsonb_build_object(
              'registered_phone', v_stay.guest_phone_e164,
              'trigger_phone', p_guest_phone_e164,
              'action_type', p_action_type
            )
          )
          ON CONFLICT (hotel_id, stay_id)
            WHERE alert_type = 'overstay_or_resold_room' AND status = 'open'
          DO UPDATE SET
            action_count = public.alerts.action_count + 1,
            trigger_phone_e164 = EXCLUDED.trigger_phone_e164,
            updated_at = now()
          RETURNING id, (xmax = 0) INTO v_alert_id, v_inserted_alert;

          IF v_inserted_alert THEN
            INSERT INTO public.hotel_activity_logs (
              hotel_id, room_id, stay_id, event_type, severity, summary, payload
            ) VALUES (
              v_ctx.hotel_id, v_ctx.room_id, v_stay.id,
              'overstay_or_resold_room', 'crimson',
              'Room ' || v_ctx.room_label || ' phone mismatch past checkout cutoff',
              jsonb_build_object('trigger_phone', p_guest_phone_e164, 'action_type', p_action_type)
            );

            PERFORM public._enqueue_owner_alert_fanout(
              v_ctx.hotel_id, v_alert_id,
              jsonb_build_object('alert_type', 'overstay_or_resold_room', 'severity', 'crimson', 'room_label', v_ctx.room_label)
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF p_action_type = 'wifi_unlock' THEN
    RETURN jsonb_build_object(
      'replayed', false,
      'action_type', 'wifi_unlock',
      'wifi_ssid', v_ctx.wifi_ssid,
      'wifi_password', v_ctx.wifi_password
    );
  END IF;

  RETURN jsonb_build_object(
    'replayed', false,
    'action_type', p_action_type,
    'order_id', v_order_id,
    'department', v_dept,
    'delivery_mode', v_effective_delivery_mode,
    'status', 'new',
    'total_amount', v_total::float8,
    'eta_minutes', v_eta_mins
  );
END;
$$;

REVOKE ALL ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID) TO anon, authenticated;

-- =========================================================================
-- 6. UPDATE resolve_qr_readonly & resolve_qr_session (include delay fields)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.resolve_qr_readonly(p_short_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_qr RECORD;
  v_categories JSONB;
  v_items JSONB;
  v_slots JSONB;
  v_sponsor JSONB;
  v_eff_delay INTEGER;
BEGIN
  SELECT
    qs.short_code, qs.qr_token, qs.hotel_id, qs.room_id,
    r.label AS room_label, r.qr_session_version,
    h.name AS hotel_name, h.corridor_zone, h.reception_phone,
    h.accepting_live_orders, h.checkout_cutoff_time, h.wifi_ssid,
    h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at
  INTO v_qr
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.short_code = p_short_code
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.stays
  SET had_qr_activity = true,
      qr_scan_count = qr_scan_count + 1
  WHERE room_id = v_qr.room_id
    AND status = 'active';

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('id', mc.id, 'name', mc.name, 'sort_order', mc.sort_order) ORDER BY mc.sort_order, mc.name),
    '[]'::jsonb
  ) INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = v_qr.hotel_id AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id, 'category_id', mi.category_id, 'name', mi.name,
        'description', mi.description, 'price', mi.price::float8,
        'dietary', mi.dietary, 'department', mi.department,
        'is_available', mi.is_available,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible
      ) ORDER BY mi.sort_order, mi.name
    ), '[]'::jsonb
  ) INTO v_items
  FROM public.menu_items mi
  WHERE mi.hotel_id = v_qr.hotel_id;

  v_slots := public._filter_morning_slots(v_qr.checkout_cutoff_time);
  v_sponsor := public._get_active_guest_post_order_sponsor(v_qr.corridor_zone);
  v_eff_delay := public._effective_kitchen_delay(v_qr.kitchen_delay_minutes, v_qr.kitchen_delay_expires_at);

  RETURN jsonb_build_object(
    'short_code', v_qr.short_code,
    'hotel_name', v_qr.hotel_name,
    'room_label', v_qr.room_label,
    'qr_token', v_qr.qr_token,
    'qr_session_version', v_qr.qr_session_version,
    'accepting_live_orders', v_qr.accepting_live_orders,
    'reception_phone', v_qr.reception_phone,
    'wifi_ssid', v_qr.wifi_ssid,
    'checkout_cutoff_time', pg_catalog.to_char(v_qr.checkout_cutoff_time, 'HH24:MI'),
    'base_prep_minutes', v_qr.base_prep_minutes,
    'kitchen_delay_minutes', v_eff_delay,
    'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_qr.kitchen_delay_expires_at) ELSE NULL END,
    'morning_slots', v_slots,
    'categories', v_categories,
    'items', v_items,
    'post_order_sponsor', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_readonly(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_readonly(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.resolve_qr_session(p_session_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean TEXT := pg_catalog.btrim(COALESCE(p_session_token, ''));
  v_prefix TEXT;
  v_uuid UUID;
  v_rec RECORD;
  v_categories JSONB;
  v_items JSONB;
  v_slots JSONB;
  v_sponsor JSONB;
  v_eff_delay INTEGER;
BEGIN
  IF v_clean !~ '^(st|vc)_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN jsonb_build_object('session_expired', true, 'hotel_name', NULL, 'room_label', NULL, 'reception_phone', NULL);
  END IF;

  v_prefix := pg_catalog.left(v_clean, 3);
  v_uuid := pg_catalog.substr(v_clean, 4)::uuid;

  IF v_prefix = 'st_' THEN
    SELECT
      s.id AS stay_id, s.status AS stay_status,
      qs.short_code, qs.qr_token, qs.hotel_id, qs.room_id,
      r.label AS room_label, r.is_active AS room_is_active, r.qr_session_version,
      h.name AS hotel_name, h.corridor_zone, h.reception_phone,
      h.accepting_live_orders, h.checkout_cutoff_time, h.wifi_ssid,
      h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at
    INTO v_rec
    FROM public.stays s
    JOIN public.rooms r ON r.id = s.room_id
    JOIN public.hotels h ON h.id = s.hotel_id
    JOIN public.qr_shortlinks qs ON qs.room_id = r.id AND qs.hotel_id = h.id
    WHERE s.stay_qr_token = v_uuid
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('session_expired', true, 'hotel_name', NULL, 'room_label', NULL, 'reception_phone', NULL);
    END IF;
    IF v_rec.stay_status <> 'active' OR v_rec.room_is_active = false THEN
      RETURN jsonb_build_object('session_expired', true, 'hotel_name', v_rec.hotel_name, 'room_label', v_rec.room_label, 'reception_phone', v_rec.reception_phone);
    END IF;

    UPDATE public.stays SET had_qr_activity = true, qr_scan_count = qr_scan_count + 1 WHERE id = v_rec.stay_id;
  ELSE
    SELECT
      es.expires_at, es.qr_session_version AS minted_version,
      qs.short_code, qs.qr_token, qs.hotel_id, qs.room_id,
      r.label AS room_label, r.is_active AS room_is_active, r.qr_session_version,
      h.name AS hotel_name, h.corridor_zone, h.reception_phone,
      h.accepting_live_orders, h.checkout_cutoff_time, h.wifi_ssid,
      h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at
    INTO v_rec
    FROM public.qr_ephemeral_sessions es
    JOIN public.rooms r ON r.id = es.room_id
    JOIN public.hotels h ON h.id = es.hotel_id
    JOIN public.qr_shortlinks qs ON qs.room_id = r.id AND qs.hotel_id = h.id
    WHERE es.token = v_uuid
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('session_expired', true, 'hotel_name', NULL, 'room_label', NULL, 'reception_phone', NULL);
    END IF;
    IF v_rec.expires_at <= now() OR v_rec.minted_version IS DISTINCT FROM v_rec.qr_session_version OR v_rec.room_is_active = false THEN
      RETURN jsonb_build_object('session_expired', true, 'hotel_name', v_rec.hotel_name, 'room_label', v_rec.room_label, 'reception_phone', v_rec.reception_phone);
    END IF;

    UPDATE public.stays SET had_qr_activity = true, qr_scan_count = qr_scan_count + 1
    WHERE room_id = v_rec.room_id AND status = 'active';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('id', mc.id, 'name', mc.name, 'sort_order', mc.sort_order) ORDER BY mc.sort_order, mc.name),
    '[]'::jsonb
  ) INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = v_rec.hotel_id AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id, 'category_id', mi.category_id, 'name', mi.name,
        'description', mi.description, 'price', mi.price::float8,
        'dietary', mi.dietary, 'department', mi.department,
        'is_available', mi.is_available,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible
      ) ORDER BY mi.sort_order, mi.name
    ), '[]'::jsonb
  ) INTO v_items
  FROM public.menu_items mi
  WHERE mi.hotel_id = v_rec.hotel_id;

  v_slots := public._filter_morning_slots(v_rec.checkout_cutoff_time);
  v_sponsor := public._get_active_guest_post_order_sponsor(v_rec.corridor_zone);
  v_eff_delay := public._effective_kitchen_delay(v_rec.kitchen_delay_minutes, v_rec.kitchen_delay_expires_at);

  RETURN jsonb_build_object(
    'session_expired', false,
    'session_mode', CASE WHEN v_prefix = 'st_' THEN 'stay' ELSE 'vacant' END,
    'session_token', v_clean,
    'short_code', v_rec.short_code,
    'hotel_name', v_rec.hotel_name,
    'room_label', v_rec.room_label,
    'qr_token', v_rec.qr_token,
    'qr_session_version', v_rec.qr_session_version,
    'accepting_live_orders', v_rec.accepting_live_orders,
    'reception_phone', v_rec.reception_phone,
    'wifi_ssid', v_rec.wifi_ssid,
    'checkout_cutoff_time', pg_catalog.to_char(v_rec.checkout_cutoff_time, 'HH24:MI'),
    'base_prep_minutes', v_rec.base_prep_minutes,
    'kitchen_delay_minutes', v_eff_delay,
    'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_rec.kitchen_delay_expires_at) ELSE NULL END,
    'morning_slots', v_slots,
    'categories', v_categories,
    'items', v_items,
    'post_order_sponsor', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_session(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_session(TEXT) TO anon, authenticated;

-- =========================================================================
-- 7. UPDATE get_guest_order_status & nudge_guest_order (ETA + shifted nudge)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_guest_order_status(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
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

  v_eff_delay := public._effective_kitchen_delay(v_ctx.kitchen_delay_minutes, v_ctx.kitchen_delay_expires_at);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'department', o.department,
        'delivery_mode', o.delivery_mode,
        'request_kind', o.request_kind,
        'status', o.status,
        'scheduled_slot', o.scheduled_slot,
        'total_amount', o.total_amount::float8,
        'items', o.items,
        'removed_items', COALESCE(o.removed_items, '[]'::jsonb),
        'note', o.note,
        'eta_minutes', COALESCE(o.eta_minutes, 20),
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
    AND o.id = ANY(COALESCE(p_order_ids, ARRAY[]::uuid[]));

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

CREATE OR REPLACE FUNCTION public.nudge_guest_order(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_order public.orders%ROWTYPE;
  v_nudge_count INTEGER;
  v_last_nudged_at TIMESTAMPTZ;
  v_threshold_mins INTEGER;
BEGIN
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

  IF v_order.delivery_mode <> 'live' OR v_order.status NOT IN ('new', 'preparing') THEN
    RAISE EXCEPTION 'ORDER_NOT_NUDGEABLE' USING ERRCODE = 'P0001';
  END IF;

  v_threshold_mins := GREATEST(20, COALESCE(v_order.eta_minutes, 20));
  IF now() - v_order.created_at < make_interval(mins => v_threshold_mins) THEN
    RAISE EXCEPTION 'NUDGE_TOO_EARLY' USING ERRCODE = 'P0001';
  END IF;

  IF v_order.last_nudged_at IS NOT NULL AND now() - v_order.last_nudged_at < interval '10 minutes' THEN
    RAISE EXCEPTION 'NUDGE_COOLDOWN_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.orders
  SET nudge_count = nudge_count + 1,
      last_nudged_at = now(),
      updated_at = now()
  WHERE id = v_order.id
  RETURNING nudge_count, last_nudged_at
    INTO v_nudge_count, v_last_nudged_at;

  INSERT INTO public.desk_nudges (hotel_id, room_id, stay_id, order_id, nudge_type, message)
  VALUES (
    v_ctx.hotel_id, v_ctx.room_id, v_order.stay_id, v_order.id, 'order_late_nudge',
    'Room ' || v_ctx.room_label || ' nudged Front Desk for late order (#' || v_nudge_count || ')'
  );

  INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
  VALUES (
    v_ctx.hotel_id, v_order.id, 'fcm_desk',
    jsonb_build_object('type', 'guest_order_nudge', 'order_id', v_order.id, 'room_label', v_ctx.room_label, 'nudge_count', v_nudge_count)
  );

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'nudge_count', v_nudge_count,
    'last_nudged_at', public._fmt_utc_iso(v_last_nudged_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.nudge_guest_order(UUID, INTEGER, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nudge_guest_order(UUID, INTEGER, UUID) TO anon, authenticated;

-- =========================================================================
-- 8. UPDATE get_role_home_payload (2 args; adds delay, hold, ETA, OOS items)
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
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'eta_minutes', COALESCE(o.eta_minutes, 20),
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
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'eta_minutes', COALESCE(o.eta_minutes, 20),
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
          'total_amount', o.total_amount::float8,
          'eta_minutes', COALESCE(o.eta_minutes, 20),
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
        ) ORDER BY COALESCE(o.is_held, false) ASC, o.created_at DESC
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
-- 9. UPDATE get_room_operational_detail (2 args; adds ETA, hold, removed_items)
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

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id, 'department', o.department, 'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind, 'status', o.status,
          'total_amount', o.total_amount::float8, 'note', o.note,
          'moved_from_room_label', o.moved_from_room_label, 'scheduled_slot', o.scheduled_slot,
          'eta_minutes', COALESCE(o.eta_minutes, 20),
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
          'total_amount', o.total_amount::float8, 'note', o.note,
          'moved_from_room_label', o.moved_from_room_label, 'scheduled_slot', o.scheduled_slot,
          'eta_minutes', COALESCE(o.eta_minutes, 20),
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
    'upcoming_bookings', v_upcoming_bookings
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_operational_detail(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_operational_detail(UUID, UUID) TO authenticated;
