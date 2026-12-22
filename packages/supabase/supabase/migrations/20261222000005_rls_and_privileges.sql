-- 0005: Row-Level Security Policies & Explicit Least-Privilege Revocations

-- Enable RLS on EVERY table in public
ALTER TABLE public.private_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotel_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_pairing_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_shortlinks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.return_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desk_nudges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whitelisted_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotel_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offline_mutation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sponsor_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sponsor_impressions ENABLE ROW LEVEL SECURITY;

-- SECURITY DEFINER RLS helper functions (strict search_path)
CREATE OR REPLACE FUNCTION public.is_hotel_member(p_hotel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hotel_memberships hm
    WHERE hm.hotel_id = p_hotel_id
      AND hm.user_id = auth.uid()
      AND hm.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.has_hotel_role(p_hotel_id UUID, p_roles public.staff_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hotel_memberships hm
    WHERE hm.hotel_id = p_hotel_id
      AND hm.user_id = auth.uid()
      AND hm.status = 'active'
      AND hm.role = ANY (p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_hotel_owner(p_hotel_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.has_hotel_role(p_hotel_id, ARRAY['owner']::public.staff_role[]);
$$;

REVOKE ALL ON FUNCTION public.is_hotel_member(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_hotel_role(UUID, public.staff_role[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_hotel_owner(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_hotel_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_hotel_role(UUID, public.staff_role[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_hotel_owner(UUID) TO authenticated;

-- Revoke ALL privileges on server-only tables from anon & authenticated
REVOKE ALL ON TABLE
  public.private_config,
  public.platform_guests,
  public.notification_outbox,
  public.device_pairing_codes
FROM PUBLIC, anon, authenticated;

-- Revoke ALL direct DML (INSERT, UPDATE, DELETE) on all operational & audit tables
-- Mutations MUST go through audited SECURITY DEFINER RPCs.
REVOKE ALL ON TABLE
  public.users,
  public.hotels,
  public.hotel_memberships,
  public.rooms,
  public.qr_shortlinks,
  public.bookings,
  public.stays,
  public.return_codes,
  public.menu_categories,
  public.menu_items,
  public.orders,
  public.order_contacts,
  public.qr_sessions,
  public.alerts,
  public.desk_nudges,
  public.whitelisted_phones,
  public.hotel_activity_logs,
  public.offline_mutation_receipts,
  public.app_releases,
  public.sponsor_campaigns,
  public.sponsor_impressions
FROM PUBLIC, anon, authenticated;

-- Re-grant strictly SELECT to authenticated (further scoped by RLS policies below)
GRANT SELECT ON TABLE
  public.users,
  public.hotels,
  public.hotel_memberships,
  public.rooms,
  public.qr_shortlinks,
  public.bookings,
  public.stays,
  public.return_codes,
  public.menu_categories,
  public.menu_items,
  public.orders,
  public.order_contacts,
  public.qr_sessions,
  public.alerts,
  public.desk_nudges,
  public.whitelisted_phones,
  public.hotel_activity_logs,
  public.offline_mutation_receipts,
  public.app_releases,
  public.sponsor_campaigns
TO authenticated;

-- Allow authenticated owners/viewers to record sponsor impressions only via explicit INSERT later if needed;
-- keep locked down in 0B-2.

-- =========================================================================
-- RLS SELECT POLICIES
-- =========================================================================

-- Global users: self only
CREATE POLICY users_select_self ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid());

-- Hotels: any active member
CREATE POLICY hotels_select_member ON public.hotels
  FOR SELECT TO authenticated
  USING (public.is_hotel_member(id));

-- Memberships: own row OR active owner of the hotel
CREATE POLICY memberships_select_self_or_owner ON public.hotel_memberships
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_hotel_owner(hotel_id));

-- Menu: all active hotel members (needed for Kitchen stock view)
CREATE POLICY menu_categories_select_member ON public.menu_categories
  FOR SELECT TO authenticated
  USING (public.is_hotel_member(hotel_id));

CREATE POLICY menu_items_select_member ON public.menu_items
  FOR SELECT TO authenticated
  USING (public.is_hotel_member(hotel_id));

-- Rooms, QRs, Stays, Bookings, Return Codes, Order Contacts, Desk Nudges, QR Sessions:
-- Owner & Front Desk ONLY (Kitchen receives 0 rows)
CREATE POLICY rooms_select_owner_desk ON public.rooms
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY qr_shortlinks_select_owner_desk ON public.qr_shortlinks
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY bookings_select_owner_desk ON public.bookings
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY stays_select_owner_desk ON public.stays
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY return_codes_select_owner_desk ON public.return_codes
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY order_contacts_select_owner_desk ON public.order_contacts
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY desk_nudges_select_owner_desk ON public.desk_nudges
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

CREATE POLICY qr_sessions_select_owner_desk ON public.qr_sessions
  FOR SELECT TO authenticated
  USING (public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[]));

-- Orders: Owner & Front Desk see all; Kitchen sees ONLY department = 'kitchen' (zero PII on table)
CREATE POLICY orders_select_role_department ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.has_hotel_role(hotel_id, ARRAY['owner', 'front_desk']::public.staff_role[])
    OR (
      public.has_hotel_role(hotel_id, ARRAY['kitchen']::public.staff_role[])
      AND department = 'kitchen'
    )
  );

-- Anti-pilferage secrets: Owner ONLY (Front Desk & Kitchen receive 0 rows)
CREATE POLICY alerts_select_owner_only ON public.alerts
  FOR SELECT TO authenticated
  USING (public.is_hotel_owner(hotel_id));

CREATE POLICY hotel_activity_logs_select_owner_only ON public.hotel_activity_logs
  FOR SELECT TO authenticated
  USING (public.is_hotel_owner(hotel_id));

CREATE POLICY whitelisted_phones_select_owner_only ON public.whitelisted_phones
  FOR SELECT TO authenticated
  USING (public.is_hotel_owner(hotel_id));

CREATE POLICY offline_receipts_select_owner_only ON public.offline_mutation_receipts
  FOR SELECT TO authenticated
  USING (public.is_hotel_owner(hotel_id));

-- Sponsor campaigns: active Owners only (zero ads on Front Desk & Kitchen)
CREATE POLICY sponsor_campaigns_select_owner_only ON public.sponsor_campaigns
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.hotel_memberships hm
      WHERE hm.user_id = auth.uid()
        AND hm.role = 'owner'
        AND hm.status = 'active'
    )
  );

-- App releases: readable by authenticated devices for native APK self-update checks
CREATE POLICY app_releases_select_authenticated ON public.app_releases
  FOR SELECT TO authenticated
  USING (true);
