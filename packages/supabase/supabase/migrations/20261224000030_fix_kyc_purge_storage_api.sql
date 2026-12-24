-- 0030: Fix purge_expired_guest_kyc_metadata to respect Supabase Storage API deletion guard
-- Direct DELETE FROM storage.objects is blocked by Supabase's protect_objects_delete trigger (42501).
-- Queue expired object paths in public.kyc_deletion_queue for removal via the Storage API,
-- while still nulling KYC path references on stays older than retention_days.

CREATE TABLE IF NOT EXISTS public.kyc_deletion_queue (
  path TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT 'retention_expired',
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

ALTER TABLE public.kyc_deletion_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.kyc_deletion_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.kyc_deletion_queue TO service_role;

CREATE OR REPLACE FUNCTION public.purge_expired_guest_kyc_metadata(p_retention_days INTEGER DEFAULT 180)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days INTEGER := GREATEST(COALESCE(p_retention_days, 180), 1);
  v_stay_ids UUID[] := ARRAY[]::UUID[];
  v_stay_paths TEXT[] := ARRAY[]::TEXT[];
  v_abandoned_paths TEXT[] := ARRAY[]::TEXT[];
  v_all_paths TEXT[] := ARRAY[]::TEXT[];
  v_queued_objects INTEGER := 0;
  v_purged_stays INTEGER := 0;
BEGIN
  SELECT
    COALESCE(array_agg(DISTINCT s.id), ARRAY[]::UUID[]),
    COALESCE(
      array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
      ARRAY[]::TEXT[]
    )
  INTO v_stay_ids, v_stay_paths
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

  SELECT COALESCE(
    array_agg(DISTINCT p.obj_path) FILTER (WHERE NULLIF(pg_catalog.btrim(COALESCE(p.obj_path, '')), '') IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  INTO v_abandoned_paths
  FROM public.self_checkin_requests scr
  CROSS JOIN LATERAL (
    VALUES (scr.id_front_path), (scr.id_back_path), (scr.signature_path)
  ) AS p(obj_path)
  WHERE scr.status IN ('pending', 'rejected')
    AND scr.created_at < now() - interval '7 days';

  v_all_paths := COALESCE(v_stay_paths, ARRAY[]::TEXT[]) || COALESCE(v_abandoned_paths, ARRAY[]::TEXT[]);

  IF array_length(v_all_paths, 1) > 0 THEN
    INSERT INTO public.kyc_deletion_queue (path, reason)
    SELECT DISTINCT path_item,
           CASE WHEN path_item = ANY(COALESCE(v_stay_paths, ARRAY[]::TEXT[])) THEN 'stay_retention_expired' ELSE 'abandoned_self_checkin' END
    FROM unnest(v_all_paths) AS path_item
    ON CONFLICT (path) DO NOTHING;
    GET DIAGNOSTICS v_queued_objects = ROW_COUNT;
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
    'queued_storage_objects', v_queued_objects,
    'paths_to_delete', to_jsonb(COALESCE(v_all_paths, ARRAY[]::TEXT[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_guest_kyc_metadata(INTEGER) TO service_role;
