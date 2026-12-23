import type { PairedStaffDevice } from "./staff-device";

export interface OwnerMembershipSummary {
  membership_id: string;
  hotel_id: string;
  hotel_name: string;
  city: string;
  active_season: "off_season" | "peak_season";
  occupied_rooms: number;
  total_rooms: number;
  open_alerts_count: number;
}

export interface StaffMembershipSummary {
  membership_id: string;
  hotel_id: string;
  hotel_name: string;
  role: "front_desk" | "kitchen";
  city?: string;
  display_name?: string;
  occupied_rooms?: number;
  total_rooms?: number;
  active_orders_count?: number;
}

export interface ActiveMembershipSelection {
  membership_id: string;
  hotel_id: string;
  role: "owner" | "front_desk" | "kitchen";
}

export interface PostAuthRoutingInput {
  hasSession: boolean;
  recoverySetupCompleted: boolean;
  ownerMemberships: OwnerMembershipSummary[];
  staffMemberships: StaffMembershipSummary[];
  activeHotelId: string | null;
  activeSelection?: ActiveMembershipSelection | null;
  pairedDevice?: PairedStaffDevice | null;
  pinUnlocked?: boolean;
}

export type PostAuthRoute =
  | "/(auth)/welcome"
  | "/(auth)/staff-pin"
  | "/(desk)/home"
  | "/(kitchen)/kds"
  | "/staff-handoff"
  | "/(auth)/recovery-setup"
  | "/(onboarding)/create-hotel"
  | "/(owner)/home"
  | "/portfolio-hub";

/**
 * Deterministic post-authentication router (FB-Page-style unified hub).
 *
 * - Unauthenticated -> welcome
 * - Legacy paired device without PIN unlock -> staff-pin
 * - Profile onboarding not completed yet -> recovery-setup (email is skippable)
 * - Explicit activeSelection matching a live membership -> that role's dashboard
 * - Otherwise -> ALWAYS /portfolio-hub (0, 1, or N properties across Owner/Desk/Kitchen).
 *   "Tell us about your hotel" lives strictly inside "Add Your Hotel" — never forced on login!
 */
export function resolvePostAuthRoute(state: PostAuthRoutingInput): PostAuthRoute {
  if (!state.hasSession) {
    return "/(auth)/welcome";
  }

  if (state.pairedDevice && !state.pinUnlocked) {
    return "/(auth)/staff-pin";
  }

  if (state.pairedDevice && state.pinUnlocked) {
    return state.pairedDevice.role === "kitchen"
      ? "/(kitchen)/kds"
      : "/(desk)/home";
  }

  if (!state.recoverySetupCompleted) {
    return "/(auth)/recovery-setup";
  }

  if (state.activeSelection) {
    if (
      state.activeSelection.role === "owner" &&
      state.ownerMemberships.some(
        (m) =>
          m.hotel_id === state.activeSelection!.hotel_id &&
          m.membership_id === state.activeSelection!.membership_id,
      )
    ) {
      return "/(owner)/home";
    }
    if (
      state.activeSelection.role !== "owner" &&
      state.staffMemberships.some(
        (m) =>
          m.hotel_id === state.activeSelection!.hotel_id &&
          m.membership_id === state.activeSelection!.membership_id &&
          m.role === state.activeSelection!.role,
      )
    ) {
      return state.activeSelection.role === "kitchen"
        ? "/(kitchen)/kds"
        : "/(desk)/home";
    }
  }

  return "/portfolio-hub";
}

const PUBLIC_PATHNAMES = new Set<string>([
  "/",
  "/welcome",
  "/phone-otp",
  "/staff-pair",
  "/staff-pair-stub",
  "/staff-pin",
  "/hardware-spike",
  "/incoming-ring",
]);

export function isPublicPathname(pathname: string): boolean {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");
  return PUBLIC_PATHNAMES.has(normalized);
}
