-- 0016: Step 5 Local Founder Admin RPCs, Sponsor Provider Mode & Event Tracking

-- =========================================================================
-- 1. EVOLVE sponsor_campaigns
-- =========================================================================

ALTER TABLE public.sponsor_campaigns
  ADD COLUMN IF NOT EXISTS provider_mode TEXT NOT NULL DEFAULT 'direct'
    CHECK (provider_mode IN ('direct', 'house', 'admob_native', 'off')),
  ADD COLUMN IF NOT EXISTS vendor_whatsapp TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_sponsor_campaigns_active_lookup
  ON public.sponsor_campaigns (placement, corridor_zone, is_active, created_at DESC);

-- =========================================================================
-- 2. UPDATE _get_active_guest_post_order_sponsor (corridor + 'all', off -> null)
-- =========================================================================

CREATE OR REPLACE FUNCTION public._get_active_guest_post_order_sponsor(p_corridor_zone TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'campaign_id', sc.id,
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  FROM public.sponsor_campaigns sc
  WHERE sc.placement = 'guest_post_order'
    AND sc.is_active = true
    AND sc.provider_mode <> 'off'
    AND (sc.corridor_zone = p_corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at > now())
  ORDER BY
    CASE WHEN sc.corridor_zone = p_corridor_zone THEN 0 ELSE 1 END,
    sc.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._get_active_guest_post_order_sponsor(TEXT) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 3. UPDATE get_role_home_payload (owner v_sponsor query ONLY; desk/kitchen untouched)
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
          AND (now() - o.created_at) > interval '20 minutes'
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
        ) ORDER BY o.created_at ASC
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
          'id', mi.id,
          'name', mi.name,
          'category', COALESCE(mc.name, 'General'),
          'dietary', mi.dietary,
          'is_available', mi.is_available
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

  IF v_role = 'front_desk' THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'label', r.label,
          'tier', r.tier,
          'status', r.status,
          'grid_order', r.grid_order,
          'active_stay_id', s_active.id,
          'active_guest_name', s_active.guest_name
        ) ORDER BY r.grid_order, r.label
      ),
      '[]'::jsonb
    )
    INTO v_rooms
    FROM public.rooms r
    LEFT JOIN LATERAL (
      SELECT s.id, s.guest_name
      FROM public.stays s
      WHERE s.room_id = r.id AND s.status = 'active'
      LIMIT 1
    ) s_active ON true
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
          'id', dn.id,
          'room_id', dn.room_id,
          'message', dn.message,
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
          'id', b.id,
          'room_id', b.room_id,
          'guest_name', b.guest_name,
          'guest_phone_e164', b.guest_phone_e164,
          'check_in_date', b.check_in_date,
          'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
          'planned_checkout_date', b.planned_checkout_date,
          'quoted_tariff', b.quoted_tariff::float8,
          'advance_paid', b.advance_paid::float8,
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
          'id', o.id,
          'room_label', r.label,
          'department', o.department,
          'delivery_mode', o.delivery_mode,
          'request_kind', o.request_kind,
          'note', o.note,
          'moved_from_room_label', o.moved_from_room_label,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'total_amount', o.total_amount::float8,
          'created_at', public._fmt_utc_iso(o.created_at)
        ) ORDER BY o.created_at DESC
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
      'active_season', v_hotel.active_season,
      'snapshot', jsonb_build_object(
        'occupied_rooms', v_occ,
        'total_rooms', v_total_rooms,
        'upcoming_bookings_today', v_today_bookings,
        'next_arrival_time', v_next_arrival,
        'upcoming_bookings_tomorrow', v_tomorrow_bookings,
        'active_kitchen_orders', v_active_kit,
        'active_room_service_orders', v_active_rm
      ),
      'rooms', v_rooms,
      'desk_nudges', v_nudges,
      'bookings', v_bookings,
      'orders', v_orders,
      'accepting_live_orders', v_hotel.accepting_live_orders
    );
  END IF;

  -- Owner payload
  SELECT COALESCE(SUM(s.nightly_tariff), 0)
    INTO v_logged_rev
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = v_today;

  SELECT COUNT(*)::integer INTO v_menu_count
  FROM public.menu_items mi WHERE mi.hotel_id = p_hotel_id;

  SELECT COUNT(*)::integer INTO v_staff_count
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id
    AND hm.role IN ('front_desk', 'kitchen')
    AND hm.status <> 'revoked';

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'label', r.label,
        'tier', r.tier,
        'status', r.status,
        'grid_order', r.grid_order,
        'active_stay_id', s_active.id,
        'active_guest_name', s_active.guest_name,
        'has_open_alert', EXISTS (
          SELECT 1 FROM public.alerts a
          WHERE a.hotel_id = p_hotel_id
            AND a.room_id = r.id
            AND a.status IN ('open', 'pending_grace')
        )
      ) ORDER BY r.grid_order, r.label
    ),
    '[]'::jsonb
  )
  INTO v_owner_rooms
  FROM public.rooms r
  LEFT JOIN LATERAL (
    SELECT s.id, s.guest_name
    FROM public.stays s
    WHERE s.room_id = r.id AND s.status = 'active'
    LIMIT 1
  ) s_active ON true
  WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'room_id', a.room_id,
        'room_label', r_alert.label,
        'trigger_phone_e164', a.trigger_phone_e164,
        'order_id', a.order_id,
        'alert_type', a.alert_type,
        'severity', a.severity,
        'status', a.status,
        'summary', a.summary,
        'action_count', a.action_count,
        'grace_expires_at', public._fmt_utc_iso(a.grace_expires_at),
        'created_at', public._fmt_utc_iso(a.created_at)
      ) ORDER BY
        CASE a.severity WHEN 'crimson' THEN 1 WHEN 'amber' THEN 2 ELSE 3 END,
        a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_alerts
  FROM public.alerts a
  LEFT JOIN public.rooms r_alert ON r_alert.id = a.room_id
  WHERE a.hotel_id = p_hotel_id
    AND a.status IN ('open', 'pending_grace');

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
        'status', b.status
      ) ORDER BY b.check_in_date ASC, b.expected_arrival_time ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_upcoming
  FROM (
    SELECT * FROM public.bookings
    WHERE hotel_id = p_hotel_id
      AND status = 'confirmed'
      AND check_in_date >= v_today
    ORDER BY check_in_date ASC, expected_arrival_time ASC NULLS LAST
    LIMIT 5
  ) b;

  SELECT jsonb_build_object(
    'campaign_id', sc.id,
    'placement', sc.placement,
    'provider_mode', sc.provider_mode,
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  INTO v_sponsor
  FROM public.sponsor_campaigns sc
  WHERE sc.is_active = true
    AND sc.provider_mode <> 'off'
    AND sc.placement IN ('below_rooms', 'below_queue')
    AND (sc.corridor_zone = v_hotel.corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at >= now())
  ORDER BY
    CASE WHEN sc.corridor_zone = v_hotel.corridor_zone THEN 0 ELSE 1 END,
    sc.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'role', 'owner',
    'hotel_id', p_hotel_id,
    'reception_phone', v_hotel.reception_phone,
    'accepting_live_orders', v_hotel.accepting_live_orders,
    'active_season', v_hotel.active_season,
    'snapshot', jsonb_build_object(
      'logged_revenue_today', v_logged_rev::float8,
      'occupied_rooms', v_occ,
      'total_rooms', v_total_rooms,
      'active_kitchen_orders', v_active_kit,
      'active_room_service_orders', v_active_rm
    ),
    'setup_counts', jsonb_build_object(
      'menu_items_count', v_menu_count,
      'non_owner_staff_count', v_staff_count
    ),
    'alerts', v_alerts,
    'upcoming_bookings', v_upcoming,
    'rooms', v_owner_rooms,
    'sponsor_card', v_sponsor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_role_home_payload(UUID, public.staff_role) TO authenticated;

-- =========================================================================
-- 4. PRIVACY-SAFE SPONSOR EVENT TRACKING RPC (anon guest + active Owner)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.record_sponsor_event(
  p_campaign_id UUID,
  p_hotel_id UUID DEFAULT NULL,
  p_qr_token UUID DEFAULT NULL,
  p_clicked BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_campaign public.sponsor_campaigns%ROWTYPE;
  v_target_hotel_id UUID;
  v_viewer_id UUID := NULL;
BEGIN
  SELECT * INTO v_campaign
  FROM public.sponsor_campaigns sc
  WHERE sc.id = p_campaign_id
    AND sc.is_active = true
    AND sc.provider_mode <> 'off'
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at >= now());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SPONSOR_CAMPAIGN_INACTIVE' USING ERRCODE = 'P0002';
  END IF;

  IF p_qr_token IS NOT NULL THEN
    SELECT qs.hotel_id INTO v_target_hotel_id
    FROM public.qr_shortlinks qs
    WHERE qs.qr_token = p_qr_token;

    IF v_target_hotel_id IS NULL THEN
      RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_campaign.placement <> 'guest_post_order' THEN
      RAISE EXCEPTION 'INVALID_SPONSOR_PLACEMENT' USING ERRCODE = '22023';
    END IF;

    v_viewer_id := NULL;
  ELSIF p_hotel_id IS NOT NULL THEN
    IF auth.uid() IS NULL OR NOT public.is_hotel_owner(p_hotel_id) THEN
      RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.hotels h WHERE h.id = p_hotel_id) THEN
      RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_campaign.placement NOT IN ('below_rooms', 'below_queue') THEN
      RAISE EXCEPTION 'INVALID_SPONSOR_PLACEMENT' USING ERRCODE = '22023';
    END IF;

    v_target_hotel_id := p_hotel_id;
    v_viewer_id := auth.uid();
  ELSE
    RAISE EXCEPTION 'HOTEL_OR_QR_TOKEN_REQUIRED' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.sponsor_impressions (campaign_id, hotel_id, viewer_user_id, clicked)
  VALUES (v_campaign.id, v_target_hotel_id, v_viewer_id, COALESCE(p_clicked, false));

  RETURN jsonb_build_object(
    'recorded', true,
    'campaign_id', v_campaign.id,
    'hotel_id', v_target_hotel_id,
    'clicked', COALESCE(p_clicked, false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_sponsor_event(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_sponsor_event(UUID, UUID, UUID, BOOLEAN) TO anon, authenticated;

-- =========================================================================
-- 5. FOUNDER ADMIN service_role-ONLY RPCs
-- =========================================================================

-- 5a. Ad Studio metrics + per-hotel breakdown
CREATE OR REPLACE FUNCTION public.founder_get_ad_studio_metrics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_campaigns JSONB;
  v_total_campaigns INTEGER := 0;
  v_active_campaigns INTEGER := 0;
  v_total_impressions INTEGER := 0;
  v_total_clicks INTEGER := 0;
  v_known_corridors JSONB;
BEGIN
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE sc.is_active = true AND sc.provider_mode <> 'off' AND sc.placement <> 'disabled')::integer
  INTO v_total_campaigns, v_active_campaigns
  FROM public.sponsor_campaigns sc;

  SELECT
    COUNT(*) FILTER (WHERE si.clicked = false)::integer,
    COUNT(*) FILTER (WHERE si.clicked = true)::integer
  INTO v_total_impressions, v_total_clicks
  FROM public.sponsor_impressions si;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sc.id,
        'corridor_zone', sc.corridor_zone,
        'placement', sc.placement,
        'provider_mode', sc.provider_mode,
        'headline', sc.headline,
        'body', sc.body,
        'cta_label', sc.cta_label,
        'cta_url', sc.cta_url,
        'vendor_whatsapp', sc.vendor_whatsapp,
        'is_active', sc.is_active,
        'starts_at', public._fmt_utc_iso(sc.starts_at),
        'ends_at', public._fmt_utc_iso(sc.ends_at),
        'created_at', public._fmt_utc_iso(sc.created_at),
        'updated_at', public._fmt_utc_iso(sc.updated_at),
        'impressions', COALESCE(agg.impressions, 0),
        'clicks', COALESCE(agg.clicks, 0),
        'ctr_pct', COALESCE(ROUND(COALESCE(agg.clicks, 0) * 100.0 / NULLIF(COALESCE(agg.impressions, 0), 0), 2), 0)::float8,
        'hotel_breakdown', COALESCE(hb.rows, '[]'::jsonb)
      ) ORDER BY sc.is_active DESC, sc.updated_at DESC, sc.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_campaigns
  FROM public.sponsor_campaigns sc
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*) FILTER (WHERE si.clicked = false)::integer AS impressions,
      COUNT(*) FILTER (WHERE si.clicked = true)::integer AS clicks
    FROM public.sponsor_impressions si
    WHERE si.campaign_id = sc.id
  ) agg ON true
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'hotel_id', h.id,
          'hotel_name', h.name,
          'corridor_zone', h.corridor_zone,
          'impressions', per_h.impressions,
          'clicks', per_h.clicks,
          'ctr_pct', COALESCE(ROUND(per_h.clicks * 100.0 / NULLIF(per_h.impressions, 0), 2), 0)::float8
        ) ORDER BY per_h.impressions DESC, per_h.clicks DESC, h.name ASC
      ),
      '[]'::jsonb
    ) AS rows
    FROM (
      SELECT
        si.hotel_id,
        COUNT(*) FILTER (WHERE si.clicked = false)::integer AS impressions,
        COUNT(*) FILTER (WHERE si.clicked = true)::integer AS clicks
      FROM public.sponsor_impressions si
      WHERE si.campaign_id = sc.id
      GROUP BY si.hotel_id
    ) per_h
    JOIN public.hotels h ON h.id = per_h.hotel_id
  ) hb ON true;

  SELECT COALESCE(
    jsonb_agg(c.zone ORDER BY c.zone),
    '["all","dhanaulti","kanatal","chamba"]'::jsonb
  )
  INTO v_known_corridors
  FROM (
    SELECT DISTINCT LOWER(z) AS zone
    FROM (
      SELECT unnest(ARRAY['all', 'dhanaulti', 'kanatal', 'chamba']) AS z
      UNION
      SELECT corridor_zone FROM public.hotels
      UNION
      SELECT corridor_zone FROM public.sponsor_campaigns
    ) raw_z
    WHERE NULLIF(pg_catalog.btrim(z), '') IS NOT NULL
  ) c;

  RETURN jsonb_build_object(
    'summary', jsonb_build_object(
      'total_campaigns', v_total_campaigns,
      'active_campaigns', v_active_campaigns,
      'total_impressions', v_total_impressions,
      'total_clicks', v_total_clicks,
      'blended_ctr_pct', COALESCE(ROUND(v_total_clicks * 100.0 / NULLIF(v_total_impressions, 0), 2), 0)::float8
    ),
    'known_corridors', v_known_corridors,
    'campaigns', v_campaigns
  );
