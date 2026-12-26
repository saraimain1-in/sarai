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

const historyTurnSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(600),
});

const requestSchema = z.strictObject({
  hotel_id: z.uuid(),
  audio_base64: z.string().min(40).optional(),
  mime_type: z.enum(["audio/m4a", "audio/mp4", "audio/aac", "audio/webm", "audio/wav", "audio/mpeg", "audio/ogg"]).optional(),
  text_command: z.string().trim().min(1).max(600).optional(),
  now_iso: z.string().optional(),
  timezone: z.string().optional(),
  history: z.array(historyTurnSchema).max(10).optional(),
  pending_actions: z.array(z.record(z.string(), z.unknown())).max(15).optional(),
  want_tts: z.boolean().optional().default(false),
});

const VOICE_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    transcript: { type: "string" },
    summary: { type: "string" },
    reply_text: { type: "string" },
    conversation_state: {
      type: "string",
      enum: ["clarify", "confirm", "apply_now", "done"],
    },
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
  required: ["transcript", "summary", "reply_text", "conversation_state", "actions"],
};

const TTS_TIMEOUT_MS = 9000;

async function synthesizeReplyAudio(
  apiKey: string,
  replyText: string,
): Promise<{ base64: string; mime: string } | null> {
  const clean = replyText.trim();
  if (!clean) return null;
  const ttsModel = Deno.env.get("GEMINI_TTS_MODEL") ?? "gemini-3.8-flash-lite-tts";
  const voiceName = Deno.env.get("GEMINI_TTS_VOICE") ?? "Kore";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TTS_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ttsModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: clean }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
      }>;
    };
    const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!inline?.data) return null;
    return {
      base64: inline.data,
      mime: inline.mimeType ?? "audio/wav",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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

  const {
    hotel_id,
    audio_base64,
    mime_type,
    text_command,
    now_iso,
    timezone,
    history,
    pending_actions,
    want_tts,
  } = parsedReq.data;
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
    "You are Sarai, a friendly, concise conversational kitchen voice assistant for Indian hotels (Hindi, Hinglish, Tamil, Malayalam, Kannada, Telugu, English).",
    `Current reference time: ${refNow} (timezone: ${tz}).`,
    "You talk back and forth with the cook/staff like a helpful colleague. Parse operational menu/kitchen actions ONLY (never prices, tariffs, or check-ins).",
    "Conversational Turn Rules:",
    "- reply_text: ALWAYS reply in 1-2 short, warm, natural spoken sentences (max ~28 words) matching the exact language/script the staff used (e.g. crisp Hinglish if they spoke Hinglish, English if English).",
    "- Ambiguity clarification (conversation_state='clarify'): If a single-dish action like plate count ('chicken sirf 2 bacha hai') matches 2+ menu items (e.g. Butter Chicken, Chicken Curry, Kadai Chicken), DO NOT guess randomly. Keep any already-clear actions in actions[], and ask concisely in reply_text which dish(es) they mean (mention up to 4 exact names).",
    "- Confirmation read-back (conversation_state='confirm'): When actions are clear (either new or refined from pending_actions), return the FULL updated action list in actions[] and read them back briefly in reply_text ending with a quick prompt like 'Theek hai, apply kar doon?'.",
    "- Voice confirmation (conversation_state='apply_now'): If pending_actions is non-empty AND the staff confirms ('haan', 'theek hai', 'kar do', 'apply', 'yes', 'ok', 'done', 'sahi hai'), return the confirmed pending_actions in actions[], set conversation_state='apply_now', and say a crisp completion phrase like 'Ho gaya! Guest menu update kar diya.'.",
    "- Modification / cancel: If pending_actions is non-empty and staff refines ('sirf Butter Chicken', 'nahi dal rehne do'), emit the updated actions[] with conversation_state='confirm'. If they cancel all ('cancel', 'chhodo', 'rehne do'), return actions=[] with conversation_state='done' and confirm cancellation.",
    "- If nothing matches and no pending_actions exist, return actions=[], conversation_state='clarify', and politely ask them to repeat the dish/category name.",
    "Menu Action Rules:",
    "- Daily stockouts ('aaj mutton nahi hai', 'paratha khatam') default to off_duration='today' or override_status='closed_today'.",
    "- Long-term closures ('off-season ke liye', 'permanent', 'hamesha ke liye') use 'indefinite' / 'closed_indefinite'.",
    "- Duration closures ('ek mahine', '1 week', 'until 15 March') use 'until' / 'closed_until' with ISO timestamp.",
    "- Future clock times ('8 baje', '8:30 pm') set effective_at_iso in ISO-8601 UTC.",
    "- Turning a single item ON inside a closed category ('8:30 chai chalu kar do') emits item_availability with is_available=true.",
    "- Finite plate counts ('butter chicken 2 plate bacha' or 'butter chicken sirf 2 bacha') emit item_stock with stock_remaining integer.",
    "- 'Fresh bana hai / push / aage rakho' emits item_fresh with is_featured_fresh=true.",
    "- Ingredient sweeps ('mutton nahi hai', 'fish illa', 'tandoor band') emit ingredient_toggle when turning an ingredient OFF/ON across multiple dishes.",
    "- Rush/delay ('30 min delay') emits kitchen_delay. 'Kitchen band / night lock' emits night_lock.",
    "- Dining hall announcements ('dinner 8 baje dining hall mein') emit announcement with a clean polite English message.",
    "- ONLY use exact category_id and menu_item_id values from the hotel menu JSON below.",
    `Categories JSON: ${JSON.stringify(cats ?? [])}`,
    `Items JSON: ${JSON.stringify(items ?? [])}`,
    pending_actions && pending_actions.length > 0
      ? `Current Pending Actions (not yet applied): ${JSON.stringify(pending_actions)}`
      : "Current Pending Actions: []",
    history && history.length > 0
      ? `Recent Conversation History: ${JSON.stringify(history.slice(-6))}`
      : "Recent Conversation History: []",
    text_command ? `Latest Staff Message: ${text_command}` : "Transcribe the attached audio as the latest staff turn and respond naturally.",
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
      reply_text?: string;
      conversation_state?: string;
      actions?: Array<Record<string, unknown>>;
    };

    // Strictly sanitize Gemini's flat JSON schema output into z.strictObject-safe actions
    const safeActions = sanitizeVoiceActions(raw.actions, validCatIds, validItemIds);
    const transcript =
      typeof raw.transcript === "string" ? raw.transcript.trim() : (text_command ?? "");

    const allowedStates = new Set(["clarify", "confirm", "apply_now", "done"]);
    let conversationState =
      typeof raw.conversation_state === "string" && allowedStates.has(raw.conversation_state)
        ? (raw.conversation_state as "clarify" | "confirm" | "apply_now" | "done")
        : safeActions.length > 0
          ? "confirm"
          : "clarify";
    // Never auto-apply if there are zero sanitized actions
    if (conversationState === "apply_now" && safeActions.length === 0) {
      conversationState = "clarify";
    }

    const summary =
      safeActions.length === 0 && transcript && conversationState !== "done"
        ? `Heard "${transcript}" — please specify the dish or category.`
        : typeof raw.summary === "string" && raw.summary.trim()
          ? raw.summary.trim()
          : `${safeActions.length} update(s) ready`;

    const replyText =
      typeof raw.reply_text === "string" && raw.reply_text.trim()
        ? raw.reply_text.trim().slice(0, 320)
        : summary;

    const ttsAudio = want_tts ? await synthesizeReplyAudio(apiKey, replyText) : null;

    const responseBody: Record<string, unknown> = {
      transcript,
      summary,
      actions: safeActions,
      source: "gemini",
      reply_text: replyText,
      conversation_state: conversationState,
    };
    if (ttsAudio) {
      responseBody.reply_audio_base64 = ttsAudio.base64;
      responseBody.reply_audio_mime = ttsAudio.mime;
    }

    return jsonResponse(200, responseBody);
  } catch (err) {
    return jsonResponse(502, {
      code: "VOICE_PROVIDER_ERROR",
      message: err instanceof Error ? err.message : "Failed to parse voice command",
    });
  }
});
