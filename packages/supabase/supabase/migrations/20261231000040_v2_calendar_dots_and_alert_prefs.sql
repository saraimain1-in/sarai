-- Sarai Desk v2 Milestone 5:
-- 1. Synced Calendar Log date dots (🔴 open critical -> 🟡 review_later/open amber -> 🟢 clean/resolved)
-- 2. Include initial_severity in get_owner_forensic_day_detail & get_alert_resolution_detail
-- 3. Persist fullscreen_ring_enabled (default TRUE) in get/update_owner_alert_preferences

-- =========================================================================
-- 1. SYNCED CALENDAR DOT STATUS
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_forensic_calendar(
  p_hotel_id UUID,
  p_days INTEGER DEFAULT 30,
  p_month_start DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_days INTEGER;
  v_today DATE;
  v_month_start DATE;
  v_month_end DATE;
  v_range_start DATE;
  v_range_end DATE;
  v_days_json JSONB;
  v_alert_dates JSONB;
  v_alert_days_count INTEGER := 0;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_days := CASE WHEN p_days IN (30, 60, 90) THEN p_days ELSE 30 END;
  v_today := (now() AT TIME ZONE v_hotel.timezone)::date;
  v_month_start := COALESCE(
    pg_catalog.date_trunc('month', p_month_start)::date,
    pg_catalog.date_trunc('month', v_today)::date
  );
  v_month_end := (v_month_start + interval '1 month - 1 day')::date;

  v_range_start := LEAST(v_today - (v_days - 1), v_month_start);
  v_range_end := GREATEST(v_today, v_month_end);

  WITH date_spine AS (
    SELECT gs::date AS d
    FROM pg_catalog.generate_series(v_range_start, v_range_end, interval '1 day') AS gs
  ),
  alert_agg AS (
    SELECT
      (a.created_at AT TIME ZONE v_hotel.timezone)::date AS d,
      COUNT(*) FILTER (
        WHERE a.severity = 'crimson' AND a.status IN ('open', 'pending_grace')
      )::integer AS open_crimson_alerts,
      COUNT(*) FILTER (
        WHERE a.status = 'review_later'
           OR (a.severity = 'amber' AND a.status IN ('open', 'pending_grace'))
      )::integer AS review_or_amber_alerts,
      COUNT(*) FILTER (
        WHERE a.status IN ('acknowledged', 'resolved_auto', 'false_alarm_whitelisted')
      )::integer AS resolved_alerts
    FROM public.alerts a
    WHERE a.hotel_id = p_hotel_id
      AND (a.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_range_start AND v_range_end
    GROUP BY 1
  ),
  log_agg AS (
    SELECT
      (l.created_at AT TIME ZONE v_hotel.timezone)::date AS d,
      COUNT(*) FILTER (WHERE l.severity = 'crimson')::integer AS crimson_logs,
      COUNT(*) FILTER (
        WHERE l.severity = 'amber'
          OR l.event_type IN (
            'room_renamed', 'menu_price_changed', 'return_code_redeemed',
            'tariff_or_advance_reduced', 'offline_backfill_detected', 'phone_mismatch_occupied'
          )
      )::integer AS override_logs,
      COUNT(*) FILTER (WHERE l.severity = 'info')::integer AS info_logs
    FROM public.hotel_activity_logs l
    WHERE l.hotel_id = p_hotel_id
      AND (l.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_range_start AND v_range_end
    GROUP BY 1
  ),
  stay_agg AS (
    SELECT
      ds.d,
      COUNT(s.id)::integer AS stays_count
    FROM date_spine ds
    LEFT JOIN public.stays s
      ON s.hotel_id = p_hotel_id
     AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date <= ds.d
     AND (s.checked_out_at IS NULL OR (s.checked_out_at AT TIME ZONE v_hotel.timezone)::date >= ds.d)
    GROUP BY ds.d
  ),
  order_agg AS (
    SELECT
      (o.created_at AT TIME ZONE v_hotel.timezone)::date AS d,
      COUNT(*)::integer AS orders_count
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND (o.created_at AT TIME ZONE v_hotel.timezone)::date BETWEEN v_range_start AND v_range_end
    GROUP BY 1
  ),
  combined AS (
    SELECT
      ds.d,
      COALESCE(aa.open_crimson_alerts, 0) AS critical_count,
      COALESCE(aa.review_or_amber_alerts, 0) AS pending_review_count,
      COALESCE(aa.resolved_alerts, 0) AS resolved_alerts_count,
      CASE
        WHEN COALESCE(aa.open_crimson_alerts, 0) > 0
          OR COALESCE(aa.review_or_amber_alerts, 0) > 0
        THEN COALESCE(aa.review_or_amber_alerts, 0)
        WHEN COALESCE(aa.resolved_alerts, 0) > 0
        THEN 0
        ELSE COALESCE(la.override_logs, 0)
      END AS override_count,
      COALESCE(la.info_logs, 0) AS clean_activity_count,
      COALESCE(sa.stays_count, 0) AS occupied_stays_count,
      COALESCE(oa.orders_count, 0) AS orders_count
    FROM date_spine ds
    LEFT JOIN alert_agg aa ON aa.d = ds.d
    LEFT JOIN log_agg la ON la.d = ds.d
    LEFT JOIN stay_agg sa ON sa.d = ds.d
    LEFT JOIN order_agg oa ON oa.d = ds.d
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'date', c.d,
          'critical_count', c.critical_count,
          'override_count', c.override_count,
          'clean_activity_count', c.clean_activity_count,
          'occupied_stays_count', c.occupied_stays_count,
          'orders_count', c.orders_count,
          'day_status', CASE
            WHEN c.critical_count > 0 THEN 'critical'
            WHEN c.override_count > 0 THEN 'override'
            WHEN c.clean_activity_count > 0
              OR c.occupied_stays_count > 0
              OR c.orders_count > 0
              OR c.resolved_alerts_count > 0
            THEN 'clean'
            ELSE 'empty'
          END
        ) ORDER BY c.d ASC
      ),
      '[]'::jsonb
    ),
    COALESCE(
      jsonb_agg(c.d ORDER BY c.d DESC) FILTER (
        WHERE (c.critical_count > 0 OR c.override_count > 0)
          AND c.d BETWEEN v_month_start AND v_month_end
      ),
      '[]'::jsonb
    ),
    COUNT(*) FILTER (
      WHERE (c.critical_count > 0 OR c.override_count > 0)
        AND c.d BETWEEN v_month_start AND v_month_end
    )::integer
  INTO v_days_json, v_alert_dates, v_alert_days_count
  FROM combined c;

  RETURN jsonb_build_object(
    'window_days', v_days,
    'today_ist', v_today,
    'month_start', v_month_start,
    'month_end', v_month_end,
    'alert_days_count', v_alert_days_count,
    'alert_dates', v_alert_dates,
    'days', v_days_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_forensic_calendar(UUID, INTEGER, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_forensic_calendar(UUID, INTEGER, DATE) TO authenticated;

-- =========================================================================
-- 2. INCLUDE initial_severity IN DAY DETAIL & ALERT RESOLUTION DETAIL
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_forensic_day_detail(
  p_hotel_id UUID,
  p_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_total_rooms INTEGER := 0;
  v_occ_rooms INTEGER := 0;
  v_checkins INTEGER := 0;
  v_checkouts INTEGER := 0;
  v_orders INTEGER := 0;
  v_kit_orders INTEGER := 0;
  v_rm_orders INTEGER := 0;
  v_crit INTEGER := 0;
  v_over INTEGER := 0;
  v_alerts JSONB;
  v_timeline JSONB;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_hotel FROM public.hotels WHERE id = p_hotel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'HOTEL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT COUNT(*)::integer INTO v_total_rooms
  FROM public.rooms r WHERE r.hotel_id = p_hotel_id AND r.is_active = true;

  SELECT COUNT(DISTINCT s.room_id)::integer INTO v_occ_rooms
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id
    AND (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date <= p_date
    AND (s.checked_out_at IS NULL OR (s.checked_out_at AT TIME ZONE v_hotel.timezone)::date >= p_date);

  SELECT
    COUNT(*) FILTER (WHERE (s.checked_in_at AT TIME ZONE v_hotel.timezone)::date = p_date)::integer,
    COUNT(*) FILTER (WHERE s.checked_out_at IS NOT NULL AND (s.checked_out_at AT TIME ZONE v_hotel.timezone)::date = p_date)::integer
  INTO v_checkins, v_checkouts
  FROM public.stays s
  WHERE s.hotel_id = p_hotel_id;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE o.department = 'kitchen')::integer,
    COUNT(*) FILTER (WHERE o.department = 'room_service')::integer
  INTO v_orders, v_kit_orders, v_rm_orders
  FROM public.orders o
  WHERE o.hotel_id = p_hotel_id
    AND (o.created_at AT TIME ZONE v_hotel.timezone)::date = p_date;

  SELECT
    COUNT(*) FILTER (WHERE a.severity = 'crimson' AND a.status IN ('open', 'pending_grace'))::integer,
    COUNT(*) FILTER (WHERE a.status = 'review_later' OR (a.severity = 'amber' AND a.status IN ('open', 'pending_grace')))::integer
  INTO v_crit, v_over
  FROM public.alerts a
  WHERE a.hotel_id = p_hotel_id
    AND (a.created_at AT TIME ZONE v_hotel.timezone)::date = p_date;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'room_id', a.room_id,
        'room_label', r.label,
        'alert_type', a.alert_type,
        'severity', a.severity,
        'initial_severity', COALESCE(a.initial_severity, a.severity),
        'status', a.status,
        'summary', a.summary,
        'trigger_phone_e164', a.trigger_phone_e164,
        'owner_note', a.owner_note,
        'resolved_by_name', u.full_name,
        'resolved_at', public._fmt_utc_iso(a.resolved_at),
        'metadata', a.metadata,
        'created_at', public._fmt_utc_iso(a.created_at)
      ) ORDER BY a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_alerts
  FROM public.alerts a
  LEFT JOIN public.rooms r ON r.id = a.room_id
  LEFT JOIN public.users u ON u.id = a.resolved_by
  WHERE a.hotel_id = p_hotel_id
    AND (a.created_at AT TIME ZONE v_hotel.timezone)::date = p_date;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'event_type', l.event_type,
        'severity', l.severity,
        'summary', l.summary,
        'room_label', r.label,
        'actor_role', l.actor_role,
        'actor_name', u.full_name,
        'client_recorded_at', public._fmt_utc_iso(l.client_recorded_at),
        'server_received_at', public._fmt_utc_iso(l.server_received_at),
        'is_backfilled', l.is_backfilled,
        'gap_minutes', ROUND(
          (GREATEST(0, EXTRACT(EPOCH FROM (l.server_received_at - COALESCE(l.client_recorded_at, l.server_received_at)))) / 60.0)::numeric,
          1
        )::float8,
        'payload', l.payload,
        'owner_note', NULLIF(pg_catalog.btrim(COALESCE(l.payload->>'owner_note', '')), ''),
        'created_at', public._fmt_utc_iso(l.created_at)
      ) ORDER BY l.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_timeline
  FROM public.hotel_activity_logs l
  LEFT JOIN public.rooms r ON r.id = l.room_id
  LEFT JOIN public.users u ON u.id = l.actor_user_id
  WHERE l.hotel_id = p_hotel_id
    AND (l.created_at AT TIME ZONE v_hotel.timezone)::date = p_date;

  RETURN jsonb_build_object(
    'date', p_date,
    'context', jsonb_build_object(
      'total_rooms', v_total_rooms,
      'occupied_rooms_count', v_occ_rooms,
      'checkins_count', v_checkins,
      'checkouts_count', v_checkouts,
      'orders_count', v_orders,
      'kitchen_orders_count', v_kit_orders,
      'room_service_orders_count', v_rm_orders,
      'critical_count', v_crit,
      'override_count', v_over
    ),
    'alerts_on_day', v_alerts,
    'timeline', v_timeline
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_forensic_day_detail(UUID, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_forensic_day_detail(UUID, DATE) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_alert_resolution_detail(
  p_hotel_id UUID,
  p_alert_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert public.alerts%ROWTYPE;
  v_room_label TEXT;
  v_reception_phone TEXT;
  v_resolved_by_name TEXT;
  v_stay_json JSONB := NULL;
  v_order_json JSONB := NULL;
  v_whitelisted BOOLEAN := false;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_alert
  FROM public.alerts a
  WHERE a.id = p_alert_id
    AND a.hotel_id = p_hotel_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALERT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT h.reception_phone INTO v_reception_phone
  FROM public.hotels h
  WHERE h.id = p_hotel_id;

  IF v_alert.room_id IS NOT NULL THEN
    SELECT r.label INTO v_room_label
    FROM public.rooms r
    WHERE r.id = v_alert.room_id;
  END IF;

  IF v_alert.resolved_by IS NOT NULL THEN
    SELECT u.full_name INTO v_resolved_by_name
    FROM public.users u
    WHERE u.id = v_alert.resolved_by;
  END IF;

  IF v_alert.stay_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', s.id,
      'guest_name', s.guest_name,
      'guest_phone_e164', s.guest_phone_e164,
      'nightly_tariff', s.nightly_tariff::float8,
      'advance_paid', s.advance_paid::float8,
      'status', s.status,
      'checked_in_at', public._fmt_utc_iso(s.checked_in_at),
      'planned_checkout_date', s.planned_checkout_date,
      'checked_out_at', public._fmt_utc_iso(s.checked_out_at)
    )
    INTO v_stay_json
    FROM public.stays s
    WHERE s.id = v_alert.stay_id
      AND s.hotel_id = p_hotel_id;
  END IF;

  IF v_alert.order_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id', o.id,
      'department', o.department,
      'delivery_mode', o.delivery_mode,
      'request_kind', o.request_kind,
      'status', o.status,
      'total_amount', o.total_amount::float8,
      'items', o.items,
      'note', o.note,
      'created_at', public._fmt_utc_iso(o.created_at)
    )
    INTO v_order_json
    FROM public.orders o
    WHERE o.id = v_alert.order_id
      AND o.hotel_id = p_hotel_id;
  END IF;

  IF v_alert.trigger_phone_e164 IS NOT NULL THEN
    v_whitelisted := public._is_phone_whitelisted(p_hotel_id, v_alert.trigger_phone_e164);
  END IF;

  RETURN jsonb_build_object(
    'id', v_alert.id,
    'hotel_id', v_alert.hotel_id,
    'room_id', v_alert.room_id,
    'room_label', v_room_label,
    'alert_type', v_alert.alert_type,
    'severity', v_alert.severity,
    'initial_severity', COALESCE(v_alert.initial_severity, v_alert.severity),
    'status', v_alert.status,
    'summary', v_alert.summary,
    'trigger_phone_e164', v_alert.trigger_phone_e164,
    'is_phone_whitelisted', v_whitelisted,
    'action_count', v_alert.action_count,
    'grace_expires_at', public._fmt_utc_iso(v_alert.grace_expires_at),
    'owner_note', v_alert.owner_note,
    'metadata', v_alert.metadata,
    'reception_phone', v_reception_phone,
    'resolved_by_name', v_resolved_by_name,
    'resolved_at', public._fmt_utc_iso(v_alert.resolved_at),
    'created_at', public._fmt_utc_iso(v_alert.created_at),
    'linked_stay', v_stay_json,
    'linked_order', v_order_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_alert_resolution_detail(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_alert_resolution_detail(UUID, UUID) TO authenticated;

-- =========================================================================
-- 3. OWNER ALERT PREFERENCES WITH fullscreen_ring_enabled (DEFAULT TRUE)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_alert_preferences(p_hotel_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mem RECORD;
  v_deliveries JSONB;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT hm.*, h.name AS hotel_name
  INTO v_mem
  FROM public.hotel_memberships hm
  JOIN public.hotels h ON h.id = hm.hotel_id
  WHERE hm.hotel_id = p_hotel_id
    AND hm.user_id = auth.uid()
    AND hm.role = 'owner'
    AND hm.status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', nox.id,
        'channel', nox.channel,
        'status', nox.status,
        'retry_count', nox.retry_count,
        'last_error', nox.last_error,
        'created_at', public._fmt_utc_iso(nox.created_at),
        'sent_at', public._fmt_utc_iso(nox.sent_at)
      ) ORDER BY nox.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_deliveries
  FROM (
    SELECT *
    FROM public.notification_outbox
    WHERE hotel_id = p_hotel_id
      AND recipient_user_id = auth.uid()
    ORDER BY created_at DESC
    LIMIT 10
  ) nox;

  RETURN jsonb_build_object(
    'membership_id', v_mem.id,
    'hotel_id', v_mem.hotel_id,
    'hotel_name', v_mem.hotel_name,
    'telegram_chat_id', v_mem.telegram_chat_id,
    'alert_prefs', jsonb_build_object(
      'fcm', COALESCE((v_mem.alert_prefs->>'fcm')::boolean, true),
      'telegram', COALESCE((v_mem.alert_prefs->>'telegram')::boolean, true),
      'crimson_alarm', COALESCE((v_mem.alert_prefs->>'crimson_alarm')::boolean, true),
      'fullscreen_ring_enabled', COALESCE((v_mem.alert_prefs->>'fullscreen_ring_enabled')::boolean, true),
      'muted', COALESCE((v_mem.alert_prefs->>'muted')::boolean, false),
      'alert_scope', COALESCE(NULLIF(v_mem.alert_prefs->>'alert_scope', ''), 'owner_only')
    ),
    'fcm_token_registered', (v_mem.fcm_token IS NOT NULL AND pg_catalog.btrim(v_mem.fcm_token) <> ''),
    'recent_deliveries', v_deliveries
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_owner_alert_preferences(
  p_hotel_id UUID,
  p_telegram_chat_id TEXT DEFAULT NULL,
  p_alert_prefs JSONB DEFAULT NULL,
  p_fcm_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mem public.hotel_memberships%ROWTYPE;
  v_merged_prefs JSONB;
  v_scope TEXT;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  SELECT * INTO v_mem
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = p_hotel_id
    AND hm.user_id = auth.uid()
    AND hm.role = 'owner'
    AND hm.status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_scope := COALESCE(NULLIF(p_alert_prefs->>'alert_scope', ''), NULLIF(v_mem.alert_prefs->>'alert_scope', ''), 'owner_only');
  IF v_scope NOT IN ('owner_only', 'all_alerts') THEN
    RAISE EXCEPTION 'INVALID_ALERT_SCOPE' USING ERRCODE = '22023';
  END IF;

  v_merged_prefs := jsonb_build_object(
    'fcm', COALESCE((p_alert_prefs->>'fcm')::boolean, (v_mem.alert_prefs->>'fcm')::boolean, true),
    'telegram', COALESCE((p_alert_prefs->>'telegram')::boolean, (v_mem.alert_prefs->>'telegram')::boolean, true),
    'crimson_alarm', COALESCE((p_alert_prefs->>'crimson_alarm')::boolean, (v_mem.alert_prefs->>'crimson_alarm')::boolean, true),
    'fullscreen_ring_enabled', COALESCE((p_alert_prefs->>'fullscreen_ring_enabled')::boolean, (v_mem.alert_prefs->>'fullscreen_ring_enabled')::boolean, true),
    'muted', COALESCE((p_alert_prefs->>'muted')::boolean, (v_mem.alert_prefs->>'muted')::boolean, false),
    'alert_scope', v_scope
  );

  UPDATE public.hotel_memberships
  SET telegram_chat_id = CASE
        WHEN p_telegram_chat_id IS NOT NULL THEN NULLIF(pg_catalog.btrim(p_telegram_chat_id), '')
        ELSE telegram_chat_id
      END,
      alert_prefs = v_merged_prefs,
      fcm_token = CASE
        WHEN p_fcm_token IS NOT NULL THEN NULLIF(pg_catalog.btrim(p_fcm_token), '')
        ELSE fcm_token
      END
  WHERE id = v_mem.id;

  RETURN public.get_owner_alert_preferences(p_hotel_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_alert_preferences(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_owner_alert_preferences(UUID, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_alert_preferences(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_owner_alert_preferences(UUID, TEXT, JSONB, TEXT) TO authenticated;
