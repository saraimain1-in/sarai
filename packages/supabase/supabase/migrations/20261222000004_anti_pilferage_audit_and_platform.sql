-- 0004: Anti-Pilferage Alerts, Desk Nudges, Immutable Audit Logs, Offline Receipts, DPDP Vault & Outbox

CREATE TABLE public.alerts (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID REFERENCES public.rooms(id),
  stay_id UUID REFERENCES public.stays(id),
  alert_type public.alert_type NOT NULL,
  severity public.alert_severity NOT NULL,
  status public.alert_status NOT NULL,
  trigger_phone_e164 TEXT,
  grace_expires_at TIMESTAMPTZ,
  action_count INTEGER NOT NULL DEFAULT 1 CHECK (action_count >= 1),
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved_by UUID REFERENCES public.users(id),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hard DB guarantees for incident deduplication
CREATE UNIQUE INDEX uq_alerts_open_unregistered_per_room
  ON public.alerts (hotel_id, room_id)
  WHERE alert_type = 'unregistered_qr_activity' AND status IN ('pending_grace', 'open');

CREATE UNIQUE INDEX uq_alerts_open_unresolved_overstay_per_stay
  ON public.alerts (hotel_id, stay_id)
  WHERE alert_type = 'unresolved_overstay' AND status = 'open';

CREATE UNIQUE INDEX uq_alerts_open_overstay_resold_per_stay
  ON public.alerts (hotel_id, stay_id)
  WHERE alert_type = 'overstay_or_resold_room' AND status = 'open';

CREATE UNIQUE INDEX uq_alerts_open_phone_mismatch_per_stay
  ON public.alerts (hotel_id, stay_id, trigger_phone_e164)
  WHERE alert_type = 'phone_mismatch_occupied' AND status = 'open';

CREATE INDEX idx_alerts_hotel_status_created ON public.alerts (hotel_id, status, created_at DESC);
CREATE INDEX idx_alerts_pending_grace_exp ON public.alerts (grace_expires_at) WHERE status = 'pending_grace';

-- Polite operational prompts for Front Desk (keeps Owner's alerts table completely hidden)
CREATE TABLE public.desk_nudges (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id),
  stay_id UUID REFERENCES public.stays(id),
  nudge_type TEXT NOT NULL CHECK (nudge_type IN ('vacant_qr_checkin', 'overstay_checkout_due')),
  message TEXT NOT NULL,
  is_resolved BOOLEAN NOT NULL DEFAULT false,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_desk_nudges_open_vacant_qr
  ON public.desk_nudges (hotel_id, room_id)
  WHERE nudge_type = 'vacant_qr_checkin' AND is_resolved = false;

CREATE UNIQUE INDEX uq_desk_nudges_open_overstay
  ON public.desk_nudges (hotel_id, stay_id)
  WHERE nudge_type = 'overstay_checkout_due' AND is_resolved = false;

CREATE INDEX idx_desk_nudges_hotel_open ON public.desk_nudges (hotel_id, is_resolved, created_at DESC);

-- False-alarm phone whitelist (Owner-only)
CREATE TABLE public.whitelisted_phones (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  reason TEXT NOT NULL,
  added_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, phone_e164)
);

-- Immutable forensic timeline (Owner-only SELECT, no UPDATE/DELETE allowed)
CREATE TABLE public.hotel_activity_logs (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID REFERENCES public.rooms(id),
  stay_id UUID REFERENCES public.stays(id),
  actor_user_id UUID REFERENCES public.users(id),
  actor_role public.staff_role,
  event_type TEXT NOT NULL,
  severity public.alert_severity NOT NULL DEFAULT 'info',
  summary TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_recorded_at TIMESTAMPTZ,
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_backfilled BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_activity_logs_hotel_created_desc
  ON public.hotel_activity_logs (hotel_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_activity_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'hotel_activity_logs is append-only and cannot be modified or deleted'
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_hotel_activity_logs_immutable
  BEFORE UPDATE OR DELETE ON public.hotel_activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_activity_log_mutation();

-- Idempotent offline mutation receipts
CREATE TABLE public.offline_mutation_receipts (
  mutation_uuid UUID PRIMARY KEY,
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  actor_user_id UUID NOT NULL REFERENCES public.users(id),
  mutation_type TEXT NOT NULL,
  client_recorded_at TIMESTAMPTZ NOT NULL,
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_backfilled BOOLEAN NOT NULL DEFAULT false,
  result_payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_offline_receipts_hotel_received
  ON public.offline_mutation_receipts (hotel_id, server_received_at DESC);

-- DPDP-compliant cross-hotel corridor guest vault (service_role / founder-admin ONLY)
CREATE TABLE public.platform_guests (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  phone_sha256 TEXT NOT NULL UNIQUE,
  raw_phone_e164 TEXT,
  guest_name TEXT,
  sarai_marketing_opt_in BOOLEAN NOT NULL DEFAULT false,
  opt_in_recorded_at TIMESTAMPTZ,
  opt_in_hotel_id UUID REFERENCES public.hotels(id),
  corridor_stay_count INTEGER NOT NULL DEFAULT 1 CHECK (corridor_stay_count >= 1),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_platform_guests_dpdp_raw_phone CHECK (
    (sarai_marketing_opt_in = true AND raw_phone_e164 IS NOT NULL)
    OR (sarai_marketing_opt_in = false AND raw_phone_e164 IS NULL)
  )
);

-- Transactional notification fan-out queue (FCM + Telegram)
CREATE TABLE public.notification_outbox (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  alert_id UUID REFERENCES public.alerts(id),
  order_id UUID REFERENCES public.orders(id),
  channel TEXT NOT NULL CHECK (channel IN ('fcm_owner', 'telegram_owner', 'fcm_desk', 'fcm_kitchen')),
  recipient_user_id UUID REFERENCES public.users(id),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);

CREATE INDEX idx_notification_outbox_hotel_status
  ON public.notification_outbox (hotel_id, status, created_at DESC);

-- Native APK self-updater manifest
CREATE TABLE public.app_releases (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  platform TEXT NOT NULL DEFAULT 'android',
  version_name TEXT NOT NULL,
  version_code INTEGER NOT NULL UNIQUE CHECK (version_code >= 1),
  apk_url TEXT NOT NULL,
  sha256_checksum TEXT NOT NULL,
  is_mandatory BOOLEAN NOT NULL DEFAULT false,
  release_notes TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sponsor campaigns (Owner home below_rooms only; zero ads on Kitchen/Desk)
CREATE TABLE public.sponsor_campaigns (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  corridor_zone TEXT NOT NULL DEFAULT 'dhanaulti',
  placement public.ad_placement NOT NULL DEFAULT 'below_rooms',
  headline TEXT NOT NULL,
  body TEXT NOT NULL,
  cta_label TEXT NOT NULL,
  cta_url TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.sponsor_impressions (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.sponsor_campaigns(id) ON DELETE CASCADE,
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  viewer_user_id UUID REFERENCES public.users(id),
  clicked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sponsor_impressions_hotel_created
  ON public.sponsor_impressions (hotel_id, created_at DESC);
