-- 0023: Step 6G — Hotel Geo-Coordinates, External Place ID, Non-Blocking Duplicate Detection & Founder Map RPC
-- Drops old 11-arg create_hotel_with_rooms and 10-arg update_hotel_settings before adding defaulted geo params.

-- =========================================================================
-- 1. ADD GEO & PLACE COLUMNS ON public.hotels
-- =========================================================================

ALTER TABLE public.hotels
  ADD COLUMN IF NOT EXISTS external_place_id TEXT,
  ADD COLUMN IF NOT EXISTS place_provider TEXT,
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.hotels'::regclass AND conname = 'chk_hotels_place_provider'
  ) THEN
    ALTER TABLE public.hotels
      ADD CONSTRAINT chk_hotels_place_provider
      CHECK (place_provider IS NULL OR place_provider IN ('google', 'osm', 'manual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.hotels'::regclass AND conname = 'chk_hotels_latitude'
  ) THEN
    ALTER TABLE public.hotels
      ADD CONSTRAINT chk_hotels_latitude
      CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.hotels'::regclass AND conname = 'chk_hotels_longitude'
  ) THEN
    ALTER TABLE public.hotels
      ADD CONSTRAINT chk_hotels_longitude
      CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_hotels_external_place_id
  ON public.hotels (external_place_id)
  WHERE external_place_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hotels_lat_lng
  ON public.hotels (latitude, longitude)
  WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- =========================================================================
-- 2. UPDATE create_hotel_with_rooms (DROP 11-arg, CREATE 15-arg)
-- =========================================================================

DROP FUNCTION IF EXISTS public.create_hotel_with_rooms(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, JSONB
);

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
  p_rooms JSONB DEFAULT '[]'::jsonb,
  p_external_place_id TEXT DEFAULT NULL,
  p_place_provider TEXT DEFAULT NULL,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL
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
  v_clean_place_id TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_external_place_id, '')), '');
  v_clean_provider TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_place_provider, ''))), '');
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

  IF v_clean_provider IS NOT NULL AND v_clean_provider NOT IN ('google', 'osm', 'manual') THEN
    RAISE EXCEPTION 'INVALID_PLACE_PROVIDER' USING ERRCODE = '22023';
  END IF;

  IF (p_latitude IS NOT NULL AND (p_latitude < -90 OR p_latitude > 90))
     OR (p_longitude IS NOT NULL AND (p_longitude < -180 OR p_longitude > 180))
     OR ((p_latitude IS NULL) <> (p_longitude IS NULL))
  THEN
    RAISE EXCEPTION 'INVALID_LOCATION_COORDS' USING ERRCODE = '22023';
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
    wifi_ssid, wifi_password, reception_phone, upi_vpa, active_season,
    external_place_id, place_provider, latitude, longitude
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
    COALESCE(p_active_season, 'off_season'),
    v_clean_place_id,
    v_clean_provider,
    p_latitude,
    p_longitude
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
    jsonb_build_object(
      'room_count', v_room_count,
      'city', v_clean_city,
      'active_season', p_active_season,
      'place_provider', v_clean_provider,
      'has_coords', (p_latitude IS NOT NULL AND p_longitude IS NOT NULL)
    )
  );

  RETURN jsonb_build_object(
    'hotel_id', v_hotel_id,
    'name', v_clean_name,
    'room_count', v_room_count,
    'rooms', v_created_rooms
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_hotel_with_rooms(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, JSONB, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_hotel_with_rooms(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, JSONB, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) TO authenticated;

-- =========================================================================
-- 3. UPDATE update_hotel_settings (DROP 10-arg, CREATE 14-arg)
-- =========================================================================

DROP FUNCTION IF EXISTS public.update_hotel_settings(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, INTEGER
);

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
  p_grace_window_minutes INTEGER DEFAULT NULL,
  p_external_place_id TEXT DEFAULT NULL,
  p_place_provider TEXT DEFAULT NULL,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotel public.hotels%ROWTYPE;
  v_clean_place_id TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_external_place_id, '')), '');
  v_clean_provider TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_place_provider, ''))), '');
