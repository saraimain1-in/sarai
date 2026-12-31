-- 0039: Sarai Desk v2 — Enrich get_role_home_payload with 4-status room card fields
-- (active_floor_rate, active_guest_count, active_planned_checkout_date, today_booking, pending_order_preview)
-- and Owner-only snapshot totals (logged_orders_today, balance_due_rooms, balance_due_orders, live_orders).
-- Strictly additive & preserves role isolation (Front Desk & Kitchen NEVER receive revenue/balance/alerts).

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
  v_logged_orders_today NUMERIC(12, 2) := 0;
  v_due_rooms NUMERIC(12, 2) := 0;
  v_due_orders NUMERIC(12, 2) := 0;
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
          'dining_mode', o.dining_mode,
          'dine_in_arrival_minutes', o.dine_in_arrival_minutes,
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
          'dining_mode', o.dining_mode,
          'dine_in_arrival_minutes', o.dine_in_arrival_minutes,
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

  -- Shared live orders payload (used by Front Desk and Owner Orders tab)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', o.id,
        'room_id', o.room_id,
        'room_label', r.label, 'department', o.department,
        'delivery_mode', o.delivery_mode,
        'dining_mode', o.dining_mode,
        'dine_in_arrival_minutes', o.dine_in_arrival_minutes,
        'tray_fee_amount', o.tray_fee_amount::float8,
        'request_kind', o.request_kind,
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

  IF v_role = 'front_desk' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id, 'label', r.label, 'tier', r.tier,
          'status', r.status, 'grid_order', r.grid_order,
          'active_floor_rate', CASE
            WHEN v_hotel.active_season = 'peak_season' THEN r.floor_rate_peak_season::float8
            ELSE r.floor_rate_off_season::float8
          END,
          'active_stay_id', s_active.id,
          'active_guest_name', s_active.guest_name,
          'active_guest_count', s_active.guest_count,
          'active_planned_checkout_date', s_active.planned_checkout_date,
          'today_booking', b_today.info,
          'pending_orders_count', COALESCE(o_pending.cnt, 0),
          'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at),
          'pending_order_preview', o_pending.preview,
          'pending_checkin_count', COALESCE(sc_pending.cnt, 0)
        ) ORDER BY r.grid_order, r.label
      ),
      '[]'::jsonb
    )
    INTO v_rooms
    FROM public.rooms r
    LEFT JOIN LATERAL (
      SELECT s.id, s.guest_name, s.guest_count, s.planned_checkout_date
      FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
    ) s_active ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object(
        'id', b.id,
        'guest_name', b.guest_name,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'advance_paid', b.advance_paid::float8
      ) AS info
      FROM public.bookings b
      WHERE b.hotel_id = p_hotel_id
        AND b.room_id = r.id
        AND b.status = 'confirmed'
        AND b.check_in_date = v_today
      ORDER BY b.expected_arrival_time ASC NULLS LAST, b.created_at ASC
      LIMIT 1
    ) b_today ON true
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::integer AS cnt,
        MIN(o.created_at) AS oldest_at,
        (
          SELECT CASE
            WHEN o2.request_kind = 'waiter_call' THEN 'Call waiter'
            WHEN jsonb_array_length(COALESCE(o2.items, '[]'::jsonb)) > 0 THEN
              COALESCE((o2.items->0->>'quantity')::text, '1') || ' ' || COALESCE(o2.items->0->>'name', 'Item')
            ELSE 'Order pending'
          END
          FROM public.orders o2
          WHERE o2.hotel_id = p_hotel_id AND o2.room_id = r.id AND o2.status IN ('new', 'preparing', 'ready')
          ORDER BY o2.created_at ASC
          LIMIT 1
        ) AS preview
      FROM public.orders o
      WHERE o.hotel_id = p_hotel_id AND o.room_id = r.id AND o.status IN ('new', 'preparing', 'ready')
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

  -- Owner payload (strictly Owner-only revenue, balance due, and alerts)
  SELECT COALESCE(SUM(s.nightly_tariff), 0) INTO v_logged_rev
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COALESCE(SUM(o.total_amount), 0) INTO v_logged_orders_today
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND o.status <> 'cancelled'
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COALESCE(
    SUM(GREATEST(0, (GREATEST(1, s.planned_checkout_date - (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date) * s.nightly_tariff) - s.advance_paid)),
    0
  )
  INTO v_due_rooms
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id AND s.status = 'active';

  SELECT COALESCE(SUM(o.total_amount), 0)
  INTO v_due_orders
  FROM public.orders o
  JOIN public.stays s ON s.id = o.stay_id
  WHERE o.hotel_id = p_hotel_id
    AND s.status = 'active'
    AND o.status <> 'cancelled';

  SELECT COUNT(*)::integer INTO v_menu_count FROM public.menu_items mi WHERE mi.hotel_id = p_hotel_id;

  SELECT COUNT(*)::integer INTO v_staff_count
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id AND hm.role IN ('front_desk', 'kitchen') AND hm.status <> 'revoked';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id, 'label', r.label, 'tier', r.tier, 'status', r.status, 'grid_order', r.grid_order,
        'active_floor_rate', CASE
          WHEN v_hotel.active_season = 'peak_season' THEN r.floor_rate_peak_season::float8
          ELSE r.floor_rate_off_season::float8
        END,
        'active_stay_id', s_active.id,
        'active_guest_name', s_active.guest_name,
        'active_guest_count', s_active.guest_count,
        'active_planned_checkout_date', s_active.planned_checkout_date,
        'today_booking', b_today.info,
        'has_open_alert', EXISTS (
          SELECT 1 FROM public.alerts a WHERE a.hotel_id = p_hotel_id AND a.room_id = r.id AND a.status IN ('open', 'pending_grace')
        ),
        'pending_orders_count', COALESCE(o_pending.cnt, 0),
        'oldest_pending_order_at', public._fmt_utc_iso(o_pending.oldest_at),
        'pending_order_preview', o_pending.preview,
        'pending_checkin_count', COALESCE(sc_pending.cnt, 0)
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_owner_rooms
  FROM public.rooms r
  LEFT JOIN LATERAL (
    SELECT s.id, s.guest_name, s.guest_count, s.planned_checkout_date
    FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
  ) s_active ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object(
      'id', b.id,
      'guest_name', b.guest_name,
      'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
      'advance_paid', b.advance_paid::float8
    ) AS info
    FROM public.bookings b
    WHERE b.hotel_id = p_hotel_id
      AND b.room_id = r.id
      AND b.status = 'confirmed'
      AND b.check_in_date = v_today
    ORDER BY b.expected_arrival_time ASC NULLS LAST, b.created_at ASC
    LIMIT 1
  ) b_today ON true
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*)::integer AS cnt,
      MIN(o.created_at) AS oldest_at,
      (
        SELECT CASE
          WHEN o2.request_kind = 'waiter_call' THEN 'Call waiter'
          WHEN jsonb_array_length(COALESCE(o2.items, '[]'::jsonb)) > 0 THEN
            COALESCE((o2.items->0->>'quantity')::text, '1') || ' ' || COALESCE(o2.items->0->>'name', 'Item')
          ELSE 'Order pending'
        END
        FROM public.orders o2
        WHERE o2.hotel_id = p_hotel_id AND o2.room_id = r.id AND o2.status IN ('new', 'preparing', 'ready')
        ORDER BY o2.created_at ASC
        LIMIT 1
      ) AS preview
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id AND o.room_id = r.id AND o.status IN ('new', 'preparing', 'ready')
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
      'logged_revenue_today', v_logged_rev::float8,
      'logged_orders_today', v_logged_orders_today::float8,
      'balance_due_rooms', v_due_rooms::float8,
      'balance_due_orders', v_due_orders::float8,
      'occupied_rooms', v_occ,
      'total_rooms', v_total_rooms,
      'active_kitchen_orders', v_active_kit,
      'active_room_service_orders', v_active_rm
    ),
    'setup_counts', jsonb_build_object(
      'menu_items_count', v_menu_count, 'non_owner_staff_count', v_staff_count
    ),
    'alerts', v_alerts, 'upcoming_bookings', v_upcoming, 'rooms', v_owner_rooms,
    'live_orders', v_orders,
    'pending_checkins', v_pending_checkins, 'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;
