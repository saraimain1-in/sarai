export interface KitchenSpeechLocaleOption {
  code: "hi-IN" | "en-IN" | "ta-IN" | "ml-IN" | "kn-IN" | "te-IN";
  shortLabel: string;
  label: string;
}

export const KITCHEN_SPEECH_LOCALES: KitchenSpeechLocaleOption[] = [
  { code: "hi-IN", shortLabel: "HI", label: "Hindi" },
  { code: "en-IN", shortLabel: "EN", label: "English" },
  { code: "ta-IN", shortLabel: "TA", label: "Tamil" },
  { code: "ml-IN", shortLabel: "ML", label: "Malayalam" },
  { code: "kn-IN", shortLabel: "KN", label: "Kannada" },
  { code: "te-IN", shortLabel: "TE", label: "Telugu" },
];

export interface SpeakableKitchenOrder {
  room_label: string;
  dining_mode?: "room_delivery" | "dine_in";
  dine_in_arrival_minutes?: number | null;
  items: Array<{ name: string; quantity: number }>;
  note?: string | null;
}

export function formatOrderSpeechText(
  order: SpeakableKitchenOrder,
  locale: KitchenSpeechLocaleOption["code"] = "hi-IN",
): string {
  const itemText = order.items.map((it) => `${it.quantity} ${it.name}`).join(", ");
  const isDineIn = order.dining_mode === "dine_in";
  const mins = order.dine_in_arrival_minutes;

  if (locale === "hi-IN") {
    const modePart = isDineIn
      ? typeof mins === "number"
        ? ` — Dining Hall mein ${mins} minute mein`
        : " — Dining Hall mein"
      : "";
    return `Kamra ${order.room_label} — ${itemText}${modePart}`;
  }

  const modePart = isDineIn
    ? typeof mins === "number"
      ? ` — Dine in, ${mins} minutes`
      : " — Dine in"
    : "";
  return `Room ${order.room_label} — ${itemText}${modePart}`;
}

export function speakKitchenOrder(
  order: SpeakableKitchenOrder,
  locale: KitchenSpeechLocaleOption["code"] = "hi-IN",
): void {
  try {
    // Lazy require avoids crashing Node/Vitest environments that don't load native Expo/RN modules
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Platform } = require("react-native") as { Platform: { OS: string } };
    if (Platform.OS === "web") return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Speech = require("expo-speech") as {
      stop: () => void;
      speak: (text: string, opts: { language: string; rate: number }) => void;
    };
    const text = formatOrderSpeechText(order, locale);
    Speech.stop();
    Speech.speak(text, { language: locale, rate: 0.92 });
  } catch {
    // Gracefully ignore when TTS is unavailable on simulator/web
  }
}
