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
}

export type PostAuthRoute =
  | "/(auth)/welcome"
  | "/staff-handoff"
  | "/(auth)/recovery-setup"
  | "/(onboarding)/create-hotel"
  | "/(owner)/home"
  | "/portfolio-hub";

/**
 * Deterministic post-authentication router.
 *
 * Refinement 1 (Invited Staff Routing Guard):
 * If a user signs in via Phone OTP with 0 owner memberships AND >= 1 active
 * front_desk or kitchen membership, NEVER route them to create-hotel (which would
 * cause invited staff to accidentally create duplicate properties). Route them
 * cleanly to /staff-handoff.
 */
export function resolvePostAuthRoute(state: PostAuthRoutingInput): PostAuthRoute {
  if (!state.hasSession) {
    return "/(auth)/welcome";
  }

  if (state.ownerMemberships.length === 0 && state.staffMemberships.length > 0) {
    return "/staff-handoff";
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
  "/staff-pair-stub",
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
