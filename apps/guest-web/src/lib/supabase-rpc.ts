export type GuestRpcErrorCode =
  | "QR_NOT_FOUND"
  | "STALE_QR_SESSION"
  | "NIGHT_LOCK_ACTIVE"
  | "MENU_ITEM_OUT_OF_STOCK"
  | "INSUFFICIENT_ITEM_STOCK"
  | "DINING_HALL_ONLY_FOR_MEALS"
  | "INVALID_DINING_MODE"
  | "INVALID_DINE_IN_ARRIVAL_MINUTES"
  | "GUEST_ALERT_NOT_FOUND"
  | "INVALID_PUSH_SUBSCRIPTION"
  | "SLOT_AFTER_CHECKOUT_CUTOFF"
  | "MORNING_SLOT_REQUIRED"
  | "LIVE_ORDER_CANNOT_HAVE_SLOT"
  | "NUDGE_TOO_EARLY"
  | "NUDGE_COOLDOWN_ACTIVE"
  | "ORDER_NOT_NUDGEABLE"
  | "ORDER_NOT_FOUND"
  | "INVALID_INDIAN_PHONE"
  | "GUEST_NAME_REQUIRED"
  | "ORDER_ITEMS_REQUIRED"
  | "INVALID_ITEM_QUANTITY"
  | "MENU_ITEM_NOT_FOUND"
  | "WRONG_ITEM_DEPARTMENT"
  | "ROOM_SERVICE_MUST_BE_LIVE"
  | "INVALID_QR_ACTION_TYPE"
  | "SPONSOR_CAMPAIGN_INACTIVE"
  | "INVALID_SPONSOR_PLACEMENT"
  | "HOTEL_NOT_FOUND"
  | "HOTEL_QR_NOT_FOUND"
  | "ROOM_NOT_AVAILABLE"
  | "INVALID_CHECKIN_MODE"
  | "MISSING_REQUIRED_REGISTER_FIELDS"
  | "INVALID_CHECKIN_DATES"
  | "INVALID_ID_TYPE"
  | "ID_BACK_REQUIRED"
  | "VEHICLE_NUMBER_REQUIRED"
  | "INVALID_KYC_PATH"
  | "BOOKING_NOT_FOUND"
  | "SELF_CHECKIN_NOT_FOUND"
  | "SELF_CHECKIN_ALREADY_PROCESSED"
  | "UPLOAD_FAILED"
  | "INVALID_REQUEST"
  | "INTERNAL_ERROR";

export class GuestRpcError extends Error {
  readonly code: GuestRpcErrorCode;
  readonly status: number;

  constructor(code: GuestRpcErrorCode, message: string, status: number) {
    super(message);
    this.name = "GuestRpcError";
    this.code = code;
    this.status = status;
  }
}

const KNOWN_ERROR_MAP: Record<
  Exclude<GuestRpcErrorCode, "INVALID_REQUEST" | "INTERNAL_ERROR">,
  { status: number; message: string }
