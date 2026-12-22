// Supabase Edge Function: menu-ocr
// Uses official @google/genai SDK (never legacy @google/generative-ai).
// Extracts structured menu items from compressed paper menu photos into strict Zod JSON.

import { GoogleGenAI } from "npm:@google/genai@3.12.0";
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { z } from "npm:zod@4.6.7";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_BASE64_BYTES = 6 * 1024 * 1024; // ~4.5MB raw compressed image
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const requestSchema = z.strictObject({
  hotel_id: z.uuid(),
  image_base64: z.string().min(100),
  mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

const ocrItemSchema = z.strictObject({
  category: z.string().trim().min(1).max(80),
  department: z.enum(["kitchen", "room_service"]),
  name: z.string().trim().min(1).max(120),
  price: z.number().nonnegative().max(50000),
  dietary: z.enum(["veg", "non_veg", "egg"]),
  is_morning_preorder_eligible: z.boolean().optional().default(false),
});

const ocrResponseSchema = z.strictObject({
  items: z.array(ocrItemSchema).min(1).max(200),
});

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { code: "METHOD_NOT_ALLOWED", message: "Use POST" });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse(401, { code: "UNAUTHORIZED", message: "Missing bearer token" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse(500, { code: "SERVER_MISCONFIGURED", message: "Supabase env missing" });
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return jsonResponse(400, { code: "INVALID_JSON", message: "Request body must be JSON" });
  }

  const parsedReq = requestSchema.safeParse(bodyJson);
  if (!parsedReq.success) {
    return jsonResponse(400, {
      code: "INVALID_REQUEST",
      message: "Invalid OCR request payload",
      issues: parsedReq.error.issues,
    });
  }

  const { hotel_id, image_base64, mime_type } = parsedReq.data;

  if (!ALLOWED_MIME_TYPES.has(mime_type)) {
    return jsonResponse(400, { code: "UNSUPPORTED_MIME", message: "Only JPEG, PNG, or WebP allowed" });
  }

  if (image_base64.length > MAX_BASE64_BYTES) {
    return jsonResponse(413, {
      code: "PAYLOAD_TOO_LARGE",
      message: "Compressed image exceeds 6 MB base64 limit",
    });
  }

  // Verify caller JWT and active Owner/Front Desk membership on hotel_id
  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) {
    return jsonResponse(401, { code: "UNAUTHORIZED", message: "Invalid session" });
  }

  const { data: membership, error: memErr } = await userClient
    .from("hotel_memberships")
    .select("role")
    .eq("hotel_id", hotel_id)
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .in("role", ["owner", "front_desk"])
    .maybeSingle();

  if (memErr || !membership) {
    return jsonResponse(403, { code: "FORBIDDEN", message: "Active Owner or Front Desk role required" });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return jsonResponse(503, {
      code: "OCR_NOT_CONFIGURED",
      message:
        "GEMINI_API_KEY is not configured in this local environment. Use the 72-item Starter Catalog or set GEMINI_API_KEY to enable paper menu scanning.",
    });
  }

  const model = Deno.env.get("GEMINI_OCR_MODEL") ?? "gemini-3.5-flash-lite";
  const ai = new GoogleGenAI({ apiKey });

  const prompt = [
    "Extract every readable menu item from this Indian hotel room-service / restaurant menu photo.",
    "Return strictly JSON matching: {\"items\":[{\"category\":\"...\",\"department\":\"kitchen\"|\"room_service\",\"name\":\"...\",\"price\":120,\"dietary\":\"veg\"|\"non_veg\"|\"egg\",\"is_morning_preorder_eligible\":false}]}.",
    "Classify food/tea/coffee/beverages as department=\"kitchen\".",
    "Classify blankets, heaters, quilts, towels, water bottles, or housekeeping items as department=\"room_service\".",
    "Set price as a number in INR (0 if complimentary). Never include markdown fences or commentary.",
  ].join(" ");

  try {
    const result = await ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mime_type,
                data: image_base64,
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
      },
    });

    const text = result.text?.trim() ?? "";
    const rawParsed = JSON.parse(text);
    const validated = ocrResponseSchema.safeParse(rawParsed);
    if (!validated.success) {
      return jsonResponse(422, {
        code: "OCR_SCHEMA_INVALID",
        message: "Extracted menu did not match required schema",
        issues: validated.error.issues,
      });
    }

    return jsonResponse(200, { items: validated.data.items, model });
  } catch (err) {
    return jsonResponse(502, {
      code: "OCR_PROVIDER_ERROR",
      message: err instanceof Error ? err.message : "Failed to parse menu photo",
    });
  }
});