END;
$$;

-- 5b. Upsert sponsor campaign
CREATE OR REPLACE FUNCTION public.founder_upsert_sponsor_campaign(
  p_campaign_id UUID DEFAULT NULL,
  p_corridor_zone TEXT DEFAULT 'all',
  p_placement public.ad_placement DEFAULT 'below_rooms',
  p_provider_mode TEXT DEFAULT 'direct',
  p_headline TEXT DEFAULT '',
  p_body TEXT DEFAULT '',
  p_cta_label TEXT DEFAULT '',
  p_cta_url TEXT DEFAULT '',
  p_vendor_whatsapp TEXT DEFAULT NULL,
  p_is_active BOOLEAN DEFAULT true,
  p_starts_at TIMESTAMPTZ DEFAULT now(),
  p_ends_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_corridor TEXT := LOWER(pg_catalog.btrim(COALESCE(p_corridor_zone, '')));
  v_headline TEXT := pg_catalog.btrim(COALESCE(p_headline, ''));
  v_body TEXT := pg_catalog.btrim(COALESCE(p_body, ''));
  v_cta_label TEXT := pg_catalog.btrim(COALESCE(p_cta_label, ''));
  v_cta_url TEXT := pg_catalog.btrim(COALESCE(p_cta_url, ''));
  v_vendor_wa TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_vendor_whatsapp, '')), '');
  v_starts TIMESTAMPTZ := COALESCE(p_starts_at, now());
  v_row public.sponsor_campaigns%ROWTYPE;
