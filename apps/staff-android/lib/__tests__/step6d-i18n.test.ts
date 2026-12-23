import { describe, expect, it } from "vitest";
import {
  STAFF_I18N,
  parseStoredLang,
  translateStaffKey,
  type StaffI18nKey,
} from "../i18n-dict";

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();
}

describe("step6d staff-android i18n dictionary & helpers", () => {
  it("has exact 1:1 key parity between en and hi with zero empty strings", () => {
    const enKeys = Object.keys(STAFF_I18N.en).sort();
    const hiKeys = Object.keys(STAFF_I18N.hi).sort();
    expect(hiKeys).toEqual(enKeys);

    for (const key of enKeys as StaffI18nKey[]) {
      expect(STAFF_I18N.en[key].trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
      expect(STAFF_I18N.hi[key].trim().length, `empty hi key: ${key}`).toBeGreaterThan(0);
      expect(
        extractPlaceholders(STAFF_I18N.hi[key]),
        `placeholder mismatch for ${key}`,
      ).toEqual(extractPlaceholders(STAFF_I18N.en[key]));
    }
  });

  it("interpolates variables and defaults invalid stored langs to en", () => {
    expect(translateStaffKey("en", "owner.ordersSplit", { kit: 2, rm: 1 })).toBe("2 kit · 1 rm");
    expect(translateStaffKey("hi", "owner.ordersSplit", { kit: 2, rm: 1 })).toBe("2 किचन · 1 रूम");
    expect(parseStoredLang("hi")).toBe("hi");
    expect(parseStoredLang("en")).toBe("en");
    expect(parseStoredLang("fr")).toBe("en");
    expect(parseStoredLang(null)).toBe("en");
  });
});
