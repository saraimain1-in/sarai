-- pgTAP Suite 01: Schema Invariants, RLS Coverage, Privilege Revocations, pg_cron & SECURITY DEFINER Hardening

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(45);

-- 1. All hotel-scoped tables have hotel_id NOT NULL
SELECT col_not_null('public', t, 'hotel_id', t || '.hotel_id is NOT NULL')
FROM unnest(ARRAY[
  'hotel_memberships',
  'device_pairing_codes',
  'rooms',
  'qr_shortlinks',
  'bookings',
  'stays',
  'return_codes',
  'menu_categories',
  'menu_items',
  'orders',
  'order_contacts',
  'qr_sessions',
  'alerts',
  'desk_nudges',
  'whitelisted_phones',
  'hotel_activity_logs',
  'offline_mutation_receipts',
  'notification_outbox',
  'sponsor_impressions'
]) AS t;

-- 2. RLS enabled on core & sensitive tables
SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity = false
  ),
  'Every table in public schema has RLS enabled'
);

-- 3. DELETE privilege revoked from anon and authenticated on protected tables
SELECT ok(
  NOT has_table_privilege('anon', 'public.' || t, 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.' || t, 'DELETE'),
  'DELETE revoked from anon & authenticated on ' || t
)
FROM unnest(ARRAY[
  'stays',
  'bookings',
  'orders',
  'order_contacts',
  'rooms',
  'alerts',
  'hotel_activity_logs',
  'return_codes'
]) AS t;

-- 4. Direct INSERT/UPDATE revoked on stays, alerts, hotel_activity_logs
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.stays', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.alerts', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.hotel_activity_logs', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.hotel_activity_logs', 'UPDATE'),
  'Direct DML bypass revoked from authenticated on stays, alerts, and hotel_activity_logs'
);

-- 5. Server-only tables completely locked down from anon & authenticated
SELECT ok(
  NOT has_table_privilege('anon', 'public.' || t, 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.' || t, 'SELECT'),
  'SELECT revoked from anon & authenticated on server-only table ' || t
)
FROM unnest(ARRAY[
  'platform_guests',
  'notification_outbox',
  'device_pairing_codes',
  'private_config'
]) AS t;

-- 6. pg_cron job registered on * * * * *
SELECT ok(
  EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'sarai-grace-and-overstay-escalator'
      AND schedule = '* * * * *'
      AND active = true
  ),
  'pg_cron job sarai-grace-and-overstay-escalator is active on * * * * *'
);

-- 7. platform_guests DPDP CHECK constraint rejects raw_phone_e164 when opt-in is false
SELECT throws_ok(
  $$INSERT INTO public.platform_guests (phone_sha256, raw_phone_e164, sarai_marketing_opt_in)
    VALUES ('deadbeef0001', '+919876543210', false)$$,
  '23514',
  NULL,
  'platform_guests CHECK constraint blocks raw_phone_e164 when sarai_marketing_opt_in = false'
);

-- 8. hotel_memberships allows nullable user_id for status = 'invited' (pre-invite refinement)
SELECT lives_ok(
  $$INSERT INTO public.hotels (id, name) VALUES ('00000000-0000-4000-8000-000000000001', 'pgTAP Test Hotel');
    INSERT INTO public.hotel_memberships (hotel_id, user_id, invited_phone_e164, role, status)
    VALUES ('00000000-0000-4000-8000-000000000001', NULL, '+919811111111', 'owner', 'invited')$$,
  'hotel_memberships allows nullable user_id for invited pre-invite'
);

-- 9. hotel_memberships rejects status = 'active' with NULL user_id
SELECT throws_ok(
  $$INSERT INTO public.hotel_memberships (hotel_id, user_id, invited_phone_e164, role, status)
    VALUES ('00000000-0000-4000-8000-000000000001', NULL, '+919822222222', 'owner', 'active')$$,
  '23514',
  NULL,
  'hotel_memberships blocks status = active when user_id IS NULL'
);

-- 10. Every SECURITY DEFINER function in public schema pins search_path = public, pg_temp
SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef = true
      AND (
        p.proconfig IS NULL
        OR NOT ('search_path=public, pg_temp' = ANY (p.proconfig))
      )
  ),
  'All SECURITY DEFINER functions in public pin SET search_path = public, pg_temp'
);

-- 11. Step 1 additive columns exist
SELECT has_column('public', 'hotels', 'upi_vpa', 'hotels.upi_vpa exists');
SELECT has_column('public', 'users', 'recovery_setup_completed_at', 'users.recovery_setup_completed_at exists');

-- 12. PII tables MUST NEVER be added to supabase_realtime
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename IN ('order_contacts', 'platform_guests')
  ),
  'order_contacts and platform_guests are excluded from supabase_realtime'
);

-- 13. Safe operational tables are published to supabase_realtime
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'rooms'
  ) AND EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'alerts'
  ),
  'rooms and alerts are published to supabase_realtime'
);

-- 14. Step 2 additive column & operational RPCs exist
SELECT has_column('public', 'orders', 'moved_from_room_label', 'orders.moved_from_room_label exists');
SELECT has_function('public', 'get_room_operational_detail', ARRAY['uuid', 'uuid'], 'get_room_operational_detail RPC exists');
SELECT has_function('public', 'update_order_status', ARRAY['uuid', 'uuid', 'public.order_status'], 'update_order_status RPC exists');

SELECT * FROM finish();
ROLLBACK;
