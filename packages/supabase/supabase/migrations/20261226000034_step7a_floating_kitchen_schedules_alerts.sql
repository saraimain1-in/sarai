-- 0034: Step 7A — Floating Kitchen, Category Schedules, Long-Term Closures,
-- Timed Menu Actions, Dining Hall Steering & Front Desk-Commanded Guest Alerts

-- =========================================================================
-- 1. SCHEMA ADDITIONS
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS dining_hall_policy TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS room_service_tray_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS kitchen_board_mode TEXT NOT NULL DEFAULT 'full_menu',
  ADD COLUMN IF NOT EXISTS kitchen_announcement TEXT,
  ADD COLUMN IF NOT EXISTS kitchen_announcement_expires_at TIMESTAMPTZ;

ALTER TABLE public.hotels
  DROP CONSTRAINT IF EXISTS chk_hotels_dining_hall_policy,
  DROP CONSTRAINT IF EXISTS chk_hotels_room_service_tray_fee,
  DROP CONSTRAINT IF EXISTS chk_hotels_kitchen_board_mode;

ALTER TABLE public.hotels
  ADD CONSTRAINT chk_hotels_dining_hall_policy
    CHECK (dining_hall_policy IN ('none', 'soft_nudge', 'tray_charge', 'dining_only')),
  ADD CONSTRAINT chk_hotels_room_service_tray_fee
    CHECK (room_service_tray_fee >= 0 AND room_service_tray_fee <= 1000),
  ADD CONSTRAINT chk_hotels_kitchen_board_mode
    CHECK (kitchen_board_mode IN ('full_menu', 'todays_board'));

ALTER TABLE public.menu_categories
  ADD COLUMN IF NOT EXISTS available_from_time TIME,
  ADD COLUMN IF NOT EXISTS available_to_time TIME,
  ADD COLUMN IF NOT EXISTS peak_season_only BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS override_status TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS override_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS override_reason TEXT,
  ADD COLUMN IF NOT EXISTS override_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS override_updated_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS override_updated_by_role public.staff_role;

ALTER TABLE public.menu_categories
  DROP CONSTRAINT IF EXISTS chk_menu_categories_time_window,
  DROP CONSTRAINT IF EXISTS chk_menu_categories_override_status;

ALTER TABLE public.menu_categories
  ADD CONSTRAINT chk_menu_categories_time_window
    CHECK (
      (available_from_time IS NULL AND available_to_time IS NULL)
      OR (available_from_time IS NOT NULL AND available_to_time IS NOT NULL)
    ),
  ADD CONSTRAINT chk_menu_categories_override_status
    CHECK (override_status IN ('normal', 'closed_today', 'closed_until', 'closed_indefinite', 'force_open_today'));

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS stock_remaining INTEGER,
  ADD COLUMN IF NOT EXISTS stock_reset_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_featured_fresh BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS featured_fresh_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_core_always_on BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS off_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS force_available_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS force_available_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS service_preference TEXT NOT NULL DEFAULT 'room_ok',
  ADD COLUMN IF NOT EXISTS pairing_role TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS ingredient_tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS custom_pairing_item_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS chk_menu_items_stock_remaining,
  DROP CONSTRAINT IF EXISTS chk_menu_items_service_preference,
  DROP CONSTRAINT IF EXISTS chk_menu_items_pairing_role;

ALTER TABLE public.menu_items
  ADD CONSTRAINT chk_menu_items_stock_remaining
    CHECK (stock_remaining IS NULL OR stock_remaining >= 0),
  ADD CONSTRAINT chk_menu_items_service_preference
    CHECK (service_preference IN ('room_ok', 'dining_preferred')),
  ADD CONSTRAINT chk_menu_items_pairing_role
    CHECK (pairing_role IN (
      'curry_gravy', 'bread_staple', 'rice_staple', 'accompaniment',
      'breakfast_tiffin', 'hot_drink', 'cold_drink', 'snack_starter',
      'complete_meal', 'dessert', 'amenity', 'other'
    ));

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS dining_mode TEXT NOT NULL DEFAULT 'room_delivery',
  ADD COLUMN IF NOT EXISTS dine_in_arrival_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS tray_fee_amount NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS chk_orders_dining_mode,
  DROP CONSTRAINT IF EXISTS chk_orders_dine_in_arrival_minutes,
  DROP CONSTRAINT IF EXISTS chk_orders_tray_fee_amount;

ALTER TABLE public.orders
  ADD CONSTRAINT chk_orders_dining_mode
    CHECK (dining_mode IN ('room_delivery', 'dine_in')),
  ADD CONSTRAINT chk_orders_dine_in_arrival_minutes
    CHECK (dine_in_arrival_minutes IS NULL OR dine_in_arrival_minutes BETWEEN 0 AND 180),
  ADD CONSTRAINT chk_orders_tray_fee_amount
    CHECK (tray_fee_amount >= 0);

-- Allow guest Web Push channel inside notification_outbox
ALTER TABLE public.notification_outbox
  DROP CONSTRAINT IF EXISTS notification_outbox_channel_check;

ALTER TABLE public.notification_outbox
  ADD CONSTRAINT notification_outbox_channel_check
    CHECK (channel IN ('fcm_owner', 'telegram_owner', 'fcm_desk', 'fcm_kitchen', 'web_push_guest'));

-- Timed future menu switches (e.g. "8 PM Breakfast OFF, 8:30 PM Chai ON")
CREATE TABLE IF NOT EXISTS public.menu_scheduled_actions (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('category', 'menu_item', 'ingredient', 'kitchen_mode')),
  category_id UUID REFERENCES public.menu_categories(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE CASCADE,
  ingredient_tag TEXT,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'turn_off_today', 'turn_off_indefinite', 'turn_off_until', 'turn_on',
    'set_fresh', 'clear_fresh', 'set_stock_count', 'night_lock_on', 'night_lock_off'
  )),
  action_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  effective_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'cancelled')),
  applied_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.users(id),
  created_by_role public.staff_role,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_scheduled_actions_due
  ON public.menu_scheduled_actions (hotel_id, status, effective_at);

-- Browser Web Push subscriptions (Option 2 — Android Chrome opt-in)
CREATE TABLE IF NOT EXISTS public.guest_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  qr_session_version INTEGER NOT NULL,
  guest_phone_e164 TEXT,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  user_agent TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, qr_session_version, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_guest_push_subs_room_active
  ON public.guest_push_subscriptions (hotel_id, room_id, qr_session_version, is_active);

-- Front Desk / Owner-commanded Guest Alerts (never sent by Kitchen directly)
CREATE TABLE IF NOT EXISTS public.guest_alerts (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  qr_session_version INTEGER NOT NULL,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  alert_kind TEXT NOT NULL CHECK (alert_kind IN (
    'food_ready_dining', 'order_on_the_way', 'item_swap_suggestion', 'dining_announcement', 'custom'
  )),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  swap_payload JSONB,
  guest_response TEXT CHECK (guest_response IS NULL OR guest_response IN ('accepted_swap', 'declined_swap', 'acknowledged')),
  guest_responded_at TIMESTAMPTZ,
  delivery_channel TEXT NOT NULL DEFAULT 'web_and_push' CHECK (delivery_channel IN ('web_and_push', 'whatsapp_manual')),
  push_attempted BOOLEAN NOT NULL DEFAULT false,
  push_delivered_count INTEGER NOT NULL DEFAULT 0,
  sent_by UUID NOT NULL REFERENCES public.users(id),
  sent_by_role public.staff_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_guest_alerts_room_session
  ON public.guest_alerts (room_id, qr_session_version, created_at DESC);

-- Prevent authenticated/anon hard deletes on guest_alerts (superuser cleanup still works)
CREATE OR REPLACE FUNCTION public.prevent_guest_alert_hard_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'guest_alerts cannot be hard-deleted'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_guest_alerts_no_hard_delete ON public.guest_alerts;
CREATE TRIGGER trg_guest_alerts_no_hard_delete
  BEFORE DELETE ON public.guest_alerts
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_guest_alert_hard_delete();

-- Enable RLS & least-privilege grants
ALTER TABLE public.menu_scheduled_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_alerts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.menu_scheduled_actions,
  public.guest_push_subscriptions,
  public.guest_alerts
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.menu_scheduled_actions,
  public.guest_push_subscriptions,
  public.guest_alerts
TO authenticated;

DROP POLICY IF EXISTS menu_scheduled_actions_select_member ON public.menu_scheduled_actions;
CREATE POLICY menu_scheduled_actions_select_member ON public.menu_scheduled_actions
  FOR SELECT TO authenticated
  USING (public.is_hotel_member(hotel_id));

DROP POLICY IF EXISTS guest_push_subscriptions_select_owner_desk ON public.guest_push_subscriptions;
CREATE POLICY guest_push_subscriptions_select_owner_desk ON public.guest_push_subscriptions
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

DROP POLICY IF EXISTS guest_alerts_select_owner_desk ON public.guest_alerts;
CREATE POLICY guest_alerts_select_owner_desk ON public.guest_alerts
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

-- =========================================================================
-- 2. INTERNAL SQL HELPERS (REVOKE FROM PUBLIC, anon, authenticated)
-- =========================================================================

CREATE OR REPLACE FUNCTION public._next_kitchen_reset_at(
  p_tz TEXT,
  p_now TIMESTAMPTZ DEFAULT now()
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tz TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'Asia/Kolkata');
  v_local_now TIMESTAMP := p_now AT TIME ZONE v_tz;
  v_today_4am TIMESTAMP := date_trunc('day', v_local_now) + interval '4 hours';
BEGIN
  IF v_local_now < v_today_4am THEN
    RETURN v_today_4am AT TIME ZONE v_tz;
  END IF;
  RETURN (v_today_4am + interval '1 day') AT TIME ZONE v_tz;
END;
$$;

REVOKE ALL ON FUNCTION public._next_kitchen_reset_at(TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._normalize_ingredient_tags(p_tags TEXT[])
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT lower(pg_catalog.btrim(t))
      FROM unnest(COALESCE(p_tags, ARRAY[]::TEXT[])) AS t
      WHERE pg_catalog.btrim(t) <> ''
      ORDER BY 1
    ),
    ARRAY[]::TEXT[]
  );
$$;

REVOKE ALL ON FUNCTION public._normalize_ingredient_tags(TEXT[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._evaluate_category_state(
  p_cat public.menu_categories,
  p_season public.season_mode,
  p_tz TEXT,
  p_now TIMESTAMPTZ DEFAULT now()
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tz TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_tz), ''), 'Asia/Kolkata');
  v_local_time TIME := (p_now AT TIME ZONE v_tz)::time;
  v_override_active BOOLEAN := false;
  v_in_window BOOLEAN := true;
  v_status TEXT := 'open';
BEGIN
  IF p_cat.id IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'open',
      'is_open', true,
      'is_hidden_completely', false,
      'is_collapsed_outside_hours', false
    );
  END IF;

  IF NOT COALESCE(p_cat.is_active, true) THEN
    RETURN jsonb_build_object(
      'status', 'closed_long_term',
      'is_open', false,
      'is_hidden_completely', true,
      'is_collapsed_outside_hours', false
    );
  END IF;

  IF COALESCE(p_cat.peak_season_only, false) AND p_season = 'off_season' THEN
    RETURN jsonb_build_object(
      'status', 'closed_season',
      'is_open', false,
      'is_hidden_completely', true,
      'is_collapsed_outside_hours', false
    );
  END IF;

  -- Check manual / timed override
  IF p_cat.override_status = 'closed_indefinite' THEN
    v_status := 'closed_long_term';
    v_override_active := true;
  ELSIF p_cat.override_status = 'closed_until' THEN
    IF p_cat.override_until IS NULL OR p_now < p_cat.override_until THEN
      v_status := 'closed_long_term';
      v_override_active := true;
    END IF;
  ELSIF p_cat.override_status = 'closed_today' THEN
    IF p_cat.override_until IS NULL OR p_now < p_cat.override_until THEN
      v_status := 'closed_manual';
      v_override_active := true;
    END IF;
  ELSIF p_cat.override_status = 'force_open_today' THEN
    IF p_cat.override_until IS NULL OR p_now < p_cat.override_until THEN
      v_status := 'open';
      v_override_active := true;
    END IF;
  END IF;

  IF NOT v_override_active AND p_cat.available_from_time IS NOT NULL AND p_cat.available_to_time IS NOT NULL THEN
    IF p_cat.available_from_time <= p_cat.available_to_time THEN
      v_in_window := (v_local_time >= p_cat.available_from_time AND v_local_time <= p_cat.available_to_time);
    ELSE
      -- Overnight wrap (e.g. 22:00 -> 04:00)
      v_in_window := (v_local_time >= p_cat.available_from_time OR v_local_time <= p_cat.available_to_time);
    END IF;

    IF NOT v_in_window THEN
      v_status := 'closed_schedule';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', v_status,
    'is_open', (v_status = 'open'),
    'is_hidden_completely', (v_status IN ('closed_manual', 'closed_long_term', 'closed_season')),
    'is_collapsed_outside_hours', (v_status = 'closed_schedule')
  );
