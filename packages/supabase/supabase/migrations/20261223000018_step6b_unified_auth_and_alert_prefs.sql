-- 0018: Step 6B — Unified FB-Page-Style Auth Hub, Skippable Email, Join Hotel With Code & Per-Member Alert Controls

-- =========================================================================
-- 1. UNIFIED ONBOARDING (OPTIONAL / SKIPPABLE RECOVERY EMAIL)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.complete_profile_onboarding(
  p_full_name TEXT DEFAULT NULL,
  p_recovery_email TEXT DEFAULT NULL,
  p_phone_e164 TEXT DEFAULT NULL,
  p_skip_recovery BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := pg_catalog.btrim(COALESCE(p_full_name, ''));
  v_clean_email TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_recovery_email, ''))), '');
  v_phone TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_phone_e164, '')), '');
  v_code TEXT := NULL;
  v_now TIMESTAMPTZ := now();
  v_user public.users%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF v_phone IS NOT NULL AND v_phone ~ '^\d{12}$' THEN
    v_phone := '+' || v_phone;
  ELSIF v_phone IS NOT NULL AND v_phone ~ '^[6-9]\d{9}$' THEN
    v_phone := '+91' || v_phone;
  END IF;

  IF NOT COALESCE(p_skip_recovery, false) AND v_clean_email IS NOT NULL THEN
    IF pg_catalog.length(v_clean_name) < 2 THEN
      RAISE EXCEPTION 'FULL_NAME_REQUIRED' USING ERRCODE = '22023';
    END IF;
    IF v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      RAISE EXCEPTION 'INVALID_RECOVERY_EMAIL' USING ERRCODE = '22023';
    END IF;

    v_code := public._generate_recovery_code();

    INSERT INTO public.users (
      id, phone_e164, full_name, recovery_email, recovery_code_hash, recovery_setup_completed_at, updated_at
    ) VALUES (
      v_uid, v_phone, v_clean_name, v_clean_email,
      extensions.crypt(v_code, extensions.gen_salt('bf')),
      v_now, v_now
    )
    ON CONFLICT (id) DO UPDATE SET
      phone_e164 = COALESCE(public.users.phone_e164, EXCLUDED.phone_e164),
      full_name = v_clean_name,
      recovery_email = v_clean_email,
      recovery_code_hash = extensions.crypt(v_code, extensions.gen_salt('bf')),
      recovery_setup_completed_at = v_now,
      updated_at = v_now
    RETURNING * INTO v_user;

    RETURN jsonb_build_object(
      'full_name', v_user.full_name,
      'recovery_email', v_user.recovery_email,
      'recovery_code', v_code,
      'skipped', false,
      'recovery_setup_completed_at', public._fmt_utc_iso(v_now)
    );
  END IF;

  -- Skip email flow: marks onboarding done while keeping recovery_email NULL
  -- so the app surfaces the "Add Recovery Email" reminder card at the end of all cards.
  INSERT INTO public.users (
    id, phone_e164, full_name, recovery_setup_completed_at, updated_at
  ) VALUES (
    v_uid, v_phone, COALESCE(NULLIF(v_clean_name, ''), ''), v_now, v_now
  )
  ON CONFLICT (id) DO UPDATE SET
    phone_e164 = COALESCE(public.users.phone_e164, EXCLUDED.phone_e164),
    full_name = CASE
      WHEN NULLIF(v_clean_name, '') IS NOT NULL THEN v_clean_name
      ELSE public.users.full_name
    END,
    recovery_setup_completed_at = COALESCE(public.users.recovery_setup_completed_at, v_now),
    updated_at = v_now
  RETURNING * INTO v_user;

  RETURN jsonb_build_object(
    'full_name', v_user.full_name,
    'recovery_email', v_user.recovery_email,
    'recovery_code', NULL,
    'skipped', (v_user.recovery_email IS NULL),
    'recovery_setup_completed_at', public._fmt_utc_iso(v_user.recovery_setup_completed_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_profile_onboarding(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_profile_onboarding(TEXT, TEXT, TEXT, BOOLEAN) TO authenticated;

-- =========================================================================
-- 2. JOIN HOTEL WITH 6-DIGIT CODE (ADDITIVE ACROSS ALL ROLES & PROPERTIES)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.join_hotel_with_code(
  p_pairing_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_code TEXT := pg_catalog.btrim(COALESCE(p_pairing_code, ''));
  v_pc RECORD;
  v_mem public.hotel_memberships%ROWTYPE;
  v_existing public.hotel_memberships%ROWTYPE;
  v_user public.users%ROWTYPE;
  v_hotel_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF v_clean_code !~ '^\d{6}$' THEN
    RAISE EXCEPTION 'INVALID_PAIRING_CODE_FORMAT' USING ERRCODE = '22023';
  END IF;

  SELECT pc.* INTO v_pc
  FROM public.device_pairing_codes pc
  WHERE pc.consumed_at IS NULL
    AND pc.expires_at > now()
    AND extensions.crypt(v_clean_code, pc.code_hash) = pc.code_hash
  ORDER BY pc.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_PAIRING_CODE' USING ERRCODE = 'P0001';
  END IF;

  -- Strictly atomic single-use consume
  UPDATE public.device_pairing_codes
  SET consumed_at = now()
  WHERE id = v_pc.id
    AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_OR_EXPIRED_PAIRING_CODE' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_mem
  FROM public.hotel_memberships hm
  WHERE hm.id = v_pc.membership_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_mem.status = 'revoked' THEN
    RAISE EXCEPTION 'MEMBERSHIP_REVOKED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND THEN
    INSERT INTO public.users (id, full_name) VALUES (v_uid, '')
    RETURNING * INTO v_user;
  END IF;

  SELECT h.name INTO v_hotel_name FROM public.hotels h WHERE h.id = v_mem.hotel_id;

  -- If caller already holds this exact (hotel_id, role), return cleanly without violating UNIQUE
  SELECT * INTO v_existing
  FROM public.hotel_memberships hm
  WHERE hm.hotel_id = v_mem.hotel_id
    AND hm.user_id = v_uid
    AND hm.role = v_mem.role
  LIMIT 1;

  IF FOUND AND v_existing.id <> v_mem.id THEN
    IF v_existing.status = 'revoked' THEN
      UPDATE public.hotel_memberships
      SET status = 'active', revoked_at = NULL, revoked_by = NULL
      WHERE id = v_existing.id
      RETURNING * INTO v_existing;
    END IF;
    RETURN jsonb_build_object(
      'membership_id', v_existing.id,
      'hotel_id', v_existing.hotel_id,
      'hotel_name', COALESCE(v_hotel_name, ''),
      'role', v_existing.role,
      'display_name', v_existing.display_name,
      'status', v_existing.status,
      'already_member', true
    );
  END IF;

  -- Strictly additive binding: leaves every other hotel membership owned/held by v_uid untouched
  UPDATE public.hotel_memberships
  SET user_id = v_uid,
      status = 'active',
      staff_phone_e164 = COALESCE(staff_phone_e164, v_user.phone_e164),
      display_name = COALESCE(
        NULLIF(display_name, ''),
        NULLIF(v_user.full_name, ''),
        CASE role
          WHEN 'kitchen' THEN 'Kitchen'
          WHEN 'owner' THEN 'Owner'
          ELSE 'Front Desk'
        END
      )
  WHERE id = v_mem.id
  RETURNING * INTO v_mem;

  -- Auto-whitelist staff phone against vacant-room QR false alarms
  IF v_mem.staff_phone_e164 IS NOT NULL THEN
    INSERT INTO public.whitelisted_phones (hotel_id, phone_e164, reason, added_by)
    VALUES (v_mem.hotel_id, v_mem.staff_phone_e164, 'Staff joined via 6-digit code', v_uid)
    ON CONFLICT (hotel_id, phone_e164) DO NOTHING;
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    v_mem.hotel_id, v_uid, v_mem.role, 'staff_joined_via_code', 'info',
    COALESCE(NULLIF(v_mem.display_name, ''), v_mem.role::text) || ' joined as ' || v_mem.role::text || ' via 6-digit code',
    jsonb_build_object('membership_id', v_mem.id, 'role', v_mem.role)
  );

  RETURN jsonb_build_object(
    'membership_id', v_mem.id,
    'hotel_id', v_mem.hotel_id,
    'hotel_name', COALESCE(v_hotel_name, ''),
    'role', v_mem.role,
    'display_name', v_mem.display_name,
    'status', v_mem.status,
    'already_member', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_hotel_with_code(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_hotel_with_code(TEXT) TO authenticated;

-- =========================================================================
-- 3. ENRICH bootstrap_owner_profile (staff cards show rooms/orders; ZERO revenue/alerts)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.bootstrap_owner_profile(
  p_phone_e164 TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_auth_phone TEXT;
  v_phone TEXT;
  v_user public.users%ROWTYPE;
  v_claim_res JSONB;
  v_owner_memberships JSONB;
  v_staff_memberships JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT au.phone INTO v_auth_phone
  FROM auth.users au
  WHERE au.id = v_uid;

  v_phone := NULLIF(pg_catalog.btrim(COALESCE(p_phone_e164, v_auth_phone, '')), '');
  IF v_phone IS NOT NULL AND v_phone ~ '^\d{12}$' THEN
    v_phone := '+' || v_phone;
  ELSIF v_phone IS NOT NULL AND v_phone ~ '^[6-9]\d{9}$' THEN
    v_phone := '+91' || v_phone;
  END IF;

  INSERT INTO public.users (id, phone_e164, full_name)
  VALUES (v_uid, v_phone, '')
  ON CONFLICT (id) DO UPDATE SET
    phone_e164 = COALESCE(public.users.phone_e164, EXCLUDED.phone_e164),
    updated_at = now()
  RETURNING * INTO v_user;

  v_claim_res := public.claim_invited_memberships();

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membership_id', hm.id,
        'hotel_id', h.id,
        'hotel_name', h.name,
        'city', h.city,
        'active_season', h.active_season,
        'occupied_rooms', (
          SELECT COUNT(*)::integer FROM public.rooms r
          WHERE r.hotel_id = h.id AND r.is_active = true AND r.status = 'occupied'
        ),
        'total_rooms', (
          SELECT COUNT(*)::integer FROM public.rooms r
          WHERE r.hotel_id = h.id AND r.is_active = true
        ),
        'open_alerts_count', (
          SELECT COUNT(*)::integer FROM public.alerts a
          WHERE a.hotel_id = h.id AND a.status IN ('open', 'pending_grace')
        )
      ) ORDER BY h.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_owner_memberships
  FROM public.hotel_memberships hm
  JOIN public.hotels h ON h.id = hm.hotel_id
  WHERE hm.user_id = v_uid
    AND hm.role = 'owner'
    AND hm.status = 'active';

  -- Staff memberships include operational room/order counts only (ZERO revenue, ZERO alerts)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membership_id', hm.id,
        'hotel_id', h.id,
        'hotel_name', h.name,
        'city', h.city,
        'role', hm.role,
        'display_name', COALESCE(NULLIF(hm.display_name, ''), CASE hm.role WHEN 'kitchen' THEN 'Kitchen' ELSE 'Front Desk' END),
        'occupied_rooms', (
          SELECT COUNT(*)::integer FROM public.rooms r
          WHERE r.hotel_id = h.id AND r.is_active = true AND r.status = 'occupied'
        ),
        'total_rooms', (
          SELECT COUNT(*)::integer FROM public.rooms r
          WHERE r.hotel_id = h.id AND r.is_active = true
        ),
        'active_orders_count', (
          SELECT COUNT(*)::integer FROM public.orders o
          WHERE o.hotel_id = h.id
            AND o.status IN ('new', 'preparing', 'ready')
            AND (hm.role = 'front_desk' OR o.department = 'kitchen')
        )
      ) ORDER BY hm.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_staff_memberships
  FROM public.hotel_memberships hm
  JOIN public.hotels h ON h.id = hm.hotel_id
  WHERE hm.user_id = v_uid
    AND hm.role IN ('front_desk', 'kitchen')
    AND hm.status = 'active';

  RETURN jsonb_build_object(
    'user_id', v_user.id,
    'full_name', v_user.full_name,
    'phone_e164', v_user.phone_e164,
    'recovery_email', v_user.recovery_email,
    'recovery_setup_completed', (v_user.recovery_setup_completed_at IS NOT NULL),
    'claimed_count', COALESCE((v_claim_res->>'claimed_count')::integer, 0),
    'owner_memberships', v_owner_memberships,
    'staff_memberships', v_staff_memberships
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_owner_profile(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bootstrap_owner_profile(TEXT) TO authenticated;

-- =========================================================================
-- 4. PER-MEMBER ALERT CONTROLS (MUTE + OWNER ALL_ALERTS vs OWNER_ONLY)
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
    'alert_scope', CASE
      WHEN v_mem.role = 'owner' THEN COALESCE(NULLIF(v_mem.alert_prefs->>'alert_scope', ''), 'owner_only')
      ELSE 'desk_only'
    END,
    'crimson_alarm', CASE
      WHEN v_mem.role = 'owner' THEN COALESCE((v_mem.alert_prefs->>'crimson_alarm')::boolean, true)
      ELSE false
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_member_alert_preferences(
  p_hotel_id UUID,
  p_role public.staff_role DEFAULT NULL,
  p_muted BOOLEAN DEFAULT NULL,
  p_alert_scope TEXT DEFAULT NULL,
  p_crimson_alarm BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mem public.hotel_memberships%ROWTYPE;
  v_next_prefs JSONB;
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
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
  END IF;

  IF v_mem.role <> 'owner' AND (p_alert_scope IS NOT NULL OR p_crimson_alarm IS NOT NULL) THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
  END IF;

  IF p_alert_scope IS NOT NULL AND p_alert_scope NOT IN ('owner_only', 'all_alerts') THEN
    RAISE EXCEPTION 'INVALID_ALERT_SCOPE' USING ERRCODE = '22023';
  END IF;

  v_next_prefs := COALESCE(v_mem.alert_prefs, '{}'::jsonb);

  IF p_muted IS NOT NULL THEN
    v_next_prefs := jsonb_set(v_next_prefs, '{muted}', to_jsonb(p_muted), true);
  END IF;

  IF v_mem.role = 'owner' THEN
    IF p_alert_scope IS NOT NULL THEN
      v_next_prefs := jsonb_set(v_next_prefs, '{alert_scope}', to_jsonb(p_alert_scope), true);
    END IF;
    IF p_crimson_alarm IS NOT NULL THEN
      v_next_prefs := jsonb_set(v_next_prefs, '{crimson_alarm}', to_jsonb(p_crimson_alarm), true);
    END IF;
  END IF;

  UPDATE public.hotel_memberships
  SET alert_prefs = v_next_prefs
  WHERE id = v_mem.id;

  RETURN public.get_member_alert_preferences(p_hotel_id, v_mem.role);
END;
$$;

REVOKE ALL ON FUNCTION public.get_member_alert_preferences(UUID, public.staff_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_member_alert_preferences(UUID, public.staff_role, BOOLEAN, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_member_alert_preferences(UUID, public.staff_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_alert_preferences(UUID, public.staff_role, BOOLEAN, TEXT, BOOLEAN) TO authenticated;

-- Keep get_owner_alert_preferences / update_owner_alert_preferences backward compatible + include muted & alert_scope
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