BEGIN
  IF v_corridor = '' THEN
    RAISE EXCEPTION 'CORRIDOR_ZONE_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_provider_mode NOT IN ('direct', 'house', 'admob_native', 'off') THEN
    RAISE EXCEPTION 'INVALID_PROVIDER_MODE' USING ERRCODE = '22023';
  END IF;
  IF v_headline = '' THEN
    RAISE EXCEPTION 'HEADLINE_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF v_body = '' THEN
    RAISE EXCEPTION 'BODY_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF v_cta_label = '' THEN
    RAISE EXCEPTION 'CTA_LABEL_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF v_cta_url !~* '^https?://' THEN
    RAISE EXCEPTION 'INVALID_CTA_URL' USING ERRCODE = '22023';
  END IF;
  IF p_ends_at IS NOT NULL AND p_ends_at <= v_starts THEN
    RAISE EXCEPTION 'INVALID_CAMPAIGN_DATES' USING ERRCODE = '22023';
  END IF;

  IF p_campaign_id IS NULL THEN
    INSERT INTO public.sponsor_campaigns (
      corridor_zone, placement, provider_mode, headline, body, cta_label, cta_url,
      vendor_whatsapp, is_active, starts_at, ends_at, updated_at
    ) VALUES (
      v_corridor, p_placement, p_provider_mode, v_headline, v_body, v_cta_label, v_cta_url,
      v_vendor_wa, COALESCE(p_is_active, true), v_starts, p_ends_at, now()
    )
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.sponsor_campaigns
    SET corridor_zone = v_corridor,
        placement = p_placement,
        provider_mode = p_provider_mode,
        headline = v_headline,
        body = v_body,
        cta_label = v_cta_label,
        cta_url = v_cta_url,
        vendor_whatsapp = v_vendor_wa,
        is_active = COALESCE(p_is_active, true),
        starts_at = v_starts,
        ends_at = p_ends_at,
        updated_at = now()
    WHERE id = p_campaign_id
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SPONSOR_CAMPAIGN_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'corridor_zone', v_row.corridor_zone,
    'placement', v_row.placement,
    'provider_mode', v_row.provider_mode,
    'headline', v_row.headline,
    'body', v_row.body,
    'cta_label', v_row.cta_label,
    'cta_url', v_row.cta_url,
    'vendor_whatsapp', v_row.vendor_whatsapp,
    'is_active', v_row.is_active,
    'starts_at', public._fmt_utc_iso(v_row.starts_at),
    'ends_at', public._fmt_utc_iso(v_row.ends_at),
    'created_at', public._fmt_utc_iso(v_row.created_at),
    'updated_at', public._fmt_utc_iso(v_row.updated_at)
  );
