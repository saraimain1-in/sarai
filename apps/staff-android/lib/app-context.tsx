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

interface AppContextValue {
  initializing: boolean;
  session: Session | null;
  profile: BootstrappedProfile | null;
  activeHotelId: string | null;
  activeHotel: OwnerMembershipSummary | null;
  bootstrapError: string | null;
  refreshProfile: () => Promise<BootstrappedProfile | null>;
  selectHotel: (hotelId: string | null) => void;
  signOut: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [initializing, setInitializing] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<BootstrappedProfile | null>(null);
  const [activeHotelId, setActiveHotelId] = useState<string | null>(null);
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
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setSession(data.session);
      await fetchProfile(data.session);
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

  const signOut = useCallback(async () => {
    try {
      await supabase.removeAllChannels();
      await supabase.auth.signOut();
    } catch {
      // Always clear local auth state even if offline or token already expired.
    } finally {
      setSession(null);
      setProfile(null);
      setActiveHotelId(null);
      setBootstrapError(null);
    }
  }, []);

  const activeHotel = useMemo(() => {
    if (!profile || !activeHotelId) return null;
    return (
      profile.owner_memberships.find((m) => m.hotel_id === activeHotelId) ??
      null
    );
  }, [activeHotelId, profile]);

  const value = useMemo<AppContextValue>(
    () => ({
      initializing,
      session,
      profile,
      activeHotelId,
      activeHotel,
      bootstrapError,
      refreshProfile,
      selectHotel,
      signOut,
    }),
    [
      initializing,
      session,
      profile,
      activeHotelId,
      activeHotel,
      bootstrapError,
      refreshProfile,
      selectHotel,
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
