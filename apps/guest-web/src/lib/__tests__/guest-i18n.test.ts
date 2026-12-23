import { describe, expect, it } from "vitest";
import {
  GUEST_I18N,
  GUEST_LANG_STORAGE_KEY,
  parseGuestLang,
  readGuestLang,
  tGuest,
  writeGuestLang,
  type GuestI18nKey,
} from "../guest-i18n";

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
}

describe("guest-i18n dictionary & persistence", () => {
  it("has exact 1:1 key and placeholder parity between en and hi", () => {
    const enKeys = Object.keys(GUEST_I18N.en).sort();
    const hiKeys = Object.keys(GUEST_I18N.hi).sort();
    expect(hiKeys).toEqual(enKeys);

    for (const key of enKeys as GuestI18nKey[]) {
      expect(GUEST_I18N.en[key].trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
      expect(GUEST_I18N.hi[key].trim().length, `empty hi key: ${key}`).toBeGreaterThan(0);
      expect(
        extractPlaceholders(GUEST_I18N.hi[key]),
        `placeholder mismatch for ${key}`,
      ).toEqual(extractPlaceholders(GUEST_I18N.en[key]));
    }
  });

  it("reads/writes persisted language safely and falls back to en", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    expect(readGuestLang(storage)).toBe("en");
    writeGuestLang("hi", storage);
    expect(map.get(GUEST_LANG_STORAGE_KEY)).toBe("hi");
    expect(readGuestLang(storage)).toBe("hi");
    expect(parseGuestLang("invalid")).toBe("en");
    expect(tGuest("hi", "sc.waitingTitle", { room: "101" })).toBe("कमरा 101 चेक-इन भेजा गया");
  });
});
