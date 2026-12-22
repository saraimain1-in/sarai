import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";
import {
  clearPairedStaffDevice,
  loadPairedStaffDevice,
  type PairedStaffDevice,
} from "./staff-device";
import { supabase } from "./supabase";
import type {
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
  pairedDevice: PairedStaffDevice | null;
  pinUnlocked: boolean;
  activeStaff: ActiveStaffContext | null;
  bootstrapError: string | null;
  refreshProfile: () => Promise<BootstrappedProfile | null>;
  selectHotel: (hotelId: string | null) => void;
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
  const [pairedDevice, setPairedDevice] = useState<PairedStaffDevice | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const fetchProfile = useCallback(
    async (activeSession: Session | null): Promise<BootstrappedProfile | null> => {
      if (!activeSession) {
        setProfile(null);
        setActiveHotelId(null);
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

      setActiveHotelId((prev) => {
        if (
          prev &&
          nextProfile.owner_memberships.some((m) => m.hotel_id === prev)
        ) {
          return prev;
        }
        if (nextProfile.owner_memberships.length === 1) {
          return nextProfile.owner_memberships[0]!.hotel_id;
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

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    return fetchProfile(data.session);
  }, [fetchProfile]);

  const selectHotel = useCallback((hotelId: string | null) => {
    setActiveHotelId(hotelId);
  }, []);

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
      await supabase.removeAllChannels();
      await supabase.auth.signOut();
      await clearPairedStaffDevice();
    } catch {
      // Always clear local auth state even if offline or token already expired.
    } finally {
      setSession(null);
      setProfile(null);
      setActiveHotelId(null);
      setPairedDevice(null);
      setPinUnlocked(false);
      setBootstrapError(null);
    }
  }, []);

  const unpairDevice = signOut;

  const activeHotel = useMemo(() => {
    if (!profile || !activeHotelId) return null;
    return (
      profile.owner_memberships.find((m) => m.hotel_id === activeHotelId) ??
      null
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
    const primary = profile?.staff_memberships[0];
    if (primary) {
      return {
        membership_id: primary.membership_id,
        hotel_id: primary.hotel_id,
        hotel_name: primary.hotel_name,
        role: primary.role,
        display_name: profile?.full_name || (primary.role === "kitchen" ? "Kitchen" : "Front Desk"),
      };
    }
    return null;
  }, [pairedDevice, profile]);

  const value = useMemo<AppContextValue>(
    () => ({
      initializing,
      session,
      profile,
      activeHotelId,
      activeHotel,
      pairedDevice,
      pinUnlocked,
      activeStaff,
      bootstrapError,
      refreshProfile,
      selectHotel,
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
      pairedDevice,
      pinUnlocked,
      activeStaff,
      bootstrapError,
      refreshProfile,
      selectHotel,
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