END;
$$;

-- 5c. Toggle sponsor campaign active state
CREATE OR REPLACE FUNCTION public.founder_toggle_sponsor_campaign(
  p_campaign_id UUID,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.sponsor_campaigns%ROWTYPE;
BEGIN
  UPDATE public.sponsor_campaigns
  SET is_active = p_is_active,
      updated_at = now()
  WHERE id = p_campaign_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SPONSOR_CAMPAIGN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'is_active', v_row.is_active,
    'provider_mode', v_row.provider_mode,
    'updated_at', public._fmt_utc_iso(v_row.updated_at)
  );
END;
$$;

-- 5d. Delete sponsor campaign
CREATE OR REPLACE FUNCTION public.founder_delete_sponsor_campaign(
  p_campaign_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.sponsor_campaigns WHERE id = p_campaign_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SPONSOR_CAMPAIGN_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('deleted', true, 'id', p_campaign_id);
END;
$$;

-- 5e. Hotel & Habit Pulse Monitor
CREATE OR REPLACE FUNCTION public.founder_get_hotel_habit_pulse()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotels JSONB;
  v_total_hotels INTEGER := 0;
  v_at_risk_count INTEGER := 0;
  v_healthy_count INTEGER := 0;
  v_staff_total INTEGER := 0;
BEGIN
  WITH per_hotel AS (
    SELECT
      h.id AS hotel_id,
      h.name,
      h.city,
      h.corridor_zone,
      h.accepting_live_orders,
      h.created_at,
      h.timezone,
      (SELECT COUNT(*)::integer FROM public.rooms r WHERE r.hotel_id = h.id AND r.is_active = true) AS total_rooms,
      (SELECT COUNT(*)::integer FROM public.hotel_memberships hm WHERE hm.hotel_id = h.id AND hm.role = 'owner' AND hm.status = 'active') AS owner_count,
      (SELECT COUNT(*)::integer FROM public.hotel_memberships hm WHERE hm.hotel_id = h.id AND hm.role IN ('front_desk', 'kitchen') AND hm.status = 'active') AS active_staff_count,
      (SELECT MAX(s.checked_in_at) FROM public.stays s WHERE s.hotel_id = h.id) AS last_checkin_at,
      (SELECT COUNT(*)::integer FROM public.stays s WHERE s.hotel_id = h.id AND (s.checked_in_at AT TIME ZONE h.timezone)::date = (now() AT TIME ZONE h.timezone)::date) AS checkins_today,
      (SELECT COUNT(*)::integer FROM public.stays s WHERE s.hotel_id = h.id AND s.checked_in_at >= now() - interval '7 days') AS checkins_7d,
      (
        COALESCE((SELECT SUM(s.qr_scan_count)::integer FROM public.stays s WHERE s.hotel_id = h.id AND (s.checked_in_at AT TIME ZONE h.timezone)::date = (now() AT TIME ZONE h.timezone)::date), 0)
        + COALESCE((SELECT COUNT(*)::integer FROM public.qr_sessions qs WHERE qs.hotel_id = h.id AND (qs.last_action_at AT TIME ZONE h.timezone)::date = (now() AT TIME ZONE h.timezone)::date), 0)
      ) AS qr_scans_today,
      (
        COALESCE((SELECT SUM(s.qr_scan_count)::integer FROM public.stays s WHERE s.hotel_id = h.id AND s.checked_in_at >= now() - interval '7 days'), 0)
        + COALESCE((SELECT COUNT(*)::integer FROM public.qr_sessions qs WHERE qs.hotel_id = h.id AND qs.last_action_at >= now() - interval '7 days'), 0)
      ) AS qr_scans_7d
    FROM public.hotels h
  ),
  flagged AS (
    SELECT
      ph.*,
      (ph.last_checkin_at IS NULL) AS never_checked_in,
      CASE
        WHEN ph.last_checkin_at IS NULL THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - ph.created_at)) / 86400.0)::integer)
        ELSE GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - ph.last_checkin_at)) / 86400.0)::integer)
      END AS days_since_last_checkin,
      (
        (ph.last_checkin_at IS NOT NULL AND (now() - ph.last_checkin_at) >= interval '3 days')
        OR (ph.last_checkin_at IS NULL AND (now() - ph.created_at) >= interval '3 days')
      ) AS is_at_risk_3d
    FROM per_hotel ph
  )
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE f.is_at_risk_3d = true)::integer,
    COUNT(*) FILTER (WHERE f.is_at_risk_3d = false)::integer,
    COALESCE(SUM(f.active_staff_count), 0)::integer,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'hotel_id', f.hotel_id,
          'name', f.name,
          'city', f.city,
          'corridor_zone', f.corridor_zone,
          'total_rooms', f.total_rooms,
          'owner_count', f.owner_count,
          'active_staff_count', f.active_staff_count,
          'accepting_live_orders', f.accepting_live_orders,
          'created_at', public._fmt_utc_iso(f.created_at),
          'last_checkin_at', public._fmt_utc_iso(f.last_checkin_at),
          'days_since_last_checkin', f.days_since_last_checkin,
          'checkins_today', f.checkins_today,
          'checkins_7d', f.checkins_7d,
          'qr_scans_today', f.qr_scans_today,
          'qr_scans_7d', f.qr_scans_7d,
          'is_at_risk_3d', f.is_at_risk_3d,
          'never_checked_in', f.never_checked_in
        ) ORDER BY f.is_at_risk_3d DESC, f.days_since_last_checkin DESC, f.created_at DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_hotels, v_at_risk_count, v_healthy_count, v_staff_total, v_hotels
  FROM flagged f;

  RETURN jsonb_build_object(
    'summary', jsonb_build_object(
      'total_hotels', v_total_hotels,
      'at_risk_3d_count', v_at_risk_count,
      'healthy_count', v_healthy_count,
      'active_staff_total', v_staff_total
    ),
    'hotels', v_hotels
  );
