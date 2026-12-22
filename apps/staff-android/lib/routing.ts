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
}

export interface PostAuthRoutingInput {
  hasSession: boolean;
  recoverySetupCompleted: boolean;
  ownerMemberships: OwnerMembershipSummary[];
  staffMemberships: StaffMembershipSummary[];
  activeHotelId: string | null;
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
 * Deterministic post-authentication router.
 *
 * - Unauthenticated -> welcome
 * - Paired staff device without PIN unlock -> daily 4-digit PIN screen
 * - Staff-only membership (0 owner memberships) -> Front Desk home or Kitchen KDS
 * - Owner -> recovery-setup -> create-hotel / home / portfolio-hub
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

  if (state.ownerMemberships.length === 0 && state.staffMemberships.length > 0) {
    const primary = state.staffMemberships[0]!;
    return primary.role === "kitchen" ? "/(kitchen)/kds" : "/(desk)/home";
  }

  if (!state.recoverySetupCompleted) {
    return "/(auth)/recovery-setup";
  }

  if (state.ownerMemberships.length === 0) {
    return "/(onboarding)/create-hotel";
  }

  if (state.ownerMemberships.length === 1) {
    return "/(owner)/home";
  }

  if (
    state.activeHotelId &&
    state.ownerMemberships.some((m) => m.hotel_id === state.activeHotelId)
  ) {
    return "/(owner)/home";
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

/**
 * Returns true for routes reachable without an active authenticated session.
 */
export function isPublicPathname(pathname: string): boolean {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");
  return PUBLIC_PATHNAMES.has(normalized);
}
