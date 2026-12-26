-- Step 7D: Web Push Guest outbox claiming & dead-subscription cleanup.
-- Extends claim_notification_outbox_batch to resolve active guest_push_subscriptions
-- and the room's short_code for channel = 'web_push_guest', preserving all existing
-- FCM / Telegram behavior. Adds service_role-only deactivate_guest_push_subscriptions.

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
      CASE
        WHEN c.channel = 'web_push_guest' THEN
          COALESCE(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'id', gps.id,
                  'endpoint', gps.endpoint,
                  'p256dh', gps.p256dh,
                  'auth_secret', gps.auth_secret
                )
                ORDER BY gps.updated_at DESC
              )
              FROM public.guest_push_subscriptions gps
              WHERE gps.hotel_id = c.hotel_id
                AND gps.room_id = NULLIF(c.payload->>'room_id', '')::uuid
                AND gps.qr_session_version = COALESCE(
                  NULLIF(c.payload->>'qr_session_version', '')::integer,
                  gps.qr_session_version
                )
                AND gps.is_active = true
            ),
            '[]'::jsonb
          )
        ELSE
          '[]'::jsonb
      END AS recipient_web_push_subscriptions,
      CASE
        WHEN c.channel = 'web_push_guest' THEN
          (
            SELECT qs.short_code
            FROM public.qr_shortlinks qs
            WHERE qs.room_id = NULLIF(c.payload->>'room_id', '')::uuid
            LIMIT 1
          )
        ELSE
          NULL
      END AS guest_short_code,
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
        'recipient_web_push_subscriptions', r.recipient_web_push_subscriptions,
        'guest_short_code', r.guest_short_code,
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

CREATE OR REPLACE FUNCTION public.deactivate_guest_push_subscriptions(p_subscription_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  UPDATE public.guest_push_subscriptions
  SET is_active = false,
      updated_at = now()
  WHERE id = ANY(COALESCE(p_subscription_ids, ARRAY[]::uuid[]))
    AND is_active = true;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.deactivate_guest_push_subscriptions(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_guest_push_subscriptions(UUID[]) TO service_role;
