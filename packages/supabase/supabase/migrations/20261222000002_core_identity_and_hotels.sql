-- 0002: Core Identity, Hotels, Additive Memberships & Device Pairing

-- Server-only configuration table (pepper for DPDP SHA-256 phone hashing, etc.)
CREATE TABLE public.private_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Local dev default; override with a 64-char random secret in production via service_role.
INSERT INTO public.private_config (key, value)
VALUES ('phone_hash_pepper', 'local-dev-sarai-pepper-change-in-production')
ON CONFLICT (key) DO NOTHING;

-- Global user profiles bound to auth.users
CREATE TABLE public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_e164 TEXT UNIQUE,
  full_name TEXT NOT NULL,
  recovery_email TEXT,
  recovery_code_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Properties
CREATE TABLE public.hotels (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  name TEXT NOT NULL,
  corridor_zone TEXT NOT NULL DEFAULT 'dhanaulti',
  city TEXT NOT NULL DEFAULT 'Dhanaulti',
  state TEXT NOT NULL DEFAULT 'Uttarakhand',
  reception_phone TEXT,
  wifi_ssid TEXT,
  wifi_password TEXT,
  active_season public.season_mode NOT NULL DEFAULT 'off_season',
  grace_window_minutes INTEGER NOT NULL DEFAULT 10 CHECK (grace_window_minutes BETWEEN 1 AND 60),
  checkout_cutoff_time TIME NOT NULL DEFAULT '11:00:00',
  overstay_escalation_time TIME NOT NULL DEFAULT '14:00:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  accepting_live_orders BOOLEAN NOT NULL DEFAULT true,
  night_lock_updated_at TIMESTAMPTZ,
  night_lock_updated_by UUID REFERENCES public.users(id),
  return_code_discount_pct INTEGER NOT NULL DEFAULT 10 CHECK (return_code_discount_pct BETWEEN 0 AND 50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Multi-tenant additive memberships (supports pre-invites with nullable user_id)
CREATE TABLE public.hotel_memberships (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  invited_phone_e164 TEXT,
  display_name TEXT NOT NULL DEFAULT '',
  role public.staff_role NOT NULL,
  status public.membership_status NOT NULL DEFAULT 'active',
  staff_phone_e164 TEXT,
  pin_hash TEXT,
  pin_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (pin_failed_attempts >= 0),
  pin_locked_until TIMESTAMPTZ,
  device_id TEXT,
  fcm_token TEXT,
  telegram_chat_id TEXT,
  alert_prefs JSONB NOT NULL DEFAULT '{"fcm": true, "telegram": true, "crimson_alarm": true}'::jsonb,
  invited_by UUID REFERENCES public.users(id),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_membership_active_requires_user CHECK (
    (status = 'active' AND user_id IS NOT NULL)
    OR status IN ('invited', 'revoked')
  )
);

CREATE UNIQUE INDEX uq_memberships_user_hotel_role
  ON public.hotel_memberships (hotel_id, user_id, role)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX uq_memberships_invited_phone_role
  ON public.hotel_memberships (hotel_id, invited_phone_e164, role)
  WHERE status = 'invited' AND invited_phone_e164 IS NOT NULL;

CREATE INDEX idx_memberships_user_status
  ON public.hotel_memberships (user_id, status)
  WHERE user_id IS NOT NULL;

CREATE INDEX idx_memberships_hotel_role_status
  ON public.hotel_memberships (hotel_id, role, status);

-- 15-minute 6-digit device pairing codes for Front Desk & Kitchen
CREATE TABLE public.device_pairing_codes (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  membership_id UUID NOT NULL REFERENCES public.hotel_memberships(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_pairing_codes_membership_active
  ON public.device_pairing_codes (membership_id, expires_at DESC)
  WHERE consumed_at IS NULL;
