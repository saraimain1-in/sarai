import { getFcmToken } from "../modules/sarai-alarm";
import { supabase } from "./supabase";

export interface PushRegistrationDeps {
  getToken: () => Promise<string | null>;
  registerRpc: (token: string) => Promise<{ error: { message: string } | null }>;
  unregisterRpc: (token?: string | null) => Promise<{ error: { message: string } | null }>;
}

const defaultDeps: PushRegistrationDeps = {
  getToken: getFcmToken,
  registerRpc: async (token) => {
    const { error } = await supabase.rpc("register_device_fcm_token", {
      p_fcm_token: token,
    });
    return { error: error ? { message: error.message } : null };
  },
  unregisterRpc: async (token) => {
    const { error } = await supabase.rpc("unregister_device_fcm_token", {
      p_fcm_token: token ?? undefined,
    });
    return { error: error ? { message: error.message } : null };
  },
};

let lastSyncedUserId: string | null = null;
let lastSyncedToken: string | null = null;

/**
 * Registers the current Android device's FCM token against all active
 * hotel_memberships for the signed-in user. Deduplicates repeated calls
 * for the same (userId, token) pair and safely ignores offline errors.
 */
export async function syncDeviceFcmToken(
  userId: string,
  deps: PushRegistrationDeps = defaultDeps,
): Promise<{ synced: boolean; token: string | null }> {
  if (!userId) {
    return { synced: false, token: null };
  }

  let rawToken: string | null = null;
  try {
    rawToken = await deps.getToken();
  } catch {
    return { synced: false, token: null };
  }

  const token = rawToken?.trim() ?? "";
  if (token.length < 10) {
    return { synced: false, token: null };
  }

  if (lastSyncedUserId === userId && lastSyncedToken === token) {
    return { synced: false, token };
  }

  try {
    const { error } = await deps.registerRpc(token);
    if (error) {
      return { synced: false, token };
    }
    lastSyncedUserId = userId;
    lastSyncedToken = token;
    return { synced: true, token };
  } catch {
    return { synced: false, token };
  }
}

/**
 * Clears the current device's FCM token from active hotel_memberships
 * before signing out so logged-out phones stop receiving alarms.
 */
export async function clearDeviceFcmToken(
  deps: PushRegistrationDeps = defaultDeps,
): Promise<boolean> {
  const tokenToClear = lastSyncedToken;
  lastSyncedUserId = null;
  lastSyncedToken = null;

  try {
    const token = tokenToClear ?? (await deps.getToken());
    const { error } = await deps.unregisterRpc(token ?? undefined);
    return !error;
  } catch {
    return false;
  }
}

export function resetPushRegistrationCacheForTests(): void {
  lastSyncedUserId = null;
  lastSyncedToken = null;
}
