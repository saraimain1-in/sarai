// Pure zero-dependency sanitizer converting Gemini's flat JSON schema output
// into strict shapes that match @sarai/shared's kitchenVoiceActionSchema (z.strictObject).

export type SanitizedVoiceAction = Record<string, unknown>;

const VALID_OVERRIDE_STATUSES = new Set([
  "normal",
  "closed_today",
  "closed_until",
  "closed_indefinite",
  "force_open_today",
]);

const VALID_OFF_DURATIONS = new Set(["today", "until", "indefinite"]);
const VALID_BOARD_MODES = new Set(["full_menu", "todays_board"]);

function nonEmptyString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nullableIsoString(val: unknown): string | null | undefined {
  if (val === null) return null;
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function clampInt(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== "number" || !Number.isFinite(val)) return undefined;
  return Math.min(max, Math.max(min, Math.round(val)));
}

export function sanitizeVoiceActions(
  rawActions: unknown,
  validCatIds: Set<string>,
  validItemIds: Set<string>,
): SanitizedVoiceAction[] {
  if (!Array.isArray(rawActions)) return [];

  const result: SanitizedVoiceAction[] = [];

  for (const raw of rawActions) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    const kind = nonEmptyString(a.kind);
    if (!kind) continue;

    const label = nonEmptyString(a.label) ?? kind.replaceAll("_", " ");
    const effIso = nullableIsoString(a.effective_at_iso);

    switch (kind) {
      case "category_override": {
        const catId = nonEmptyString(a.category_id);
        const status = nonEmptyString(a.override_status);
        if (!catId || !validCatIds.has(catId)) break;
        if (!status || !VALID_OVERRIDE_STATUSES.has(status)) break;
        const out: SanitizedVoiceAction = {
          kind,
          category_id: catId,
          label,
          override_status: status,
        };
        const untilIso = nullableIsoString(a.override_until_iso);
        if (untilIso !== undefined) out.override_until_iso = untilIso;
        if (effIso !== undefined) out.effective_at_iso = effIso;
        const reason = nullableIsoString(a.reason);
        if (reason !== undefined) out.reason = reason;
        result.push(out);
        break;
      }

      case "item_availability": {
        const itemId = nonEmptyString(a.menu_item_id);
        if (!itemId || !validItemIds.has(itemId)) break;
        if (typeof a.is_available !== "boolean") break;
        const out: SanitizedVoiceAction = {
          kind,
          menu_item_id: itemId,
          label,
          is_available: a.is_available,
        };
        const offDur = nonEmptyString(a.off_duration);
        if (offDur && VALID_OFF_DURATIONS.has(offDur)) {
          out.off_duration = offDur;
        }
        const offUntil = nullableIsoString(a.off_until_iso);
        if (offUntil !== undefined) out.off_until_iso = offUntil;
        if (effIso !== undefined) out.effective_at_iso = effIso;
        result.push(out);
        break;
      }

      case "item_stock": {
        const itemId = nonEmptyString(a.menu_item_id);
        if (!itemId || !validItemIds.has(itemId)) break;
        const shouldClear = a.stock_remaining === null || a.clear_stock_limit === true;
        const stock = shouldClear ? null : clampInt(a.stock_remaining, 0, 200);
        if (!shouldClear && stock === undefined) break;
        const out: SanitizedVoiceAction = {
          kind,
          menu_item_id: itemId,
          label,
          stock_remaining: stock,
        };
        if (effIso !== undefined) out.effective_at_iso = effIso;
        result.push(out);
        break;
      }

      case "item_fresh": {
        const itemId = nonEmptyString(a.menu_item_id);
        if (!itemId || !validItemIds.has(itemId)) break;
        if (typeof a.is_featured_fresh !== "boolean") break;
        const out: SanitizedVoiceAction = {
          kind,
          menu_item_id: itemId,
          label,
          is_featured_fresh: a.is_featured_fresh,
        };
        if (effIso !== undefined) out.effective_at_iso = effIso;
        result.push(out);
        break;
      }

      case "ingredient_toggle": {
        const tag = nonEmptyString(a.ingredient_tag)?.toLowerCase().slice(0, 40);
        if (!tag || typeof a.is_available !== "boolean") break;
        const out: SanitizedVoiceAction = {
          kind,
          ingredient_tag: tag,
          label,
          is_available: a.is_available,
        };
        const offDur = nonEmptyString(a.off_duration);
        if (offDur && VALID_OFF_DURATIONS.has(offDur)) {
          out.off_duration = offDur;
        }
        const offUntil = nullableIsoString(a.off_until_iso);
        if (offUntil !== undefined) out.off_until_iso = offUntil;
        if (effIso !== undefined) out.effective_at_iso = effIso;
        result.push(out);
        break;
      }

      case "kitchen_delay": {
        const delayMins = clampInt(a.delay_minutes, 0, 120);
        if (delayMins === undefined) break;
        const out: SanitizedVoiceAction = {
          kind,
          label,
          delay_minutes: delayMins,
        };
        const durMins = clampInt(a.duration_minutes, 15, 360);
        if (durMins !== undefined) out.duration_minutes = durMins;
        result.push(out);
        break;
      }

      case "night_lock": {
        if (typeof a.accepting_live_orders !== "boolean") break;
        const out: SanitizedVoiceAction = {
          kind,
          label,
          accepting_live_orders: a.accepting_live_orders,
        };
        if (effIso !== undefined) out.effective_at_iso = effIso;
        result.push(out);
        break;
      }

      case "board_mode": {
        const mode = nonEmptyString(a.kitchen_board_mode);
        if (!mode || !VALID_BOARD_MODES.has(mode)) break;
        result.push({
          kind,
          label,
          kitchen_board_mode: mode,
        });
        break;
      }

      case "announcement": {
        if (a.clear === true) {
          result.push({
            kind,
            label,
            clear: true,
          });
          break;
        }
        const msg = nonEmptyString(a.message)?.slice(0, 240);
        if (!msg) break;
        const out: SanitizedVoiceAction = {
          kind,
          label,
          message: msg,
        };
        const durMins = clampInt(a.duration_minutes, 15, 1440);
        if (durMins !== undefined) out.duration_minutes = durMins;
        result.push(out);
        break;
      }

      default:
        break;
    }
  }

  return result;
}
