import { NextResponse } from "next/server";
import { callGuestRpc, toSafeErrorJson } from "@/lib/supabase-rpc";

interface SubmitBody {
  checkin_short_code?: string;
  room_id?: string;
  checkin_mode?: "walk_in" | "booking";
  booking_id?: string | null;
  guest_name?: string;
  father_name?: string;
  nationality?: string;
  guest_address?: string;
  guest_phone_e164?: string;
  checkin_datetime?: string;
  checkout_datetime?: string;
  coming_from?: string;
  going_to?: string;
  id_type?: string;
  id_front_path?: string;
  id_back_path?: string | null;
  vehicle_number?: string | null;
  no_vehicle?: boolean;
  signature_path?: string;
  men_count?: number;
  women_count?: number;
  boys_count?: number;
  girls_count?: number;
  additional_guests?: Array<{
    full_name: string;
    id_type: string;
    id_front_path: string;
    id_back_path?: string | null;
    signature_path: string;
  }>;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as SubmitBody;

    if (
      !body ||
      typeof body.checkin_short_code !== "string" ||
      typeof body.room_id !== "string" ||
      typeof body.guest_name !== "string" ||
      typeof body.id_front_path !== "string" ||
      typeof body.signature_path !== "string"
    ) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Missing required self check-in fields." } },
        { status: 400 },
      );
    }

    const result = await callGuestRpc<{
      request_id: string;
      status: "pending";
      room_label: string;
    }>("submit_self_checkin_request", {
      p_checkin_short_code: body.checkin_short_code,
      p_room_id: body.room_id,
      p_checkin_mode: body.checkin_mode ?? "walk_in",
      p_booking_id: body.booking_id ?? null,
      p_guest_name: body.guest_name,
      p_father_name: body.father_name ?? "",
      p_nationality: body.nationality ?? "",
      p_guest_address: body.guest_address ?? "",
      p_guest_phone_e164: body.guest_phone_e164 ?? "",
      p_checkin_datetime: body.checkin_datetime ?? "",
      p_checkout_datetime: body.checkout_datetime ?? "",
      p_coming_from: body.coming_from ?? "",
      p_going_to: body.going_to ?? "",
      p_id_type: body.id_type ?? "",
      p_id_front_path: body.id_front_path,
      p_id_back_path: body.id_back_path ?? null,
      p_vehicle_number: body.vehicle_number ?? null,
      p_no_vehicle: Boolean(body.no_vehicle),
      p_signature_path: body.signature_path,
      p_men_count: typeof body.men_count === "number" ? Math.max(0, Math.min(20, Math.floor(body.men_count))) : 1,
      p_women_count: typeof body.women_count === "number" ? Math.max(0, Math.min(20, Math.floor(body.women_count))) : 0,
      p_boys_count: typeof body.boys_count === "number" ? Math.max(0, Math.min(20, Math.floor(body.boys_count))) : 0,
      p_girls_count: typeof body.girls_count === "number" ? Math.max(0, Math.min(20, Math.floor(body.girls_count))) : 0,
      p_additional_guests: Array.isArray(body.additional_guests)
        ? body.additional_guests.map((g) => ({
            full_name: String(g.full_name ?? "").trim(),
            id_type: String(g.id_type ?? "aadhaar"),
            id_front_path: String(g.id_front_path ?? ""),
            id_back_path: g.id_back_path ? String(g.id_back_path) : null,
            signature_path: String(g.signature_path ?? ""),
          }))
        : [],
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const safe = toSafeErrorJson(err);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