BEGIN
  PERFORM public._require_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);

  IF p_grace_window_minutes IS NOT NULL AND (p_grace_window_minutes < 1 OR p_grace_window_minutes > 60) THEN
    RAISE EXCEPTION 'INVALID_GRACE_WINDOW' USING ERRCODE = '22023';
  END IF;

  IF v_clean_provider IS NOT NULL AND v_clean_provider NOT IN ('google', 'osm', 'manual') THEN
    RAISE EXCEPTION 'INVALID_PLACE_PROVIDER' USING ERRCODE = '22023';
  END IF;

  IF (p_latitude IS NOT NULL AND (p_latitude < -90 OR p_latitude > 90))
     OR (p_longitude IS NOT NULL AND (p_longitude < -180 OR p_longitude > 180))
     OR ((p_latitude IS NULL) <> (p_longitude IS NULL))
  THEN
    RAISE EXCEPTION 'INVALID_LOCATION_COORDS' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hotels
  SET name = COALESCE(NULLIF(pg_catalog.btrim(p_name), ''), name),
      city = COALESCE(NULLIF(pg_catalog.btrim(p_city), ''), city),
      corridor_zone = CASE
        WHEN NULLIF(pg_catalog.btrim(p_city), '') IS NOT NULL
          THEN pg_catalog.lower(pg_catalog.btrim(p_city))
        ELSE corridor_zone
      END,
      address = COALESCE(NULLIF(pg_catalog.btrim(p_address), ''), address),
      wifi_ssid = COALESCE(NULLIF(pg_catalog.btrim(p_wifi_ssid), ''), wifi_ssid),
      wifi_password = COALESCE(NULLIF(pg_catalog.btrim(p_wifi_password), ''), wifi_password),
      reception_phone = COALESCE(NULLIF(pg_catalog.btrim(p_reception_phone), ''), reception_phone),
      upi_vpa = COALESCE(NULLIF(pg_catalog.btrim(p_upi_vpa), ''), upi_vpa),
      active_season = COALESCE(p_active_season, active_season),
      grace_window_minutes = COALESCE(p_grace_window_minutes, grace_window_minutes),
      external_place_id = COALESCE(v_clean_place_id, external_place_id),
      place_provider = COALESCE(v_clean_provider, place_provider),
      latitude = COALESCE(p_latitude, latitude),
      longitude = COALESCE(p_longitude, longitude)
  WHERE id = p_hotel_id
  RETURNING * INTO v_hotel;

  INSERT INTO public.hotel_activity_logs (
    hotel_id, actor_user_id, actor_role, event_type, severity, summary, payload
  ) VALUES (
    p_hotel_id, auth.uid(), 'owner', 'hotel_settings_updated', 'info',
    'Updated hotel settings (season: ' || v_hotel.active_season::text || ')',
    jsonb_build_object(
      'active_season', v_hotel.active_season,
      'grace_window_minutes', v_hotel.grace_window_minutes,
      'place_provider', v_hotel.place_provider,
      'has_coords', (v_hotel.latitude IS NOT NULL AND v_hotel.longitude IS NOT NULL)
    )
  );

  RETURN jsonb_build_object(
    'hotel_id', v_hotel.id,
    'name', v_hotel.name,
    'city', v_hotel.city,
    'active_season', v_hotel.active_season,
    'grace_window_minutes', v_hotel.grace_window_minutes,
    'upi_vpa', v_hotel.upi_vpa,
    'external_place_id', v_hotel.external_place_id,
    'place_provider', v_hotel.place_provider,
    'latitude', v_hotel.latitude,
    'longitude', v_hotel.longitude
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_hotel_settings(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, INTEGER, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_hotel_settings(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, public.season_mode, INTEGER, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) TO authenticated;

-- =========================================================================
-- 4. INTERNAL MATCHING HELPERS (service_role / DEFINER only)
-- =========================================================================

CREATE OR REPLACE FUNCTION public._normalize_hotel_match_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
      pg_catalog.lower(COALESCE(p_name, '')),
      '\m(the|hotel|resorts?|homestay|lodge|inn|guest\s*house|guesthouse|cottages?|villa)\M',
      ' ',
      'g'
    ),
    '[^a-z0-9]+',
    '',
    'g'
  );
