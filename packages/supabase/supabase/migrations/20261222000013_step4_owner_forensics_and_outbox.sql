-- 0013: Step 4 Owner App (Part B)
-- Private alerts.owner_note, notification_outbox drain state machine,
-- interactive Owner alert resolution, whitelist management,
-- 30/60/90-day forensic calendar + day detail, and per-owner alert preferences.

-- =========================================================================
-- 1. SCHEMA ADDITIONS
-- =========================================================================

ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS owner_note TEXT;

ALTER TABLE public.notification_outbox
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;

ALTER TABLE public.notification_outbox
  DROP CONSTRAINT IF EXISTS notification_outbox_status_check;

ALTER TABLE public.notification_outbox
  ADD CONSTRAINT notification_outbox_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'failed'));

CREATE INDEX IF NOT EXISTS idx_notification_outbox_claimable
  ON public.notification_outbox (status, next_retry_at, created_at)
  WHERE status = 'pending';

-- =========================================================================
-- 2. ALERT RESOLUTION DETAIL & INTERACTIVE RESOLUTION (Owner-only)
-- =========================================================================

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

CREATE OR REPLACE FUNCTION public.resolve_owner_alert(
  p_hotel_id UUID,
  p_alert_id UUID,
  p_action TEXT,
  p_owner_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alert public.alerts%ROWTYPE;
  v_note TEXT;
  v_new_status public.alert_status;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_action NOT IN ('acknowledge', 'whitelist_phone') THEN
    RAISE EXCEPTION 'INVALID_ALERT_ACTION' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_alert
  FROM public.alerts a
  WHERE a.id = p_alert_id
    AND a.hotel_id = p_hotel_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALERT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_note := NULLIF(pg_catalog.btrim(COALESCE(p_owner_note, '')), '');

  IF p_action = 'acknowledge' THEN
    v_new_status := 'acknowledged';

    UPDATE public.alerts
    SET status = v_new_status,
        owner_note = COALESCE(v_note, owner_note),
        resolved_by = auth.uid(),
        resolved_at = now(),
        updated_at = now()
    WHERE id = v_alert.id;

    IF v_alert.room_id IS NOT NULL THEN
      UPDATE public.desk_nudges
      SET is_resolved = true, resolved_at = now()
      WHERE hotel_id = p_hotel_id
        AND room_id = v_alert.room_id
        AND nudge_type = 'vacant_qr_checkin'
        AND is_resolved = false;
    END IF;

    -- Strictly append-only audit log entry
    INSERT INTO public.hotel_activity_logs (
      hotel_id, room_id, stay_id, actor_user_id, actor_role,
      event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id,
      v_alert.room_id,
      v_alert.stay_id,
      auth.uid(),
      'owner',
      'alert_acknowledged',
      'info',
      'Owner acknowledged ' || v_alert.alert_type::text,
      jsonb_build_object(
        'alert_id', v_alert.id,
        'alert_type', v_alert.alert_type,
        'owner_note', v_note
      )
    );

    RETURN jsonb_build_object(
      'alert_id', v_alert.id,
      'status', v_new_status,
      'owner_note', v_note,
      'whitelisted_phone', NULL
    );
  END IF;

  -- p_action = 'whitelist_phone'
  IF v_alert.trigger_phone_e164 IS NULL THEN
    RAISE EXCEPTION 'NO_TRIGGER_PHONE' USING ERRCODE = '22023';
  END IF;

  v_new_status := 'false_alarm_whitelisted';

  UPDATE public.alerts
  SET status = v_new_status,
      owner_note = COALESCE(v_note, owner_note),
      resolved_by = auth.uid(),
      resolved_at = now(),
      updated_at = now()
  WHERE id = v_alert.id
     OR (
       hotel_id = p_hotel_id
       AND v_alert.room_id IS NOT NULL
       AND room_id = v_alert.room_id
       AND trigger_phone_e164 = v_alert.trigger_phone_e164
       AND status IN ('pending_grace', 'open')
     );

  INSERT INTO public.whitelisted_phones (hotel_id, phone_e164, reason, added_by)
  VALUES (
    p_hotel_id,
    v_alert.trigger_phone_e164,
    COALESCE(v_note, 'False alarm whitelisted from alert ' || v_alert.id),
    auth.uid()
  )
  ON CONFLICT (hotel_id, phone_e164) DO UPDATE SET
    reason = COALESCE(EXCLUDED.reason, public.whitelisted_phones.reason);

  IF v_alert.room_id IS NOT NULL THEN
    UPDATE public.desk_nudges
    SET is_resolved = true, resolved_at = now()
    WHERE hotel_id = p_hotel_id
      AND room_id = v_alert.room_id
      AND nudge_type = 'vacant_qr_checkin'
      AND is_resolved = false;
  END IF;

  -- Strictly append-only audit log entry
  INSERT INTO public.hotel_activity_logs (
    hotel_id, room_id, stay_id, actor_user_id, actor_role,
    event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id,
    v_alert.room_id,
    v_alert.stay_id,
    auth.uid(),
    'owner',
    'alert_whitelisted',
    'info',
    'Marked false alarm and whitelisted ' || v_alert.trigger_phone_e164,
    jsonb_build_object(
      'alert_id', v_alert.id,
      'phone_e164', v_alert.trigger_phone_e164,
      'owner_note', v_note
    )
  );

  RETURN jsonb_build_object(
    'alert_id', v_alert.id,
    'status', v_new_status,
    'owner_note', v_note,
    'whitelisted_phone', v_alert.trigger_phone_e164
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_owner_alert(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_owner_alert(UUID, UUID, TEXT, TEXT) TO authenticated;

-- =========================================================================
-- 3. WHITELISTED PHONES MANAGEMENT (Owner-only)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.manage_whitelisted_phone(
  p_hotel_id UUID,
  p_action TEXT,
  p_phone_e164 TEXT DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_whitelist_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted public.whitelisted_phones%ROWTYPE;
  v_clean_reason TEXT;
  v_manual JSONB;
  v_staff_auto JSONB;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_action NOT IN ('list', 'add', 'remove') THEN
    RAISE EXCEPTION 'INVALID_WHITELIST_ACTION' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'add' THEN
    IF p_phone_e164 IS NULL OR p_phone_e164 !~ '^\+91[6-9]\d{9}$' THEN
      RAISE EXCEPTION 'INVALID_INDIAN_PHONE' USING ERRCODE = '22023';
    END IF;
    v_clean_reason := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), 'Added by Owner');

    INSERT INTO public.whitelisted_phones (hotel_id, phone_e164, reason, added_by)
    VALUES (p_hotel_id, p_phone_e164, v_clean_reason, auth.uid())
    ON CONFLICT (hotel_id, phone_e164) DO UPDATE SET
      reason = EXCLUDED.reason,
      added_by = auth.uid();

    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), 'owner', 'phone_whitelisted', 'info',
      'Whitelisted ' || p_phone_e164 || ' (' || v_clean_reason || ')',
      jsonb_build_object('phone_e164', p_phone_e164, 'reason', v_clean_reason)
    );
  ELSIF p_action = 'remove' THEN
    IF p_whitelist_id IS NOT NULL THEN
      DELETE FROM public.whitelisted_phones
      WHERE id = p_whitelist_id AND hotel_id = p_hotel_id
      RETURNING * INTO v_deleted;
    ELSIF p_phone_e164 IS NOT NULL THEN
      DELETE FROM public.whitelisted_phones
      WHERE phone_e164 = p_phone_e164 AND hotel_id = p_hotel_id
      RETURNING * INTO v_deleted;
    ELSE
      RAISE EXCEPTION 'WHITELIST_TARGET_REQUIRED' USING ERRCODE = '22023';
    END IF;

    IF v_deleted.id IS NULL THEN
      RAISE EXCEPTION 'WHITELIST_ENTRY_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.hotel_activity_logs (
      hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
    ) VALUES (
      p_hotel_id, auth.uid(), 'owner', 'phone_whitelist_removed', 'info',
      'Removed ' || v_deleted.phone_e164 || ' from whitelist',
      jsonb_build_object('phone_e164', v_deleted.phone_e164, 'reason', v_deleted.reason)
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', wp.id,
        'phone_e164', wp.phone_e164,
        'reason', wp.reason,
        'created_at', public._fmt_utc_iso(wp.created_at)
      ) ORDER BY wp.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_manual
  FROM public.whitelisted_phones wp
  WHERE wp.hotel_id = p_hotel_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membership_id', hm.id,
        'display_name', COALESCE(NULLIF(hm.display_name, ''), u.full_name, hm.role::text),
        'role', hm.role,
        'phone_e164', COALESCE(hm.staff_phone_e164, u.phone_e164)
      ) ORDER BY hm.role, hm.created_at
    ),
    '[]'::jsonb
  )
  INTO v_staff_auto
  FROM public.hotel_memberships hm
  LEFT JOIN public.users u ON u.id = hm.user_id
  WHERE hm.hotel_id = p_hotel_id
    AND hm.status = 'active'
    AND COALESCE(hm.staff_phone_e164, u.phone_e164) IS NOT NULL;

  RETURN jsonb_build_object(
    'manual', v_manual,
    'staff_auto', v_staff_auto
  );