END;
$$;

-- 5f. Intercom & Tripwire Proof Panel
CREATE OR REPLACE FUNCTION public.founder_get_intercom_and_tripwire_proof()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_stays INTEGER := 0;
  v_stays_with_qr INTEGER := 0;
  v_stay_scans INTEGER := 0;
  v_qr_sessions_count INTEGER := 0;
  v_total_qr_scans INTEGER := 0;
  v_total_orders INTEGER := 0;
  v_kitchen_orders INTEGER := 0;
  v_room_service_orders INTEGER := 0;
  v_live_orders INTEGER := 0;
  v_morning_orders INTEGER := 0;
  v_total_alerts INTEGER := 0;
  v_open_alerts INTEGER := 0;
  v_resolved_alerts INTEGER := 0;
  v_crimson_alerts INTEGER := 0;
  v_amber_alerts INTEGER := 0;
  v_info_alerts INTEGER := 0;
  v_alerts_by_type JSONB;
  v_by_hotel JSONB;
BEGIN
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE s.had_qr_activity = true)::integer,
    COALESCE(SUM(s.qr_scan_count), 0)::integer
  INTO v_total_stays, v_stays_with_qr, v_stay_scans
  FROM public.stays s;

  SELECT COUNT(*)::integer INTO v_qr_sessions_count FROM public.qr_sessions;
  v_total_qr_scans := v_stay_scans + v_qr_sessions_count;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE o.department = 'kitchen')::integer,
    COUNT(*) FILTER (WHERE o.department = 'room_service')::integer,
    COUNT(*) FILTER (WHERE o.delivery_mode = 'live')::integer,
    COUNT(*) FILTER (WHERE o.delivery_mode = 'morning_scheduled')::integer
  INTO v_total_orders, v_kitchen_orders, v_room_service_orders, v_live_orders, v_morning_orders
  FROM public.orders o;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE a.status IN ('open', 'pending_grace'))::integer,
    COUNT(*) FILTER (WHERE a.status IN ('resolved_auto', 'acknowledged', 'false_alarm_whitelisted'))::integer,
    COUNT(*) FILTER (WHERE a.severity = 'crimson')::integer,
    COUNT(*) FILTER (WHERE a.severity = 'amber')::integer,
    COUNT(*) FILTER (WHERE a.severity = 'info')::integer
  INTO v_total_alerts, v_open_alerts, v_resolved_alerts, v_crimson_alerts, v_amber_alerts, v_info_alerts
  FROM public.alerts a;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'alert_type', t.alert_type,
        'total_count', t.total_count,
        'open_count', t.open_count,
        'resolved_count', t.resolved_count,
        'crimson_count', t.crimson_count,
        'amber_count', t.amber_count
      ) ORDER BY t.total_count DESC, t.alert_type ASC
    ),
    '[]'::jsonb
  )
  INTO v_alerts_by_type
  FROM (
    SELECT
      a.alert_type,
      COUNT(*)::integer AS total_count,
      COUNT(*) FILTER (WHERE a.status IN ('open', 'pending_grace'))::integer AS open_count,
      COUNT(*) FILTER (WHERE a.status IN ('resolved_auto', 'acknowledged', 'false_alarm_whitelisted'))::integer AS resolved_count,
      COUNT(*) FILTER (WHERE a.severity = 'crimson')::integer AS crimson_count,
      COUNT(*) FILTER (WHERE a.severity = 'amber')::integer AS amber_count
    FROM public.alerts a
    GROUP BY a.alert_type
  ) t;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'hotel_id', h.id,
        'hotel_name', h.name,
        'corridor_zone', h.corridor_zone,
        'total_orders', (SELECT COUNT(*)::integer FROM public.orders o WHERE o.hotel_id = h.id),
        'kitchen_orders', (SELECT COUNT(*)::integer FROM public.orders o WHERE o.hotel_id = h.id AND o.department = 'kitchen'),
        'room_service_orders', (SELECT COUNT(*)::integer FROM public.orders o WHERE o.hotel_id = h.id AND o.department = 'room_service'),
        'total_alerts', (SELECT COUNT(*)::integer FROM public.alerts a WHERE a.hotel_id = h.id),
        'crimson_alerts', (SELECT COUNT(*)::integer FROM public.alerts a WHERE a.hotel_id = h.id AND a.severity = 'crimson')
      ) ORDER BY h.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_by_hotel
  FROM public.hotels h;

  RETURN jsonb_build_object(
    'intercom', jsonb_build_object(
      'total_stays', v_total_stays,
      'stays_with_qr_activity', v_stays_with_qr,
      'total_qr_scans', v_total_qr_scans,
      'total_orders', v_total_orders,
      'scan_to_order_conversion_pct', COALESCE(ROUND(v_total_orders * 100.0 / NULLIF(v_total_qr_scans, 0), 2), 0)::float8,
      'kitchen_orders', v_kitchen_orders,
      'room_service_orders', v_room_service_orders,
      'live_orders', v_live_orders,
      'morning_scheduled_orders', v_morning_orders
    ),
    'tripwires', jsonb_build_object(
      'total_alerts', v_total_alerts,
      'open_or_grace_alerts', v_open_alerts,
      'resolved_alerts', v_resolved_alerts,
      'crimson_alerts', v_crimson_alerts,
      'amber_alerts', v_amber_alerts,
      'info_alerts', v_info_alerts,
      'alerts_by_type', v_alerts_by_type
    ),
    'by_hotel', v_by_hotel
  );
