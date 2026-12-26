// Supabase Edge Function: kitchen-voice-parse
// Parses Hindi, Hinglish, Tamil, Malayalam, Kannada, Telugu & English kitchen voice briefs
// into strict structured confirmation cards (NEVER auto-saves without staff tap).
// Uses official @google/genai SDK (never legacy @google/generative-ai).

import { GoogleGenAI } from "npm:@google/genai@3.12.0";
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { z } from "npm:zod@4.6.7";
import { sanitizeVoiceActions } from "./sanitize.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_AUDIO_BASE64_BYTES = 5 * 1024 * 1024;

const requestSchema = z.strictObject({
  hotel_id: z.uuid(),
  audio_base64: z.string().min(40).optional(),
  mime_type: z.enum(["audio/m4a", "audio/mp4", "audio/aac", "audio/webm", "audio/wav", "audio/mpeg", "audio/ogg"]).optional(),
  text_command: z.string().trim().min(2).max(600).optional(),
  now_iso: z.string().optional(),
  timezone: z.string().optional(),
});

const VOICE_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    transcript: { type: "string" },
    summary: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: [
              "category_override",
              "item_availability",
              "item_stock",
              "item_fresh",
              "ingredient_toggle",
              "kitchen_delay",
              "night_lock",
              "board_mode",
              "announcement",
            ],
          },
          label: { type: "string" },
          category_id: { type: "string" },
          menu_item_id: { type: "string" },
          ingredient_tag: { type: "string" },
          override_status: {
            type: "string",
            enum: ["normal", "closed_today", "closed_until", "closed_indefinite", "force_open_today"],
          },
          is_available: { type: "boolean" },
          off_duration: { type: "string", enum: ["today", "until", "indefinite"] },
          off_until_iso: { type: "string" },
          override_until_iso: { type: "string" },
          effective_at_iso: { type: "string" },
          stock_remaining: { type: "integer" },
          is_featured_fresh: { type: "boolean" },
          delay_minutes: { type: "integer" },
          duration_minutes: { type: "integer" },
          accepting_live_orders: { type: "boolean" },
          kitchen_board_mode: { type: "string", enum: ["full_menu", "todays_board"] },
          message: { type: "string" },
          reason: { type: "string" },
        },
        required: ["kind", "label"],
      },
    },
  },
  required: ["transcript", "summary", "actions"],
};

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
      message: "Invalid voice parse request",
      issues: parsedReq.error.issues,
    });
  }

  const { hotel_id, audio_base64, mime_type, text_command, now_iso, timezone } = parsedReq.data;
  if (!audio_base64 && !text_command) {
    return jsonResponse(400, {
      code: "AUDIO_OR_TEXT_REQUIRED",
      message: "Provide either audio_base64 or text_command",
    });
  }
  if (audio_base64 && audio_base64.length > MAX_AUDIO_BASE64_BYTES) {
    return jsonResponse(413, { code: "PAYLOAD_TOO_LARGE", message: "Audio clip is too large" });
  }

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
    .in("role", ["owner", "front_desk", "kitchen"])
    .maybeSingle();

  if (memErr || !membership) {
    return jsonResponse(403, { code: "FORBIDDEN", message: "Active hotel staff role required" });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return jsonResponse(503, {
      code: "VOICE_NOT_CONFIGURED",
      message: "GEMINI_API_KEY is not configured. Using local smart command parsing for text.",
    });
  }

  // Load hotel's exact categories & items (Kitchen sees kitchen items only)
  const [{ data: cats }, { data: items }] = await Promise.all([
    userClient
      .from("menu_categories")
      .select("id, name")
      .eq("hotel_id", hotel_id)
      .eq("is_active", true),
    membership.role === "kitchen"
      ? userClient
          .from("menu_items")
          .select("id, name, category_id, ingredient_tags")
          .eq("hotel_id", hotel_id)
          .eq("department", "kitchen")
      : userClient
          .from("menu_items")
          .select("id, name, category_id, ingredient_tags")
          .eq("hotel_id", hotel_id),
  ]);

  const validCatIds = new Set((cats ?? []).map((c) => c.id));
  const validItemIds = new Set((items ?? []).map((i) => i.id));
  const refNow = now_iso ?? new Date().toISOString();
  const tz = timezone ?? "Asia/Kolkata";

  const prompt = [
    "You are Sarai Desk's multilingual kitchen voice assistant for Indian hotels (Hindi, Hinglish, Tamil, Malayalam, Kannada, Telugu, English).",
    `Current reference time: ${refNow} (timezone: ${tz}).`,
    "Parse the staff voice instruction into structured operational actions ONLY (never prices, tariffs, or check-ins).",
    "Rules:",
    "- Daily stockouts ('aaj mutton nahi hai', 'paratha khatam') default to off_duration='today' or override_status='closed_today'.",
    "- Long-term closures ('off-season ke liye', 'permanent', 'hamesha ke liye') use 'indefinite' / 'closed_indefinite'.",
    "- Duration closures ('ek mahine', '1 week', 'until 15 March') use 'until' / 'closed_until' with ISO timestamp.",
    "- If the speaker mentions a future clock time ('8 baje', '8:30 pm'), set effective_at_iso in ISO-8601 UTC.",
    "- Turning a single item ON inside a closed category ('8:30 chai chalu kar do') emits item_availability with is_available=true.",
    "- Finite plate counts ('chicken 2 plate bacha') emit item_stock with stock_remaining integer.",
    "- 'Fresh bana hai / push / aage rakho' emits item_fresh with is_featured_fresh=true.",
    "- Ingredient sweeps ('mutton nahi hai', 'fish illa', 'tandoor band') emit ingredient_toggle when multiple items share an ingredient or no single item fits.",
    "- Rush/delay ('30 min delay') emits kitchen_delay. 'Kitchen band / night lock' emits night_lock.",
    "- Dining hall announcements ('dinner 8 baje dining hall mein') emit announcement with a clean polite English message.",
    "- ONLY use exact category_id and menu_item_id values from the hotel menu JSON below.",
    `Categories JSON: ${JSON.stringify(cats ?? [])}`,
    `Items JSON: ${JSON.stringify(items ?? [])}`,
    text_command ? `Staff text command: ${text_command}` : "Transcribe the attached audio and extract actions.",
  ].join("\n");

  const model =
    Deno.env.get("GEMINI_VOICE_MODEL") ??
    Deno.env.get("GEMINI_OCR_MODEL") ??
    "gemini-3.5-flash-lite";
  const ai = new GoogleGenAI({ apiKey });

  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  if (audio_base64 && mime_type) {
    parts.push({ inlineData: { mimeType: mime_type, data: audio_base64 } });
  }

  try {
    const result = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: parts as never }],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: VOICE_RESPONSE_JSON_SCHEMA,
      },
    });

    const raw = JSON.parse((result.text ?? "{}").trim()) as {
      transcript?: string;
      summary?: string;
      actions?: Array<Record<string, unknown>>;
    };

    // Strictly sanitize Gemini's flat JSON schema output into z.strictObject-safe actions
    const safeActions = sanitizeVoiceActions(raw.actions, validCatIds, validItemIds);
    const transcript =
      typeof raw.transcript === "string" ? raw.transcript.trim() : (text_command ?? "");
    const summary =
      safeActions.length === 0 && transcript
        ? `Heard "${transcript}" — no matching menu item/category found.`
        : typeof raw.summary === "string" && raw.summary.trim()
          ? raw.summary.trim()
          : `${safeActions.length} update(s) ready`;

    return jsonResponse(200, {
      transcript,
      summary,
      actions: safeActions,
      source: "gemini",
    });
  } catch (err) {
    return jsonResponse(502, {
      code: "VOICE_PROVIDER_ERROR",
      message: err instanceof Error ? err.message : "Failed to parse voice command",
    });
  }
});