END;
$$;

REVOKE ALL ON FUNCTION public._evaluate_category_state(public.menu_categories, public.season_mode, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._evaluate_item_state(
  p_item public.menu_items,
  p_cat public.menu_categories,
  p_season public.season_mode,
  p_tz TEXT,
  p_accepting_live BOOLEAN,
  p_board_mode TEXT,
  p_now TIMESTAMPTZ DEFAULT now()
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cat_eval JSONB;
  v_cat_status TEXT;
  v_eff_off BOOLEAN;
  v_eff_stock INTEGER;
  v_eff_fresh BOOLEAN;
  v_is_force_on BOOLEAN;
  v_is_available BOOLEAN := true;
  v_hidden_reason TEXT := NULL;
BEGIN
  v_cat_eval := public._evaluate_category_state(p_cat, p_season, p_tz, p_now);
  v_cat_status := v_cat_eval->>'status';

  v_eff_off := (NOT COALESCE(p_item.is_available, true))
    AND (p_item.off_until IS NULL OR p_now < p_item.off_until);

  IF p_item.stock_remaining IS NOT NULL AND (p_item.stock_reset_at IS NULL OR p_now < p_item.stock_reset_at) THEN
    v_eff_stock := p_item.stock_remaining;
  ELSE
    v_eff_stock := NULL;
  END IF;

  v_eff_fresh := COALESCE(p_item.is_featured_fresh, false)
    AND (p_item.featured_fresh_until IS NULL OR p_now < p_item.featured_fresh_until);

  -- Latest specific command wins: item Force ON overrides category OFF/schedule only if timestamp >= category override
  v_is_force_on := p_item.force_available_until IS NOT NULL
    AND p_now < p_item.force_available_until
    AND (
      p_cat.id IS NULL
      OR p_cat.override_updated_at IS NULL
      OR (p_item.force_available_at IS NOT NULL AND p_item.force_available_at >= p_cat.override_updated_at)
    );

  IF v_eff_off THEN
    v_is_available := false;
    v_hidden_reason := CASE WHEN p_item.off_until IS NULL THEN 'item_off_indefinite' ELSE 'item_off_today' END;
  ELSIF v_eff_stock IS NOT NULL AND v_eff_stock <= 0 THEN
    v_is_available := false;
    v_hidden_reason := 'stock_exhausted';
  ELSIF v_is_force_on THEN
    v_is_available := true;
    v_hidden_reason := NULL;
  ELSIF NOT COALESCE(p_accepting_live, true)
        AND COALESCE(p_item.is_morning_preorder_eligible, false)
        AND v_cat_status = 'closed_schedule' THEN
    -- Night Lock Morning Pre-Order Guard: keep scheduled Breakfast items orderable for morning slots
    v_is_available := true;
    v_hidden_reason := NULL;
  ELSIF v_cat_status <> 'open' THEN
    v_is_available := false;
    v_hidden_reason := v_cat_status;
  ELSIF p_board_mode = 'todays_board'
        AND p_item.department = 'kitchen'
        AND NOT (v_eff_fresh OR COALESCE(p_item.is_core_always_on, false) OR COALESCE(v_eff_stock, 0) > 0) THEN
    v_is_available := false;
    v_hidden_reason := 'todays_board_mode';
  END IF;

  RETURN jsonb_build_object(
    'is_effectively_available', v_is_available,
    'is_featured_fresh_active', v_eff_fresh,
    'effective_stock_remaining', v_eff_stock,
    'is_force_on_exception', v_is_force_on,
    'category_effective_status', v_cat_status,
    'hidden_reason', v_hidden_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public._evaluate_item_state(public.menu_items, public.menu_categories, public.season_mode, TEXT, BOOLEAN, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._apply_due_menu_scheduled_actions(
  p_hotel_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_action public.menu_scheduled_actions%ROWTYPE;
  v_applied INTEGER := 0;
  v_reset_at TIMESTAMPTZ;
  v_until_ts TIMESTAMPTZ;
  v_stock INTEGER;
  v_tag TEXT;
BEGIN
  SELECT * INTO v_hotel
  FROM public.hotels
  WHERE id = p_hotel_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  FOR v_action IN
    SELECT *
    FROM public.menu_scheduled_actions
    WHERE hotel_id = p_hotel_id
      AND status = 'pending'
      AND effective_at <= now()
    ORDER BY effective_at ASC, created_at ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    v_reset_at := public._next_kitchen_reset_at(v_hotel.timezone, v_action.effective_at);

    IF v_action.target_kind = 'category' AND v_action.category_id IS NOT NULL THEN
      IF v_action.action_type = 'turn_off_today' THEN
        UPDATE public.menu_categories
        SET override_status = 'closed_today',
            override_until = v_reset_at,
            override_reason = NULLIF(v_action.action_payload->>'reason', ''),
            override_updated_at = v_action.effective_at,
            override_updated_by = v_action.created_by,
            override_updated_by_role = v_action.created_by_role
        WHERE id = v_action.category_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_off_indefinite' THEN
        UPDATE public.menu_categories
        SET override_status = 'closed_indefinite',
            override_until = NULL,
            override_reason = NULLIF(v_action.action_payload->>'reason', ''),
            override_updated_at = v_action.effective_at,
            override_updated_by = v_action.created_by,
            override_updated_by_role = v_action.created_by_role
        WHERE id = v_action.category_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_off_until' THEN
        v_until_ts := NULLIF(v_action.action_payload->>'until', '')::timestamptz;
        UPDATE public.menu_categories
        SET override_status = 'closed_until',
            override_until = COALESCE(v_until_ts, v_reset_at),
            override_reason = NULLIF(v_action.action_payload->>'reason', ''),
            override_updated_at = v_action.effective_at,
            override_updated_by = v_action.created_by,
            override_updated_by_role = v_action.created_by_role
        WHERE id = v_action.category_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_on' THEN
        UPDATE public.menu_categories
        SET override_status = 'force_open_today',
            override_until = v_reset_at,
            override_reason = NULLIF(v_action.action_payload->>'reason', ''),
            override_updated_at = v_action.effective_at,
            override_updated_by = v_action.created_by,
            override_updated_by_role = v_action.created_by_role
        WHERE id = v_action.category_id AND hotel_id = p_hotel_id;
      END IF;

    ELSIF v_action.target_kind = 'menu_item' AND v_action.menu_item_id IS NOT NULL THEN
      IF v_action.action_type = 'turn_off_today' THEN
        UPDATE public.menu_items
        SET is_available = false,
            off_until = v_reset_at,
            force_available_until = NULL,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_off_indefinite' THEN
        UPDATE public.menu_items
        SET is_available = false,
            off_until = NULL,
            force_available_until = NULL,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_off_until' THEN
        v_until_ts := NULLIF(v_action.action_payload->>'until', '')::timestamptz;
        UPDATE public.menu_items
        SET is_available = false,
            off_until = COALESCE(v_until_ts, v_reset_at),
            force_available_until = NULL,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'turn_on' THEN
        UPDATE public.menu_items
        SET is_available = true,
            off_until = NULL,
            stock_remaining = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_remaining END,
            stock_reset_at = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_reset_at END,
            force_available_until = v_reset_at,
            force_available_at = v_action.effective_at,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'set_fresh' THEN
        UPDATE public.menu_items
        SET is_featured_fresh = true,
            featured_fresh_until = v_reset_at,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'clear_fresh' THEN
        UPDATE public.menu_items
        SET is_featured_fresh = false,
            featured_fresh_until = NULL,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      ELSIF v_action.action_type = 'set_stock_count' THEN
        v_stock := GREATEST(0, COALESCE((v_action.action_payload->>'stock_remaining')::integer, 0));
        UPDATE public.menu_items
        SET stock_remaining = v_stock,
            stock_reset_at = v_reset_at,
            is_available = CASE WHEN v_stock = 0 THEN false ELSE true END,
            off_until = CASE WHEN v_stock = 0 THEN v_reset_at ELSE NULL END,
            updated_at = now()
        WHERE id = v_action.menu_item_id AND hotel_id = p_hotel_id;
      END IF;

    ELSIF v_action.target_kind = 'ingredient' AND COALESCE(v_action.ingredient_tag, '') <> '' THEN
      v_tag := lower(pg_catalog.btrim(v_action.ingredient_tag));
      IF v_action.action_type IN ('turn_off_today', 'turn_off_indefinite', 'turn_off_until') THEN
        v_until_ts := CASE
          WHEN v_action.action_type = 'turn_off_indefinite' THEN NULL
          WHEN v_action.action_type = 'turn_off_until' THEN COALESCE(NULLIF(v_action.action_payload->>'until', '')::timestamptz, v_reset_at)
          ELSE v_reset_at
        END;
        UPDATE public.menu_items
        SET is_available = false,
            off_until = v_until_ts,
            force_available_until = NULL,
            updated_at = now()
        WHERE hotel_id = p_hotel_id
          AND department = 'kitchen'
          AND (v_tag = ANY(ingredient_tags) OR name ILIKE '%' || v_tag || '%');
      ELSIF v_action.action_type = 'turn_on' THEN
        UPDATE public.menu_items
        SET is_available = true,
            off_until = NULL,
            stock_remaining = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_remaining END,
            stock_reset_at = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_reset_at END,
            force_available_until = v_reset_at,
            force_available_at = v_action.effective_at,
            updated_at = now()
        WHERE hotel_id = p_hotel_id
          AND department = 'kitchen'
          AND (v_tag = ANY(ingredient_tags) OR name ILIKE '%' || v_tag || '%');
      END IF;

    ELSIF v_action.target_kind = 'kitchen_mode' THEN
      IF v_action.action_type = 'night_lock_on' THEN
        UPDATE public.hotels SET accepting_live_orders = false WHERE id = p_hotel_id;
      ELSIF v_action.action_type = 'night_lock_off' THEN
        UPDATE public.hotels SET accepting_live_orders = true WHERE id = p_hotel_id;
      END IF;
    END IF;

    UPDATE public.menu_scheduled_actions
    SET status = 'applied', applied_at = now()
    WHERE id = v_action.id;

    v_applied := v_applied + 1;
  END LOOP;

  RETURN v_applied;
END;
$$;

REVOKE ALL ON FUNCTION public._apply_due_menu_scheduled_actions(UUID) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 3. NEW RPCS — FLOATING KITCHEN, SCHEDULES, DINING POLICY & GUEST ALERTS
-- =========================================================================

CREATE OR REPLACE FUNCTION public.set_category_availability_or_schedule(
  p_hotel_id UUID,
  p_category_id UUID,
  p_override_status TEXT DEFAULT NULL,
  p_override_until TIMESTAMPTZ DEFAULT NULL,
  p_available_from_time TIME DEFAULT NULL,
  p_available_to_time TIME DEFAULT NULL,
  p_clear_schedule BOOLEAN DEFAULT false,
  p_peak_season_only BOOLEAN DEFAULT NULL,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_cat public.menu_categories%ROWTYPE;
  v_new_override_status TEXT;
  v_new_override_until TIMESTAMPTZ;
  v_new_from TIME;
  v_new_to TIME;
  v_new_peak_only BOOLEAN;
  v_now TIMESTAMPTZ := now();
  v_eval JSONB;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF p_peak_season_only IS NOT NULL AND v_role <> 'owner' THEN
    RAISE EXCEPTION 'OWNER_ONLY_SEASON_SETTING' USING ERRCODE = '42501';
  END IF;

  IF p_override_status IS NOT NULL
     AND p_override_status NOT IN ('normal', 'closed_today', 'closed_until', 'closed_indefinite', 'force_open_today') THEN
    RAISE EXCEPTION 'INVALID_OVERRIDE_STATUS' USING ERRCODE = '22023';
  END IF;

  IF NOT COALESCE(p_clear_schedule, false)
     AND ((p_available_from_time IS NULL) <> (p_available_to_time IS NULL)) THEN
    RAISE EXCEPTION 'BOTH_SCHEDULE_TIMES_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_cat
  FROM public.menu_categories
  WHERE id = p_category_id AND hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_new_override_status := COALESCE(p_override_status, v_cat.override_status);
  IF p_override_status IS NULL THEN
    v_new_override_until := v_cat.override_until;
  ELSIF p_override_status = 'normal' OR p_override_status = 'closed_indefinite' THEN
    v_new_override_until := NULL;
  ELSIF p_override_status IN ('closed_today', 'force_open_today') THEN
    v_new_override_until := COALESCE(p_override_until, public._next_kitchen_reset_at(v_hotel.timezone, v_now));
  ELSIF p_override_status = 'closed_until' THEN
    IF p_override_until IS NULL THEN
      RAISE EXCEPTION 'OVERRIDE_UNTIL_REQUIRED' USING ERRCODE = '22023';
    END IF;
    v_new_override_until := p_override_until;
  END IF;

  IF COALESCE(p_clear_schedule, false) THEN
    v_new_from := NULL;
    v_new_to := NULL;
  ELSIF p_available_from_time IS NOT NULL AND p_available_to_time IS NOT NULL THEN
    v_new_from := p_available_from_time;
    v_new_to := p_available_to_time;
  ELSE
    v_new_from := v_cat.available_from_time;
    v_new_to := v_cat.available_to_time;
  END IF;

  v_new_peak_only := COALESCE(p_peak_season_only, v_cat.peak_season_only);

  UPDATE public.menu_categories
  SET override_status = v_new_override_status,
      override_until = v_new_override_until,
      override_reason = CASE WHEN p_override_status IS NOT NULL THEN NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') ELSE override_reason END,
      override_updated_at = CASE WHEN p_override_status IS NOT NULL THEN v_now ELSE override_updated_at END,
      override_updated_by = CASE WHEN p_override_status IS NOT NULL THEN auth.uid() ELSE override_updated_by END,
      override_updated_by_role = CASE WHEN p_override_status IS NOT NULL THEN v_role ELSE override_updated_by_role END,
      available_from_time = v_new_from,
      available_to_time = v_new_to,
      peak_season_only = v_new_peak_only
  WHERE id = v_cat.id
  RETURNING * INTO v_cat;

  IF p_override_status IN ('closed_until', 'closed_indefinite') AND v_role IN ('kitchen', 'front_desk') THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), v_role, 'menu_category_long_term_closed', 'amber',
      initcap(replace(v_role::text, '_', ' ')) || ' closed category "' || v_cat.name || '" (' || p_override_status || ')',
      jsonb_build_object(
        'category_id', v_cat.id,
        'category_name', v_cat.name,
        'override_status', p_override_status,
        'override_until', public._fmt_utc_iso(v_new_override_until),
        'reason', NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '')
      )
    );
  END IF;

  v_eval := public._evaluate_category_state(v_cat, v_hotel.active_season, v_hotel.timezone, v_now);

  RETURN jsonb_build_object(
    'category_id', v_cat.id,
    'name', v_cat.name,
    'override_status', v_cat.override_status,
    'override_until', public._fmt_utc_iso(v_cat.override_until),
    'available_from_time', CASE WHEN v_cat.available_from_time IS NULL THEN NULL ELSE pg_catalog.to_char(v_cat.available_from_time, 'HH24:MI') END,
    'available_to_time', CASE WHEN v_cat.available_to_time IS NULL THEN NULL ELSE pg_catalog.to_char(v_cat.available_to_time, 'HH24:MI') END,
    'peak_season_only', v_cat.peak_season_only,
    'effective_status', v_eval->>'status'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_category_availability_or_schedule(UUID, UUID, TEXT, TIMESTAMPTZ, TIME, TIME, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_category_availability_or_schedule(UUID, UUID, TEXT, TIMESTAMPTZ, TIME, TIME, BOOLEAN, BOOLEAN, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_floating_menu_item(
  p_hotel_id UUID,
  p_menu_item_id UUID,
  p_is_available BOOLEAN DEFAULT NULL,
  p_off_duration TEXT DEFAULT 'today',
  p_off_until TIMESTAMPTZ DEFAULT NULL,
  p_stock_remaining INTEGER DEFAULT NULL,
  p_clear_stock_limit BOOLEAN DEFAULT false,
  p_is_featured_fresh BOOLEAN DEFAULT NULL,
  p_is_core_always_on BOOLEAN DEFAULT NULL,
  p_service_preference TEXT DEFAULT NULL,
  p_pairing_role TEXT DEFAULT NULL,
  p_ingredient_tags TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_item public.menu_items%ROWTYPE;
  v_cat public.menu_categories%ROWTYPE;
  v_cat_eval JSONB;
  v_now TIMESTAMPTZ := now();
  v_reset_at TIMESTAMPTZ;
  v_new_avail BOOLEAN;
  v_new_off_until TIMESTAMPTZ;
  v_new_force_until TIMESTAMPTZ;
  v_new_force_at TIMESTAMPTZ;
  v_new_stock INTEGER;
  v_new_stock_reset TIMESTAMPTZ;
  v_new_fresh BOOLEAN;
  v_new_fresh_until TIMESTAMPTZ;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF v_role = 'kitchen'
     AND (p_service_preference IS NOT NULL OR p_pairing_role IS NOT NULL OR p_ingredient_tags IS NOT NULL) THEN
    RAISE EXCEPTION 'KITCHEN_CANNOT_EDIT_MENU_METADATA' USING ERRCODE = '42501';
  END IF;

  IF p_off_duration NOT IN ('today', 'until', 'indefinite') THEN
    RAISE EXCEPTION 'INVALID_OFF_DURATION' USING ERRCODE = '22023';
  END IF;

  IF p_stock_remaining IS NOT NULL AND p_stock_remaining < 0 THEN
    RAISE EXCEPTION 'INVALID_STOCK_REMAINING' USING ERRCODE = '22023';
  END IF;

  IF p_service_preference IS NOT NULL AND p_service_preference NOT IN ('room_ok', 'dining_preferred') THEN
    RAISE EXCEPTION 'INVALID_SERVICE_PREFERENCE' USING ERRCODE = '22023';
  END IF;

  IF p_pairing_role IS NOT NULL AND p_pairing_role NOT IN (
    'curry_gravy', 'bread_staple', 'rice_staple', 'accompaniment',
    'breakfast_tiffin', 'hot_drink', 'cold_drink', 'snack_starter',
    'complete_meal', 'dessert', 'amenity', 'other'
  ) THEN
    RAISE EXCEPTION 'INVALID_PAIRING_ROLE' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_reset_at := public._next_kitchen_reset_at(v_hotel.timezone, v_now);

  SELECT * INTO v_item
  FROM public.menu_items
  WHERE id = p_menu_item_id AND hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'kitchen' AND v_item.department <> 'kitchen' THEN
    RAISE EXCEPTION 'KITCHEN_STOCK_SCOPE_VIOLATION' USING ERRCODE = '42501';
  END IF;

  IF v_item.category_id IS NOT NULL THEN
    SELECT * INTO v_cat FROM public.menu_categories WHERE id = v_item.category_id;
  END IF;

  v_cat_eval := public._evaluate_category_state(v_cat, v_hotel.active_season, v_hotel.timezone, v_now);

  v_new_avail := v_item.is_available;
  v_new_off_until := v_item.off_until;
  v_new_force_until := v_item.force_available_until;
  v_new_force_at := v_item.force_available_at;
  v_new_stock := v_item.stock_remaining;
  v_new_stock_reset := v_item.stock_reset_at;
  v_new_fresh := v_item.is_featured_fresh;
  v_new_fresh_until := v_item.featured_fresh_until;

  IF p_is_available IS NOT NULL THEN
    v_new_avail := p_is_available;
    IF p_is_available THEN
      v_new_off_until := NULL;
      IF v_new_stock = 0 THEN
        v_new_stock := NULL;
        v_new_stock_reset := NULL;
      END IF;
      IF (v_cat_eval->>'status') <> 'open' THEN
        v_new_force_until := v_reset_at;
        v_new_force_at := v_now;
      END IF;
    ELSE
      v_new_force_until := NULL;
      v_new_force_at := NULL;
      IF p_off_duration = 'indefinite' THEN
        v_new_off_until := NULL;
      ELSIF p_off_duration = 'until' THEN
        IF p_off_until IS NULL THEN
          RAISE EXCEPTION 'OFF_UNTIL_REQUIRED' USING ERRCODE = '22023';
        END IF;
        v_new_off_until := p_off_until;
      ELSE
        v_new_off_until := v_reset_at;
      END IF;
    END IF;
  END IF;

  IF COALESCE(p_clear_stock_limit, false) THEN
    v_new_stock := NULL;
    v_new_stock_reset := NULL;
  ELSIF p_stock_remaining IS NOT NULL THEN
    v_new_stock := p_stock_remaining;
    v_new_stock_reset := v_reset_at;
    IF p_stock_remaining = 0 THEN
      v_new_avail := false;
      v_new_off_until := v_reset_at;
      v_new_force_until := NULL;
      v_new_force_at := NULL;
    ELSIF p_is_available IS NULL THEN
      v_new_avail := true;
      v_new_off_until := NULL;
    END IF;
  END IF;

  IF p_is_featured_fresh IS NOT NULL THEN
    v_new_fresh := p_is_featured_fresh;
    v_new_fresh_until := CASE WHEN p_is_featured_fresh THEN v_reset_at ELSE NULL END;
  END IF;

  UPDATE public.menu_items
  SET is_available = v_new_avail,
      off_until = v_new_off_until,
      force_available_until = v_new_force_until,
      force_available_at = v_new_force_at,
      stock_remaining = v_new_stock,
      stock_reset_at = v_new_stock_reset,
      is_featured_fresh = v_new_fresh,
      featured_fresh_until = v_new_fresh_until,
      is_core_always_on = COALESCE(p_is_core_always_on, is_core_always_on),
      service_preference = COALESCE(p_service_preference, service_preference),
      pairing_role = COALESCE(p_pairing_role, pairing_role),
      ingredient_tags = CASE WHEN p_ingredient_tags IS NOT NULL THEN public._normalize_ingredient_tags(p_ingredient_tags) ELSE ingredient_tags END,
      updated_at = v_now
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  RETURN jsonb_build_object(
    'menu_item_id', v_item.id,
    'is_available', v_item.is_available,
    'off_until', public._fmt_utc_iso(v_item.off_until),
    'stock_remaining', v_item.stock_remaining,
    'is_featured_fresh', v_item.is_featured_fresh,
    'force_available_until', public._fmt_utc_iso(v_item.force_available_until),
    'is_core_always_on', v_item.is_core_always_on,
    'service_preference', v_item.service_preference,
    'pairing_role', v_item.pairing_role,
    'ingredient_tags', to_jsonb(v_item.ingredient_tags),
    'state', public._evaluate_item_state(v_item, v_cat, v_hotel.active_season, v_hotel.timezone, v_hotel.accepting_live_orders, v_hotel.kitchen_board_mode, v_now)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_floating_menu_item(UUID, UUID, BOOLEAN, TEXT, TIMESTAMPTZ, INTEGER, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_floating_menu_item(UUID, UUID, BOOLEAN, TEXT, TIMESTAMPTZ, INTEGER, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TEXT, TEXT[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_ingredient_group_availability(
  p_hotel_id UUID,
  p_ingredient_tag TEXT,
  p_is_available BOOLEAN,
  p_off_duration TEXT DEFAULT 'today',
  p_off_until TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_tag TEXT := lower(pg_catalog.btrim(COALESCE(p_ingredient_tag, '')));
  v_now TIMESTAMPTZ := now();
  v_reset_at TIMESTAMPTZ;
  v_off_until TIMESTAMPTZ;
  v_count INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF v_tag = '' THEN
    RAISE EXCEPTION 'INGREDIENT_TAG_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF p_off_duration NOT IN ('today', 'until', 'indefinite') THEN
    RAISE EXCEPTION 'INVALID_OFF_DURATION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_reset_at := public._next_kitchen_reset_at(v_hotel.timezone, v_now);

  IF p_is_available THEN
    UPDATE public.menu_items
    SET is_available = true,
        off_until = NULL,
        stock_remaining = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_remaining END,
        stock_reset_at = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_reset_at END,
        force_available_until = v_reset_at,
        force_available_at = v_now,
        updated_at = v_now
    WHERE hotel_id = p_hotel_id
      AND department = 'kitchen'
      AND (v_tag = ANY(ingredient_tags) OR name ILIKE '%' || v_tag || '%');
    GET DIAGNOSTICS v_count = ROW_COUNT;
  ELSE
    IF p_off_duration = 'indefinite' THEN
      v_off_until := NULL;
    ELSIF p_off_duration = 'until' THEN
      IF p_off_until IS NULL THEN
        RAISE EXCEPTION 'OFF_UNTIL_REQUIRED' USING ERRCODE = '22023';
      END IF;
      v_off_until := p_off_until;
    ELSE
      v_off_until := v_reset_at;
    END IF;

    UPDATE public.menu_items
    SET is_available = false,
        off_until = v_off_until,
        force_available_until = NULL,
        force_available_at = NULL,
        updated_at = v_now
    WHERE hotel_id = p_hotel_id
      AND department = 'kitchen'
      AND (v_tag = ANY(ingredient_tags) OR name ILIKE '%' || v_tag || '%');
    GET DIAGNOSTICS v_count = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'ingredient_tag', v_tag,
    'is_available', p_is_available,
    'updated_count', v_count,
    'off_until', public._fmt_utc_iso(v_off_until)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_ingredient_group_availability(UUID, TEXT, BOOLEAN, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_ingredient_group_availability(UUID, TEXT, BOOLEAN, TEXT, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.schedule_menu_actions(
  p_hotel_id UUID,
  p_actions JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_elem JSONB;
  v_target_kind TEXT;
  v_cat_id UUID;
  v_item_id UUID;
  v_tag TEXT;
  v_action_type TEXT;
  v_effective_at TIMESTAMPTZ;
  v_payload JSONB;
  v_created_ids UUID[] := ARRAY[]::UUID[];
  v_new_id UUID;
  v_any_due BOOLEAN := false;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF jsonb_typeof(COALESCE(p_actions, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_actions, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'SCHEDULED_ACTIONS_REQUIRED' USING ERRCODE = '22023';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_actions)
  LOOP
    v_target_kind := v_elem->>'target_kind';
    v_action_type := v_elem->>'action_type';
    v_cat_id := NULLIF(v_elem->>'category_id', '')::uuid;
    v_item_id := NULLIF(v_elem->>'menu_item_id', '')::uuid;
    v_tag := NULLIF(lower(pg_catalog.btrim(COALESCE(v_elem->>'ingredient_tag', ''))), '');
    v_effective_at := COALESCE(NULLIF(v_elem->>'effective_at', '')::timestamptz, now());
    v_payload := COALESCE(v_elem->'action_payload', '{}'::jsonb);

    IF v_target_kind = 'category' THEN
      IF v_cat_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.menu_categories WHERE id = v_cat_id AND hotel_id = p_hotel_id) THEN
        RAISE EXCEPTION 'CATEGORY_NOT_FOUND' USING ERRCODE = 'P0002';
      END IF;
    ELSIF v_target_kind = 'menu_item' THEN
      IF v_item_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.menu_items WHERE id = v_item_id AND hotel_id = p_hotel_id) THEN
        RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
      END IF;
      IF v_role = 'kitchen' AND EXISTS (SELECT 1 FROM public.menu_items WHERE id = v_item_id AND department <> 'kitchen') THEN
        RAISE EXCEPTION 'KITCHEN_STOCK_SCOPE_VIOLATION' USING ERRCODE = '42501';
      END IF;
    ELSIF v_target_kind = 'ingredient' THEN
      IF v_tag IS NULL THEN
        RAISE EXCEPTION 'INGREDIENT_TAG_REQUIRED' USING ERRCODE = '22023';
      END IF;
    ELSIF v_target_kind <> 'kitchen_mode' THEN
      RAISE EXCEPTION 'INVALID_TARGET_KIND' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.menu_scheduled_actions (
      hotel_id, target_kind, category_id, menu_item_id, ingredient_tag,
      action_type, action_payload, effective_at, status, created_by, created_by_role
    ) VALUES (
      p_hotel_id, v_target_kind, v_cat_id, v_item_id, v_tag,
      v_action_type, v_payload, v_effective_at, 'pending', auth.uid(), v_role
    )
    RETURNING id INTO v_new_id;

    v_created_ids := v_created_ids || v_new_id;
    IF v_effective_at <= now() THEN
      v_any_due := true;
    END IF;
  END LOOP;

  IF v_any_due THEN
    PERFORM public._apply_due_menu_scheduled_actions(p_hotel_id);
  END IF;

  RETURN jsonb_build_object(
    'created_count', COALESCE(array_length(v_created_ids, 1), 0),
    'action_ids', to_jsonb(v_created_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_menu_actions(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.schedule_menu_actions(UUID, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_scheduled_menu_action(
  p_hotel_id UUID,
  p_action_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated BOOLEAN := false;
BEGIN
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  UPDATE public.menu_scheduled_actions
  SET status = 'cancelled'
  WHERE id = p_action_id
    AND hotel_id = p_hotel_id
    AND status = 'pending';

  v_updated := FOUND;
  IF NOT v_updated THEN
    RAISE EXCEPTION 'SCHEDULED_ACTION_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object('action_id', p_action_id, 'status', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_scheduled_menu_action(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_scheduled_menu_action(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_kitchen_board_and_dining_policy(
  p_hotel_id UUID,
  p_kitchen_board_mode TEXT DEFAULT NULL,
  p_kitchen_announcement TEXT DEFAULT NULL,
  p_clear_announcement BOOLEAN DEFAULT false,
  p_announcement_duration_minutes INTEGER DEFAULT 180,
  p_dining_hall_policy TEXT DEFAULT NULL,
  p_room_service_tray_fee NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  IF (p_dining_hall_policy IS NOT NULL OR p_room_service_tray_fee IS NOT NULL) AND v_role <> 'owner' THEN
    RAISE EXCEPTION 'OWNER_ONLY_DINING_POLICY' USING ERRCODE = '42501';
  END IF;

  IF p_kitchen_board_mode IS NOT NULL AND p_kitchen_board_mode NOT IN ('full_menu', 'todays_board') THEN
    RAISE EXCEPTION 'INVALID_KITCHEN_BOARD_MODE' USING ERRCODE = '22023';
  END IF;

  IF p_dining_hall_policy IS NOT NULL AND p_dining_hall_policy NOT IN ('none', 'soft_nudge', 'tray_charge', 'dining_only') THEN
    RAISE EXCEPTION 'INVALID_DINING_HALL_POLICY' USING ERRCODE = '22023';
  END IF;

  IF p_room_service_tray_fee IS NOT NULL AND (p_room_service_tray_fee < 0 OR p_room_service_tray_fee > 1000) THEN
    RAISE EXCEPTION 'INVALID_TRAY_FEE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hotels
  SET kitchen_board_mode = COALESCE(p_kitchen_board_mode, kitchen_board_mode),
      kitchen_announcement = CASE
        WHEN COALESCE(p_clear_announcement, false) THEN NULL
        WHEN p_kitchen_announcement IS NOT NULL THEN NULLIF(pg_catalog.btrim(p_kitchen_announcement), '')
        ELSE kitchen_announcement
      END,
      kitchen_announcement_expires_at = CASE
        WHEN COALESCE(p_clear_announcement, false) THEN NULL
        WHEN p_kitchen_announcement IS NOT NULL AND pg_catalog.btrim(p_kitchen_announcement) <> '' THEN
          now() + make_interval(mins => LEAST(1440, GREATEST(15, COALESCE(p_announcement_duration_minutes, 180))))
        ELSE kitchen_announcement_expires_at
      END,
      dining_hall_policy = COALESCE(p_dining_hall_policy, dining_hall_policy),
      room_service_tray_fee = COALESCE(p_room_service_tray_fee, room_service_tray_fee)
  WHERE id = p_hotel_id
  RETURNING * INTO v_hotel;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'hotel_id', v_hotel.id,
    'kitchen_board_mode', v_hotel.kitchen_board_mode,
    'kitchen_announcement', v_hotel.kitchen_announcement,
    'kitchen_announcement_expires_at', public._fmt_utc_iso(v_hotel.kitchen_announcement_expires_at),
    'dining_hall_policy', v_hotel.dining_hall_policy,
    'room_service_tray_fee', v_hotel.room_service_tray_fee::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_kitchen_board_and_dining_policy(UUID, TEXT, TEXT, BOOLEAN, INTEGER, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_kitchen_board_and_dining_policy(UUID, TEXT, TEXT, BOOLEAN, INTEGER, TEXT, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_kitchen_menu_board(p_hotel_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_categories JSONB;
  v_items JSONB;
  v_chips JSONB;
  v_scheduled JSONB;
  v_eff_delay INTEGER;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]
  );

  PERFORM public._apply_due_menu_scheduled_actions(p_hotel_id);

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  v_eff_delay := public._effective_kitchen_delay(v_hotel.kitchen_delay_minutes, v_hotel.kitchen_delay_expires_at);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mc.id,
        'name', mc.name,
        'sort_order', mc.sort_order,
        'available_from_time', CASE WHEN mc.available_from_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_from_time, 'HH24:MI') END,
        'available_to_time', CASE WHEN mc.available_to_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_to_time, 'HH24:MI') END,
        'peak_season_only', mc.peak_season_only,
        'override_status', mc.override_status,
        'override_until', public._fmt_utc_iso(mc.override_until),
        'override_reason', mc.override_reason,
        'override_updated_by_role', mc.override_updated_by_role,
        'override_updated_at', public._fmt_utc_iso(mc.override_updated_at),
        'effective_status', (public._evaluate_category_state(mc, v_hotel.active_season, v_hotel.timezone, v_now))->>'status'
      ) ORDER BY mc.sort_order, mc.name
    ),
    '[]'::jsonb
  ) INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = p_hotel_id AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id,
        'category_id', mi.category_id,
        'category_name', COALESCE(mc.name, 'General'),
        'name', mi.name,
        'description', mi.description,
        'price', mi.price::float8,
        'dietary', mi.dietary,
        'department', mi.department,
        'is_available', mi.is_available,
        'off_until', public._fmt_utc_iso(mi.off_until),
        'stock_remaining', (st->>'effective_stock_remaining')::integer,
        'is_featured_fresh', (st->>'is_featured_fresh_active')::boolean,
        'is_core_always_on', mi.is_core_always_on,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible,
        'force_available_until', public._fmt_utc_iso(mi.force_available_until),
        'is_force_on_exception', (st->>'is_force_on_exception')::boolean,
        'is_effectively_available', (st->>'is_effectively_available')::boolean,
        'hidden_reason', NULLIF(st->>'hidden_reason', ''),
        'service_preference', mi.service_preference,
        'pairing_role', mi.pairing_role,
        'ingredient_tags', to_jsonb(mi.ingredient_tags)
      ) ORDER BY mi.sort_order, mi.name
    ),
    '[]'::jsonb
  ) INTO v_items
  FROM public.menu_items mi
  LEFT JOIN public.menu_categories mc ON mc.id = mi.category_id
  CROSS JOIN LATERAL (
    SELECT public._evaluate_item_state(mi, mc, v_hotel.active_season, v_hotel.timezone, v_hotel.accepting_live_orders, v_hotel.kitchen_board_mode, v_now) AS st
  ) eval
  WHERE mi.hotel_id = p_hotel_id
    AND (v_role <> 'kitchen' OR mi.department = 'kitchen');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'tag', tag_counts.tag,
        'count', tag_counts.cnt,
        'all_off', (tag_counts.avail_cnt = 0)
      ) ORDER BY tag_counts.cnt DESC, tag_counts.tag ASC
    ),
    '[]'::jsonb
  ) INTO v_chips
  FROM (
    SELECT
      t AS tag,
      COUNT(DISTINCT mi.id)::integer AS cnt,
      COUNT(DISTINCT mi.id) FILTER (WHERE mi.is_available = true)::integer AS avail_cnt
    FROM public.menu_items mi
    CROSS JOIN LATERAL unnest(mi.ingredient_tags) AS t
    WHERE mi.hotel_id = p_hotel_id AND mi.department = 'kitchen'
    GROUP BY t
    HAVING COUNT(DISTINCT mi.id) >= 1
    ORDER BY cnt DESC, t ASC
    LIMIT 8
  ) tag_counts;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', msa.id,
        'target_kind', msa.target_kind,
        'category_id', msa.category_id,
        'menu_item_id', msa.menu_item_id,
        'ingredient_tag', msa.ingredient_tag,
        'action_type', msa.action_type,
        'action_payload', msa.action_payload,
        'effective_at', public._fmt_utc_iso(msa.effective_at),
        'created_by_role', msa.created_by_role
      ) ORDER BY msa.effective_at ASC
    ),
    '[]'::jsonb
  ) INTO v_scheduled
  FROM public.menu_scheduled_actions msa
  WHERE msa.hotel_id = p_hotel_id
    AND msa.status = 'pending'
    AND msa.effective_at > v_now;

  RETURN jsonb_build_object(
    'hotel_kitchen_state', jsonb_build_object(
      'hotel_id', v_hotel.id,
      'active_season', v_hotel.active_season,
      'accepting_live_orders', v_hotel.accepting_live_orders,
      'base_prep_minutes', v_hotel.base_prep_minutes,
      'kitchen_delay_minutes', v_eff_delay,
      'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_hotel.kitchen_delay_expires_at) ELSE NULL END,
      'kitchen_board_mode', v_hotel.kitchen_board_mode,
      'kitchen_announcement', CASE
        WHEN v_hotel.kitchen_announcement IS NOT NULL AND (v_hotel.kitchen_announcement_expires_at IS NULL OR v_hotel.kitchen_announcement_expires_at > v_now)
        THEN v_hotel.kitchen_announcement
        ELSE NULL
      END,
      'kitchen_announcement_expires_at', CASE
        WHEN v_hotel.kitchen_announcement IS NOT NULL AND (v_hotel.kitchen_announcement_expires_at IS NULL OR v_hotel.kitchen_announcement_expires_at > v_now)
        THEN public._fmt_utc_iso(v_hotel.kitchen_announcement_expires_at)
        ELSE NULL
      END,
      'dining_hall_policy', v_hotel.dining_hall_policy,
      'room_service_tray_fee', v_hotel.room_service_tray_fee::float8
    ),
    'categories', v_categories,
    'items', v_items,
    'dynamic_ingredient_chips', v_chips,
    'scheduled_actions', v_scheduled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_kitchen_menu_board(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_kitchen_menu_board(UUID) TO authenticated;

-- Guest Web Push Subscription (Option 2 — Android Chrome opt-in)
CREATE OR REPLACE FUNCTION public.register_guest_push_subscription(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth_secret TEXT,
  p_guest_phone_e164 TEXT DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_sub_id UUID;
BEGIN
  IF pg_catalog.btrim(COALESCE(p_endpoint, '')) = ''
     OR pg_catalog.btrim(COALESCE(p_p256dh, '')) = ''
     OR pg_catalog.btrim(COALESCE(p_auth_secret, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_PUSH_SUBSCRIPTION' USING ERRCODE = '22023';
  END IF;

  SELECT qs.hotel_id, qs.room_id, r.qr_session_version
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  WHERE qs.qr_token = p_qr_token AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.guest_push_subscriptions (
    hotel_id, room_id, qr_session_version, guest_phone_e164,
    endpoint, p256dh, auth_secret, user_agent, is_active, updated_at
  ) VALUES (
    v_ctx.hotel_id, v_ctx.room_id, v_ctx.qr_session_version,
    NULLIF(pg_catalog.btrim(COALESCE(p_guest_phone_e164, '')), ''),
    pg_catalog.btrim(p_endpoint),
    pg_catalog.btrim(p_p256dh),
    pg_catalog.btrim(p_auth_secret),
    NULLIF(pg_catalog.btrim(COALESCE(p_user_agent, '')), ''),
    true,
    now()
  )
  ON CONFLICT (room_id, qr_session_version, endpoint) DO UPDATE SET
    p256dh = EXCLUDED.p256dh,
    auth_secret = EXCLUDED.auth_secret,
    guest_phone_e164 = COALESCE(EXCLUDED.guest_phone_e164, public.guest_push_subscriptions.guest_phone_e164),
    user_agent = COALESCE(EXCLUDED.user_agent, public.guest_push_subscriptions.user_agent),
    is_active = true,
    updated_at = now()
  RETURNING id INTO v_sub_id;

  RETURN jsonb_build_object('subscription_id', v_sub_id, 'registered', true);
END;
$$;

REVOKE ALL ON FUNCTION public.register_guest_push_subscription(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_guest_push_subscription(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Front Desk / Owner ONLY: Check per-room Web Push readiness + phone for wa.me
CREATE OR REPLACE FUNCTION public.get_room_guest_alert_readiness(
  p_hotel_id UUID,
  p_room_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  PERFORM public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'room_id', r.id,
        'room_label', r.label,
        'push_ready', (COALESCE(ps.cnt, 0) > 0),
        'push_subscription_count', COALESCE(ps.cnt, 0),
        'guest_name', COALESCE(s.guest_name, oc.guest_name, qs.guest_name),
        'guest_phone_e164', COALESCE(s.guest_phone_e164, oc.guest_phone_e164, ps.guest_phone_e164, qs.guest_phone_e164)
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  ) INTO v_rows
  FROM public.rooms r
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::integer AS cnt, MAX(gps.guest_phone_e164) AS guest_phone_e164
    FROM public.guest_push_subscriptions gps
    WHERE gps.hotel_id = p_hotel_id
      AND gps.room_id = r.id
      AND gps.qr_session_version = r.qr_session_version
      AND gps.is_active = true
  ) ps ON true
  LEFT JOIN LATERAL (
    SELECT st.guest_name, st.guest_phone_e164
    FROM public.stays st
    WHERE st.hotel_id = p_hotel_id AND st.room_id = r.id AND st.status = 'active'
    LIMIT 1
  ) s ON true
  LEFT JOIN LATERAL (
    SELECT oc1.guest_name, oc1.guest_phone_e164
    FROM public.order_contacts oc1
    JOIN public.orders o1 ON o1.id = oc1.order_id
    WHERE o1.hotel_id = p_hotel_id AND o1.room_id = r.id
    ORDER BY o1.created_at DESC
    LIMIT 1
  ) oc ON true
  LEFT JOIN LATERAL (
    SELECT q.guest_name, q.guest_phone_e164
    FROM public.qr_sessions q
    WHERE q.hotel_id = p_hotel_id AND q.room_id = r.id AND q.qr_session_version = r.qr_session_version
    ORDER BY q.last_action_at DESC
    LIMIT 1
  ) qs ON true
  WHERE r.hotel_id = p_hotel_id
    AND r.is_active = true
    AND (p_room_id IS NULL OR r.id = p_room_id);

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_room_guest_alert_readiness(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_room_guest_alert_readiness(UUID, UUID) TO authenticated;

-- Front Desk / Owner ONLY: Command a Guest Alert (Option 1 + Option 2 Web Push; Option 3 wa.me fallback)
CREATE OR REPLACE FUNCTION public.send_guest_desk_alert(
  p_hotel_id UUID,
  p_room_id UUID,
  p_alert_kind TEXT,
  p_title TEXT,
  p_message TEXT,
  p_order_id UUID DEFAULT NULL,
  p_swap_payload JSONB DEFAULT NULL,
  p_delivery_channel TEXT DEFAULT 'web_and_push'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_room public.rooms%ROWTYPE;
  v_push_count INTEGER := 0;
  v_alert_id UUID;
  v_guest_phone TEXT;
BEGIN
  v_role := public._require_hotel_role(
    p_hotel_id,
    ARRAY['owner', 'front_desk']::public.staff_role[]
  );

  IF p_alert_kind NOT IN ('food_ready_dining', 'order_on_the_way', 'item_swap_suggestion', 'dining_announcement', 'custom') THEN
    RAISE EXCEPTION 'INVALID_ALERT_KIND' USING ERRCODE = '22023';
  END IF;

  IF p_delivery_channel NOT IN ('web_and_push', 'whatsapp_manual') THEN
    RAISE EXCEPTION 'INVALID_DELIVERY_CHANNEL' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.btrim(COALESCE(p_title, '')) = '' OR pg_catalog.btrim(COALESCE(p_message, '')) = '' THEN
    RAISE EXCEPTION 'ALERT_TITLE_AND_MESSAGE_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_room
  FROM public.rooms
  WHERE id = p_room_id AND hotel_id = p_hotel_id AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROOM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.orders WHERE id = p_order_id AND hotel_id = p_hotel_id AND room_id = p_room_id
  ) THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT COUNT(*)::integer INTO v_push_count
  FROM public.guest_push_subscriptions gps
  WHERE gps.hotel_id = p_hotel_id
    AND gps.room_id = p_room_id
    AND gps.qr_session_version = v_room.qr_session_version
    AND gps.is_active = true;

  SELECT COALESCE(
    (SELECT st.guest_phone_e164 FROM public.stays st WHERE st.hotel_id = p_hotel_id AND st.room_id = p_room_id AND st.status = 'active' LIMIT 1),
    (SELECT oc.guest_phone_e164 FROM public.order_contacts oc WHERE p_order_id IS NOT NULL AND oc.order_id = p_order_id LIMIT 1),
    (SELECT q.guest_phone_e164 FROM public.qr_sessions q WHERE q.hotel_id = p_hotel_id AND q.room_id = p_room_id AND q.qr_session_version = v_room.qr_session_version ORDER BY q.last_action_at DESC LIMIT 1)
  ) INTO v_guest_phone;

  INSERT INTO public.guest_alerts (
    hotel_id, room_id, qr_session_version, order_id, alert_kind,
    title, message, swap_payload, delivery_channel,
    push_attempted, sent_by, sent_by_role
  ) VALUES (
    p_hotel_id, p_room_id, v_room.qr_session_version, p_order_id, p_alert_kind,
    pg_catalog.btrim(p_title), pg_catalog.btrim(p_message), p_swap_payload, p_delivery_channel,
    (p_delivery_channel = 'web_and_push' AND v_push_count > 0),
    auth.uid(), v_role
  )
  RETURNING id INTO v_alert_id;

  IF p_delivery_channel = 'web_and_push' AND v_push_count > 0 THEN
    INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
    VALUES (
      p_hotel_id,
      p_order_id,
      'web_push_guest',
      jsonb_build_object(
        'guest_alert_id', v_alert_id,
        'room_id', p_room_id,
        'room_label', v_room.label,
        'qr_session_version', v_room.qr_session_version,
        'alert_kind', p_alert_kind,
        'title', pg_catalog.btrim(p_title),
        'message', pg_catalog.btrim(p_message)
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'alert_id', v_alert_id,
    'push_ready_count', v_push_count,
    'active_guest_phone_e164', v_guest_phone,
    'whatsapp_recommended', (v_push_count = 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.send_guest_desk_alert(UUID, UUID, TEXT, TEXT, TEXT, UUID, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_guest_desk_alert(UUID, UUID, TEXT, TEXT, TEXT, UUID, JSONB, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.respond_to_guest_alert(
  p_qr_token UUID,
  p_qr_session_version INTEGER,
  p_alert_id UUID,
  p_response TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ctx RECORD;
  v_alert public.guest_alerts%ROWTYPE;
BEGIN
  IF p_response NOT IN ('accepted_swap', 'declined_swap', 'acknowledged') THEN
    RAISE EXCEPTION 'INVALID_GUEST_ALERT_RESPONSE' USING ERRCODE = '22023';
  END IF;

  SELECT qs.hotel_id, qs.room_id, r.qr_session_version
  INTO v_ctx
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  WHERE qs.qr_token = p_qr_token AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_session_version IS DISTINCT FROM v_ctx.qr_session_version THEN
    RAISE EXCEPTION 'STALE_QR_SESSION' USING ERRCODE = '40001';
  END IF;

  UPDATE public.guest_alerts
  SET guest_response = p_response,
      guest_responded_at = now()
  WHERE id = p_alert_id
    AND hotel_id = v_ctx.hotel_id
    AND room_id = v_ctx.room_id
    AND qr_session_version = v_ctx.qr_session_version
  RETURNING * INTO v_alert;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_ALERT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'alert_id', v_alert.id,
    'guest_response', v_alert.guest_response,
    'guest_responded_at', public._fmt_utc_iso(v_alert.guest_responded_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_guest_alert(UUID, INTEGER, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_guest_alert(UUID, INTEGER, UUID, TEXT) TO anon, authenticated;

-- =========================================================================
-- 4. BACKWARD-COMPATIBLE UPDATES TO EXISTING RPCS
-- =========================================================================

-- Update bulk_upsert_menu_items to accept optional Pan-India metadata
CREATE OR REPLACE FUNCTION public.bulk_upsert_menu_items(
  p_hotel_id UUID,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_cat_name TEXT;
  v_cat_id UUID;
  v_name TEXT;
  v_price NUMERIC(10, 2);
  v_dept public.order_department;
  v_diet public.dietary_type;
  v_morning BOOLEAN;
  v_sort INTEGER;
  v_avail BOOLEAN;
  v_service_pref TEXT;
  v_pairing_role TEXT;
  v_core_always_on BOOLEAN;
  v_ing_tags TEXT[];
  v_existing_id UUID;
  v_upserted INTEGER := 0;
  v_total INTEGER;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'MENU_ITEMS_REQUIRED' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_cat_name := pg_catalog.btrim(COALESCE(v_item->>'category', 'General'));
    v_name := pg_catalog.btrim(COALESCE(v_item->>'name', ''));
    v_price := COALESCE((v_item->>'price')::numeric, 0);
    v_dept := COALESCE((v_item->>'department')::public.order_department, 'kitchen');
    v_diet := COALESCE((v_item->>'dietary')::public.dietary_type, 'veg');
    v_morning := COALESCE((v_item->>'is_morning_preorder_eligible')::boolean, false);
    v_sort := COALESCE((v_item->>'sort_order')::integer, v_upserted);
    v_avail := COALESCE((v_item->>'is_available')::boolean, true);
    v_service_pref := COALESCE(NULLIF(v_item->>'service_preference', ''), 'room_ok');
    v_pairing_role := COALESCE(NULLIF(v_item->>'pairing_role', ''), 'other');
    v_core_always_on := COALESCE((v_item->>'is_core_always_on')::boolean, false);
    IF jsonb_typeof(v_item->'ingredient_tags') = 'array' THEN
      v_ing_tags := public._normalize_ingredient_tags(
        ARRAY(SELECT jsonb_array_elements_text(v_item->'ingredient_tags'))
      );
    ELSE
      v_ing_tags := ARRAY[]::TEXT[];
    END IF;

    IF v_name = '' THEN
      RAISE EXCEPTION 'MENU_ITEM_NAME_REQUIRED' USING ERRCODE = '22023';
    END IF;
    IF v_price < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_PRICE_NOT_ALLOWED' USING ERRCODE = '22023';
    END IF;
    IF v_service_pref NOT IN ('room_ok', 'dining_preferred') THEN
      v_service_pref := 'room_ok';
    END IF;
    IF v_pairing_role NOT IN (
      'curry_gravy', 'bread_staple', 'rice_staple', 'accompaniment',
      'breakfast_tiffin', 'hot_drink', 'cold_drink', 'snack_starter',
      'complete_meal', 'dessert', 'amenity', 'other'
    ) THEN
      v_pairing_role := 'other';
    END IF;

    INSERT INTO public.menu_categories (hotel_id, name, sort_order)
    VALUES (p_hotel_id, v_cat_name, v_sort)
    ON CONFLICT (hotel_id, name) DO UPDATE SET is_active = true
    RETURNING id INTO v_cat_id;

    SELECT id INTO v_existing_id
    FROM public.menu_items mi
    WHERE mi.hotel_id = p_hotel_id
      AND mi.category_id = v_cat_id
      AND pg_catalog.lower(mi.name) = pg_catalog.lower(v_name)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.menu_items
      SET price = v_price,
          department = v_dept,
          dietary = v_diet,
          is_morning_preorder_eligible = v_morning,
          is_available = v_avail,
          sort_order = v_sort,
          service_preference = CASE WHEN v_item ? 'service_preference' THEN v_service_pref ELSE service_preference END,
          pairing_role = CASE WHEN v_item ? 'pairing_role' THEN v_pairing_role ELSE pairing_role END,
          is_core_always_on = CASE WHEN v_item ? 'is_core_always_on' THEN v_core_always_on ELSE is_core_always_on END,
          ingredient_tags = CASE WHEN v_item ? 'ingredient_tags' THEN v_ing_tags ELSE ingredient_tags END,
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.menu_items (
        hotel_id, category_id, name, price, dietary, department,
        is_available, is_morning_preorder_eligible, sort_order,
        service_preference, pairing_role, is_core_always_on, ingredient_tags
      ) VALUES (
        p_hotel_id, v_cat_id, v_name, v_price, v_diet, v_dept,
        v_avail, v_morning, v_sort,
        v_service_pref, v_pairing_role, v_core_always_on, v_ing_tags
      );
    END IF;

    v_upserted := v_upserted + 1;
  END LOOP;

  SELECT COUNT(*)::integer INTO v_total
  FROM public.menu_items WHERE hotel_id = p_hotel_id;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), 'owner', 'menu_bulk_published', 'info',
    'Published ' || v_upserted || ' menu items (total live: ' || v_total || ')',
    jsonb_build_object('upserted_count', v_upserted, 'total_menu_items', v_total)
  );

  RETURN jsonb_build_object(
    'upserted_count', v_upserted,
    'menu_items_count', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_upsert_menu_items(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_upsert_menu_items(UUID, JSONB) TO authenticated;

-- Update update_menu_item_price_or_stock so turn_all_on also resets closed_today & off_until & 0 stock
CREATE OR REPLACE FUNCTION public.update_menu_item_price_or_stock(
  p_hotel_id UUID,
  p_menu_item_id UUID DEFAULT NULL,
  p_is_available BOOLEAN DEFAULT NULL,
  p_new_price NUMERIC DEFAULT NULL,
  p_turn_all_on BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_item public.menu_items%ROWTYPE;
  v_count INTEGER := 0;
BEGIN
  v_role := public._require_hotel_role(p_hotel_id, ARRAY['owner', 'front_desk', 'kitchen']::public.staff_role[]);

  IF v_role = 'kitchen' AND p_new_price IS NOT NULL THEN
    RAISE EXCEPTION 'KITCHEN_CANNOT_EDIT_PRICE' USING ERRCODE = '42501';
  END IF;

  IF p_turn_all_on THEN
    UPDATE public.menu_items
    SET is_available = true,
        off_until = NULL,
        stock_remaining = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_remaining END,
        stock_reset_at = CASE WHEN stock_remaining = 0 THEN NULL ELSE stock_reset_at END,
        updated_at = now()
    WHERE hotel_id = p_hotel_id
      AND (v_role <> 'kitchen' OR department = 'kitchen');
    GET DIAGNOSTICS v_count = ROW_COUNT;

    UPDATE public.menu_categories
    SET override_status = 'normal',
        override_until = NULL,
        override_updated_at = now(),
        override_updated_by = auth.uid(),
        override_updated_by_role = v_role
    WHERE hotel_id = p_hotel_id
      AND override_status = 'closed_today';

    RETURN jsonb_build_object('updated_count', v_count, 'turn_all_on', true);
  END IF;

  IF p_menu_item_id IS NULL THEN
    RAISE EXCEPTION 'MENU_ITEM_ID_REQUIRED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_item
  FROM public.menu_items mi
  WHERE mi.id = p_menu_item_id AND mi.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'kitchen' AND v_item.department <> 'kitchen' THEN
    RAISE EXCEPTION 'KITCHEN_STOCK_SCOPE_VIOLATION' USING ERRCODE = '42501';
  END IF;

  IF p_new_price IS NOT NULL AND p_new_price < 0 THEN
    RAISE EXCEPTION 'NEGATIVE_PRICE_NOT_ALLOWED' USING ERRCODE = '22023';
  END IF;

  UPDATE public.menu_items
  SET is_available = COALESCE(p_is_available, is_available),
      off_until = CASE WHEN p_is_available = true THEN NULL ELSE off_until END,
      stock_remaining = CASE WHEN p_is_available = true AND stock_remaining = 0 THEN NULL ELSE stock_remaining END,
      price = COALESCE(p_new_price, price),
      updated_at = now()
  WHERE id = v_item.id;

  IF p_new_price IS NOT NULL AND p_new_price IS DISTINCT FROM v_item.price THEN
    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), v_role, 'menu_price_changed', 'amber',
      'Menu price changed for ' || v_item.name || ' (₹' || v_item.price || ' -> ₹' || p_new_price || ')',
      jsonb_build_object('menu_item_id', v_item.id, 'old_price', v_item.price::float8, 'new_price', p_new_price::float8)
    );

    IF v_role = 'front_desk' THEN
      INSERT INTO public.alerts (
        hotel_id, alert_type, severity, status, summary, metadata
      ) VALUES (
        p_hotel_id, 'menu_price_changed', 'amber', 'open',
        'Front Desk changed ' || v_item.name || ' price from ₹' || v_item.price || ' to ₹' || p_new_price,
        jsonb_build_object('menu_item_id', v_item.id, 'old_price', v_item.price::float8, 'new_price', p_new_price::float8)
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'menu_item_id', v_item.id,
    'is_available', COALESCE(p_is_available, v_item.is_available),
    'price', COALESCE(p_new_price, v_item.price)::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_menu_item_price_or_stock(UUID, UUID, BOOLEAN, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_menu_item_price_or_stock(UUID, UUID, BOOLEAN, NUMERIC, BOOLEAN) TO authenticated;

-- Update resolve_qr_readonly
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
  v_now TIMESTAMPTZ := now();
BEGIN
  SELECT
    qs.short_code, qs.qr_token, qs.hotel_id, qs.room_id,
    r.label AS room_label, r.qr_session_version,
    h.name AS hotel_name, h.corridor_zone, h.reception_phone,
    h.accepting_live_orders, h.checkout_cutoff_time, h.wifi_ssid,
    h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at,
    h.active_season, h.timezone, h.dining_hall_policy, h.room_service_tray_fee,
    h.kitchen_board_mode, h.kitchen_announcement, h.kitchen_announcement_expires_at
  INTO v_qr
  FROM public.qr_shortlinks qs
  JOIN public.rooms r ON r.id = qs.room_id
  JOIN public.hotels h ON h.id = qs.hotel_id
  WHERE qs.short_code = p_short_code
    AND r.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QR_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public._apply_due_menu_scheduled_actions(v_qr.hotel_id);

  -- Re-read hotel flags in case a scheduled night_lock action just applied
  SELECT h.accepting_live_orders, h.base_prep_minutes, h.kitchen_delay_minutes,
         h.kitchen_delay_expires_at, h.active_season, h.timezone,
         h.dining_hall_policy, h.room_service_tray_fee, h.kitchen_board_mode,
         h.kitchen_announcement, h.kitchen_announcement_expires_at
    INTO v_qr.accepting_live_orders, v_qr.base_prep_minutes, v_qr.kitchen_delay_minutes,
         v_qr.kitchen_delay_expires_at, v_qr.active_season, v_qr.timezone,
         v_qr.dining_hall_policy, v_qr.room_service_tray_fee, v_qr.kitchen_board_mode,
         v_qr.kitchen_announcement, v_qr.kitchen_announcement_expires_at
  FROM public.hotels h
  WHERE h.id = v_qr.hotel_id;

  UPDATE public.stays
  SET had_qr_activity = true,
      qr_scan_count = qr_scan_count + 1
  WHERE room_id = v_qr.room_id
    AND status = 'active';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mc.id,
        'name', mc.name,
        'sort_order', mc.sort_order,
        'available_from_time', CASE WHEN mc.available_from_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_from_time, 'HH24:MI') END,
        'available_to_time', CASE WHEN mc.available_to_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_to_time, 'HH24:MI') END,
        'effective_status', (public._evaluate_category_state(mc, v_qr.active_season, v_qr.timezone, v_now))->>'status'
      ) ORDER BY mc.sort_order, mc.name
    ),
    '[]'::jsonb
  ) INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = v_qr.hotel_id AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id,
        'category_id', mi.category_id,
        'name', mi.name,
        'description', mi.description,
        'price', mi.price::float8,
        'dietary', mi.dietary,
        'department', mi.department,
        'is_available', (eval.st->>'is_effectively_available')::boolean,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible,
        'stock_remaining', (eval.st->>'effective_stock_remaining')::integer,
        'is_featured_fresh', (eval.st->>'is_featured_fresh_active')::boolean,
        'is_core_always_on', mi.is_core_always_on,
        'is_force_on_exception', (eval.st->>'is_force_on_exception')::boolean,
        'hidden_reason', NULLIF(eval.st->>'hidden_reason', ''),
        'service_preference', mi.service_preference,
        'pairing_role', mi.pairing_role,
        'ingredient_tags', to_jsonb(mi.ingredient_tags),
        'custom_pairing_item_ids', to_jsonb(mi.custom_pairing_item_ids)
      ) ORDER BY mi.sort_order, mi.name
    ), '[]'::jsonb
  ) INTO v_items
  FROM public.menu_items mi
  LEFT JOIN public.menu_categories mc ON mc.id = mi.category_id
  CROSS JOIN LATERAL (
    SELECT public._evaluate_item_state(mi, mc, v_qr.active_season, v_qr.timezone, v_qr.accepting_live_orders, v_qr.kitchen_board_mode, v_now) AS st
  ) eval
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
    'dining_hall_policy', v_qr.dining_hall_policy,
    'room_service_tray_fee', v_qr.room_service_tray_fee::float8,
    'kitchen_board_mode', v_qr.kitchen_board_mode,
    'kitchen_announcement', CASE
      WHEN v_qr.kitchen_announcement IS NOT NULL AND (v_qr.kitchen_announcement_expires_at IS NULL OR v_qr.kitchen_announcement_expires_at > v_now)
      THEN v_qr.kitchen_announcement
      ELSE NULL
    END,
    'kitchen_announcement_expires_at', CASE
      WHEN v_qr.kitchen_announcement IS NOT NULL AND (v_qr.kitchen_announcement_expires_at IS NULL OR v_qr.kitchen_announcement_expires_at > v_now)
      THEN public._fmt_utc_iso(v_qr.kitchen_announcement_expires_at)
      ELSE NULL
    END,
    'morning_slots', v_slots,
    'categories', v_categories,
    'items', v_items,
    'post_order_sponsor', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_readonly(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_readonly(TEXT) TO anon, authenticated;

-- Update resolve_qr_session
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
  v_now TIMESTAMPTZ := now();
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
      h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at,
      h.active_season, h.timezone, h.dining_hall_policy, h.room_service_tray_fee,
      h.kitchen_board_mode, h.kitchen_announcement, h.kitchen_announcement_expires_at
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
      h.base_prep_minutes, h.kitchen_delay_minutes, h.kitchen_delay_expires_at,
      h.active_season, h.timezone, h.dining_hall_policy, h.room_service_tray_fee,
      h.kitchen_board_mode, h.kitchen_announcement, h.kitchen_announcement_expires_at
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

  PERFORM public._apply_due_menu_scheduled_actions(v_rec.hotel_id);

  SELECT h.accepting_live_orders, h.base_prep_minutes, h.kitchen_delay_minutes,
         h.kitchen_delay_expires_at, h.active_season, h.timezone,
         h.dining_hall_policy, h.room_service_tray_fee, h.kitchen_board_mode,
         h.kitchen_announcement, h.kitchen_announcement_expires_at
    INTO v_rec.accepting_live_orders, v_rec.base_prep_minutes, v_rec.kitchen_delay_minutes,
         v_rec.kitchen_delay_expires_at, v_rec.active_season, v_rec.timezone,
         v_rec.dining_hall_policy, v_rec.room_service_tray_fee, v_rec.kitchen_board_mode,
         v_rec.kitchen_announcement, v_rec.kitchen_announcement_expires_at
  FROM public.hotels h
  WHERE h.id = v_rec.hotel_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mc.id,
        'name', mc.name,
        'sort_order', mc.sort_order,
        'available_from_time', CASE WHEN mc.available_from_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_from_time, 'HH24:MI') END,
        'available_to_time', CASE WHEN mc.available_to_time IS NULL THEN NULL ELSE pg_catalog.to_char(mc.available_to_time, 'HH24:MI') END,
        'effective_status', (public._evaluate_category_state(mc, v_rec.active_season, v_rec.timezone, v_now))->>'status'
      ) ORDER BY mc.sort_order, mc.name
    ),
    '[]'::jsonb
  ) INTO v_categories
  FROM public.menu_categories mc
  WHERE mc.hotel_id = v_rec.hotel_id AND mc.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', mi.id,
        'category_id', mi.category_id,
        'name', mi.name,
        'description', mi.description,
        'price', mi.price::float8,
        'dietary', mi.dietary,
        'department', mi.department,
        'is_available', (eval.st->>'is_effectively_available')::boolean,
        'is_morning_preorder_eligible', mi.is_morning_preorder_eligible,
        'stock_remaining', (eval.st->>'effective_stock_remaining')::integer,
        'is_featured_fresh', (eval.st->>'is_featured_fresh_active')::boolean,
        'is_core_always_on', mi.is_core_always_on,
        'is_force_on_exception', (eval.st->>'is_force_on_exception')::boolean,
        'hidden_reason', NULLIF(eval.st->>'hidden_reason', ''),
        'service_preference', mi.service_preference,
        'pairing_role', mi.pairing_role,
        'ingredient_tags', to_jsonb(mi.ingredient_tags),
        'custom_pairing_item_ids', to_jsonb(mi.custom_pairing_item_ids)
      ) ORDER BY mi.sort_order, mi.name
    ), '[]'::jsonb
  ) INTO v_items
  FROM public.menu_items mi
  LEFT JOIN public.menu_categories mc ON mc.id = mi.category_id
  CROSS JOIN LATERAL (
    SELECT public._evaluate_item_state(mi, mc, v_rec.active_season, v_rec.timezone, v_rec.accepting_live_orders, v_rec.kitchen_board_mode, v_now) AS st
  ) eval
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
    'dining_hall_policy', v_rec.dining_hall_policy,
    'room_service_tray_fee', v_rec.room_service_tray_fee::float8,
    'kitchen_board_mode', v_rec.kitchen_board_mode,
    'kitchen_announcement', CASE
      WHEN v_rec.kitchen_announcement IS NOT NULL AND (v_rec.kitchen_announcement_expires_at IS NULL OR v_rec.kitchen_announcement_expires_at > v_now)
      THEN v_rec.kitchen_announcement
      ELSE NULL
    END,
    'kitchen_announcement_expires_at', CASE
      WHEN v_rec.kitchen_announcement IS NOT NULL AND (v_rec.kitchen_announcement_expires_at IS NULL OR v_rec.kitchen_announcement_expires_at > v_now)
      THEN public._fmt_utc_iso(v_rec.kitchen_announcement_expires_at)
      ELSE NULL
    END,
    'morning_slots', v_slots,
    'categories', v_categories,
    'items', v_items,
    'post_order_sponsor', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_qr_session(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_qr_session(TEXT) TO anon, authenticated;

-- DROP old 11-arg handle_qr_action BEFORE creating 13-arg version to prevent PostgREST overload conflict
DROP FUNCTION IF EXISTS public.handle_qr_action(
  UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID
);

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
  p_idempotency_key UUID DEFAULT NULL,
  p_dining_mode TEXT DEFAULT 'room_delivery',
  p_dine_in_arrival_minutes INTEGER DEFAULT NULL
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
  v_tray_fee NUMERIC(10, 2) := 0;
  v_has_dining_preferred BOOLEAN := false;
  v_resolved_items JSONB := '[]'::jsonb;
  v_item JSONB;
  v_menu_item public.menu_items%ROWTYPE;
  v_cat public.menu_categories%ROWTYPE;
  v_eval JSONB;
  v_eff_stock INTEGER;
  v_qty INTEGER;
  v_is_whitelisted BOOLEAN;
  v_alert_id UUID;
  v_alert_summary TEXT;
  v_local_now TIMESTAMP;
  v_cutoff TIMESTAMP;
  v_inserted_alert BOOLEAN := false;
  v_allowed_slots JSONB;
  v_effective_delay INTEGER := 0;
  v_eta_mins INTEGER := NULL;
  v_dining_mode TEXT := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_dining_mode, '')), ''), 'room_delivery');
  v_now TIMESTAMPTZ := now();
  v_reset_at TIMESTAMPTZ;
BEGIN
  IF p_action_type NOT IN ('wifi_unlock', 'food_order', 'room_service_request', 'waiter_call') THEN
    RAISE EXCEPTION 'INVALID_QR_ACTION_TYPE' USING ERRCODE = '22023';
  END IF;

  IF v_dining_mode NOT IN ('room_delivery', 'dine_in') THEN
    RAISE EXCEPTION 'INVALID_DINING_MODE' USING ERRCODE = '22023';
  END IF;

  IF p_dine_in_arrival_minutes IS NOT NULL AND (p_dine_in_arrival_minutes < 0 OR p_dine_in_arrival_minutes > 180) THEN
    RAISE EXCEPTION 'INVALID_DINE_IN_ARRIVAL_MINUTES' USING ERRCODE = '22023';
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
    h.kitchen_delay_expires_at,
    h.active_season,
    h.kitchen_board_mode,
    h.dining_hall_policy,
    h.room_service_tray_fee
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
    SELECT o.id, o.department, o.delivery_mode, o.status, o.total_amount, o.eta_minutes,
           o.dining_mode, o.dine_in_arrival_minutes, o.tray_fee_amount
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
        'eta_minutes', v_existing_order.eta_minutes,
        'dining_mode', v_existing_order.dining_mode,
        'dine_in_arrival_minutes', v_existing_order.dine_in_arrival_minutes,
        'tray_fee_amount', v_existing_order.tray_fee_amount::float8
      );
    END IF;
  END IF;

  PERFORM public._apply_due_menu_scheduled_actions(v_ctx.hotel_id);

  -- Refresh hotel settings in case a scheduled night_lock action applied just now
  SELECT h.accepting_live_orders, h.base_prep_minutes, h.kitchen_delay_minutes,
         h.kitchen_delay_expires_at, h.active_season, h.kitchen_board_mode,
         h.dining_hall_policy, h.room_service_tray_fee
    INTO v_ctx.accepting_live_orders, v_ctx.base_prep_minutes, v_ctx.kitchen_delay_minutes,
         v_ctx.kitchen_delay_expires_at, v_ctx.active_season, v_ctx.kitchen_board_mode,
         v_ctx.dining_hall_policy, v_ctx.room_service_tray_fee
  FROM public.hotels h
  WHERE h.id = v_ctx.hotel_id;

  v_reset_at := public._next_kitchen_reset_at(v_ctx.timezone, v_now);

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
      IF v_effective_delivery_mode = 'live' AND v_effective_delay > 0 THEN
        v_eta_mins := LEAST(240, GREATEST(5, v_ctx.base_prep_minutes + v_effective_delay));
      ELSE
        v_eta_mins := NULL;
      END IF;
      IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_items, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'ORDER_ITEMS_REQUIRED' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_dept := 'room_service';
      v_effective_delivery_mode := 'live'::public.delivery_mode;
      v_eta_mins := NULL;
      v_dining_mode := 'room_delivery';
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
          AND mi.hotel_id = v_ctx.hotel_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'MENU_ITEM_NOT_FOUND' USING ERRCODE = 'P0002';
        END IF;

        IF v_menu_item.category_id IS NOT NULL THEN
          SELECT * INTO v_cat FROM public.menu_categories WHERE id = v_menu_item.category_id;
        ELSE
          v_cat := NULL;
        END IF;

        v_eval := public._evaluate_item_state(
          v_menu_item, v_cat, v_ctx.active_season, v_ctx.timezone,
          v_ctx.accepting_live_orders, v_ctx.kitchen_board_mode, v_now
        );
        v_eff_stock := (v_eval->>'effective_stock_remaining')::integer;

        IF v_eff_stock IS NOT NULL AND v_eff_stock <= 0 THEN
          RAISE EXCEPTION 'MENU_ITEM_OUT_OF_STOCK' USING ERRCODE = 'P0001';
        END IF;

        IF NOT (v_eval->>'is_effectively_available')::boolean THEN
          RAISE EXCEPTION 'MENU_ITEM_OUT_OF_STOCK' USING ERRCODE = 'P0001';
        END IF;

        IF v_eff_stock IS NOT NULL AND v_eff_stock < v_qty THEN
          RAISE EXCEPTION 'INSUFFICIENT_ITEM_STOCK' USING ERRCODE = 'P0001';
        END IF;

        IF p_action_type = 'food_order' AND v_menu_item.department <> 'kitchen' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        IF p_action_type = 'room_service_request' AND v_menu_item.department <> 'room_service' THEN
          RAISE EXCEPTION 'WRONG_ITEM_DEPARTMENT' USING ERRCODE = '22023';
        END IF;

        IF v_menu_item.service_preference = 'dining_preferred' THEN
          v_has_dining_preferred := true;
        END IF;

        -- Atomic floating stock decrement + auto-sold-out at 0
        IF v_eff_stock IS NOT NULL THEN
          UPDATE public.menu_items
          SET stock_remaining = v_eff_stock - v_qty,
              stock_reset_at = COALESCE(stock_reset_at, v_reset_at),
              is_available = CASE WHEN (v_eff_stock - v_qty) <= 0 THEN false ELSE is_available END,
              off_until = CASE WHEN (v_eff_stock - v_qty) <= 0 THEN v_reset_at ELSE off_until END,
              force_available_until = CASE WHEN (v_eff_stock - v_qty) <= 0 THEN NULL ELSE force_available_until END,
              updated_at = v_now
          WHERE id = v_menu_item.id;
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

      -- Hotel-configured Dining Hall Policy enforcement (only when hotel sets it; default 'none')
      IF p_action_type = 'food_order' AND v_has_dining_preferred AND v_dining_mode = 'room_delivery' THEN
        IF v_ctx.dining_hall_policy = 'dining_only' THEN
          RAISE EXCEPTION 'DINING_HALL_ONLY_FOR_MEALS' USING ERRCODE = 'P0001';
        ELSIF v_ctx.dining_hall_policy = 'tray_charge' AND COALESCE(v_ctx.room_service_tray_fee, 0) > 0 THEN
          v_tray_fee := v_ctx.room_service_tray_fee;
          v_total := v_total + v_tray_fee;
        END IF;
      END IF;
    END IF;

    INSERT INTO public.orders (
      hotel_id, room_id, stay_id, department, delivery_mode, request_kind,
      status, items, note, total_amount, scheduled_slot, idempotency_key,
      eta_minutes, estimated_ready_at, dining_mode, dine_in_arrival_minutes, tray_fee_amount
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
      CASE WHEN v_effective_delivery_mode = 'live' AND v_eta_mins IS NOT NULL THEN now() + make_interval(mins => v_eta_mins) ELSE NULL END,
      v_dining_mode,
      CASE WHEN v_dining_mode = 'dine_in' THEN p_dine_in_arrival_minutes ELSE NULL END,
      v_tray_fee
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_contacts (order_id, hotel_id, guest_name, guest_phone_e164)
    VALUES (v_order_id, v_ctx.hotel_id, pg_catalog.btrim(p_guest_name), p_guest_phone_e164);

    IF v_effective_delivery_mode = 'live' THEN
      INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
      VALUES (
        v_ctx.hotel_id, v_order_id, 'fcm_desk',
        jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode, 'dining_mode', v_dining_mode)
      );

      IF v_dept = 'kitchen' THEN
        INSERT INTO public.notification_outbox (hotel_id, order_id, channel, payload)
        VALUES (
          v_ctx.hotel_id, v_order_id, 'fcm_kitchen',
          jsonb_build_object('order_id', v_order_id, 'room_label', v_ctx.room_label, 'department', v_dept, 'delivery_mode', v_effective_delivery_mode, 'dining_mode', v_dining_mode)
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
    'eta_minutes', v_eta_mins,
    'dining_mode', v_dining_mode,
    'dine_in_arrival_minutes', CASE WHEN v_dining_mode = 'dine_in' THEN p_dine_in_arrival_minutes ELSE NULL END,
    'tray_fee_amount', v_tray_fee::float8
  );
END;
$$;

REVOKE ALL ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID, TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.handle_qr_action(UUID, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, public.delivery_mode, TEXT, JSONB, TEXT, UUID, TEXT, INTEGER) TO anon, authenticated;

-- Update get_guest_order_status (add dining_mode/tray_fee_amount + guest_alerts from last 12h)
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
  v_guest_alerts JSONB;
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
        'dining_mode', o.dining_mode,
        'dine_in_arrival_minutes', o.dine_in_arrival_minutes,
        'tray_fee_amount', o.tray_fee_amount::float8,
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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ga.id,
        'order_id', ga.order_id,
        'alert_kind', ga.alert_kind,
        'title', ga.title,
        'message', ga.message,
        'swap_payload', ga.swap_payload,
        'guest_response', ga.guest_response,
        'guest_responded_at', public._fmt_utc_iso(ga.guest_responded_at),
        'created_at', public._fmt_utc_iso(ga.created_at)
      ) ORDER BY ga.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_guest_alerts
  FROM public.guest_alerts ga
  WHERE ga.hotel_id = v_ctx.hotel_id
    AND ga.room_id = v_ctx.room_id
    AND ga.qr_session_version = v_ctx.qr_session_version
    AND ga.created_at >= now() - interval '12 hours';

  RETURN jsonb_build_object(
    'room_label', v_ctx.room_label,
    'qr_session_version', v_ctx.qr_session_version,
    'accepting_live_orders', v_ctx.accepting_live_orders,
    'base_prep_minutes', v_ctx.base_prep_minutes,
    'kitchen_delay_minutes', v_eff_delay,
    'kitchen_delay_expires_at', CASE WHEN v_eff_delay > 0 THEN public._fmt_utc_iso(v_ctx.kitchen_delay_expires_at) ELSE NULL END,
    'orders', v_orders,
    'guest_alerts', v_guest_alerts,
    'post_order_sponsor', public._get_active_guest_post_order_sponsor(v_ctx.corridor_zone)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_order_status(UUID, INTEGER, UUID[]) TO anon, authenticated;

-- Update escalate_expired_grace_alerts to also apply due menu_scheduled_actions
CREATE OR REPLACE FUNCTION public.escalate_expired_grace_alerts()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert RECORD;
  v_stay RECORD;
  v_sched_hotel RECORD;
  v_escalated_grace INTEGER := 0;
  v_resolved_grace INTEGER := 0;
  v_overstay_nudges INTEGER := 0;
  v_overstay_alerts INTEGER := 0;
  v_scheduled_menu_actions INTEGER := 0;
  v_new_alert_id UUID;
  v_inserted BOOLEAN;
BEGIN
  -- Pass 1: Pending 10-minute grace-window alerts on vacant rooms
  FOR v_alert IN
    SELECT a.*, r.label AS room_label
    FROM public.alerts a
    JOIN public.rooms r ON r.id = a.room_id
    WHERE a.alert_type = 'unregistered_qr_activity'
      AND a.status = 'pending_grace'
      AND a.grace_expires_at <= now()
    FOR UPDATE OF a
  LOOP
    IF EXISTS (SELECT 1 FROM public.stays s WHERE s.room_id = v_alert.room_id AND s.status = 'active') THEN
      UPDATE public.alerts
      SET status = 'resolved_auto', severity = 'info', resolved_at = now(), updated_at = now()
      WHERE id = v_alert.id;
      v_resolved_grace := v_resolved_grace + 1;
    ELSE
      UPDATE public.alerts
      SET status = 'open',
          severity = 'crimson',
          summary = 'Room ' || v_alert.room_label || ' QR activity remained unchecked-in past grace window',
          updated_at = now()
      WHERE id = v_alert.id;

      INSERT INTO public.hotel_activity_logs (
        hotel_id, room_id, event_type, severity, summary, payload
      ) VALUES (
        v_alert.hotel_id, v_alert.room_id, 'qr_grace_escalated', 'crimson',
        'Escalated vacant-room QR incident for Room ' || v_alert.room_label || ' to Crimson alert',
        jsonb_build_object('alert_id', v_alert.id, 'action_count', v_alert.action_count, 'trigger_phone', v_alert.trigger_phone_e164)
      );

      PERFORM public._enqueue_owner_alert_fanout(
        v_alert.hotel_id,
        v_alert.id,
        jsonb_build_object(
          'alert_type', 'unregistered_qr_activity',
          'severity', 'crimson',
          'room_label', v_alert.room_label,
          'action_count', v_alert.action_count
        )
      );

      v_escalated_grace := v_escalated_grace + 1;
    END IF;
  END LOOP;

  -- Pass 2: No-scan overstay check for active stays stuck in 'occupied'
  FOR v_stay IN
    SELECT
      s.id AS stay_id,
      s.hotel_id,
      s.room_id,
      s.planned_checkout_date,
      r.label AS room_label,
      h.checkout_cutoff_time,
      h.overstay_escalation_time,
      h.timezone,
      (now() AT TIME ZONE h.timezone) AS local_now
    FROM public.stays s
    JOIN public.rooms r ON r.id = s.room_id
    JOIN public.hotels h ON h.id = s.hotel_id
    WHERE s.status = 'active'
      AND (now() AT TIME ZONE h.timezone) >= (s.planned_checkout_date + h.checkout_cutoff_time)
  LOOP
    INSERT INTO public.desk_nudges (
      hotel_id, room_id, stay_id, nudge_type, message
    ) VALUES (
      v_stay.hotel_id,
      v_stay.room_id,
      v_stay.stay_id,
      'overstay_checkout_due',
      'Room ' || v_stay.room_label || ' past checkout cutoff — please mark checkout or extend stay'
    )
    ON CONFLICT (hotel_id, stay_id)
      WHERE nudge_type = 'overstay_checkout_due' AND is_resolved = false
    DO NOTHING;

    IF FOUND THEN
      INSERT INTO public.notification_outbox (hotel_id, channel, payload)
      VALUES (
        v_stay.hotel_id,
        'fcm_desk',
        jsonb_build_object('nudge_type', 'overstay_checkout_due', 'room_label', v_stay.room_label, 'stay_id', v_stay.stay_id)
      );
      v_overstay_nudges := v_overstay_nudges + 1;
    END IF;

    IF v_stay.local_now >= (v_stay.planned_checkout_date + v_stay.overstay_escalation_time) THEN
      INSERT INTO public.alerts (
        hotel_id, room_id, stay_id, alert_type, severity, status,
        summary, metadata
      ) VALUES (
        v_stay.hotel_id,
        v_stay.room_id,
        v_stay.stay_id,
        'unresolved_overstay',
        'crimson',
        'open',
        'Room ' || v_stay.room_label || ' still occupied past afternoon overstay cutoff (zero QR scan required)',
        jsonb_build_object('planned_checkout_date', v_stay.planned_checkout_date, 'escalation_time', v_stay.overstay_escalation_time)
      )
      ON CONFLICT (hotel_id, stay_id)
        WHERE alert_type = 'unresolved_overstay' AND status = 'open'
      DO NOTHING
      RETURNING id, (xmax = 0) INTO v_new_alert_id, v_inserted;

      IF v_new_alert_id IS NOT NULL AND v_inserted THEN
        INSERT INTO public.hotel_activity_logs (
          hotel_id, room_id, stay_id, event_type, severity, summary, payload
        ) VALUES (
          v_stay.hotel_id, v_stay.room_id, v_stay.stay_id,
          'unresolved_overstay', 'crimson',
          'Room ' || v_stay.room_label || ' unresolved overstay escalated to Owner',
          jsonb_build_object('planned_checkout_date', v_stay.planned_checkout_date)
        );

        PERFORM public._enqueue_owner_alert_fanout(
          v_stay.hotel_id,
          v_new_alert_id,
          jsonb_build_object('alert_type', 'unresolved_overstay', 'severity', 'crimson', 'room_label', v_stay.room_label)
        );

        v_overstay_alerts := v_overstay_alerts + 1;
      END IF;
    END IF;
  END LOOP;

  -- Pass 3: Apply due timed floating-kitchen menu actions
  FOR v_sched_hotel IN
    SELECT DISTINCT hotel_id
    FROM public.menu_scheduled_actions
    WHERE status = 'pending' AND effective_at <= now()
  LOOP
    v_scheduled_menu_actions := v_scheduled_menu_actions + public._apply_due_menu_scheduled_actions(v_sched_hotel.hotel_id);
  END LOOP;

  RETURN jsonb_build_object(
    'escalated_grace', v_escalated_grace,
    'resolved_grace', v_resolved_grace,
    'overstay_nudges', v_overstay_nudges,
    'overstay_alerts', v_overstay_alerts,
    'scheduled_menu_actions', v_scheduled_menu_actions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.escalate_expired_grace_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_expired_grace_alerts() TO service_role;
