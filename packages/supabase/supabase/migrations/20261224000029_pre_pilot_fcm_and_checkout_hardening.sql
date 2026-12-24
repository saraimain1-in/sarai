-- 0029: Checkpoint 6L — Pre-Pilot Hardening
-- 1. Close downward planned_checkout_date loophole in amend_stay_financials
-- 2. Universal device FCM token registration RPCs (Owner, Front Desk, Kitchen)
-- 3. Multi-role FCM token fan-out in claim_notification_outbox_batch
-- 4. Enqueue fcm_desk notification on guest self check-in request insert
-- 5. Instant pg_net trigger for dispatch-notifications + 1-min retry sweep + 180-day guest-kyc purge cron

-- =========================================================================
-- 1. CLOSE DOWNWARD planned_checkout_date AMENDMENT LOOPHOLE
-- =========================================================================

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
  v_checkout_shortened BOOLEAN := false;
  v_alert_id UUID;
  v_summary TEXT;
  v_alert_summary TEXT;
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

  -- Downward changes to tariff, advance, OR planned checkout date fire a crimson alert.
  -- Extending planned_checkout_date does NOT alert.
  v_checkout_shortened := (v_checkout_date_after < v_old_checkout_date);
  v_reduced := (v_tariff_after < v_old_tariff)
    OR (v_advance_after < v_old_advance)
    OR v_checkout_shortened;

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
      'checkout_shortened', v_checkout_shortened,
      'reason', pg_catalog.btrim(p_reason)
    )
  );

  IF v_reduced THEN
    v_alert_summary := CASE
      WHEN v_checkout_shortened AND (v_tariff_after < v_old_tariff OR v_advance_after < v_old_advance) THEN
        'Room ' || v_room.label || ' tariff/advance lowered and checkout shortened (' || v_old_checkout_date || ' -> ' || v_checkout_date_after || '; reason: ' || pg_catalog.btrim(p_reason) || ')'
      WHEN v_checkout_shortened THEN
        'Room ' || v_room.label || ' checkout shortened (' || v_old_checkout_date || ' -> ' || v_checkout_date_after || '; reason: ' || pg_catalog.btrim(p_reason) || ')'
      ELSE
        'Room ' || v_room.label || ' tariff/advance lowered (reason: ' || pg_catalog.btrim(p_reason) || ')'
    END;

    INSERT INTO public.alerts (
      hotel_id, room_id, stay_id, alert_type, severity, status,
      summary, metadata
    ) VALUES (
      p_hotel_id, v_room.id, v_stay.id,
      'tariff_or_advance_reduced', 'crimson', 'open',
      v_alert_summary,
      jsonb_build_object(
        'old_tariff', v_old_tariff::float8,
        'new_tariff', v_tariff_after::float8,
        'old_advance', v_old_advance::float8,
        'new_advance', v_advance_after::float8,
        'old_planned_checkout_date', v_old_checkout_date,
        'new_planned_checkout_date', v_checkout_date_after,
        'checkout_shortened', v_checkout_shortened,
        'reason', pg_catalog.btrim(p_reason)
      )
    )
    RETURNING id INTO v_alert_id;

    PERFORM public._enqueue_owner_alert_fanout(
      p_hotel_id,
      v_alert_id,
      jsonb_build_object(
        'alert_type', 'tariff_or_advance_reduced',
        'severity', 'crimson',
        'room_label', v_room.label,
        'checkout_shortened', v_checkout_shortened,
        'summary', v_alert_summary
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'stay_id', v_stay.id,
    'nightly_tariff', v_tariff_after::float8,
    'advance_paid', v_advance_after::float8,
    'planned_checkout_date', v_checkout_date_after,
    'checkout_datetime', public._fmt_utc_iso(CASE WHEN p_new_planned_checkout_date IS NOT NULL THEN v_new_checkout_dt ELSE v_stay.checkout_datetime END),
    'checkout_shortened', v_checkout_shortened,
    'reduced', v_reduced
  );
END;
$$;

REVOKE ALL ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.amend_stay_financials(UUID, UUID, NUMERIC, NUMERIC, public.payment_mode, TEXT, DATE) TO authenticated;

-- =========================================================================
-- 2. UNIVERSAL DEVICE FCM TOKEN REGISTRATION RPCs
-- =========================================================================

CREATE OR REPLACE FUNCTION public.register_device_fcm_token(p_fcm_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token TEXT := pg_catalog.btrim(COALESCE(p_fcm_token, ''));
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(v_token) < 10 OR pg_catalog.length(v_token) > 4096 THEN
    RAISE EXCEPTION 'INVALID_FCM_TOKEN' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hotel_memberships
  SET fcm_token = v_token
  WHERE user_id = auth.uid()
    AND status = 'active';

  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'registered', true,
    'updated_memberships', v_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.unregister_device_fcm_token(p_fcm_token TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_token TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_fcm_token, '')), '');
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  UPDATE public.hotel_memberships
  SET fcm_token = NULL
  WHERE user_id = auth.uid()
    AND status = 'active'
    AND (v_token IS NULL OR fcm_token = v_token);

  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'cleared_memberships', v_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_device_fcm_token(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unregister_device_fcm_token(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_device_fcm_token(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unregister_device_fcm_token(TEXT) TO authenticated;

-- =========================================================================
-- 3. MULTI-ROLE OUTBOX TOKEN RESOLUTION (claim_notification_outbox_batch)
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
  ),
  resolved AS (
    SELECT
      c.id,
      c.hotel_id,
      h.name AS hotel_name,
      c.alert_id,
      c.order_id,
      c.channel,
      c.recipient_user_id,
      hm_owner.telegram_chat_id AS recipient_telegram_chat_id,
      CASE
        WHEN c.channel = 'fcm_owner' THEN
          COALESCE(
            (
              SELECT jsonb_agg(DISTINCT pg_catalog.btrim(m.fcm_token))
              FROM public.hotel_memberships m
              WHERE m.hotel_id = c.hotel_id
                AND m.user_id = c.recipient_user_id
                AND m.role = 'owner'
                AND m.status = 'active'
                AND NULLIF(pg_catalog.btrim(COALESCE(m.fcm_token, '')), '') IS NOT NULL
                AND COALESCE((m.alert_prefs->>'muted')::boolean, false) = false
                AND COALESCE((m.alert_prefs->>'fcm')::boolean, true) = true
            ),
            '[]'::jsonb
          )
        WHEN c.channel = 'fcm_desk' THEN
          COALESCE(
            (
              SELECT jsonb_agg(DISTINCT pg_catalog.btrim(m.fcm_token))
              FROM public.hotel_memberships m
              WHERE m.hotel_id = c.hotel_id
                AND m.status = 'active'
                AND NULLIF(pg_catalog.btrim(COALESCE(m.fcm_token, '')), '') IS NOT NULL
                AND COALESCE((m.alert_prefs->>'muted')::boolean, false) = false
                AND COALESCE((m.alert_prefs->>'fcm')::boolean, true) = true
                AND (
                  m.role = 'front_desk'
                  OR (m.role = 'owner' AND m.alert_prefs->>'alert_scope' = 'all_alerts')
                )
            ),
            '[]'::jsonb
          )
        WHEN c.channel = 'fcm_kitchen' THEN
          COALESCE(
            (
              SELECT jsonb_agg(DISTINCT pg_catalog.btrim(m.fcm_token))
              FROM public.hotel_memberships m
              WHERE m.hotel_id = c.hotel_id
                AND m.role = 'kitchen'
                AND m.status = 'active'
                AND NULLIF(pg_catalog.btrim(COALESCE(m.fcm_token, '')), '') IS NOT NULL
                AND COALESCE((m.alert_prefs->>'muted')::boolean, false) = false
                AND COALESCE((m.alert_prefs->>'fcm')::boolean, true) = true
            ),
            '[]'::jsonb
          )
        ELSE
          '[]'::jsonb
      END AS recipient_fcm_tokens,
      c.payload,
      c.retry_count,
      c.created_at
    FROM claimed c
    JOIN public.hotels h ON h.id = c.hotel_id
    LEFT JOIN public.hotel_memberships hm_owner
      ON hm_owner.hotel_id = c.hotel_id
     AND hm_owner.user_id = c.recipient_user_id
     AND hm_owner.role = 'owner'
     AND hm_owner.status = 'active'
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'hotel_id', r.hotel_id,
        'hotel_name', r.hotel_name,
        'alert_id', r.alert_id,
        'order_id', r.order_id,
        'channel', r.channel,
        'recipient_user_id', r.recipient_user_id,
        'recipient_telegram_chat_id', r.recipient_telegram_chat_id,
        'recipient_fcm_token', NULLIF(r.recipient_fcm_tokens->>0, ''),
        'recipient_fcm_tokens', r.recipient_fcm_tokens,
        'payload', r.payload,
        'retry_count', r.retry_count
      ) ORDER BY r.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_batch
  FROM resolved r;

  RETURN v_batch;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_notification_outbox_batch(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox_batch(INTEGER) TO service_role;

-- =========================================================================
-- 4. ENQUEUE fcm_desk ON GUEST SELF CHECK-IN REQUEST
-- =========================================================================

CREATE OR REPLACE FUNCTION public._enqueue_self_checkin_fcm_desk()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_room_label TEXT;
BEGIN
  SELECT r.label INTO v_room_label
  FROM public.rooms r
  WHERE r.id = NEW.room_id;

  INSERT INTO public.notification_outbox (hotel_id, channel, payload)
  VALUES (
    NEW.hotel_id,
    'fcm_desk',
    jsonb_build_object(
      'event_type', 'self_checkin_approval',
      'request_id', NEW.id,
      'room_label', COALESCE(v_room_label, ''),
      'guest_name', NEW.guest_name,
      'summary', 'Room ' || COALESCE(v_room_label, '') || ' self check-in awaiting approval (' || NEW.guest_name || ')'
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._enqueue_self_checkin_fcm_desk() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_self_checkin_fcm_desk ON public.self_checkin_requests;
CREATE TRIGGER trg_self_checkin_fcm_desk
  AFTER INSERT ON public.self_checkin_requests
  FOR EACH ROW
  EXECUTE FUNCTION public._enqueue_self_checkin_fcm_desk();

-- =========================================================================
-- 5. INSTANT pg_net OUTBOX TRIGGER + 1-MIN RETRY SWEEP + 180-DAY KYC PURGE
-- =========================================================================

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.app_runtime_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_runtime_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_runtime_config FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.app_runtime_config TO service_role;

CREATE OR REPLACE FUNCTION public._fire_dispatch_notifications_http()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
BEGIN
  SELECT NULLIF(pg_catalog.btrim(value), '') INTO v_url
  FROM public.app_runtime_config
  WHERE key = 'dispatch_notifications_url';

  SELECT NULLIF(pg_catalog.btrim(value), '') INTO v_secret
  FROM public.app_runtime_config
  WHERE key = 'dispatch_cron_secret';

  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := v_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-sarai-cron-secret', v_secret
      ),
      body := '{"mode":"drain","limit":25}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    -- Never abort guest/staff writes when outbound HTTP dispatch fails transiently.
    NULL;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public._fire_dispatch_notifications_http() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trg_dispatch_notification_outbox()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  PERFORM public._fire_dispatch_notifications_http();
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._trg_dispatch_notification_outbox() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notification_outbox_instant_dispatch ON public.notification_outbox;
CREATE TRIGGER trg_notification_outbox_instant_dispatch
  AFTER INSERT ON public.notification_outbox
  FOR EACH STATEMENT
  EXECUTE FUNCTION public._trg_dispatch_notification_outbox();

CREATE OR REPLACE FUNCTION public.trigger_pending_notification_outbox_sweep()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.notification_outbox
    WHERE status = 'pending'
      AND (next_retry_at IS NULL OR next_retry_at <= now())
  ) THEN
    PERFORM public._fire_dispatch_notifications_http();
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_pending_notification_outbox_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_pending_notification_outbox_sweep() TO service_role;

CREATE OR REPLACE FUNCTION public.purge_expired_guest_kyc_metadata(p_retention_days INTEGER DEFAULT 180)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days INTEGER := GREATEST(COALESCE(p_retention_days, 180), 1);
  v_stay_ids UUID[] := ARRAY[]::UUID[];
  v_paths TEXT[] := ARRAY[]::TEXT[];
  v_deleted_objects INTEGER := 0;
  v_purged_stays INTEGER := 0;
BEGIN
  SELECT
    COALESCE(array_agg(s.id), ARRAY[]::UUID[]),
    COALESCE(
      array_agg(p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
      ARRAY[]::TEXT[]
    )
  INTO v_stay_ids, v_paths
  FROM public.stays s
  CROSS JOIN LATERAL (
    VALUES (s.id_front_path), (s.id_back_path), (s.signature_path)
  ) AS p(obj_path)
  WHERE s.status = 'checked_out'
    AND COALESCE(s.checked_out_at, s.checkout_datetime, s.checked_in_at) < now() - make_interval(days => v_days)
    AND (
      s.id_front_path IS NOT NULL
      OR s.id_back_path IS NOT NULL
      OR s.signature_path IS NOT NULL
    );

  -- Also collect abandoned self_checkin_requests objects older than 7 days
  SELECT COALESCE(v_paths, ARRAY[]::TEXT[]) || COALESCE(
    array_agg(p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  INTO v_paths
  FROM public.self_checkin_requests scr
  CROSS JOIN LATERAL (
    VALUES (scr.id_front_path), (scr.id_back_path), (scr.signature_path)
  ) AS p(obj_path)
  WHERE scr.status IN ('pending', 'rejected')
    AND scr.created_at < now() - interval '7 days';

  IF array_length(v_paths, 1) > 0 THEN
    DELETE FROM storage.objects
    WHERE bucket_id = 'guest-kyc'
      AND name = ANY(v_paths);
    GET DIAGNOSTICS v_deleted_objects = ROW_COUNT;
  END IF;

  IF array_length(v_stay_ids, 1) > 0 THEN
    UPDATE public.stays
    SET id_front_path = NULL,
        id_back_path = NULL,
        signature_path = NULL
    WHERE id = ANY(v_stay_ids);
    GET DIAGNOSTICS v_purged_stays = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'retention_days', v_days,
    'purged_stays', v_purged_stays,
    'deleted_storage_objects', v_deleted_objects
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sarai-outbox-retry-sweep') THEN
    PERFORM cron.unschedule('sarai-outbox-retry-sweep');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sarai-guest-kyc-retention-purge') THEN
    PERFORM cron.unschedule('sarai-guest-kyc-retention-purge');
  END IF;
END;
$$;

SELECT cron.schedule(
  'sarai-outbox-retry-sweep',
  '* * * * *',
  $$SELECT public.trigger_pending_notification_outbox_sweep();$$
);

SELECT cron.schedule(
  'sarai-guest-kyc-retention-purge',
  '0 22 * * *',
  $$SELECT public.purge_expired_guest_kyc_metadata(180);$$
);
