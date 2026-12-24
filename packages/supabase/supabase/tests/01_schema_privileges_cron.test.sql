-- pgTAP Suite 01: Schema Invariants, RLS Coverage, Privilege Revocations, pg_cron & SECURITY DEFINER Hardening

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(76);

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
  'sponsor_impressions',
  'self_checkin_requests'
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

-- 15. Step 3 Guest Wall QR enum, columns, RPCs & privilege boundaries
SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'ad_placement'
      AND e.enumlabel = 'guest_post_order'
  ),
  'ad_placement enum includes guest_post_order'
);
SELECT has_column('public', 'desk_nudges', 'order_id', 'desk_nudges.order_id exists');
SELECT has_column('public', 'alerts', 'order_id', 'alerts.order_id exists');
SELECT has_column('public', 'alerts', 'owner_note', 'alerts.owner_note exists');
SELECT has_column('public', 'notification_outbox', 'retry_count', 'notification_outbox.retry_count exists');
SELECT ok(
  has_function_privilege('authenticated', 'public.resolve_owner_alert(uuid, uuid, text, text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.get_owner_forensic_calendar(uuid, integer, date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.get_owner_forensic_day_detail(uuid, date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.manage_whitelisted_phone(uuid, text, text, text, uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.update_owner_alert_preferences(uuid, text, jsonb, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.resolve_owner_alert(uuid, uuid, text, text)', 'EXECUTE'),
  'Step 4 Owner forensic RPCs are executable by authenticated and denied to anon'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.claim_notification_outbox_batch(integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.claim_notification_outbox_batch(integer)', 'EXECUTE'),
  'claim_notification_outbox_batch is revoked from anon and authenticated'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.mark_notification_outbox_result(uuid, text, text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.mark_notification_outbox_result(uuid, text, text)', 'EXECUTE'),
  'mark_notification_outbox_result is revoked from anon and authenticated'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.notification_outbox', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.notification_outbox', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.alerts', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.hotel_activity_logs', 'UPDATE'),
  'Direct UPDATE/SELECT on notification_outbox, alerts, and hotel_activity_logs remains revoked'
);
SELECT ok(
  has_function_privilege('anon', 'public.get_guest_order_status(uuid, integer, uuid[])', 'EXECUTE')
  AND has_function_privilege('anon', 'public.nudge_guest_order(uuid, integer, uuid)', 'EXECUTE'),
  'anon can execute get_guest_order_status and nudge_guest_order'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public._filter_morning_slots(time)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._filter_morning_slots(time)', 'EXECUTE'),
  'internal helper _filter_morning_slots revoked from anon and authenticated'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public._get_active_guest_post_order_sponsor(text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public._get_active_guest_post_order_sponsor(text)', 'EXECUTE'),
  'internal helper _get_active_guest_post_order_sponsor revoked from anon and authenticated'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.orders', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.sponsor_campaigns', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.alerts', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.stays', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.hotels', 'SELECT'),
  'anon has zero direct SELECT privileges on orders, sponsor_campaigns, alerts, stays, and hotels'
);

-- 9. Step 5: Founder Admin enum, sponsor columns, privilege isolation & DPDP constraint
SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'ad_placement' AND e.enumlabel = 'below_queue'
  ),
  'ad_placement enum includes below_queue'
);
SELECT ok(
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sponsor_campaigns' AND column_name = 'provider_mode')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sponsor_campaigns' AND column_name = 'vendor_whatsapp')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sponsor_campaigns' AND column_name = 'updated_at'),
  'sponsor_campaigns includes provider_mode, vendor_whatsapp, and updated_at'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.founder_get_ad_studio_metrics()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_get_ad_studio_metrics()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_upsert_sponsor_campaign(uuid, text, public.ad_placement, text, text, text, text, text, text, boolean, timestamptz, timestamptz)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_upsert_sponsor_campaign(uuid, text, public.ad_placement, text, text, text, text, text, text, boolean, timestamptz, timestamptz)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_toggle_sponsor_campaign(uuid, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_toggle_sponsor_campaign(uuid, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_delete_sponsor_campaign(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_delete_sponsor_campaign(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_get_hotel_habit_pulse()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_get_hotel_habit_pulse()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_get_intercom_and_tripwire_proof()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_get_intercom_and_tripwire_proof()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_get_dpdp_traveler_pool()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_get_dpdp_traveler_pool()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.founder_get_hotel_map_and_duplicates()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.founder_get_hotel_map_and_duplicates()', 'EXECUTE'),
  'All 8 founder_* RPCs are strictly revoked from anon and authenticated'
);
SELECT ok(
  has_function_privilege('anon', 'public.record_sponsor_event(uuid, uuid, uuid, boolean)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.record_sponsor_event(uuid, uuid, uuid, boolean)', 'EXECUTE'),
  'record_sponsor_event is executable by anon and authenticated'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.platform_guests', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.platform_guests', 'SELECT')
  AND EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.platform_guests'::regclass
      AND conname = 'chk_platform_guests_dpdp_raw_phone'
  ),
  'platform_guests remains revoked from anon/authenticated and retains DPDP check constraint'
);
SELECT ok(
  NOT has_table_privilege('anon', 'public.sponsor_impressions', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.sponsor_impressions', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.sponsor_impressions', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.sponsor_impressions', 'DELETE'),
  'sponsor_impressions direct DML remains revoked from anon and authenticated'
);

-- 10. Step 6A: Realtime REPLICA IDENTITY FULL, bookings publication & room lifecycle RPCs
SELECT ok(
  (SELECT relreplident FROM pg_class WHERE oid = 'public.alerts'::regclass) = 'f'
  AND (SELECT relreplident FROM pg_class WHERE oid = 'public.orders'::regclass) = 'f',
  'alerts and orders use REPLICA IDENTITY FULL for reliable Realtime UPDATE filtering'
);
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bookings'
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename IN ('order_contacts', 'platform_guests')
  ),
  'bookings added to supabase_realtime while order_contacts and platform_guests remain excluded'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.add_hotel_room(uuid, text, text, numeric, numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.add_hotel_room(uuid, text, text, numeric, numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.archive_hotel_room(uuid, uuid, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.archive_hotel_room(uuid, uuid, text)', 'EXECUTE'),
  'add_hotel_room and archive_hotel_room executable by authenticated and revoked from anon'
);

-- 11. Step 6B: Unified onboarding, join_hotel_with_code & per-member alert prefs
SELECT ok(
  has_function_privilege('authenticated', 'public.complete_profile_onboarding(text, text, text, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.complete_profile_onboarding(text, text, text, boolean)', 'EXECUTE'),
  'complete_profile_onboarding executable by authenticated and revoked from anon'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.join_hotel_with_code(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.join_hotel_with_code(text)', 'EXECUTE'),
  'join_hotel_with_code executable by authenticated and revoked from anon'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.get_member_alert_preferences(uuid, public.staff_role)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_member_alert_preferences(uuid, public.staff_role)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.update_member_alert_preferences(uuid, public.staff_role, boolean, text, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.update_member_alert_preferences(uuid, public.staff_role, boolean, text, boolean)', 'EXECUTE'),
  'per-member alert preference RPCs executable by authenticated and revoked from anon'
);

-- 12. Step 6C: Guest Register, Hotel Self-Check-in QR, private guest-kyc bucket & Owner Records RPC
SELECT col_not_null('public', 'hotels', 'checkin_short_code', 'hotels.checkin_short_code is NOT NULL');
SELECT ok(
  (SELECT relreplident FROM pg_class WHERE oid = 'public.self_checkin_requests'::regclass) = 'f'
  AND EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'self_checkin_requests'
  )
  AND NOT has_table_privilege('anon', 'public.self_checkin_requests', 'DELETE')
  AND NOT has_table_privilege('authenticated', 'public.self_checkin_requests', 'DELETE'),
  'self_checkin_requests uses REPLICA IDENTITY FULL, is published to Realtime, and revokes DELETE'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.get_owner_checkin_records(uuid, text, integer, date, date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_owner_checkin_records(uuid, text, integer, date, date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.approve_self_checkin_request(uuid, uuid, numeric, numeric, public.payment_mode, integer, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.approve_self_checkin_request(uuid, uuid, numeric, numeric, public.payment_mode, integer, text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.reject_self_checkin_request(uuid, uuid, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.reject_self_checkin_request(uuid, uuid, text)', 'EXECUTE'),
  'Owner/Staff self-check-in & records RPCs executable by authenticated and revoked from anon'
);
SELECT ok(
  has_function_privilege('anon', 'public.resolve_hotel_checkin_qr(text)', 'EXECUTE')
  AND has_function_privilege('anon', 'public.submit_self_checkin_request(text, uuid, text, text, text, text, text, text, timestamptz, timestamptz, text, text, text, text, text, uuid, text, text, boolean, integer, integer, integer, integer)', 'EXECUTE')
  AND has_function_privilege('anon', 'public.get_self_checkin_status(text, uuid)', 'EXECUTE'),
  'Guest self-check-in RPCs are executable by anon'
);
SELECT ok(
  EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'guest-kyc' AND public = false
  ),
  'Private guest-kyc storage bucket exists with public = false'
);

SELECT * FROM finish();
ROLLBACK;
