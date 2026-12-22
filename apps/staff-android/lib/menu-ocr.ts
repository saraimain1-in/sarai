import { ocrMenuResponseSchema, type OcrMenuItem } from "@sarai/shared";
import { supabase } from "./supabase";

export type OcrImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface OcrPhotoInput {
  imageBase64: string;
  mimeType: OcrImageMimeType;
  fileName?: string;
}

export type MenuOcrOutcome =
  | { ok: true; items: OcrMenuItem[] }
  | { ok: false; code: string; message: string };

export type MultiPageMenuOcrOutcome =
  | {
      ok: true;
      items: OcrMenuItem[];
      scannedPages: number;
      failedPages: number;
      warnings: string[];
    }
  | { ok: false; code: string; message: string };

const WEB_COMPRESSION_THRESHOLD_BYTES = 2_500_000;
const WEB_MAX_DIMENSION_PX = 1600;
const WEB_JPEG_QUALITY = 0.75;

/**
 * Appends incoming OCR items to an existing list while deduplicating by
 * case-insensitive `category::name`. If a duplicate appears with a positive
 * price, the latest non-zero price wins.
 */
export function mergeOcrMenuItems(
  existing: OcrMenuItem[],
  incoming: OcrMenuItem[],
): OcrMenuItem[] {
  const merged = [...existing];
  const indexByKey = new Map<string, number>();

  for (let i = 0; i < merged.length; i += 1) {
    const item = merged[i]!;
    const key = `${item.category.trim().toLowerCase()}::${item.name.trim().toLowerCase()}`;
    indexByKey.set(key, i);
  }

  for (const item of incoming) {
    const key = `${item.category.trim().toLowerCase()}::${item.name.trim().toLowerCase()}`;
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(item);
      continue;
    }

    const prev = merged[existingIdx]!;
    if (item.price > 0) {
      merged[existingIdx] = {
        ...prev,
        price: item.price,
        is_morning_preorder_eligible:
          prev.is_morning_preorder_eligible || item.is_morning_preorder_eligible,
      };
    }
  }

  return merged;
}

async function compressWebBase64IfNeeded(
  imageBase64: string,
  mimeType: OcrImageMimeType,
): Promise<{ imageBase64: string; mimeType: OcrImageMimeType }> {
  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    imageBase64.length <= WEB_COMPRESSION_THRESHOLD_BYTES
  ) {
    return { imageBase64, mimeType };
  }

  try {
    const dataUrl = `data:${mimeType};base64,${imageBase64}`;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = dataUrl;
    });

    const maxSide = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const scale = maxSide > WEB_MAX_DIMENSION_PX ? WEB_MAX_DIMENSION_PX / maxSide : 1;
    const width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { imageBase64, mimeType };

    ctx.drawImage(img, 0, 0, width, height);
    const compressedUrl = canvas.toDataURL("image/jpeg", WEB_JPEG_QUALITY);
    const compressedBase64 = compressedUrl.split(",")[1];
    if (!compressedBase64) return { imageBase64, mimeType };

    return { imageBase64: compressedBase64, mimeType: "image/jpeg" };
  } catch {
    return { imageBase64, mimeType };
  }
}

export async function extractMenuFromPhoto(input: {
  hotelId: string;
  imageBase64: string;
  mimeType: OcrImageMimeType;
}): Promise<MenuOcrOutcome> {
  const { data, error } = await supabase.functions.invoke("menu-ocr", {
    body: {
      hotel_id: input.hotelId,
      image_base64: input.imageBase64,
      mime_type: input.mimeType,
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

    let serverBody: { code?: string; message?: string } | null = null;
    if (ctx?.json) {
      try {
        serverBody = await ctx.json();
      } catch {
        serverBody = null;
      }
    }

    if (ctx?.status === 503 || serverBody?.code === "OCR_NOT_CONFIGURED") {
      return {
        ok: false,
        code: serverBody?.code ?? "OCR_NOT_CONFIGURED",
        message:
          serverBody?.message ??
          "Paper menu OCR requires GEMINI_API_KEY in Supabase Edge Function secrets. Use the 72-item Starter Catalog for instant setup.",
      };
    }
    if (ctx?.status === 413 || serverBody?.code === "PAYLOAD_TOO_LARGE") {
      return {
        ok: false,
        code: serverBody?.code ?? "PAYLOAD_TOO_LARGE",
        message:
          serverBody?.message ??
          "Photo is too large even after compression. Retake closer with better lighting.",
      };
    }
    return {
      ok: false,
      code: serverBody?.code ?? "OCR_FUNCTION_UNAVAILABLE",
      message:
        serverBody?.message ??
        error.message ??
        "menu-ocr Edge Function is not deployed or unreachable locally.",
    };
  }

  let candidate: unknown = data;
  if (typeof data === "string") {
    try {
      candidate = JSON.parse(data);
    } catch {
      return {
        ok: false,
        code: "OCR_SCHEMA_INVALID",
        message: "menu-ocr returned invalid JSON text.",
      };
    }
  }

  const parsed = ocrMenuResponseSchema.safeParse(candidate);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathText = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
    const detail = firstIssue ? `${pathText}${firstIssue.message}` : "Unexpected payload shape";
    return {
      ok: false,
      code: "OCR_SCHEMA_INVALID",
      message: `Extracted items did not match the required menu schema (${detail}).`,
    };
  }

  return { ok: true, items: parsed.data.items };
}

export async function extractMenuFromPhotos(input: {
  hotelId: string;
  photos: OcrPhotoInput[];
  onProgress?: (current: number, total: number) => void;
}): Promise<MultiPageMenuOcrOutcome> {
  const total = input.photos.length;
  if (total === 0) {
    return {
      ok: false,
      code: "NO_PHOTOS",
      message: "Select at least 1 menu photo to scan.",
    };
  }

  let merged: OcrMenuItem[] = [];
  let scannedPages = 0;
  let failedPages = 0;
  const warnings: string[] = [];
  let lastError: { code: string; message: string } = {
    code: "OCR_FAILED",
    message: "Failed to scan menu photos.",
  };

  for (let i = 0; i < total; i += 1) {
    input.onProgress?.(i + 1, total);
    const photo = input.photos[i]!;
    const prepared = await compressWebBase64IfNeeded(
      photo.imageBase64,
      photo.mimeType,
    );

    const outcome = await extractMenuFromPhoto({
      hotelId: input.hotelId,
      imageBase64: prepared.imageBase64,
      mimeType: prepared.mimeType,
    });

    if (!outcome.ok) {
      failedPages += 1;
      lastError = { code: outcome.code, message: outcome.message };
      const label = photo.fileName || `Page ${i + 1}`;
      warnings.push(`${label}: ${outcome.message}`);
      continue;
    }

    scannedPages += 1;
    merged = mergeOcrMenuItems(merged, outcome.items);
  }

  if (scannedPages === 0) {
    return {
      ok: false,
      code: lastError.code,
      message:
        total > 1
          ? `Could not scan any of the ${total} selected pages. ${lastError.message}`
          : lastError.message,
    };
  }

  return {
    ok: true,
    items: merged,
    scannedPages,
    failedPages,
    warnings,
  };
}
