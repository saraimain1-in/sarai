// Placeholder database type definitions for Checkpoint 0B-1.
// Replaced in Checkpoint 0B-2 by: pnpm db:types

export type StaffRole = "owner" | "front_desk" | "kitchen";
export type MembershipStatus = "invited" | "active" | "revoked";
export type SeasonMode = "off_season" | "peak_season";
export type RoomStatus = "vacant" | "occupied" | "cleaning" | "maintenance";
export type StayStatus = "active" | "checked_out";
export type StaySource =
  | "walk_in"
  | "booking"
  | "ota_mmt"
  | "ota_booking"
  | "ota_other"
  | "direct_repeat";
export type PaymentMode = "cash" | "upi" | "ota_prepaid" | "card" | "unpaid";
export type BookingStatus = "confirmed" | "checked_in" | "cancelled" | "no_show";
export type OrderDepartment = "kitchen" | "room_service";
export type DeliveryMode = "live" | "morning_scheduled";
export type OrderStatus =
  | "new"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled";
export type AlertSeverity = "info" | "amber" | "crimson";
export type AlertStatus =
  | "pending_grace"
  | "open"
  | "resolved_auto"
  | "acknowledged"
  | "false_alarm_whitelisted";
export type AlertType =
  | "unregistered_qr_activity"
  | "below_floor_tariff"
  | "short_stay_under_8h"
  | "phone_mismatch_occupied"
  | "overstay_or_resold_room"
  | "unresolved_overstay"
  | "zero_scan_room_streak"
  | "zero_scan_staff_ratio"
  | "tariff_or_advance_reduced"
  | "return_code_redeemed"
  | "room_renamed"
  | "offline_backfill_detected"
  | "menu_price_changed";
export type DietaryType = "veg" | "non_veg" | "egg";
export type AdPlacement = "below_rooms";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: {
      staff_role: StaffRole;
      membership_status: MembershipStatus;
      season_mode: SeasonMode;
      room_status: RoomStatus;
      stay_status: StayStatus;
      stay_source: StaySource;
      payment_mode: PaymentMode;
      booking_status: BookingStatus;
      order_department: OrderDepartment;
      delivery_mode: DeliveryMode;
      order_status: OrderStatus;
      alert_severity: AlertSeverity;
      alert_status: AlertStatus;
      alert_type: AlertType;
      dietary_type: DietaryType;
      ad_placement: AdPlacement;
    };
    CompositeTypes: Record<string, never>;
  };
}
