import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { clearDeviceFcmToken, syncDeviceFcmToken } from "./push-registration";
import {
  clearPairedStaffDevice,
  loadPairedStaffDevice,
  type PairedStaffDevice,
} from "./staff-device";
import { supabase } from "./supabase";
import type {
  ActiveMembershipSelection,
  OwnerMembershipSummary,
  StaffMembershipSummary,
} from "./routing";

export interface BootstrappedProfile {
  user_id: string;
  full_name: string;
  phone_e164: string | null;
  recovery_email: string | null;
  recovery_setup_completed: boolean;
  claimed_count: number;
  owner_memberships: OwnerMembershipSummary[];
  staff_memberships: StaffMembershipSummary[];
}

export interface ActiveStaffContext {
  membership_id: string;
  hotel_id: string;
  hotel_name: string;
  role: "front_desk" | "kitchen";
  display_name: string;
}

interface AppContextValue {
  initializing: boolean;
  session: Session | null;
  profile: BootstrappedProfile | null;
  activeHotelId: string | null;
  activeHotel: OwnerMembershipSummary | null;
  activeSelection: ActiveMembershipSelection | null;
  pairedDevice: PairedStaffDevice | null;
  pinUnlocked: boolean;
  activeStaff: ActiveStaffContext | null;
  bootstrapError: string | null;
  refreshProfile: () => Promise<BootstrappedProfile | null>;
  selectHotel: (hotelId: string | null) => void;
  selectMembership: (selection: ActiveMembershipSelection | null) => void;
  setPairedSession: (device: PairedStaffDevice) => void;
  unlockPin: () => void;
  lockPin: () => void;
  unpairDevice: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [initializing, setInitializing] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<BootstrappedProfile | null>(null);
  const [activeHotelId, setActiveHotelId] = useState<string | null>(null);
  const [activeSelection, setActiveSelection] =
    useState<ActiveMembershipSelection | null>(null);
  const [pairedDevice, setPairedDevice] = useState<PairedStaffDevice | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const fetchProfile = useCallback(
    async (activeSession: Session | null): Promise<BootstrappedProfile | null> => {
      if (!activeSession) {
        setProfile(null);
        setActiveHotelId(null);
        setActiveSelection(null);
        setBootstrapError(null);
        return null;
      }

      const { data, error } = await supabase.rpc("bootstrap_owner_profile", {
        p_phone_e164: activeSession.user.phone || undefined,
      });

      if (error || !data) {
        setBootstrapError(error?.message ?? "Failed to load profile");
        return null;
      }

      const nextProfile = data as unknown as BootstrappedProfile;
      setProfile(nextProfile);
      setBootstrapError(null);

      // Keep activeHotelId/activeSelection only if still valid; NEVER auto-jump past /portfolio-hub
      setActiveHotelId((prev) =>
        prev && nextProfile.owner_memberships.some((m) => m.hotel_id === prev)
          ? prev
          : null,
      );
      setActiveSelection((prev) => {
        if (!prev) return null;
        if (
          prev.role === "owner" &&
          nextProfile.owner_memberships.some(
            (m) => m.membership_id === prev.membership_id && m.hotel_id === prev.hotel_id,
          )
        ) {
          return prev;
        }
        if (
          prev.role !== "owner" &&
          nextProfile.staff_memberships.some(
            (m) =>
              m.membership_id === prev.membership_id &&
              m.hotel_id === prev.hotel_id &&
              m.role === prev.role,
          )
        ) {
          return prev;
        }
        return null;
      });

      return nextProfile;
    },
    [],
  );

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      const [sessionRes, storedDevice] = await Promise.all([
        supabase.auth.getSession(),
        loadPairedStaffDevice(),
      ]);
      if (!mounted) return;
      setPairedDevice(storedDevice);
      setSession(sessionRes.data.session);
      await fetchProfile(sessionRes.data.session);
      if (mounted) setInitializing(false);
    };

    void init();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      void fetchProfile(nextSession);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [fetchProfile]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || Platform.OS !== "android") return;

    void syncDeviceFcmToken(userId);
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void syncDeviceFcmToken(userId);
      }
    });

    return () => {
      appStateSub.remove();
    };
  }, [session?.user?.id]);

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    return fetchProfile(data.session);
  }, [fetchProfile]);

  const selectHotel = useCallback(
    (hotelId: string | null) => {
      setActiveHotelId(hotelId);
      if (!hotelId) {
        setActiveSelection(null);
        return;
      }
      const match = profile?.owner_memberships.find((m) => m.hotel_id === hotelId);
      if (match) {
        setActiveSelection({
          membership_id: match.membership_id,
          hotel_id: match.hotel_id,
          role: "owner",
        });
      }
    },
    [profile],
  );

  const selectMembership = useCallback(
    (selection: ActiveMembershipSelection | null) => {
      setActiveSelection(selection);
      setActiveHotelId(selection?.role === "owner" ? selection.hotel_id : null);
    },
    [],
  );

  const setPairedSession = useCallback((device: PairedStaffDevice) => {
    setPairedDevice(device);
    setPinUnlocked(true);
  }, []);

  const unlockPin = useCallback(() => {
    setPinUnlocked(true);
  }, []);

  const lockPin = useCallback(() => {
    setPinUnlocked(false);
  }, []);

  const signOut = useCallback(async () => {
    try {
      if (Platform.OS === "android") {
        await clearDeviceFcmToken();
      }
      await supabase.removeAllChannels();
      await supabase.auth.signOut();
      await clearPairedStaffDevice();
    } catch {
      // Always clear local auth state even if offline or token already expired.
    } finally {
      setSession(null);
      setProfile(null);
      setActiveHotelId(null);
      setActiveSelection(null);
      setPairedDevice(null);
      setPinUnlocked(false);
      setBootstrapError(null);
    }
  }, []);

  const unpairDevice = signOut;

  const activeHotel = useMemo(() => {
    if (!profile || !activeHotelId) return null;
    return (
      profile.owner_memberships.find((m) => m.hotel_id === activeHotelId) ?? null
    );
  }, [activeHotelId, profile]);

  const activeStaff = useMemo<ActiveStaffContext | null>(() => {
    if (pairedDevice) {
      return {
        membership_id: pairedDevice.membershipId,
        hotel_id: pairedDevice.hotelId,
        hotel_name: pairedDevice.hotelName,
        role: pairedDevice.role,
        display_name: pairedDevice.displayName,
      };
    }
    if (activeSelection && activeSelection.role !== "owner") {
      const matched = profile?.staff_memberships.find(
        (m) =>
          m.membership_id === activeSelection.membership_id &&
          m.hotel_id === activeSelection.hotel_id &&
          m.role === activeSelection.role,
      );
      if (matched) {
        return {
          membership_id: matched.membership_id,
          hotel_id: matched.hotel_id,
          hotel_name: matched.hotel_name,
          role: matched.role,
          display_name:
            matched.display_name ||
            profile?.full_name ||
            (matched.role === "kitchen" ? "Kitchen" : "Front Desk"),
        };
      }
    }
    const primary = profile?.staff_memberships[0];
    if (primary) {
      return {
        membership_id: primary.membership_id,
        hotel_id: primary.hotel_id,
        hotel_name: primary.hotel_name,
        role: primary.role,
        display_name:
          primary.display_name ||
          profile?.full_name ||
          (primary.role === "kitchen" ? "Kitchen" : "Front Desk"),
      };
    }
    return null;
  }, [activeSelection, pairedDevice, profile]);

  const value = useMemo<AppContextValue>(
    () => ({
      initializing,
      session,
      profile,
      activeHotelId,
      activeHotel,
      activeSelection,
      pairedDevice,
      pinUnlocked,
      activeStaff,
      bootstrapError,
      refreshProfile,
      selectHotel,
      selectMembership,
      setPairedSession,
      unlockPin,
      lockPin,
      unpairDevice,
      signOut,
    }),
    [
      initializing,
      session,
      profile,
      activeHotelId,
      activeHotel,
      activeSelection,
      pairedDevice,
      pinUnlocked,
      activeStaff,
      bootstrapError,
      refreshProfile,
      selectHotel,
      selectMembership,
      setPairedSession,
      unlockPin,
      lockPin,
      unpairDevice,
      signOut,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppContext must be used within AppProvider");
  }
  return ctx;
}