$$;

REVOKE ALL ON FUNCTION public._normalize_hotel_match_name(TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._haversine_meters(
  p_lat1 DOUBLE PRECISION,
  p_lon1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lon2 DOUBLE PRECISION
)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT 6371000.0 * 2.0 * pg_catalog.asin(
    LEAST(
      1.0,
      pg_catalog.sqrt(
        pg_catalog.power(pg_catalog.sin(pg_catalog.radians((p_lat2 - p_lat1) / 2.0)), 2)
        + pg_catalog.cos(pg_catalog.radians(p_lat1))
          * pg_catalog.cos(pg_catalog.radians(p_lat2))
          * pg_catalog.power(pg_catalog.sin(pg_catalog.radians((p_lon2 - p_lon1) / 2.0)), 2)
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public._haversine_meters(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;

-- =========================================================================
-- 5. FOUNDER ADMIN MAP & 3-SIGNAL DUPLICATE CLUSTERS RPC (service_role ONLY)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.founder_get_hotel_map_and_duplicates()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hotels_json JSONB := '[]'::jsonb;
  v_clusters_json JSONB := '[]'::jsonb;
  v_total_hotels INTEGER := 0;
  v_mapped_hotels INTEGER := 0;
  v_unmapped_hotels INTEGER := 0;
  v_clusters_count INTEGER := 0;
  v_hotels_in_dups INTEGER := 0;
BEGIN
  WITH base AS (
    SELECT
      h.id AS hotel_id,
      h.name,
      h.city,
      h.state,
      h.corridor_zone,
      h.address,
      h.external_place_id,
      h.place_provider,
      h.latitude,
      h.longitude,
      h.created_at,
      public._normalize_hotel_match_name(h.name) AS norm_name,
      (SELECT COUNT(*)::integer FROM public.rooms r WHERE r.hotel_id = h.id AND r.is_active = true) AS total_rooms,
      COALESCE(
        (
          SELECT ARRAY_AGG(DISTINCT COALESCE(NULLIF(u.full_name, ''), NULLIF(hm.display_name, ''), 'Owner'))
          FROM public.hotel_memberships hm
          LEFT JOIN public.users u ON u.id = hm.user_id
          WHERE hm.hotel_id = h.id AND hm.role = 'owner' AND hm.status = 'active'
        ),
        ARRAY[]::text[]
      ) AS owner_names,
      COALESCE(
        (
          SELECT ARRAY_AGG(DISTINCT COALESCE(u.phone_e164, hm.staff_phone_e164, hm.invited_phone_e164))
          FROM public.hotel_memberships hm
          LEFT JOIN public.users u ON u.id = hm.user_id
          WHERE hm.hotel_id = h.id
            AND hm.role = 'owner'
            AND hm.status = 'active'
            AND COALESCE(u.phone_e164, hm.staff_phone_e164, hm.invited_phone_e164) IS NOT NULL
        ),
        ARRAY[]::text[]
      ) AS owner_phones,
      (SELECT COUNT(*)::integer FROM public.hotel_memberships hm WHERE hm.hotel_id = h.id AND hm.role IN ('front_desk', 'kitchen') AND hm.status = 'active') AS active_staff_count,
      (SELECT MAX(s.checked_in_at) FROM public.stays s WHERE s.hotel_id = h.id) AS last_checkin_at,
      (SELECT COUNT(*)::integer FROM public.stays s WHERE s.hotel_id = h.id AND s.checked_in_at >= now() - interval '7 days') AS checkins_7d,
      (
        COALESCE((SELECT SUM(s.qr_scan_count)::integer FROM public.stays s WHERE s.hotel_id = h.id AND s.checked_in_at >= now() - interval '7 days'), 0)
        + COALESCE((SELECT COUNT(*)::integer FROM public.qr_sessions qs WHERE qs.hotel_id = h.id AND qs.last_action_at >= now() - interval '7 days'), 0)
      ) AS qr_scans_7d
    FROM public.hotels h
  ),
  annotated AS (
    SELECT
      b.*,
      (
        (b.last_checkin_at IS NOT NULL AND (now() - b.last_checkin_at) >= interval '3 days')
        OR (b.last_checkin_at IS NULL AND (now() - b.created_at) >= interval '3 days')
      ) AS is_at_risk_3d
    FROM base b
  ),
  matched_pairs AS (
    SELECT
      a.hotel_id AS hotel_a,
      b.hotel_id AS hotel_b,
      CASE
        WHEN a.external_place_id IS NOT NULL AND a.external_place_id = b.external_place_id THEN 'same_place_id'
        WHEN a.latitude IS NOT NULL AND b.latitude IS NOT NULL
             AND public._haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude) <= 100.0 THEN 'within_100m'
        ELSE 'same_name_and_city'
      END AS reason,
      CASE
        WHEN a.external_place_id IS NOT NULL AND a.external_place_id = b.external_place_id THEN 'high'
        WHEN a.latitude IS NOT NULL AND b.latitude IS NOT NULL
             AND public._haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude) <= 100.0 THEN 'high'
        ELSE 'medium'
      END AS confidence,
      CASE
        WHEN a.latitude IS NOT NULL AND b.latitude IS NOT NULL
          THEN ROUND(public._haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude)::numeric, 1)::float8
        ELSE NULL
      END AS distance_meters,
      CASE
        WHEN a.external_place_id IS NOT NULL AND a.external_place_id = b.external_place_id
          THEN 'pid:' || a.external_place_id
        WHEN a.latitude IS NOT NULL AND b.latitude IS NOT NULL
             AND public._haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude) <= 100.0
          THEN 'geo:' || LEAST(a.hotel_id::text, b.hotel_id::text) || ':' || GREATEST(a.hotel_id::text, b.hotel_id::text)
        ELSE 'name:' || pg_catalog.lower(pg_catalog.btrim(a.city)) || ':' || a.norm_name
      END AS cluster_key
    FROM annotated a
    JOIN annotated b ON a.hotel_id < b.hotel_id
    WHERE (
      (a.external_place_id IS NOT NULL AND a.external_place_id = b.external_place_id)
      OR (
        a.latitude IS NOT NULL AND b.latitude IS NOT NULL
        AND public._haversine_meters(a.latitude, a.longitude, b.latitude, b.longitude) <= 100.0
      )
      OR (
        pg_catalog.lower(pg_catalog.btrim(a.city)) = pg_catalog.lower(pg_catalog.btrim(b.city))
        AND pg_catalog.length(a.norm_name) >= 3
        AND a.norm_name = b.norm_name
      )
    )
  ),
  cluster_members AS (
    SELECT cluster_key, hotel_a AS hotel_id, reason, confidence, distance_meters FROM matched_pairs
    UNION
    SELECT cluster_key, hotel_b AS hotel_id, reason, confidence, distance_meters FROM matched_pairs
  ),
  hotel_primary_cluster AS (
    SELECT DISTINCT ON (cm.hotel_id)
      cm.hotel_id,
      cm.cluster_key,
      cm.reason
    FROM cluster_members cm
    ORDER BY
      cm.hotel_id,
      CASE cm.reason WHEN 'same_place_id' THEN 1 WHEN 'within_100m' THEN 2 ELSE 3 END,
      cm.cluster_key
  ),
  clusters_agg AS (
    SELECT
      cm.cluster_key,
      (ARRAY_AGG(cm.reason ORDER BY CASE cm.reason WHEN 'same_place_id' THEN 1 WHEN 'within_100m' THEN 2 ELSE 3 END))[1] AS reason,
      (ARRAY_AGG(cm.confidence ORDER BY CASE cm.confidence WHEN 'high' THEN 1 ELSE 2 END))[1] AS confidence,
      MIN(cm.distance_meters) AS distance_meters,
      ARRAY_AGG(DISTINCT cm.hotel_id) AS member_ids
    FROM cluster_members cm
    GROUP BY cm.cluster_key
  )
  SELECT
    (SELECT COUNT(*)::integer FROM annotated),
    (SELECT COUNT(*)::integer FROM annotated WHERE latitude IS NOT NULL AND longitude IS NOT NULL),
    (SELECT COUNT(*)::integer FROM annotated WHERE latitude IS NULL OR longitude IS NULL),
    (SELECT COUNT(*)::integer FROM clusters_agg),
    (SELECT COUNT(DISTINCT hotel_id)::integer FROM cluster_members),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'hotel_id', an.hotel_id,
            'name', an.name,
            'city', an.city,
            'state', an.state,
            'corridor_zone', an.corridor_zone,
            'address', an.address,
            'external_place_id', an.external_place_id,
            'place_provider', an.place_provider,
            'latitude', an.latitude,
            'longitude', an.longitude,
            'total_rooms', an.total_rooms,
            'owner_names', to_jsonb(an.owner_names),
            'owner_phones', to_jsonb(an.owner_phones),
            'active_staff_count', an.active_staff_count,
            'checkins_7d', an.checkins_7d,
            'qr_scans_7d', an.qr_scans_7d,
            'last_checkin_at', public._fmt_utc_iso(an.last_checkin_at),
            'created_at', public._fmt_utc_iso(an.created_at),
            'is_at_risk_3d', an.is_at_risk_3d,
            'duplicate_cluster_key', hpc.cluster_key,
            'duplicate_reason', hpc.reason
          ) ORDER BY (hpc.cluster_key IS NOT NULL) DESC, an.is_at_risk_3d DESC, an.created_at DESC
        )
        FROM annotated an
        LEFT JOIN hotel_primary_cluster hpc ON hpc.hotel_id = an.hotel_id
      ),
      '[]'::jsonb
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'cluster_key', ca.cluster_key,
            'reason', ca.reason,
            'confidence', ca.confidence,
            'distance_meters', ca.distance_meters,
            'hotels', (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'hotel_id', an.hotel_id,
                  'name', an.name,
                  'city', an.city,
                  'address', an.address,
                  'external_place_id', an.external_place_id,
                  'place_provider', an.place_provider,
                  'latitude', an.latitude,
                  'longitude', an.longitude,
                  'total_rooms', an.total_rooms,
                  'owner_names', to_jsonb(an.owner_names),
                  'owner_phones', to_jsonb(an.owner_phones),
                  'active_staff_count', an.active_staff_count,
                  'checkins_7d', an.checkins_7d,
                  'qr_scans_7d', an.qr_scans_7d,
                  'created_at', public._fmt_utc_iso(an.created_at),
                  'is_at_risk_3d', an.is_at_risk_3d
                ) ORDER BY an.created_at ASC
              )
              FROM annotated an
              WHERE an.hotel_id = ANY (ca.member_ids)
            )
          ) ORDER BY CASE ca.confidence WHEN 'high' THEN 1 ELSE 2 END, ca.cluster_key
        )
        FROM clusters_agg ca
      ),
      '[]'::jsonb
    )
  INTO
    v_total_hotels,
    v_mapped_hotels,
    v_unmapped_hotels,
    v_clusters_count,
    v_hotels_in_dups,
    v_hotels_json,
    v_clusters_json;

  RETURN jsonb_build_object(
    'summary', jsonb_build_object(
      'total_hotels', COALESCE(v_total_hotels, 0),
      'mapped_hotels', COALESCE(v_mapped_hotels, 0),
      'unmapped_hotels', COALESCE(v_unmapped_hotels, 0),
      'duplicate_clusters_count', COALESCE(v_clusters_count, 0),
      'hotels_in_duplicates_count', COALESCE(v_hotels_in_dups, 0)
    ),
    'hotels', v_hotels_json,
    'duplicate_clusters', v_clusters_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.founder_get_hotel_map_and_duplicates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.founder_get_hotel_map_and_duplicates() TO service_role;
