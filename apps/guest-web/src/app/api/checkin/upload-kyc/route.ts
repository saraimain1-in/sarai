import { NextResponse } from "next/server";
import { GuestRpcError, getGuestSupabaseConfig, toSafeErrorJson } from "@/lib/supabase-rpc";

const HOTEL_CODE_RE = /^h-[0-9a-f]{8}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_KINDS = new Set(["id-front", "id-back", "signature"]);
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "application/pdf": "pdf",
};
const EXT_TO_MIME: Record<string, { mime: string; ext: string }> = {
  jpg: { mime: "image/jpeg", ext: "jpg" },
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
  heic: { mime: "image/heic", ext: "heic" },
  heif: { mime: "image/heif", ext: "heif" },
  avif: { mime: "image/avif", ext: "avif" },
  gif: { mime: "image/gif", ext: "gif" },
  bmp: { mime: "image/bmp", ext: "bmp" },
  tif: { mime: "image/tiff", ext: "tiff" },
  tiff: { mime: "image/tiff", ext: "tiff" },
  pdf: { mime: "application/pdf", ext: "pdf" },
};
const MAX_BYTES = 25 * 1024 * 1024;

function extractExt(name?: string | null): string | null {
  if (!name) return null;
  const clean = name.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot === -1 || dot === clean.length - 1) return null;
  return clean.slice(dot + 1).trim().toLowerCase();
}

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
        { error: { code: "INVALID_REQUEST", message: "Please select an image or PDF file." } },
        { status: 400 },
      );
    }

    const rawMime = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
    const fileName = "name" in file && typeof file.name === "string" ? file.name : "";
    let mime = "";
    let ext = "";

    if (rawMime && rawMime !== "application/octet-stream" && MIME_TO_EXT[rawMime]) {
      mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
      ext = MIME_TO_EXT[rawMime]!;
    } else {
      const fromName = extractExt(fileName);
      if (fromName && EXT_TO_MIME[fromName]) {
        mime = EXT_TO_MIME[fromName]!.mime;
        ext = EXT_TO_MIME[fromName]!.ext;
      }
    }

    if (!ext) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: "Unsupported file type. Upload an image (JPG, PNG, WebP, HEIC) or PDF.",
          },
        },
        { status: 400 },
      );
    }

    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "File must be under 25 MB." } },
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
        "Could not upload file. Please check the QR code or retry.",
        502,
      );
    }

    return NextResponse.json({ path: objectPath }, { status: 200 });
  } catch (err) {
    const safe = toSafeErrorJson(err);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
