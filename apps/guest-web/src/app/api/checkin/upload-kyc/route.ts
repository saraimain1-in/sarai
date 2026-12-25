import { NextResponse } from "next/server";
import { GuestRpcError, getGuestSupabaseConfig, toSafeErrorJson } from "@/lib/supabase-rpc";

const HOTEL_CODE_RE = /^h-[0-9a-f]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_KINDS = new Set(["id-front", "id-back", "signature"]);
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const hotelCode = String(formData.get("hotel_code") ?? "").trim();
    const submissionId = String(formData.get("submission_id") ?? "").trim();
    const kind = String(formData.get("kind") ?? "").trim();
    const rawSlot = String(formData.get("slot") ?? "").trim().toLowerCase();
    const slot = /^[a-z0-9]{1,8}$/.test(rawSlot) ? rawSlot : "";
    const file = formData.get("file");

    if (!HOTEL_CODE_RE.test(hotelCode)) {
      return NextResponse.json(
        { error: { code: "HOTEL_QR_NOT_FOUND", message: "Invalid hotel check-in QR code." } },
        { status: 400 },
      );
    }

    if (!UUID_RE.test(submissionId) || !ALLOWED_KINDS.has(kind)) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Invalid upload metadata." } },
        { status: 400 },
      );
    }

    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Please select an image file." } },
        { status: 400 },
      );
    }

    const mime = file.type || "image/jpeg";
    const ext = MIME_TO_EXT[mime];
    if (!ext) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Only JPEG, PNG, or WebP images are allowed." } },
        { status: 400 },
      );
    }

    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Image must be under 5 MB." } },
        { status: 400 },
      );
    }

    const objectPath = `pending/${hotelCode}/${submissionId}/${kind}-${slot}${Date.now().toString(36)}.${ext}`;
    const bytes = await file.arrayBuffer();
    const { url, anonKey } = getGuestSupabaseConfig();

    const uploadRes = await fetch(`${url}/storage/v1/object/guest-kyc/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": mime,
      },
      body: bytes,
      cache: "no-store",
    });

    if (!uploadRes.ok) {
      throw new GuestRpcError(
        "UPLOAD_FAILED",
        "Could not upload image. Please check the QR code or retry.",
        502,
      );
    }

    return NextResponse.json({ path: objectPath }, { status: 200 });
  } catch (err) {
    const safe = toSafeErrorJson(err);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
