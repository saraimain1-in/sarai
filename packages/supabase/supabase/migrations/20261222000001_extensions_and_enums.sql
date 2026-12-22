-- 0001: Extensions and Domain Enums for Sarai Desk

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE TYPE public.staff_role AS ENUM ('owner', 'front_desk', 'kitchen');
CREATE TYPE public.membership_status AS ENUM ('invited', 'active', 'revoked');
CREATE TYPE public.season_mode AS ENUM ('off_season', 'peak_season');
CREATE TYPE public.room_status AS ENUM ('vacant', 'occupied', 'cleaning', 'maintenance');
CREATE TYPE public.stay_status AS ENUM ('active', 'checked_out');
CREATE TYPE public.stay_source AS ENUM (
  'walk_in',
  'booking',
  'ota_mmt',
  'ota_booking',
  'ota_other',
  'direct_repeat'
);
CREATE TYPE public.payment_mode AS ENUM ('cash', 'upi', 'ota_prepaid', 'card', 'unpaid');
CREATE TYPE public.booking_status AS ENUM ('confirmed', 'checked_in', 'cancelled', 'no_show');
CREATE TYPE public.order_department AS ENUM ('kitchen', 'room_service');
CREATE TYPE public.delivery_mode AS ENUM ('live', 'morning_scheduled');
CREATE TYPE public.order_status AS ENUM ('new', 'preparing', 'ready', 'delivered', 'cancelled');
CREATE TYPE public.dietary_type AS ENUM ('veg', 'non_veg', 'egg');
CREATE TYPE public.alert_severity AS ENUM ('info', 'amber', 'crimson');
CREATE TYPE public.alert_status AS ENUM (
  'pending_grace',
  'open',
  'resolved_auto',
  'acknowledged',
  'false_alarm_whitelisted'
);
CREATE TYPE public.alert_type AS ENUM (
  'unregistered_qr_activity',
  'below_floor_tariff',
  'short_stay_under_8h',
  'phone_mismatch_occupied',
  'overstay_or_resold_room',
  'unresolved_overstay',
  'zero_scan_room_streak',
  'zero_scan_staff_ratio',
  'tariff_or_advance_reduced',
  'return_code_redeemed',
  'room_renamed',
  'offline_backfill_detected',
  'menu_price_changed'
);
CREATE TYPE public.ad_placement AS ENUM ('below_rooms', 'disabled');