> = {
  QR_NOT_FOUND: {
    status: 404,
    message: "QR sticker not recognized.",
  },
  STALE_QR_SESSION: {
    status: 409,
    message: "Your stay session in this room has ended.",
  },
  NIGHT_LOCK_ACTIVE: {
    status: 423,
    message: "Kitchen is closed for live orders. Please schedule a morning pre-order.",
  },
  MENU_ITEM_OUT_OF_STOCK: {
    status: 409,
    message: "One or more items in your cart just went out of stock.",
  },
  INSUFFICIENT_ITEM_STOCK: {
    status: 409,
    message: "Only a few plates are left for an item in your cart. Please reduce the quantity.",
  },
  DINING_HALL_ONLY_FOR_MEALS: {
    status: 400,
    message: "Full meals are served hot in the Dining Hall only. Please choose Dine in Restaurant.",
  },
  INVALID_DINING_MODE: {
    status: 400,
    message: "Please choose Dine in Restaurant or Serve in Room.",
  },
  INVALID_DINE_IN_ARRIVAL_MINUTES: {
    status: 400,
    message: "Please select a valid arrival time.",
  },
  GUEST_ALERT_NOT_FOUND: {
    status: 404,
    message: "This hotel update is no longer active.",
  },
  INVALID_PUSH_SUBSCRIPTION: {
    status: 400,
    message: "Could not enable browser alerts on this device.",
  },
  SLOT_AFTER_CHECKOUT_CUTOFF: {
    status: 400,
    message: "Selected morning slot is after checkout time.",
  },
  MORNING_SLOT_REQUIRED: {
    status: 400,
    message: "Please choose a morning delivery time slot.",
  },
  LIVE_ORDER_CANNOT_HAVE_SLOT: {
    status: 400,
    message: "Live orders cannot include a morning delivery slot.",
  },
  NUDGE_TOO_EARLY: {
    status: 400,
    message: "You can nudge Front Desk 20 minutes after placing your order.",
  },
  NUDGE_COOLDOWN_ACTIVE: {
    status: 429,
    message: "Front Desk was already nudged recently. Please wait a few minutes.",
  },
  ORDER_NOT_NUDGEABLE: {
    status: 400,
    message: "This order can no longer be nudged.",
  },
  ORDER_NOT_FOUND: {
    status: 404,
    message: "Order not found for this room.",
  },
  INVALID_INDIAN_PHONE: {
    status: 400,
    message: "Enter a valid 10-digit Indian WhatsApp number.",
  },
  GUEST_NAME_REQUIRED: {
    status: 400,
    message: "Please enter your name.",
  },
  ORDER_ITEMS_REQUIRED: {
    status: 400,
    message: "Add at least one item before placing an order.",
  },
  INVALID_ITEM_QUANTITY: {
    status: 400,
    message: "Item quantity must be between 1 and 20.",
  },
  MENU_ITEM_NOT_FOUND: {
    status: 404,
    message: "One or more selected menu items are no longer available.",
  },
  WRONG_ITEM_DEPARTMENT: {
    status: 400,
    message: "Order items do not match the selected service department.",
  },
  ROOM_SERVICE_MUST_BE_LIVE: {
    status: 400,
    message: "Room service requests must be sent live.",
  },
  INVALID_QR_ACTION_TYPE: {
    status: 400,
    message: "Unsupported guest request type.",
  },
  SPONSOR_CAMPAIGN_INACTIVE: {
    status: 404,
    message: "Sponsor campaign is no longer active.",
  },
  INVALID_SPONSOR_PLACEMENT: {
    status: 400,
    message: "Invalid sponsor placement for this surface.",
  },
  HOTEL_NOT_FOUND: {
    status: 404,
    message: "Hotel reference not found.",
  },
  HOTEL_QR_NOT_FOUND: {
    status: 404,
    message: "Hotel check-in QR code not recognized.",
  },
  ROOM_NOT_AVAILABLE: {
    status: 409,
    message: "Selected room is no longer available. Please choose another room.",
  },
  INVALID_CHECKIN_MODE: {
    status: 400,
    message: "Invalid check-in mode selected.",
  },
  MISSING_REQUIRED_REGISTER_FIELDS: {
    status: 400,
    message: "Please fill all required guest register fields.",
  },
  INVALID_CHECKIN_DATES: {
    status: 400,
    message: "Check-out date and time must be after check-in date and time.",
  },
  INVALID_ID_TYPE: {
    status: 400,
    message: "Please select a valid government ID type.",
  },
  ID_BACK_REQUIRED: {
    status: 400,
    message: "ID back photo is required for this document type.",
  },
  VEHICLE_NUMBER_REQUIRED: {
    status: 400,
    message: "Enter your vehicle number or check 'No Vehicle / Taxi / Bus'.",
  },
  INVALID_KYC_PATH: {
    status: 400,
    message: "Uploaded ID or signature reference is invalid. Please re-upload.",
  },
  BOOKING_NOT_FOUND: {
    status: 404,
    message: "Confirmed booking was not found. Please continue as Walk-in.",
  },
  SELF_CHECKIN_NOT_FOUND: {
    status: 404,
    message: "Check-in request not found.",
  },
  SELF_CHECKIN_ALREADY_PROCESSED: {
    status: 409,
    message: "This check-in request has already been processed by reception.",
  },
  UPLOAD_FAILED: {
    status: 502,
    message: "Could not upload image. Please retry on a stable connection.",
  },
};

const KNOWN_CODES = Object.keys(KNOWN_ERROR_MAP) as Array<
  Exclude<GuestRpcErrorCode, "INVALID_REQUEST" | "INTERNAL_ERROR">
>;

// Standard deterministic local Supabase demo anon key (only used if env vars unset in non-production / local tests).
const LOCAL_DEV_SUPABASE_URL = "http://127.0.0.1:54321";
const LOCAL_DEV_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

export function getGuestSupabaseConfig(): { url: string; anonKey: string } {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    LOCAL_DEV_SUPABASE_URL;
  const anonKey =
    process.env.SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    LOCAL_DEV_SUPABASE_ANON_KEY;

  return {
    url: url.replace(/\/+$/, ""),
    anonKey,
  };
}

function getSupabaseConfig(): { url: string; anonKey: string } {
  return getGuestSupabaseConfig();
}

function mapRpcError(rawText: string): GuestRpcError {
  for (const code of KNOWN_CODES) {
    if (rawText.includes(code)) {
      const def = KNOWN_ERROR_MAP[code];
      return new GuestRpcError(code, def.message, def.status);
    }
  }
  return new GuestRpcError(
    "INTERNAL_ERROR",
    "Unable to complete request right now. Please try again or call reception.",
    500,
  );
}

export async function callGuestRpc<T>(
  fnName: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { url, anonKey } = getSupabaseConfig();
  let res: Response;
  try {
    res = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify(args),
      cache: "no-store",
    });
  } catch {
    throw new GuestRpcError(
      "INTERNAL_ERROR",
      "Unable to reach hotel server right now. Please try again or call reception.",
      503,
    );
  }

  const text = await res.text();
  if (!res.ok) {
    throw mapRpcError(text);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new GuestRpcError(
      "INTERNAL_ERROR",
      "Unable to read server response. Please try again.",
      502,
    );
  }
}

export function toSafeErrorJson(err: unknown): {
  status: number;
  body: { error: { code: GuestRpcErrorCode; message: string } };
} {
  if (err instanceof GuestRpcError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
        },
      },
    };
  }
  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "Unable to complete request right now. Please try again or call reception.",
      },
    },
  };
}