END;
$$;

REVOKE ALL ON FUNCTION public.manage_whitelisted_phone(UUID, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_whitelisted_phone(UUID, TEXT, TEXT, TEXT, UUID) TO authenticated;

-- =========================================================================
-- 4. 30 / 60 / 90-DAY FORENSIC CALENDAR & DAY DETAIL (Owner-only)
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
      COUNT(*) FILTER (WHERE a.severity = 'crimson')::integer AS crimson_alerts,
      COUNT(*) FILTER (WHERE a.severity = 'amber')::integer AS amber_alerts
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
      GREATEST(COALESCE(aa.crimson_alerts, 0), COALESCE(la.crimson_logs, 0)) AS critical_count,
      GREATEST(COALESCE(aa.amber_alerts, 0), COALESCE(la.override_logs, 0)) AS override_count,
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
            WHEN c.clean_activity_count > 0 OR c.occupied_stays_count > 0 OR c.orders_count > 0 THEN 'clean'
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
    COUNT(*) FILTER (WHERE a.severity = 'crimson')::integer,
    COUNT(*) FILTER (WHERE a.severity = 'amber')::integer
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

-- =========================================================================
-- 5. PER-OWNER ALERT & TELEGRAM PREFERENCES (scoped to auth.uid())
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

  SELECT hm.id, hm.hotel_id, h.name AS hotel_name, hm.telegram_chat_id, hm.alert_prefs, hm.fcm_token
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
      'crimson_alarm', COALESCE((v_mem.alert_prefs->>'crimson_alarm')::boolean, true)
    ),
    'fcm_token_registered', (v_mem.fcm_token IS NOT NULL AND pg_catalog.btrim(v_mem.fcm_token) <> ''),
    'recent_deliveries', v_deliveries
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_alert_preferences(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_alert_preferences(UUID) TO authenticated;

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

  v_merged_prefs := jsonb_build_object(
    'fcm', COALESCE((p_alert_prefs->>'fcm')::boolean, (v_mem.alert_prefs->>'fcm')::boolean, true),
    'telegram', COALESCE((p_alert_prefs->>'telegram')::boolean, (v_mem.alert_prefs->>'telegram')::boolean, true),
    'crimson_alarm', COALESCE((p_alert_prefs->>'crimson_alarm')::boolean, (v_mem.alert_prefs->>'crimson_alarm')::boolean, true)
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

REVOKE ALL ON FUNCTION public.update_owner_alert_preferences(UUID, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_owner_alert_preferences(UUID, TEXT, JSONB, TEXT) TO authenticated;

-- =========================================================================
-- 6. SERVICE-ROLE-ONLY OUTBOX DRAIN RPCs
-- =========================================================================

CREATE OR REPLACE FUNCTION public.claim_notification_outbox_batch(p_limit INTEGER DEFAULT 25)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clamped INTEGER := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_batch JSONB;
BEGIN
  WITH to_claim AS (
    SELECT nox.id
    FROM public.notification_outbox nox
    WHERE nox.status = 'pending'
      AND (nox.next_retry_at IS NULL OR nox.next_retry_at <= now())
    ORDER BY nox.created_at ASC
    LIMIT v_clamped
    FOR UPDATE SKIP LOCKED
  ),
  claimed AS (
    UPDATE public.notification_outbox n
    SET status = 'processing',
        claimed_at = now()
    FROM to_claim tc
    WHERE n.id = tc.id
    RETURNING n.*
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'hotel_id', c.hotel_id,
        'hotel_name', h.name,
        'alert_id', c.alert_id,
        'order_id', c.order_id,
        'channel', c.channel,
        'recipient_user_id', c.recipient_user_id,
        'recipient_telegram_chat_id', hm.telegram_chat_id,
        'recipient_fcm_token', hm.fcm_token,
        'payload', c.payload,
        'retry_count', c.retry_count
      ) ORDER BY c.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_batch
  FROM claimed c
  JOIN public.hotels h ON h.id = c.hotel_id
  LEFT JOIN public.hotel_memberships hm
    ON hm.hotel_id = c.hotel_id
   AND hm.user_id = c.recipient_user_id
   AND hm.role = 'owner'
   AND hm.status = 'active';

  RETURN v_batch;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_notification_outbox_result(
  p_outbox_id UUID,
  p_status TEXT,
  p_error TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.notification_outbox%ROWTYPE;
  v_next_retry_count INTEGER;
  v_final_status TEXT;
BEGIN
  IF p_status NOT IN ('sent', 'retry', 'failed', 'release') THEN
    RAISE EXCEPTION 'INVALID_OUTBOX_STATUS' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_row
  FROM public.notification_outbox
  WHERE id = p_outbox_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OUTBOX_ROW_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF p_status = 'sent' THEN
    UPDATE public.notification_outbox
    SET status = 'sent',
        sent_at = now(),
        last_error = NULL,
        next_retry_at = NULL
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSIF p_status = 'release' THEN
    -- Refinement 1: release back to pending WITHOUT incrementing retry_count
    UPDATE public.notification_outbox
    SET status = 'pending',
        claimed_at = NULL,
        last_error = p_error,
        next_retry_at = NULL
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSIF p_status = 'failed' THEN
    UPDATE public.notification_outbox
    SET status = 'failed',
        claimed_at = NULL,
        last_error = p_error,
        next_retry_at = NULL
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    v_next_retry_count := v_row.retry_count + 1;
    v_final_status := CASE WHEN v_next_retry_count >= 5 THEN 'failed' ELSE 'pending' END;

    UPDATE public.notification_outbox
    SET status = v_final_status,
        retry_count = v_next_retry_count,
        claimed_at = NULL,
        last_error = p_error,
        next_retry_at = CASE
          WHEN v_final_status = 'failed' THEN NULL
          ELSE now() + make_interval(mins => pg_catalog.power(2, v_row.retry_count)::integer)
        END
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'retry_count', v_row.retry_count,
    'next_retry_at', public._fmt_utc_iso(v_row.next_retry_at),
    'sent_at', public._fmt_utc_iso(v_row.sent_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_notification_outbox_batch(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_notification_outbox_result(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox_batch(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_notification_outbox_result(UUID, TEXT, TEXT) TO service_role;

-- =========================================================================
-- 7. ENRICH get_role_home_payload (owner branch ONLY; desk/kitchen untouched)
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
    'headline', sc.headline,
    'body', sc.body,
    'cta_label', sc.cta_label,
    'cta_url', sc.cta_url
  )
  INTO v_sponsor
  FROM public.sponsor_campaigns sc
  WHERE sc.is_active = true
    AND sc.placement = 'below_rooms'
    AND (sc.corridor_zone = v_hotel.corridor_zone OR sc.corridor_zone = 'all')
    AND sc.starts_at <= now()
    AND (sc.ends_at IS NULL OR sc.ends_at >= now())
  ORDER BY sc.created_at DESC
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
