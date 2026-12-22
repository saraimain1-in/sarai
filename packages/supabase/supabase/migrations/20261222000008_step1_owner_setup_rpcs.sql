-- 0008: Step 1 Owner App Part A — Setup RPCs, Recovery Hashing, Realtime & Enriched Owner Payload
-- All SECURITY DEFINER functions strictly pin SET search_path = public, pg_temp.

-- =========================================================================
-- 1. ADDITIVE SCHEMA UPDATES
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS upi_vpa TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS recovery_setup_completed_at TIMESTAMPTZ;

-- Enable Supabase Realtime ONLY on safe operational tables.
-- NEVER add order_contacts or platform_guests (PII isolation invariant).
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'hotels',
    'rooms',
    'stays',
    'orders',
    'alerts',
    'desk_nudges',
    'menu_items'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE pg_catalog.format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END;
$$;

-- =========================================================================
-- 2. INTERNAL HELPERS
-- =========================================================================

CREATE OR REPLACE FUNCTION public._generate_recovery_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alphabet TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 unambiguous chars
  v_bytes BYTEA := extensions.gen_random_bytes(8);
  v_code TEXT := '';
  v_idx INTEGER;
BEGIN
  FOR i IN 0..7 LOOP
    v_idx := (pg_catalog.get_byte(v_bytes, i) % 32) + 1;
    v_code := v_code || pg_catalog.substr(v_alphabet, v_idx, 1);
  END LOOP;
  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public._generate_recovery_code() FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 3. OWNER BOOTSTRAP, RECOVERY SETUP & CODE REGENERATION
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

  -- Auto-claim any pre-invited memberships matching this phone (Co-Owner / Staff)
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

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'membership_id', hm.id,
        'hotel_id', h.id,
        'hotel_name', h.name,
        'role', hm.role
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