END;
$$;

-- 5g. DPDP-Compliant Corridor Traveler Pool (STRICTLY zero un-consented phones)
CREATE OR REPLACE FUNCTION public.founder_get_dpdp_traveler_pool()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_travelers INTEGER := 0;
  v_opt_in_count INTEGER := 0;
  v_unconsented_count INTEGER := 0;
  v_repeat_count INTEGER := 0;
  v_rc_issued INTEGER := 0;
  v_rc_redeemed INTEGER := 0;
  v_opted_in_rows JSONB;
BEGIN
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE pg.sarai_marketing_opt_in = true)::integer,
    COUNT(*) FILTER (WHERE pg.sarai_marketing_opt_in = false)::integer,
    COUNT(*) FILTER (WHERE pg.corridor_stay_count >= 2)::integer
  INTO v_total_travelers, v_opt_in_count, v_unconsented_count, v_repeat_count
  FROM public.platform_guests pg;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE rc.redeemed_at IS NOT NULL)::integer
  INTO v_rc_issued, v_rc_redeemed
  FROM public.return_codes rc;

  -- STRICT DPDP GUARD: Only opted-in travelers with non-null raw_phone_e164 are ever projected.
  -- Un-consented rows (and phone_sha256 hashes) are NEVER returned.
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sub.id,
        'guest_name', sub.guest_name,
        'raw_phone_e164', sub.raw_phone_e164,
        'corridor_stay_count', sub.corridor_stay_count,
        'opt_in_hotel_name', sub.opt_in_hotel_name,
        'opt_in_recorded_at', public._fmt_utc_iso(sub.opt_in_recorded_at),
        'last_seen_at', public._fmt_utc_iso(sub.last_seen_at)
      ) ORDER BY sub.last_seen_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_opted_in_rows
  FROM (
    SELECT
      pg.id,
      pg.guest_name,
      pg.raw_phone_e164,
      pg.corridor_stay_count,
      h.name AS opt_in_hotel_name,
      pg.opt_in_recorded_at,
      pg.last_seen_at
    FROM public.platform_guests pg
    LEFT JOIN public.hotels h ON h.id = pg.opt_in_hotel_id
    WHERE pg.sarai_marketing_opt_in = true
      AND pg.raw_phone_e164 IS NOT NULL
    ORDER BY pg.last_seen_at DESC
    LIMIT 50
  ) sub;

  RETURN jsonb_build_object(
    'total_unique_travelers', v_total_travelers,
    'dpdp_opt_in_count', v_opt_in_count,
    'unconsented_hashed_count', v_unconsented_count,
    'dpdp_opt_in_rate_pct', COALESCE(ROUND(v_opt_in_count * 100.0 / NULLIF(v_total_travelers, 0), 2), 0)::float8,
    'repeat_corridor_travelers', v_repeat_count,
    'return_codes_issued', v_rc_issued,
    'return_codes_redeemed', v_rc_redeemed,
    'return_code_redemption_rate_pct', COALESCE(ROUND(v_rc_redeemed * 100.0 / NULLIF(v_rc_issued, 0), 2), 0)::float8,
    'opted_in_travelers', v_opted_in_rows
  );
END;
$$;

-- Strictly revoke all Founder Admin RPCs from PUBLIC, anon, authenticated; grant ONLY service_role
REVOKE ALL ON FUNCTION public.founder_get_ad_studio_metrics() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_upsert_sponsor_campaign(UUID, TEXT, public.ad_placement, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_toggle_sponsor_campaign(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_delete_sponsor_campaign(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_get_hotel_habit_pulse() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_get_intercom_and_tripwire_proof() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.founder_get_dpdp_traveler_pool() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.founder_get_ad_studio_metrics() TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_upsert_sponsor_campaign(UUID, TEXT, public.ad_placement, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_toggle_sponsor_campaign(UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_delete_sponsor_campaign(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_get_hotel_habit_pulse() TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_get_intercom_and_tripwire_proof() TO service_role;
GRANT EXECUTE ON FUNCTION public.founder_get_dpdp_traveler_pool() TO service_role;
