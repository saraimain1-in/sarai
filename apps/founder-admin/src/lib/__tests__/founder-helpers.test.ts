import { describe, expect, it } from "vitest";
import {
  assertNoUnconsentedPhonesInPayload,
  buildVendorWhatsAppUrl,
  classifyHotelHealth,
  formatCtr,
  isAllowedLocalHost,
} from "../founder-helpers";

describe("founder-helpers", () => {
  it("builds valid pre-filled wa.me URLs from Indian phones", () => {
    expect(buildVendorWhatsAppUrl("9876543210", "Hi linen partner")).toBe(
      "https://wa.me/919876543210?text=Hi%20linen%20partner",
    );
    expect(buildVendorWhatsAppUrl("+91 98765-43210", "")).toBe(
      "https://wa.me/919876543210",
    );
    expect(() => buildVendorWhatsAppUrl("12345", "hi")).toThrow();
  });

  it("formats CTR safely including zero impressions", () => {
    expect(formatCtr(0, 0)).toBe("0.0%");
    expect(formatCtr(0, 2)).toBe("0.0%");
    expect(formatCtr(8, 1)).toBe("12.5%");
    expect(formatCtr(3, 1)).toBe("33.3%");
  });

  it("classifies hotel health status correctly", () => {
    expect(classifyHotelHealth({ is_at_risk_3d: true, never_checked_in: false })).toBe("AT_RISK_3D");
    expect(classifyHotelHealth({ is_at_risk_3d: true, never_checked_in: true })).toBe("AT_RISK_3D");
    expect(classifyHotelHealth({ is_at_risk_3d: false, never_checked_in: true })).toBe("NEW_NO_CHECKIN");
    expect(classifyHotelHealth({ is_at_risk_3d: false, never_checked_in: false })).toBe("HEALTHY");
  });

  it("allows only loopback Host headers on Founder Admin APIs", () => {
    expect(isAllowedLocalHost("127.0.0.1:3001")).toBe(true);
    expect(isAllowedLocalHost("localhost:3001")).toBe(true);
    expect(isAllowedLocalHost("127.0.0.1")).toBe(true);
    expect(isAllowedLocalHost("[::1]:3001")).toBe(true);
    expect(isAllowedLocalHost("evil.example.com")).toBe(false);
    expect(isAllowedLocalHost("founder.sarai.in")).toBe(false);
    expect(isAllowedLocalHost(null)).toBe(false);
  });

  it("detects un-consented phone leaks in serialized payloads", () => {
    expect(() =>
      assertNoUnconsentedPhonesInPayload(
        JSON.stringify({ opted_in_travelers: [{ raw_phone_e164: "+919866112233" }] }),
        ["+919866998877"],
      ),
    ).not.toThrow();

    expect(() =>
      assertNoUnconsentedPhonesInPayload(
        JSON.stringify({ leak: "9866998877" }),
        ["+919866998877"],
      ),
    ).toThrow(/DPDP PRIVACY VIOLATION/);
  });
});
