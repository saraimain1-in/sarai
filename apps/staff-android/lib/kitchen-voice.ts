import {
  kitchenVoiceParseResponseSchema,
  type KitchenMenuBoardPayload,
  type KitchenVoiceAction,
  type KitchenVoiceParseResponse,
} from "@sarai/shared";
import { supabase } from "./supabase";

export type KitchenVoiceTurn = {
  role: "user" | "assistant";
  text: string;
};

export const KITCHEN_VOICE_EXAMPLES = [
  "Aaj mutton nahi hai, chicken 2 plate bacha, dal makhni fresh bana hai",
  "Tandoori off-season ke liye band kar do",
  "8 baje breakfast band kar do, 8:30 chai chalu kar do",
  "30 minute delay lagao",
] as const;

function parseClockTimeToIso(clause: string, now: Date): string | null {
  // Matches: "8:30 pm", "8:30 baje", "8 baje", "20:30", "11 am"
  const m = clause.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?\b/i);
  if (!m) return null;
  const rawHour = Number.parseInt(m[1]!, 10);
  const minute = m[2] ? Number.parseInt(m[2], 10) : 0;
  const marker = (m[3] ?? "").toLowerCase();

  if (!marker && !m[2]) return null; // avoid matching plain plate counts like "2 plate"
  if (rawHour < 0 || rawHour > 23 || minute < 0 || minute > 59) return null;

  let hour = rawHour;
  if (marker === "pm" && hour < 12) hour += 12;
  if (marker === "am" && hour === 12) hour = 0;

  // Convert reference `now` into IST wall-clock components
  const istMs = now.getTime() + 5.5 * 3600_000;
  const ist = new Date(istMs);
  if (marker === "baje" && hour >= 1 && hour <= 11) {
    // Heuristic: if speaker says "8 baje" in morning/afternoon/evening context,
    // pick the next upcoming occurrence (either AM or PM).
    const currIstHour = ist.getUTCHours();
    if (hour <= currIstHour && hour + 12 >= currIstHour) {
      hour += 12;
    } else if (hour < 6 && currIstHour >= 12) {
      hour += 12;
    }
  }

  const targetIst = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate(),
    hour,
    minute,
    0,
    0,
  );
  let targetUtcMs = targetIst - 5.5 * 3600_000;
  // If time already passed by >2 min, schedule for tomorrow same clock time
  if (targetUtcMs < now.getTime() - 120_000) {
    targetUtcMs += 24 * 3600_000;
  }
  return new Date(targetUtcMs).toISOString();
}

function detectOffDuration(clause: string, now: Date): {
  categoryStatus: "closed_today" | "closed_until" | "closed_indefinite";
  itemDuration: "today" | "until" | "indefinite";
  untilIso: string | null;
} {
  const lower = clause.toLowerCase();
  if (
    /\b(off[\s-]*season|permanent|hamesha|indefinite|until reopened)\b/.test(lower)
  ) {
    return {
      categoryStatus: "closed_indefinite",
      itemDuration: "indefinite",
      untilIso: null,
    };
  }
  if (/\b(ek mahin|1 month|one month|mahine)\b/.test(lower)) {
    const until = new Date(now.getTime() + 30 * 86_400_000).toISOString();
    return {
      categoryStatus: "closed_until",
      itemDuration: "until",
      untilIso: until,
    };
  }
  if (/\b(ek haft|1 week|one week|hafte|7 day)\b/.test(lower)) {
    const until = new Date(now.getTime() + 7 * 86_400_000).toISOString();
    return {
      categoryStatus: "closed_until",
      itemDuration: "until",
      untilIso: until,
    };
  }
  return {
    categoryStatus: "closed_today",
    itemDuration: "today",
    untilIso: null,
  };
}

