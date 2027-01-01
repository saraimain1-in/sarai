-- 0042: Allow all common image formats + PDF in private guest-kyc bucket and raise size limit to 25 MB.
-- Strictly additive & non-destructive; keeps all hotel/role RLS checks identical.

UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 26214400, -- 25 MB
  allowed_mime_types = ARRAY[
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/avif',
    'image/gif',
    'image/bmp',
    'image/tiff',
    'application/pdf'
  ]
WHERE id = 'guest-kyc';

DROP POLICY IF EXISTS guest_kyc_anon_insert ON storage.objects;
CREATE POLICY guest_kyc_anon_insert
  ON storage.objects
  FOR INSERT
  TO anon
  WITH CHECK (
    bucket_id = 'guest-kyc'
    AND name ~ '^pending/h-[0-9a-f]{8}/[0-9a-f-]+/(id-front|id-back|signature)(-[a-z0-9]+)?\.(jpg|jpeg|png|webp|heic|heif|avif|gif|bmp|tif|tiff|pdf)$'
    AND public._is_valid_hotel_checkin_code(pg_catalog.split_part(name, '/', 2))
  );

DROP POLICY IF EXISTS guest_kyc_staff_insert ON storage.objects;
CREATE POLICY guest_kyc_staff_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'guest-kyc'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]+/(id-front|id-back|signature)(-[a-z0-9]+)?\.(jpg|jpeg|png|webp|heic|heif|avif|gif|bmp|tif|tiff|pdf)$'
    AND public._can_insert_staff_kyc(name)
  );