CREATE OR REPLACE FUNCTION public.complete_owner_recovery_setup(
  p_full_name TEXT,
  p_recovery_email TEXT,
  p_phone_e164 TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := pg_catalog.btrim(COALESCE(p_full_name, ''));
  v_clean_email TEXT := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_recovery_email, '')));
  v_code TEXT;
  v_completed_at TIMESTAMPTZ := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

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
    v_uid,
    NULLIF(pg_catalog.btrim(COALESCE(p_phone_e164, '')), ''),
    v_clean_name,
    v_clean_email,
    extensions.crypt(v_code, extensions.gen_salt('bf')),
    v_completed_at,
    v_completed_at
  )
  ON CONFLICT (id) DO UPDATE SET
    phone_e164 = COALESCE(public.users.phone_e164, EXCLUDED.phone_e164),
    full_name = v_clean_name,
    recovery_email = v_clean_email,
    recovery_code_hash = extensions.crypt(v_code, extensions.gen_salt('bf')),
    recovery_setup_completed_at = v_completed_at,
    updated_at = v_completed_at;

  -- Returns plaintext recovery code strictly ONCE for 1-tap copy confirmation.
  RETURN jsonb_build_object(
    'full_name', v_clean_name,
    'recovery_email', v_clean_email,
    'recovery_code', v_code,
    'recovery_setup_completed_at', public._fmt_utc_iso(v_completed_at)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_owner_recovery_setup(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_owner_recovery_setup(TEXT, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.regenerate_owner_recovery_code()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_code TEXT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_uid AND u.recovery_setup_completed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'RECOVERY_SETUP_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  v_code := public._generate_recovery_code();

  UPDATE public.users
  SET recovery_code_hash = extensions.crypt(v_code, extensions.gen_salt('bf')),
      updated_at = v_now
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'recovery_code', v_code,
    'updated_at', public._fmt_utc_iso(v_now)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.regenerate_owner_recovery_code() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.regenerate_owner_recovery_code() TO authenticated;

-- =========================================================================
-- 4. HOTEL CREATION WIZARD, SETTINGS, ROOM FLOOR RATES & PORTFOLIO SUMMARY
-- =========================================================================

CREATE OR REPLACE FUNCTION public.create_hotel_with_rooms(
  p_name TEXT,
  p_city TEXT,
  p_state TEXT DEFAULT 'Uttarakhand',
  p_corridor_zone TEXT DEFAULT 'dhanaulti',
  p_address TEXT DEFAULT NULL,
  p_wifi_ssid TEXT DEFAULT NULL,
  p_wifi_password TEXT DEFAULT NULL,
  p_reception_phone TEXT DEFAULT NULL,
  p_upi_vpa TEXT DEFAULT NULL,
  p_active_season public.season_mode DEFAULT 'off_season',
  p_rooms JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := pg_catalog.btrim(COALESCE(p_name, ''));
  v_clean_city TEXT := pg_catalog.btrim(COALESCE(p_city, ''));
  v_hotel_id UUID;
  v_owner_phone TEXT;
  v_owner_name TEXT;
  v_room JSONB;
  v_room_id UUID;
  v_short_code TEXT;
  v_qr_token UUID;
  v_created_rooms JSONB := '[]'::jsonb;
  v_room_count INTEGER;
  v_label TEXT;
  v_off_rate NUMERIC(10, 2);
  v_peak_rate NUMERIC(10, 2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'HOTEL_NAME_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_clean_city) < 2 THEN
    RAISE EXCEPTION 'CITY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(COALESCE(p_rooms, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'ROOMS_MUST_BE_ARRAY' USING ERRCODE = '22023';
  END IF;

  v_room_count := jsonb_array_length(COALESCE(p_rooms, '[]'::jsonb));
  IF v_room_count < 1 OR v_room_count > 50 THEN
    RAISE EXCEPTION 'ROOM_COUNT_OUT_OF_RANGE' USING ERRCODE = '22023';
  END IF;

  SELECT phone_e164, full_name INTO v_owner_phone, v_owner_name
  FROM public.users WHERE id = v_uid;

  IF NOT FOUND THEN
    INSERT INTO public.users (id, full_name) VALUES (v_uid, 'Owner')
    RETURNING phone_e164, full_name INTO v_owner_phone, v_owner_name;
  END IF;

  INSERT INTO public.hotels (
    name, city, state, corridor_zone, address,
    wifi_ssid, wifi_password, reception_phone, upi_vpa, active_season
  ) VALUES (
    v_clean_name,
    v_clean_city,
    COALESCE(NULLIF(pg_catalog.btrim(p_state), ''), 'Uttarakhand'),
    COALESCE(NULLIF(pg_catalog.btrim(p_corridor_zone), ''), pg_catalog.lower(v_clean_city)),
    NULLIF(pg_catalog.btrim(COALESCE(p_address, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_wifi_ssid, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_wifi_password, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_reception_phone, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_upi_vpa, '')), ''),
    COALESCE(p_active_season, 'off_season')
  )
  RETURNING id INTO v_hotel_id;

  -- Active owner membership (staff_phone_e164 auto-whitelists owner phone against QR false alarms)
  INSERT INTO public.hotel_memberships (
    hotel_id, user_id, role, status, staff_phone_e164, display_name
  ) VALUES (
    v_hotel_id, v_uid, 'owner', 'active', v_owner_phone, COALESCE(NULLIF(v_owner_name, ''), 'Owner')
  );

  FOR v_room IN SELECT * FROM jsonb_array_elements(p_rooms)
  LOOP
    v_label := pg_catalog.btrim(COALESCE(v_room->>'label', ''));
    IF v_label = '' THEN
      RAISE EXCEPTION 'ROOM_LABEL_REQUIRED' USING ERRCODE = '22023';
    END IF;

    v_off_rate := COALESCE((v_room->>'floor_rate_off_season')::numeric, 0);
    v_peak_rate := COALESCE((v_room->>'floor_rate_peak_season')::numeric, 0);
    IF v_off_rate < 0 OR v_peak_rate < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_FLOOR_RATE_NOT_ALLOWED' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.rooms (
      hotel_id, label, tier, grid_order, status, floor_rate_off_season, floor_rate_peak_season
    ) VALUES (
      v_hotel_id,
      v_label,
      COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_room->>'tier', '')), ''), 'standard'),
      COALESCE((v_room->>'grid_order')::integer, 0),
      'vacant',
      v_off_rate,
      v_peak_rate
    )
    RETURNING id INTO v_room_id;

    -- Immutable short_code for physical wall QR stickers
    v_short_code := pg_catalog.encode(extensions.gen_random_bytes(5), 'hex');
    INSERT INTO public.qr_shortlinks (short_code, hotel_id, room_id)
    VALUES (v_short_code, v_hotel_id, v_room_id)
    RETURNING qr_token INTO v_qr_token;

    v_created_rooms := v_created_rooms || jsonb_build_array(
      jsonb_build_object(
        'id', v_room_id,
        'label', v_label,
        'short_code', v_short_code,
        'qr_token', v_qr_token
      )
    );
  END LOOP;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    v_hotel_id, v_uid, 'owner', 'hotel_created', 'info',
    'Created ' || v_clean_name || ' with ' || v_room_count || ' rooms',
    jsonb_build_object('room_count', v_room_count, 'city', v_clean_city, 'active_season', p_active_season)
  );

  RETURN jsonb_build_object(
    'hotel_id', v_hotel_id,
    'name', v_clean_name,
    'room_count', v_room_count,
    'rooms', v_created_rooms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_hotel_with_rooms(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_hotel_with_rooms(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_hotel_settings(
  p_hotel_id UUID,
  p_name TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_wifi_ssid TEXT DEFAULT NULL,
  p_wifi_password TEXT DEFAULT NULL,
  p_reception_phone TEXT DEFAULT NULL,
  p_upi_vpa TEXT DEFAULT NULL,
  p_active_season public.season_mode DEFAULT NULL,
  p_grace_window_minutes INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_grace_window_minutes IS NOT NULL AND (p_grace_window_minutes < 1 OR p_grace_window_minutes > 60) THEN
    RAISE EXCEPTION 'INVALID_GRACE_WINDOW' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hotels
  SET name = COALESCE(NULLIF(pg_catalog.btrim(p_name), ''), name),
      city = COALESCE(NULLIF(pg_catalog.btrim(p_city), ''), city),
      address = COALESCE(NULLIF(pg_catalog.btrim(p_address), ''), address),
      wifi_ssid = COALESCE(NULLIF(pg_catalog.btrim(p_wifi_ssid), ''), wifi_ssid),
      wifi_password = COALESCE(NULLIF(pg_catalog.btrim(p_wifi_password), ''), wifi_password),
      reception_phone = COALESCE(NULLIF(pg_catalog.btrim(p_reception_phone), ''), reception_phone),
      upi_vpa = COALESCE(NULLIF(pg_catalog.btrim(p_upi_vpa), ''), upi_vpa),
      active_season = COALESCE(p_active_season, active_season),
      grace_window_minutes = COALESCE(p_grace_window_minutes, grace_window_minutes)
  WHERE id = p_hotel_id
  RETURNING * INTO v_hotel;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), 'owner', 'hotel_settings_updated', 'info',
    'Updated hotel settings (season: ' || v_hotel.active_season::text || ')',
    jsonb_build_object('active_season', v_hotel.active_season, 'grace_window_minutes', v_hotel.grace_window_minutes)
  );

  RETURN jsonb_build_object(
    'hotel_id', v_hotel.id,
    'name', v_hotel.name,
    'city', v_hotel.city,
    'active_season', v_hotel.active_season,
    'grace_window_minutes', v_hotel.grace_window_minutes,
    'upi_vpa', v_hotel.upi_vpa
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_hotel_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_hotel_settings(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_room_floor_rates_and_order(
  p_hotel_id UUID,
  p_rooms JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item JSONB;
  v_updated INTEGER := 0;
  v_off NUMERIC(10, 2);
  v_peak NUMERIC(10, 2);
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF jsonb_typeof(COALESCE(p_rooms, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'ROOMS_MUST_BE_ARRAY' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rooms)
  LOOP
    v_off := COALESCE((v_item->>'floor_rate_off_season')::numeric, 0);
    v_peak := COALESCE((v_item->>'floor_rate_peak_season')::numeric, 0);
    IF v_off < 0 OR v_peak < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_FLOOR_RATE_NOT_ALLOWED' USING ERRCODE = '22023';
    END IF;

    UPDATE public.rooms
    SET tier = COALESCE(NULLIF(pg_catalog.btrim(v_item->>'tier'), ''), tier),
        grid_order = COALESCE((v_item->>'grid_order')::integer, grid_order),
        floor_rate_off_season = v_off,
        floor_rate_peak_season = v_peak,
        updated_at = now()
    WHERE id = (v_item->>'id')::uuid
      AND hotel_id = p_hotel_id;

    IF FOUND THEN
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), 'owner', 'room_rates_updated', 'info',
    'Updated floor rates / grid order for ' || v_updated || ' rooms',
    jsonb_build_object('updated_count', v_updated)
  );

  RETURN jsonb_build_object('updated_count', v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.update_room_floor_rates_and_order(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_room_floor_rates_and_order(UUID, JSONB) TO authenticated;

-- =========================================================================
-- 5. DUAL MENU BUILDER BULK UPSERT & OWNER STAFF DAILY PIN
-- =========================================================================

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

    IF v_name = '' THEN
      RAISE EXCEPTION 'MENU_ITEM_NAME_REQUIRED' USING ERRCODE = '22023';
    END IF;
    IF v_price < 0 THEN
      RAISE EXCEPTION 'NEGATIVE_PRICE_NOT_ALLOWED' USING ERRCODE = '22023';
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
          updated_at = now()
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.menu_items (
        hotel_id, category_id, name, price, dietary, department,
        is_available, is_morning_preorder_eligible, sort_order
      ) VALUES (
        p_hotel_id, v_cat_id, v_name, v_price, v_diet, v_dept,
        v_avail, v_morning, v_sort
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

CREATE OR REPLACE FUNCTION public.set_staff_daily_pin(
  p_hotel_id UUID,
  p_membership_id UUID,
  p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m public.hotel_memberships%ROWTYPE;
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'INVALID_PIN_FORMAT' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hotel_memberships
  SET pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf')),
      pin_failed_attempts = 0,
      pin_locked_until = NULL
  WHERE id = p_membership_id
    AND hotel_id = p_hotel_id
    AND status <> 'revoked'
  RETURNING * INTO v_m;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBERSHIP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), 'owner', 'staff_pin_set', 'info',
    'Set/rotated 4-digit daily PIN for ' || v_m.role::text || ' member',
    jsonb_build_object('membership_id', v_m.id, 'role', v_m.role)
  );

  RETURN jsonb_build_object('membership_id', v_m.id, 'pin_set', true);
END;
$$;

REVOKE ALL ON FUNCTION public.set_staff_daily_pin(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_staff_daily_pin(UUID, UUID, TEXT) TO authenticated;

-- =========================================================================
-- 6. MULTI-HOTEL PORTFOLIO SUMMARY
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_owner_portfolio_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_hotels JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'hotel_id', h.id,
        'name', h.name,
        'city', h.city,
        'corridor_zone', h.corridor_zone,
        'active_season', h.active_season,
        'accepting_live_orders', h.accepting_live_orders,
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
        ),
        'active_orders_count', (
          SELECT COUNT(*)::integer FROM public.orders o
          WHERE o.hotel_id = h.id AND o.status IN ('new', 'preparing', 'ready')
        ),
        'logged_revenue_today', COALESCE((
          SELECT SUM(s.nightly_tariff)::float8 FROM public.stays s
          WHERE s.hotel_id = h.id
            AND (s.checked_in_at AT TIME ZONE h.timezone)::date = (now() AT TIME ZONE h.timezone)::date
        ), 0),
        'menu_items_count', (
          SELECT COUNT(*)::integer FROM public.menu_items mi WHERE mi.hotel_id = h.id
        ),
        'non_owner_staff_count', (
          SELECT COUNT(*)::integer FROM public.hotel_memberships sm
          WHERE sm.hotel_id = h.id AND sm.role IN ('front_desk', 'kitchen') AND sm.status <> 'revoked'
        )
      ) ORDER BY h.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_hotels
  FROM public.hotel_memberships hm
  JOIN public.hotels h ON h.id = hm.hotel_id
  WHERE hm.user_id = v_uid
    AND hm.role = 'owner'
    AND hm.status = 'active';

  RETURN jsonb_build_object('hotels', v_hotels);
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_portfolio_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_owner_portfolio_summary() TO authenticated;

-- =========================================================================
-- 7. ENRICH OWNER BRANCH OF get_role_home_payload (FRONT DESK & KITCHEN UNCHANGED)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.get_role_home_payload(
  p_hotel_id UUID,
  p_requested_role public.staff_role DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_hotel public.hotels%ROWTYPE;
  v_today DATE;
  v_tomorrow DATE;
  v_logged_rev NUMERIC(12, 2);
  v_occ INTEGER;
  v_total_rooms INTEGER;
  v_active_kit INTEGER;
  v_active_rm INTEGER;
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
    -- Kitchen: ZERO phones, ZERO tariffs, ZERO room matrix, ZERO alerts, ZERO revenue, ZERO ads
    SELECT
      COUNT(*) FILTER (WHERE o.status = 'new')::integer,
      COUNT(*) FILTER (WHERE o.status = 'preparing')::integer,
      COUNT(*) FILTER (WHERE o.status = 'delivered' AND (o.updated_at AT TIME ZONE v_hotel.timezone)::date = v_today)::integer
    INTO v_k_new, v_k_prep, v_k_done
    FROM public.orders o
    WHERE o.hotel_id = p_hotel_id
      AND o.department = 'kitchen';

    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'room_label', r.label,
          'department', 'kitchen',
          'delivery_mode', o.delivery_mode,
          'scheduled_slot', o.scheduled_slot,
          'status', o.status,
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', elem->>'name',
                'quantity', (elem->>'quantity')::integer,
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
          'items', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'name', elem->>'name',
                'quantity', (elem->>'quantity')::integer,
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
          'dietary', mi.dietary,
          'is_available', mi.is_available
        ) ORDER BY mi.sort_order, mi.name
      ),
      '[]'::jsonb
    )
    INTO v_stock
    FROM public.menu_items mi
    WHERE mi.hotel_id = p_hotel_id
      AND mi.department = 'kitchen';

    RETURN jsonb_build_object(
      'role', 'kitchen',
      'hotel_id', p_hotel_id,
      'snapshot', jsonb_build_object(
        'new_orders', v_k_new,
        'preparing_orders', v_k_prep,
        'done_today', v_k_done
      ),
      'live_orders', v_live_orders,
      'morning_preorders', v_morning_orders,
      'menu_stock', v_stock
    );
  END IF;

  -- Shared room & order counts for Owner and Front Desk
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
    -- Front Desk: ZERO revenue totals, ZERO alerts, ZERO activity logs, ZERO sponsor card
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'label', r.label,
          'tier', r.tier,
          'status', r.status,
          'grid_order', r.grid_order,
          'active_stay_id', (
            SELECT s.id FROM public.stays s WHERE s.room_id = r.id AND s.status = 'active' LIMIT 1
          )
        ) ORDER BY r.grid_order, r.label
      ),
      '[]'::jsonb
    )
    INTO v_rooms
    FROM public.rooms r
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
          'check_in_date', b.check_in_date,
          'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
          'planned_checkout_date', b.planned_checkout_date,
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

  -- Enriched Owner payload (Step 1 Part A)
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
  WHERE a.hotel_id = p_hotel_id
    AND a.status IN ('open', 'pending_grace');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'room_id', b.room_id,
        'guest_name', b.guest_name,
        'check_in_date', b.check_in_date,
        'expected_arrival_time', CASE WHEN b.expected_arrival_time IS NULL THEN NULL ELSE pg_catalog.to_char(b.expected_arrival_time, 'HH24:MI') END,
        'planned_checkout_date', b.planned_checkout_date,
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
