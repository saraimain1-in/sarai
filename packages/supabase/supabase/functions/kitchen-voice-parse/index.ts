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
          stock_remaining: { type: "integer", nullable: true },
          clear_stock_limit: { type: "boolean" },
          is_featured_fresh: { type: "boolean" },
          delay_minutes: { type: "integer" },
          duration_minutes: { type: "integer" },
          accepting_live_orders: { type: "boolean" },
          kitchen_board_mode: { type: "string", enum: ["full_menu", "todays_board"] },
          message: { type: "string" },
          clear: { type: "boolean" },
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

  // Load hotel's LIVE operational state + menu categories/items (Kitchen sees kitchen items only)
  const [{ data: hotelRow }, { data: cats }, { data: items }, { data: scheduledRows }] = await Promise.all([
    userClient
      .from("hotels")
      .select(
        "accepting_live_orders, kitchen_board_mode, kitchen_delay_minutes, kitchen_delay_until, kitchen_announcement, kitchen_announcement_expires_at",
      )
      .eq("id", hotel_id)
      .maybeSingle(),
    userClient
      .from("menu_categories")
      .select("id, name, override_status, override_until, available_from_time, available_to_time")
      .eq("hotel_id", hotel_id)
      .eq("is_active", true),
    membership.role === "kitchen"
      ? userClient
          .from("menu_items")
          .select(
            "id, name, category_id, ingredient_tags, is_available, is_featured_fresh, stock_remaining, off_until, is_core_always_on",
          )
          .eq("hotel_id", hotel_id)
          .eq("department", "kitchen")
      : userClient
          .from("menu_items")
          .select(
            "id, name, category_id, ingredient_tags, is_available, is_featured_fresh, stock_remaining, off_until, is_core_always_on",
          )
          .eq("hotel_id", hotel_id),
    userClient
      .from("menu_scheduled_actions")
      .select("id, target_kind, category_id, menu_item_id, ingredient_tag, action_type, effective_at")
      .eq("hotel_id", hotel_id)
      .eq("status", "pending"),
  ]);

  const catList = cats ?? [];
  const itemList = items ?? [];
  const catNameById = new Map(catList.map((c) => [c.id, c.name]));
  const validCatIds = new Set(catList.map((c) => c.id));
  const validItemIds = new Set(itemList.map((i) => i.id));
  const refNow = now_iso ?? new Date().toISOString();
  const refNowMs = new Date(refNow).getTime();
  const tz = timezone ?? "Asia/Kolkata";

  const delayUntilMs = hotelRow?.kitchen_delay_until
    ? new Date(hotelRow.kitchen_delay_until).getTime()
    : 0;
  const activeDelayMinutes =
    delayUntilMs > refNowMs && (hotelRow?.kitchen_delay_minutes ?? 0) > 0
      ? (hotelRow?.kitchen_delay_minutes ?? 0)
      : 0;

  const annExpMs = hotelRow?.kitchen_announcement_expires_at
    ? new Date(hotelRow.kitchen_announcement_expires_at).getTime()
    : 0;
  const activeAnnouncement =
    hotelRow?.kitchen_announcement && (!hotelRow.kitchen_announcement_expires_at || annExpMs > refNowMs)
      ? hotelRow.kitchen_announcement
      : null;

  const activeOverrides = {
    currently_fresh_items: itemList
      .filter((i) => i.is_featured_fresh)
      .map((i) => ({ id: i.id, name: i.name })),
    currently_off_items: itemList
      .filter((i) => !i.is_available)
      .map((i) => ({ id: i.id, name: i.name, off_until: i.off_until })),
    currently_limited_stock_items: itemList
      .filter((i) => i.stock_remaining !== null && i.stock_remaining !== undefined)
      .map((i) => ({ id: i.id, name: i.name, stock_remaining: i.stock_remaining })),
    currently_closed_categories: catList
      .filter((c) => c.override_status && c.override_status !== "normal")
      .map((c) => ({ id: c.id, name: c.name, override_status: c.override_status })),
    active_delay_minutes: activeDelayMinutes,
    night_lock_active: hotelRow ? !hotelRow.accepting_live_orders : false,
    kitchen_board_mode: hotelRow?.kitchen_board_mode ?? "full_menu",
    active_announcement: activeAnnouncement,
    pending_scheduled_count: (scheduledRows ?? []).length,
  };

  const compactItemsForPrompt = itemList.map((i) => ({
    id: i.id,
    name: i.name,
    category: i.category_id ? (catNameById.get(i.category_id) ?? "General") : "General",
    category_id: i.category_id,
    tags: i.ingredient_tags,
    on: i.is_available,
    fresh: i.is_featured_fresh,
    stock: i.stock_remaining,
  }));

  const prompt = [
    "You are Sarai, a super-smart, friendly conversational kitchen voice assistant for Indian hotels (Hindi, Hinglish, Tamil, Malayalam, Kannada, Telugu, English).",
    `Current reference time: ${refNow} (timezone: ${tz}).`,
    "You talk back and forth with the cook/staff like a sharp head waiter who KNOWS the live kitchen board and Indian culinary dependencies. Parse operational menu/kitchen actions ONLY (never prices, tariffs, or check-ins).",
    "",
    "CRITICAL CONVERSATIONAL & STATE-AWARENESS RULES:",
    "1. LIVE STATE AWARENESS & BROAD RESETS ('sab normal kar do', 'sab theek kar do', 'sab reset kar do', 'fresh hatao', 'sab pehle jaisa kar do', 'sab chalu kar do'):",
    "   - ALWAYS inspect LIVE_ACTIVE_OVERRIDES below first! NEVER say 'I did not understand' when active overrides exist.",
    "   - If ONLY Fresh tags are active (e.g. Dal Makhani, Momos, Dal Tadka), emit item_fresh (is_featured_fresh=false) for EVERY one of those items, set conversation_state='confirm', and ask clearly by naming them (e.g. 'Kya in 3 items — Dal Makhani, Momos, aur Dal Tadka — ko Fresh se hata kar normal kar doon?').",
    "   - If ONLY OFF items/categories, stock limits, delay, or night lock are active, emit the reset actions for them, set conversation_state='confirm', and ask clearly by naming them.",
    "   - If MULTIPLE kinds of overrides are active at once (e.g. Fresh items + OFF items + delay), set conversation_state='clarify', summarize concisely what is active (e.g. 'Abhi 3 Fresh, 2 OFF, aur 20 min delay active hai'), and ask whether to reset ALL to normal or only specific ones.",
    "   - If ZERO overrides are active (no fresh, no off, no limited stock, no closed categories, no delay, no night lock, no announcement), reply warmly with conversation_state='done' and actions=[]: 'Sab kuch pehle se hi normal aur available hai!'.",
    "",
    "2. CROSS-CATEGORY CULINARY & EQUIPMENT DEPENDENCY CHECK (VERY IMPORTANT!):",
    "   - When staff closes an equipment/cooking-style category or station — especially Tandoor ('tandoor off/band kar do'), Fryer, Wok/Chinese, Dosa/Tawa, Breakfast/Tea, Grill — OR an ingredient (milk/doodh, egg/anda, paneer, chicken, mutton, fish):",
    "     - SCAN ALL OTHER CATEGORIES in Items JSON for dishes made using that same equipment or ingredient!",
    "     - Example: If closing 'Tandoori' category AND another category (like 'Breads' or 'Roti') contains items such as 'Tandoori Roti', 'Butter Naan', 'Garlic Naan', 'Lachha Paratha', 'Kulcha', 'Missi Roti': put the Tandoori category closure in actions[], set conversation_state='clarify', and PROACTIVELY ask in reply_text: 'Tandoori category band kar raha hoon. Kya Tandoori Roti aur Butter Naan ko bhi off karna hai?' (ONLY name actual dishes present in Items JSON — never invent dishes!).",
    "     - Example: If closing 'Breakfast' and 'Masala Chai' or 'Coffee' is inside it, proactively ask if they want to keep Chai/Coffee ON.",
    "     - Example: If 'doodh nahi hai' / 'milk finished', identify actual milk-based items present (Chai, Coffee, Lassi, Cold Coffee, Kheer) and ask to confirm turning them OFF.",
    "   - If staff replies 'haan tandoori roti bhi off kar do' (or 'haan sab off kar do'), keep pending_actions AND add the confirmed extra items in actions[] with conversation_state='confirm' or 'apply_now'.",
    "",
    "3. AMBIGUOUS DISH NAMES ('chicken sirf 2 bacha hai'):",
    "   - If a single-dish action like plate count matches 2+ items (e.g. Butter Chicken, Chicken Curry, Kadai Chicken), DO NOT guess. Set conversation_state='clarify', keep any clear actions in actions[], and ask which dish(es) they mean (mention up to 4 exact names).",
    "",
    "4. CONFIRMATION / MODIFICATION / CANCEL:",
    "   - Clear new or refined actions -> return FULL updated actions[], set conversation_state='confirm', read back concisely ending with 'Theek hai, apply kar doon?'.",
    "   - When pending_actions is non-empty AND staff confirms ('haan', 'theek hai', 'kar do', 'apply', 'yes', 'ok', 'sahi hai'), return the confirmed pending_actions in actions[], set conversation_state='apply_now', and say 'Ho gaya! Guest menu update kar diya.'.",
    "   - When staff cancels ('cancel', 'chhodo', 'rehne do', 'nahi'), return actions=[], set conversation_state='done', and confirm cancellation.",
    "",
    "5. REPLY STYLE:",
    "   - reply_text: 1-2 short, warm, natural spoken sentences (max ~35 words) matching the exact language/script the staff used (Hinglish for Hinglish, English for English).",
    "",
    "MENU ACTION SCHEMAS:",
    "- Daily stockout -> off_duration='today' / override_status='closed_today'.",
    "- Long-term / off-season / permanent -> 'indefinite' / 'closed_indefinite'.",
    "- Duration ('1 week', 'ek mahine', 'until date') -> 'until' / 'closed_until' with ISO timestamp.",
    "- Reopen closed category -> category_override with override_status='normal'.",
    "- Remove Fresh tag -> item_fresh with is_featured_fresh=false.",
    "- Mark Fresh -> item_fresh with is_featured_fresh=true.",
    "- Set plate count -> item_stock with stock_remaining integer.",
    "- Clear plate limit back to unlimited -> item_stock with clear_stock_limit=true (and stock_remaining=null).",
    "- Clear busy delay -> kitchen_delay with delay_minutes=0.",
    "- Clear active banner announcement -> announcement with clear=true.",
    "- Future clock times ('8 baje', '8:30 pm') -> set effective_at_iso in ISO-8601 UTC.",
    "- Single item ON inside closed category ('8:30 chai chalu') -> item_availability with is_available=true.",
    "- Ingredient sweep ('mutton nahi hai', 'fish illa') -> ingredient_toggle.",
    "- Night Lock -> night_lock. Today's Board -> board_mode. Guest Banner -> announcement.",
    "- ONLY use exact category_id and menu_item_id values from Categories/Items JSON below.",
    "",
    `LIVE_ACTIVE_OVERRIDES: ${JSON.stringify(activeOverrides)}`,
    `Categories JSON: ${JSON.stringify(catList.map((c) => ({ id: c.id, name: c.name, override_status: c.override_status })))}`,
    `Items JSON: ${JSON.stringify(compactItemsForPrompt)}`,
    pending_actions && pending_actions.length > 0
      ? `Current Pending Actions (not yet applied): ${JSON.stringify(pending_actions)}`
      : "Current Pending Actions: []",
    history && history.length > 0
      ? `Recent Conversation History: ${JSON.stringify(history.slice(-8))}`
      : "Recent Conversation History: []",
    text_command
      ? `Latest Staff Message: ${text_command}`
      : "Transcribe the attached audio as the latest staff turn and respond naturally.",
  ].join("\n");

  const model =
    Deno.env.get("GEMINI_VOICE_MODEL") ??
    "gemini-3.5-flash";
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
