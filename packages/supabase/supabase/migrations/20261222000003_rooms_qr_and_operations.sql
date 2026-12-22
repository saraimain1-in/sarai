-- 0003: Rooms, Immutable Wall QRs, Bookings, Stays, Return Codes, Menu, Orders & QR Sessions

CREATE TABLE public.rooms (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'standard',
  grid_order INTEGER NOT NULL DEFAULT 0,
  status public.room_status NOT NULL DEFAULT 'vacant',
  floor_rate_off_season NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (floor_rate_off_season >= 0),
  floor_rate_peak_season NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (floor_rate_peak_season >= 0),
  qr_session_version INTEGER NOT NULL DEFAULT 1 CHECK (qr_session_version >= 1),
  consecutive_zero_scan_stays INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_zero_scan_stays >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, label)
);

CREATE INDEX idx_rooms_hotel_grid ON public.rooms (hotel_id, grid_order);

-- Immutable wall QR stickers (renaming rooms.label never changes room_id or short_code)
CREATE TABLE public.qr_shortlinks (
  short_code TEXT PRIMARY KEY,
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL UNIQUE REFERENCES public.rooms(id) ON DELETE CASCADE,
  qr_token UUID NOT NULL UNIQUE DEFAULT pg_catalog.gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_qr_shortlinks_hotel ON public.qr_shortlinks (hotel_id);

-- Upcoming bookings
CREATE TABLE public.bookings (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID REFERENCES public.rooms(id),
  guest_name TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  check_in_date DATE NOT NULL,
  expected_arrival_time TIME,
  planned_checkout_date DATE NOT NULL,
  quoted_tariff NUMERIC(10, 2) NOT NULL CHECK (quoted_tariff >= 0),
  advance_paid NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
  advance_payment_mode public.payment_mode NOT NULL DEFAULT 'unpaid',
  source public.stay_source NOT NULL DEFAULT 'booking',
  status public.booking_status NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_by UUID NOT NULL REFERENCES public.users(id),
  client_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_backfilled BOOLEAN NOT NULL DEFAULT false,
  mutation_uuid UUID UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_booking_dates CHECK (planned_checkout_date >= check_in_date)
);

CREATE INDEX idx_bookings_hotel_checkin_status
  ON public.bookings (hotel_id, check_in_date, status);

-- Active & historical stays
CREATE TABLE public.stays (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id),
  booking_id UUID REFERENCES public.bookings(id),
  guest_name TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  guest_count INTEGER NOT NULL DEFAULT 2 CHECK (guest_count BETWEEN 1 AND 20),
  source public.stay_source NOT NULL DEFAULT 'walk_in',
  nightly_tariff NUMERIC(10, 2) NOT NULL CHECK (nightly_tariff >= 0),
  advance_paid NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
  advance_payment_mode public.payment_mode NOT NULL DEFAULT 'unpaid',
  return_code_id UUID,
  status public.stay_status NOT NULL DEFAULT 'active',
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  planned_checkout_date DATE NOT NULL,
  checked_out_at TIMESTAMPTZ,
  had_qr_activity BOOLEAN NOT NULL DEFAULT false,
  qr_scan_count INTEGER NOT NULL DEFAULT 0 CHECK (qr_scan_count >= 0),
  checked_in_by UUID NOT NULL REFERENCES public.users(id),
  checked_out_by UUID REFERENCES public.users(id),
  client_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_backfilled BOOLEAN NOT NULL DEFAULT false,
  mutation_uuid UUID UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_stays_one_active_per_room
  ON public.stays (room_id)
  WHERE status = 'active';

CREATE INDEX idx_stays_hotel_status ON public.stays (hotel_id, status);
CREATE INDEX idx_stays_hotel_checked_in_by ON public.stays (hotel_id, checked_in_by, status, checked_out_at DESC);

-- Tracked checkout Return Codes (same-day IST redemption blocked in create_checkin)
CREATE TABLE public.return_codes (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  issued_from_stay_id UUID NOT NULL UNIQUE REFERENCES public.stays(id),
  code TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  discount_pct INTEGER NOT NULL CHECK (discount_pct BETWEEN 0 AND 50),
  issued_on_date DATE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  redeemed_by_stay_id UUID REFERENCES public.stays(id),
  redeemed_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, code)
);

CREATE INDEX idx_return_codes_hotel_code ON public.return_codes (hotel_id, code);

ALTER TABLE public.stays
  ADD CONSTRAINT fk_stays_return_code
  FOREIGN KEY (return_code_id) REFERENCES public.return_codes(id);

-- Menu categories & items (department split: kitchen vs room_service)
CREATE TABLE public.menu_categories (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, name)
);

CREATE TABLE public.menu_items (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.menu_categories(id),
  name TEXT NOT NULL,
  description TEXT,
  price NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
  dietary public.dietary_type NOT NULL DEFAULT 'veg',
  department public.order_department NOT NULL DEFAULT 'kitchen',
  is_available BOOLEAN NOT NULL DEFAULT true,
  is_morning_preorder_eligible BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_menu_items_hotel_dept ON public.menu_items (hotel_id, department, is_available);

-- Orders (Refinement 1: NO wifi_unlock rows, NO guest phone numbers here for safe Kitchen Realtime)
CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id),
  stay_id UUID REFERENCES public.stays(id),
  department public.order_department NOT NULL,
  delivery_mode public.delivery_mode NOT NULL DEFAULT 'live',
  request_kind TEXT NOT NULL CHECK (request_kind IN ('food_order', 'room_service_request', 'waiter_call')),
  status public.order_status NOT NULL DEFAULT 'new',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  note TEXT,
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  scheduled_slot TEXT,
  nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
  last_nudged_at TIMESTAMPTZ,
  idempotency_key UUID UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_orders_delivery_mode_slot CHECK (
    (delivery_mode = 'morning_scheduled' AND scheduled_slot IS NOT NULL AND department = 'kitchen')
    OR (delivery_mode = 'live' AND scheduled_slot IS NULL)
  )
);

CREATE INDEX idx_orders_hotel_status_dept ON public.orders (hotel_id, status, department);
CREATE INDEX idx_orders_hotel_created_desc ON public.orders (hotel_id, created_at DESC);
CREATE INDEX idx_orders_room_unattached ON public.orders (room_id, created_at DESC) WHERE stay_id IS NULL;

-- Isolated order contact PII (Owner + Front Desk ONLY; Kitchen receives 0 rows)
CREATE TABLE public.order_contacts (
  order_id UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_contacts_hotel ON public.order_contacts (hotel_id);

-- Guest QR sessions (tracks Wi-Fi unlocks without inflating orders or ringing Kitchen/Desk)
CREATE TABLE public.qr_sessions (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id),
  qr_session_version INTEGER NOT NULL,
  guest_name TEXT NOT NULL,
  guest_phone_e164 TEXT NOT NULL,
  sarai_marketing_opt_in BOOLEAN NOT NULL DEFAULT false,
  wifi_unlocked_at TIMESTAMPTZ,
  wifi_unlock_count INTEGER NOT NULL DEFAULT 0 CHECK (wifi_unlock_count >= 0),
  last_action_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, qr_session_version, guest_phone_e164)
);

CREATE INDEX idx_qr_sessions_hotel_room ON public.qr_sessions (hotel_id, room_id);
