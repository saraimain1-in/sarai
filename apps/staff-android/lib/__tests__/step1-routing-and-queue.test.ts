import { describe, expect, it } from "vitest";
import type { OwnerHomePayload } from "@sarai/shared";
import { buildOwnerActionQueue } from "../action-queue";
import {
  buildRoomsFromPreset,
  filterMatrixRooms,
  validateUniqueRoomLabels,
  type MatrixRoomItem,
} from "../room-presets";
import {
  isPublicPathname,
  resolvePostAuthRoute,
  type OwnerMembershipSummary,
  type StaffMembershipSummary,
} from "../routing";

const HOTEL_1: OwnerMembershipSummary = {
  membership_id: "m1",
  hotel_id: "11111111-1111-4111-8111-111111111111",
  hotel_name: "Hotel Midway",
  city: "Dhanaulti",
  active_season: "off_season",
  occupied_rooms: 3,
  total_rooms: 10,
  open_alerts_count: 1,
};

const HOTEL_2: OwnerMembershipSummary = {
  ...HOTEL_1,
  membership_id: "m2",
  hotel_id: "22222222-2222-4222-8222-222222222222",
  hotel_name: "Hotel Pine View",
};

const STAFF_1: StaffMembershipSummary = {
  membership_id: "ms1",
  hotel_id: HOTEL_1.hotel_id,
  hotel_name: "Hotel Midway",
  role: "front_desk",
};

describe("Post-auth routing state machine (with Invited Staff & Co-Owner guards)", () => {
  it("routes unauthenticated users to welcome", () => {
    expect(
      resolvePostAuthRoute({
        hasSession: false,
        recoverySetupCompleted: false,
        ownerMemberships: [],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/(auth)/welcome");
  });

  it("routes staff-only memberships to Front Desk home or Kitchen KDS, and paired devices through staff-pin", () => {
    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: false,
        ownerMemberships: [],
        staffMemberships: [STAFF_1],
        activeHotelId: null,
      }),
    ).toBe("/(desk)/home");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: false,
        ownerMemberships: [],
        staffMemberships: [{ ...STAFF_1, role: "kitchen" }],
        activeHotelId: null,
      }),
    ).toBe("/(kitchen)/kds");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: false,
        ownerMemberships: [],
        staffMemberships: [],
        activeHotelId: null,
        pairedDevice: {
          deviceId: "dev-1",
          membershipId: "ms1",
          hotelId: HOTEL_1.hotel_id,
          hotelName: "Hotel Midway",
          role: "front_desk",
          displayName: "Reception",
        },
        pinUnlocked: false,
      }),
    ).toBe("/(auth)/staff-pin");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: false,
        ownerMemberships: [],
        staffMemberships: [],
        activeHotelId: null,
        pairedDevice: {
          deviceId: "dev-1",
          membershipId: "ms2",
          hotelId: HOTEL_1.hotel_id,
          hotelName: "Hotel Midway",
          role: "kitchen",
          displayName: "Kitchen",
        },
        pinUnlocked: true,
      }),
    ).toBe("/(kitchen)/kds");
  });

  it("forces Owner recovery setup before hotel creation or home (including pre-invited Co-Owner)", () => {
    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: false,
        ownerMemberships: [HOTEL_1],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/(auth)/recovery-setup");
  });

  it("routes 0 owner -> create-hotel, 1 owner -> home, 2+ owners -> portfolio-hub", () => {
    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/(onboarding)/create-hotel");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [HOTEL_1],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/(owner)/home");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [HOTEL_1, HOTEL_2],
        staffMemberships: [],
        activeHotelId: null,
      }),
    ).toBe("/portfolio-hub");

    expect(
      resolvePostAuthRoute({
        hasSession: true,
        recoverySetupCompleted: true,
        ownerMemberships: [HOTEL_1, HOTEL_2],
        staffMemberships: [],
        activeHotelId: HOTEL_2.hotel_id,
      }),
    ).toBe("/(owner)/home");
  });
});