function normalizeFuzzy(text: string): string {
  return text
    .toLowerCase()
    .replace(/makhni/g, "makhani")
    .replace(/tandoor\b/g, "tandoori")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrailingTimingLabel(effectiveAtIso: string | null): string {
  if (!effectiveAtIso) return "";
  const d = new Date(new Date(effectiveAtIso).getTime() + 5.5 * 3600_000);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return ` @ ${h12}:${m} ${suffix}`;
}

/**
 * Pure deterministic Hindi/Hinglish/English fallback parser.
 * Works 100% offline or when GEMINI_API_KEY is not configured in local dev.
 */
export function parseLocalKitchenVoiceText(
  text: string,
  board: Pick<KitchenMenuBoardPayload, "categories" | "items" | "dynamic_ingredient_chips">,
  now: Date = new Date(),
): KitchenVoiceParseResponse {
  const clean = text.trim();
  const clauses = clean
    .split(/[,;\n]|\b(?:aur|and|then|phir)\b/gi)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const actions: KitchenVoiceAction[] = [];

  // 0. Broad reset fallback: "sab normal kar do" / "fresh hatao"
  if (
    /\b(sab\s+normal|all\s+normal|sab\s+fresh\s+hatao|fresh\s+hatao|remove\s+all\s+fresh|clear\s+fresh)\b/i.test(
      clean,
    )
  ) {
    const freshItems = board.items.filter((i) => i.is_featured_fresh);
    if (freshItems.length > 0) {
      for (const fi of freshItems) {
        actions.push({
          kind: "item_fresh",
          menu_item_id: fi.id,
          label: `Remove Fresh: ${fi.name}`,
          is_featured_fresh: false,
        });
      }
      const names = freshItems.map((i) => i.name).join(", ");
      return {
        transcript: clean,
        summary: `Remove Fresh from ${freshItems.length} item${freshItems.length === 1 ? "" : "s"}`,
        actions,
        source: "local_fallback",
        reply_text: `Kya ${freshItems.length} items — ${names} — ko Fresh se hata kar normal kar doon?`,
        conversation_state: "confirm",
      };
    }
  }

  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const norm = normalizeFuzzy(clause);
    const effectiveAt = parseClockTimeToIso(clause, now);
    const whenTag = stripTrailingTimingLabel(effectiveAt);

    // 1. Busy delay: "30 minute delay" / "20 min late" / "delay hatao"
    const delayMatch = lower.match(/\b(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:delay|late|rush|wait)?\b/);
    if (delayMatch && /\b(delay|late|rush|wait)\b/.test(lower)) {
      const mins = Math.min(120, Math.max(0, Number.parseInt(delayMatch[1]!, 10)));
      actions.push({
        kind: "kitchen_delay",
        label: mins > 0 ? `Busy Delay +${mins} min` : "Clear Busy Delay",
        delay_minutes: mins,
        duration_minutes: 60,
      });
      continue;
    }

    // 2. Today's Kitchen Board Mode
    if (/\b(today'?s?\s*board|aaj ka board|limited menu)\b/.test(lower)) {
      const turnOn = !/\b(off|band|full menu|hat|normal)\b/.test(lower);
      actions.push({
        kind: "board_mode",
        label: turnOn ? "Switch to Today's Board" : "Switch to Full Menu",
        kitchen_board_mode: turnOn ? "todays_board" : "full_menu",
      });
      continue;
    }

    // 3. Night Lock ("kitchen band kar do" / "night lock")
    if (/\b(night\s*lock|kitchen\s+band|subah\s+ka\s+order)\b/.test(lower)) {
      const openLive = /\b(off|khol|chalu|open|resume)\b/.test(lower);
      actions.push({
        kind: "night_lock",
        label: openLive ? `Open Live Orders${whenTag}` : `Night Lock ON${whenTag}`,
        accepting_live_orders: openLive,
        effective_at_iso: effectiveAt,
      });
      continue;
    }

    // 4. Finite stock count: "chicken 2 plate bacha" / "only 3 chicken left"
    const stockMatch =
      lower.match(/\b(\d{1,2})\s*(?:plate|plates|bowl|bowls|pc|pcs|piece|pieces|left|bacha|bache|only)?\b/) ??
      null;
    const isStockIntent = /\b(bacha|bache|left|sirf|only|plate|plates|bowl|bowls)\b/.test(lower);
    if (stockMatch && isStockIntent && !effectiveAt) {
      const count = Number.parseInt(stockMatch[1]!, 10);
      const matchedItem = board.items.find((it) => {
        const itNorm = normalizeFuzzy(it.name);
        return (
          norm.includes(itNorm) ||
          itNorm.split(" ").some((w) => w.length >= 4 && norm.includes(w))
        );
      });
      if (matchedItem) {
        actions.push({
          kind: "item_stock",
          menu_item_id: matchedItem.id,
          label: `${matchedItem.name}: ${count} left`,
          stock_remaining: Math.max(0, Math.min(200, count)),
        });
        continue;
      }
    }

    // 5. Fresh Today Push: "dal makhni fresh bana hai" / "push dal makhni"
    if (/\b(fresh|aage rakho|push|promote|special|bana hai)\b/.test(lower)) {
      const matchedItem = board.items.find((it) => {
        const itNorm = normalizeFuzzy(it.name);
        return norm.includes(itNorm) || itNorm.split(" ").filter((w) => w.length >= 4).every((w) => norm.includes(w));
      });
      if (matchedItem) {
        const turnOff = /\b(hatao|remove|clear|band)\b/.test(lower);
        actions.push({
          kind: "item_fresh",
          menu_item_id: matchedItem.id,
          label: turnOff
            ? `Remove Fresh Tag: ${matchedItem.name}`
            : `Fresh Now: ${matchedItem.name}`,
          is_featured_fresh: !turnOff,
        });
        continue;
      }
    }

    // 6. Determine ON vs OFF intent
    const isOff = /\b(band|nahi|khatam|finish|over|out|off|illa|close|closed)\b/.test(lower);
    const isOn = /\b(chalu|start|open|aa gaya|available|wapas|on|resume|khol)\b/.test(lower);
    if (!isOff && !isOn) continue;
    const targetOn = isOn && !isOff;
    const duration = detectOffDuration(lower, now);

    // 6a. Exact Category match (e.g. "breakfast band kar do", "tandoori off season band")
    const matchedCat = board.categories.find((cat) => {
      const catNorm = normalizeFuzzy(cat.name);
      if (catNorm.length >= 4 && norm.includes(catNorm)) return true;
      return catNorm.split(" ").some((w) => w.length >= 5 && norm.includes(w));
    });
    if (matchedCat) {
      const durLabel =
        targetOn
          ? "ON"
          : duration.categoryStatus === "closed_indefinite"
            ? "OFF · Off-Season"
            : duration.categoryStatus === "closed_until"
              ? "OFF · Until Date"
              : "OFF Today (4 AM)";
      actions.push({
        kind: "category_override",
        category_id: matchedCat.id,
        label: `${matchedCat.name} → ${durLabel}${whenTag}`,
        override_status: targetOn ? "force_open_today" : duration.categoryStatus,
        override_until_iso: duration.untilIso,
        effective_at_iso: effectiveAt,
        reason: targetOn ? null : clean.slice(0, 100),
      });
      continue;
    }

    // 6b. Exact / strong single Item match (checked before ingredient sweep for "chai chalu kar do")
    const exactItem = board.items.find((it) => {
      const itNorm = normalizeFuzzy(it.name);
      return norm.includes(itNorm);
    });
    if (exactItem) {
      actions.push({
        kind: "item_availability",
        menu_item_id: exactItem.id,
        label: `${exactItem.name} → ${targetOn ? "ON" : duration.itemDuration === "indefinite" ? "OFF · Off-Season" : "OFF Today"}${whenTag}`,
        is_available: targetOn,
        off_duration: targetOn ? "today" : duration.itemDuration,
        off_until_iso: duration.untilIso,
        effective_at_iso: effectiveAt,
      });
      continue;
    }

    // 6c. Dynamic Ingredient Group Sweep (e.g. "aaj mutton nahi hai")
    const knownTags = new Set([
      ...board.dynamic_ingredient_chips.map((c) => c.tag.toLowerCase()),
      "mutton", "chicken", "fish", "pork", "paneer", "egg", "tandoor", "mushroom",
    ]);
    const matchedTag = Array.from(knownTags).find((tag) =>
      new RegExp(`\\b${tag}\\b`, "i").test(norm),
    );
    if (matchedTag) {
      const tagTitle = matchedTag.charAt(0).toUpperCase() + matchedTag.slice(1);
      actions.push({
        kind: "ingredient_toggle",
        ingredient_tag: matchedTag,
        label: `All ${tagTitle} → ${targetOn ? "ON" : duration.itemDuration === "indefinite" ? "OFF · Off-Season" : "OFF Today"}${whenTag}`,
        is_available: targetOn,
        off_duration: targetOn ? "today" : duration.itemDuration,
        off_until_iso: duration.untilIso,
        effective_at_iso: effectiveAt,
      });
      continue;
    }

    // 6d. Partial single item match (word overlap)
    const partialItem = board.items.find((it) =>
      normalizeFuzzy(it.name)
        .split(" ")
        .some((w) => w.length >= 4 && norm.includes(w)),
    );
    if (partialItem) {
      actions.push({
        kind: "item_availability",
        menu_item_id: partialItem.id,
        label: `${partialItem.name} → ${targetOn ? "ON" : "OFF Today"}${whenTag}`,
        is_available: targetOn,
        off_duration: targetOn ? "today" : duration.itemDuration,
        off_until_iso: duration.untilIso,
        effective_at_iso: effectiveAt,
      });
    }
  }

  const summary =
    actions.length > 0
      ? `${actions.length} update${actions.length === 1 ? "" : "s"} ready to confirm`
      : "No menu action detected — try naming a dish, category, or stock count.";
  return {
    transcript: clean,
    summary,
    actions,
    source: "local_fallback",
    reply_text:
      actions.length > 0
        ? `${actions.map((a) => a.label).join(", ")}. Theek hai, apply kar doon?`
        : "Kaunsi dish ya category update karni hai? Dobara boliye.",
    conversation_state: actions.length > 0 ? "confirm" : "clarify",
  };
}

export type SupportedVoiceMimeType =
  | "audio/m4a"
  | "audio/mp4"
  | "audio/aac"
  | "audio/webm"
  | "audio/wav"
  | "audio/mpeg"
  | "audio/ogg";

const ALLOWED_VOICE_MIME_TYPES = new Set<SupportedVoiceMimeType>([
  "audio/m4a",
  "audio/mp4",
  "audio/aac",
  "audio/webm",
  "audio/wav",
  "audio/mpeg",
  "audio/ogg",
]);

export function normalizeRecordedMimeType(
  rawMime: string | null | undefined,
  platform: string,
): SupportedVoiceMimeType {
  const base = (rawMime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "video/webm") return "audio/webm";
  if (base === "audio/x-m4a") return "audio/m4a";
  if (ALLOWED_VOICE_MIME_TYPES.has(base as SupportedVoiceMimeType)) {
    return base as SupportedVoiceMimeType;
  }
  return platform === "web" ? "audio/webm" : "audio/m4a";
}

export async function invokeKitchenVoiceParse(params: {
  hotelId: string;
  board: KitchenMenuBoardPayload;
  audioBase64?: string;
  mimeType?: SupportedVoiceMimeType;
  textCommand?: string;
  history?: KitchenVoiceTurn[];
  pendingActions?: KitchenVoiceAction[];
  wantTts?: boolean;
}): Promise<{ ok: true; data: KitchenVoiceParseResponse } | { ok: false; message: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("kitchen-voice-parse", {
      body: {
        hotel_id: params.hotelId,
        audio_base64: params.audioBase64,
        mime_type: params.mimeType,
        text_command: params.textCommand,
        now_iso: new Date().toISOString(),
        timezone: "Asia/Kolkata",
        history: params.history?.slice(-8),
        pending_actions: params.pendingActions,
        want_tts: params.wantTts ?? Boolean(params.audioBase64),
      },
    });

    if (error) {
      if (params.textCommand) {
        return {
          ok: true,
          data: parseLocalKitchenVoiceText(params.textCommand, params.board),
        };
      }
      const ctx = (error as { context?: Response }).context;
      const errJson = (await ctx?.clone?.().json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      if (errJson?.code === "VOICE_NOT_CONFIGURED") {
        return {
          ok: false,
          message:
            "Voice transcription needs GEMINI_API_KEY configured on Supabase Edge Functions. You can also type or dictate in the text box below!",
        };
      }
      return {
        ok: false,
        message:
          errJson?.message ??
          error.message ??
          "Could not process voice audio right now. Try typing your command below.",
      };
    }

    const parsed = kitchenVoiceParseResponseSchema.safeParse(data);
    if (!parsed.success) {
      if (params.textCommand) {
        return {
          ok: true,
          data: parseLocalKitchenVoiceText(params.textCommand, params.board),
        };
      }
      return { ok: false, message: "Could not understand that voice brief. Please try again." };
    }
    return { ok: true, data: parsed.data };
  } catch {
    if (params.textCommand) {
      return {
        ok: true,
        data: parseLocalKitchenVoiceText(params.textCommand, params.board),
      };
    }
    return {
      ok: false,
      message: "Offline right now. Use Quick Ingredient Chips or type your command.",
    };
  }
}

export async function applyVoiceActions(
  hotelId: string,
  actions: KitchenVoiceAction[],
): Promise<{ applied: number; scheduled: number; errors: string[] }> {
  let applied = 0;
  let scheduled = 0;
  const errors: string[] = [];
  const futureBatch: Array<Record<string, unknown>> = [];
  const nowMs = Date.now();

  for (const action of actions) {
    const effIso = "effective_at_iso" in action ? action.effective_at_iso : null;
    const effMs = effIso ? new Date(effIso).getTime() : 0;
    const isFuture = Number.isFinite(effMs) && effMs > nowMs + 60_000;

    if (isFuture) {
      if (action.kind === "category_override") {
        const actType =
          action.override_status === "closed_indefinite"
            ? "turn_off_indefinite"
            : action.override_status === "closed_until"
              ? "turn_off_until"
              : action.override_status === "closed_today"
                ? "turn_off_today"
                : "turn_on";
        futureBatch.push({
          target_kind: "category",
          category_id: action.category_id,
          action_type: actType,
          effective_at: action.effective_at_iso,
          action_payload: {
            until: action.override_until_iso ?? undefined,
            reason: action.reason ?? undefined,
          },
        });
        continue;
      }
      if (action.kind === "item_availability") {
        futureBatch.push({
          target_kind: "menu_item",
          menu_item_id: action.menu_item_id,
          action_type: action.is_available
            ? "turn_on"
            : action.off_duration === "indefinite"
              ? "turn_off_indefinite"
              : action.off_duration === "until"
                ? "turn_off_until"
                : "turn_off_today",
          effective_at: action.effective_at_iso,
          action_payload: { until: action.off_until_iso ?? undefined },
        });
        continue;
      }
      if (action.kind === "ingredient_toggle") {
        futureBatch.push({
          target_kind: "ingredient",
          ingredient_tag: action.ingredient_tag,
          action_type: action.is_available
            ? "turn_on"
            : action.off_duration === "indefinite"
              ? "turn_off_indefinite"
              : action.off_duration === "until"
                ? "turn_off_until"
                : "turn_off_today",
          effective_at: action.effective_at_iso,
          action_payload: { until: action.off_until_iso ?? undefined },
        });
        continue;
      }
      if (action.kind === "night_lock") {
        futureBatch.push({
          target_kind: "kitchen_mode",
          action_type: action.accepting_live_orders ? "night_lock_off" : "night_lock_on",
          effective_at: action.effective_at_iso,
        });
        continue;
      }
    }

    try {
      if (action.kind === "category_override") {
        const { error } = await supabase.rpc("set_category_availability_or_schedule", {
          p_hotel_id: hotelId,
          p_category_id: action.category_id,
          p_override_status: action.override_status,
          p_override_until: action.override_until_iso ?? undefined,
          p_reason: action.reason ?? undefined,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "item_availability") {
        const { error } = await supabase.rpc("update_floating_menu_item", {
          p_hotel_id: hotelId,
          p_menu_item_id: action.menu_item_id,
          p_is_available: action.is_available,
          p_off_duration: action.off_duration ?? "today",
          p_off_until: action.off_until_iso ?? undefined,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "item_stock") {
        const { error } =
          action.stock_remaining === null
            ? await supabase.rpc("update_floating_menu_item", {
                p_hotel_id: hotelId,
                p_menu_item_id: action.menu_item_id,
                p_is_available: true,
                p_clear_stock_limit: true,
              })
            : await supabase.rpc("update_floating_menu_item", {
                p_hotel_id: hotelId,
                p_menu_item_id: action.menu_item_id,
                p_stock_remaining: action.stock_remaining,
              });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "item_fresh") {
        const { error } = await supabase.rpc("update_floating_menu_item", {
          p_hotel_id: hotelId,
          p_menu_item_id: action.menu_item_id,
          p_is_featured_fresh: action.is_featured_fresh,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "ingredient_toggle") {
        const { error } = await supabase.rpc("toggle_ingredient_group_availability", {
          p_hotel_id: hotelId,
          p_ingredient_tag: action.ingredient_tag,
          p_is_available: action.is_available,
          p_off_duration: action.off_duration ?? "today",
          p_off_until: action.off_until_iso ?? undefined,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "kitchen_delay") {
        const { error } = await supabase.rpc("set_kitchen_busy_delay", {
          p_hotel_id: hotelId,
          p_delay_minutes: action.delay_minutes,
          p_duration_minutes: action.duration_minutes ?? 60,
          p_apply_to_active_orders: action.delay_minutes > 0,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "night_lock") {
        const { error } = await supabase.rpc("toggle_night_lock", {
          p_hotel_id: hotelId,
          p_accepting_live_orders: action.accepting_live_orders,
          p_client_recorded_at: new Date().toISOString(),
          p_mutation_uuid: globalThis.crypto.randomUUID(),
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "board_mode") {
        const { error } = await supabase.rpc("update_kitchen_board_and_dining_policy", {
          p_hotel_id: hotelId,
          p_kitchen_board_mode: action.kitchen_board_mode,
        });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      } else if (action.kind === "announcement") {
        const { error } = action.clear
          ? await supabase.rpc("update_kitchen_board_and_dining_policy", {
              p_hotel_id: hotelId,
              p_clear_announcement: true,
            })
          : await supabase.rpc("update_kitchen_board_and_dining_policy", {
              p_hotel_id: hotelId,
              p_kitchen_announcement: action.message ?? "",
              p_announcement_duration_minutes: action.duration_minutes ?? 180,
            });
        if (error) errors.push(`${action.label}: ${error.message}`);
        else applied += 1;
      }
    } catch (err) {
      errors.push(`${action.label}: ${err instanceof Error ? err.message : "Failed"}`);
    }
  }

  if (futureBatch.length > 0) {
    const { error } = await supabase.rpc("schedule_menu_actions", {
      p_hotel_id: hotelId,
      p_actions: futureBatch as never,
    });
    if (error) errors.push(`Scheduled actions: ${error.message}`);
    else scheduled += futureBatch.length;
  }

  return { applied, scheduled, errors };
}
