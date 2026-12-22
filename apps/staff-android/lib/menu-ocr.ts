import { ocrMenuResponseSchema, type OcrMenuItem } from "@sarai/shared";
import { supabase } from "./supabase";

export type MenuOcrOutcome =
  | { ok: true; items: OcrMenuItem[] }
  | { ok: false; code: string; message: string };

export async function extractMenuFromPhoto(input: {
  hotelId: string;
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}): Promise<MenuOcrOutcome> {
  const { data, error } = await supabase.functions.invoke("menu-ocr", {
    body: {
      hotel_id: input.hotelId,
      image_base64: input.imageBase64,
      mime_type: input.mimeType,
    },
  });

  if (error) {
    const ctx = (error as { context?: { status?: number; json?: () => Promise<{ code?: string; message?: string }> } }).context;
    if (ctx?.status === 503) {
      return {
        ok: false,
        code: "OCR_NOT_CONFIGURED",
        message:
          "Paper menu OCR requires GEMINI_API_KEY in Supabase Edge Function secrets. Use the 72-item Starter Catalog for instant setup.",
      };
    }
    if (ctx?.status === 413) {
      return {
        ok: false,
        code: "PAYLOAD_TOO_LARGE",
        message: "Photo is too large even after compression. Retake closer with better lighting.",
      };
    }
    return {
      ok: false,
      code: "OCR_FUNCTION_UNAVAILABLE",
      message: error.message || "menu-ocr Edge Function is not deployed or unreachable locally.",
    };
  }

  const parsed = ocrMenuResponseSchema.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      code: "OCR_SCHEMA_INVALID",
      message: "Extracted items did not match the required menu schema.",
    };
  }

  return { ok: true, items: parsed.data.items };
}