describe("Deterministic Owner Action Queue priority", () => {
  const basePayload: OwnerHomePayload = {
    role: "owner",
    hotel_id: HOTEL_1.hotel_id,
    reception_phone: "+919800000001",
    accepting_live_orders: true,
    active_season: "off_season",
    snapshot: {
      logged_revenue_today: 12000,
      occupied_rooms: 3,
      total_rooms: 10,
      active_kitchen_orders: 1,
      active_room_service_orders: 0,
    },
    setup_counts: {
      menu_items_count: 0,
      non_owner_staff_count: 0,
    },
    alerts: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        room_id: "44444444-4444-4444-8444-444444444444",
        room_label: "104",
        trigger_phone_e164: "+919876543210",
        order_id: null,
        alert_type: "unregistered_qr_activity",
        severity: "crimson",
        status: "open",
        summary: "Room 104 QR activity while vacant",
        action_count: 2,
        grace_expires_at: null,
        created_at: "2026-12-22T06:00:00.000Z",
      },
    ],
    upcoming_bookings: [
      {
        id: "55555555-5555-4555-8555-555555555555",
        room_id: null,
        guest_name: "Rahul Verma",
        guest_phone_e164: "+919876543210",
        check_in_date: "2026-12-23",
        expected_arrival_time: "14:00",
        planned_checkout_date: "2026-12-25",
        quoted_tariff: 2500,
        advance_paid: 1000,
        status: "confirmed",
      },
    ],
    rooms: [],
    sponsor_card: null,
  };

  it("orders ALERT -> SETUP (menu & staff) -> UPCOMING strictly", () => {
    const queue = buildOwnerActionQueue(basePayload);
    expect(queue.map((c) => c.kind)).toEqual(["alert", "setup", "setup", "upcoming"]);
    expect(queue[1]!.title).toBe("Add Kitchen Menu");
    expect(queue[2]!.title).toBe("Add Your Staff");
  });

  it("auto-removes SETUP cards once menu and staff exist, and shows ALL CLEAR when empty", () => {
    const completed = buildOwnerActionQueue({
      ...basePayload,
      alerts: [],
      upcoming_bookings: [],
      setup_counts: { menu_items_count: 72, non_owner_staff_count: 2 },
    });
    expect(completed.length).toBe(1);
    expect(completed[0]!.kind).toBe("all_clear");
  });
});

describe("Room presets & 2xN matrix filters", () => {
  it("builds 101-110, G1-G4, and custom presets and rejects duplicate labels", () => {
    const midway = buildRoomsFromPreset("numeric_101", 10);
    expect(midway.length).toBe(10);
    expect(midway[0]!.label).toBe("101");
    expect(midway[9]!.label).toBe("110");
    expect(validateUniqueRoomLabels(midway)).toBeNull();

    const gRooms = buildRoomsFromPreset("ground_g1", 4);
    expect(gRooms.map((r) => r.label)).toEqual(["G1", "G2", "G3", "G4"]);

    expect(
      validateUniqueRoomLabels([{ label: "101" }, { label: "101" }]),
    ).toContain("Duplicate");
  });

  it("filters rooms accurately by all | flagged | occupied | vacant", () => {
    const rooms: MatrixRoomItem[] = [
      { id: "1", label: "101", tier: "deluxe", status: "occupied", grid_order: 0, active_stay_id: "s1", active_guest_name: "Vikram", has_open_alert: false },
      { id: "2", label: "102", tier: "deluxe", status: "vacant", grid_order: 1, active_stay_id: null, active_guest_name: null, has_open_alert: false },
      { id: "3", label: "104", tier: "deluxe", status: "vacant", grid_order: 2, active_stay_id: null, active_guest_name: null, has_open_alert: true },
    ];
    expect(filterMatrixRooms(rooms, "all").length).toBe(3);
    expect(filterMatrixRooms(rooms, "flagged").map((r) => r.label)).toEqual(["104"]);
    expect(filterMatrixRooms(rooms, "occupied").map((r) => r.label)).toEqual(["101"]);
    expect(filterMatrixRooms(rooms, "vacant").map((r) => r.label)).toEqual(["102", "104"]);
  });
});

describe("isPublicPathname auth session guard", () => {
  it("treats only unauthenticated and hardware test routes as public", () => {
    expect(isPublicPathname("/")).toBe(true);
    expect(isPublicPathname("/welcome")).toBe(true);
    expect(isPublicPathname("/phone-otp")).toBe(true);
    expect(isPublicPathname("/staff-pair")).toBe(true);
    expect(isPublicPathname("/staff-pin")).toBe(true);
    expect(isPublicPathname("/staff-pair-stub")).toBe(true);
    expect(isPublicPathname("/hardware-spike")).toBe(true);
    expect(isPublicPathname("/incoming-ring")).toBe(true);

    expect(isPublicPathname("/home")).toBe(false);
    expect(isPublicPathname("/settings")).toBe(false);
    expect(isPublicPathname("/portfolio-hub")).toBe(false);
    expect(isPublicPathname("/staff-handoff")).toBe(false);
    expect(isPublicPathname("/create-hotel")).toBe(false);
    expect(isPublicPathname("/recovery-setup")).toBe(false);
  });
});
