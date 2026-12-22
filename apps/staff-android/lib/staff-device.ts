import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { supabase } from "./supabase";

export interface PairedStaffDevice {
  deviceId: string;
  membershipId: string;
  hotelId: string;
  hotelName: string;
  role: "front_desk" | "kitchen";
  displayName: string;
}

const DEVICE_ID_KEY = "sarai_staff_device_id_v1";
const PAIRED_DEVICE_KEY = "sarai_paired_staff_device_v1";

async function readStorage(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    try {
      return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(key);
}

async function writeStorage(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore storage quota / privacy mode failures
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function deleteStorage(key: string): Promise<void> {
  if (Platform.OS === "web") {
    try {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await readStorage(DEVICE_ID_KEY);
  if (existing && existing.length >= 6) {
    return existing;
  }
  const fresh = Crypto.randomUUID();
  await writeStorage(DEVICE_ID_KEY, fresh);
  return fresh;
}

export async function loadPairedStaffDevice(): Promise<PairedStaffDevice | null> {
  const raw = await readStorage(PAIRED_DEVICE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PairedStaffDevice>;
    if (
      parsed.deviceId &&
      parsed.membershipId &&
      parsed.hotelId &&
      (parsed.role === "front_desk" || parsed.role === "kitchen")
    ) {
      return {
        deviceId: parsed.deviceId,
        membershipId: parsed.membershipId,
        hotelId: parsed.hotelId,
        hotelName: parsed.hotelName ?? "Hotel",
        role: parsed.role,
        displayName: parsed.displayName ?? (parsed.role === "kitchen" ? "Kitchen" : "Front Desk"),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function savePairedStaffDevice(device: PairedStaffDevice): Promise<void> {
  await writeStorage(PAIRED_DEVICE_KEY, JSON.stringify(device));
}

export async function clearPairedStaffDevice(): Promise<void> {
  await deleteStorage(PAIRED_DEVICE_KEY);
}

export async function pairStaffDeviceViaEdgeFunction(input: {
  pairingCode: string;
  pin: string;
}): Promise<
  | { ok: true; device: PairedStaffDevice }
  | { ok: false; code: string; message: string }
> {
  const deviceId = await getOrCreateDeviceId();
  const { data, error } = await supabase.functions.invoke("staff-pair-device", {
    body: {
      pairing_code: input.pairingCode.trim(),
      device_id: deviceId,
      new_pin: input.pin.trim(),
    },
  });

  if (error) {
    const ctx = (
      error as {
        context?: {
          status?: number;
          json?: () => Promise<{ code?: string; message?: string }>;
        };
      }
    ).context;
    let body: { code?: string; message?: string } | null = null;
    if (ctx?.json) {
      try {
        body = await ctx.json();
      } catch {
        body = null;
      }
    }
    return {
      ok: false,
      code: body?.code ?? "PAIRING_FAILED",
      message:
        body?.message ??
        error.message ??
        "Could not reach staff-pair-device Edge Function.",
    };
  }

  const res = data as {
    session?: { access_token?: string; refresh_token?: string };
    membership_id?: string;
    hotel_id?: string;
    hotel_name?: string;
    role?: "front_desk" | "kitchen";
    display_name?: string;
  } | null;

  if (
    !res?.session?.access_token ||
    !res.session.refresh_token ||
    !res.membership_id ||
    !res.hotel_id ||
    (res.role !== "front_desk" && res.role !== "kitchen")
  ) {
    return {
      ok: false,
      code: "INVALID_PAIRING_RESPONSE",
      message: "Pairing response was incomplete. Request a new code from your Owner.",
    };
  }

  const { error: sessionErr } = await supabase.auth.setSession({
    access_token: res.session.access_token,
    refresh_token: res.session.refresh_token,
  });

  if (sessionErr) {
    return {
      ok: false,
      code: "SESSION_SET_FAILED",
      message: sessionErr.message,
    };
  }

  const device: PairedStaffDevice = {
    deviceId,
    membershipId: res.membership_id,
    hotelId: res.hotel_id,
    hotelName: res.hotel_name || "Hotel",
    role: res.role,
    displayName: res.display_name || (res.role === "kitchen" ? "Kitchen" : "Front Desk"),
  };

  await savePairedStaffDevice(device);
  return { ok: true, device };
}
