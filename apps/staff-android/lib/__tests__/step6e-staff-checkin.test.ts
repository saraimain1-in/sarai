import { describe, expect, it } from "vitest";
import { formatFinancialDiffChips } from "../forensic-calendar";
import { encodeStrokesToPngBytes, pngBytesToDataUri } from "../signature-png";
import {
  validateAmendStayDraft,
  validateStaffCheckinDraft,
  type StaffCheckinDraft,
} from "../staff-checkin-validation";

function makeValidDraft(overrides: Partial<StaffCheckinDraft> = {}): StaffCheckinDraft {
  return {
    guestName: "Rahul Verma",
    fatherName: "Suresh Verma",
    guestPhone: "9876543210",
    nationality: "Indian",
    menCount: 1,
    womenCount: 1,
    boysCount: 0,
    girlsCount: 0,
    guestAddress: "14 Rajpur Road, Dehradun",
    checkinDatetimeLocal: "2026-12-23T14:00",
    checkoutDatetimeLocal: "2026-12-24T11:00",
    comingFrom: "Dehradun",
    goingTo: "Kanatal",
    vehicleNumber: "UK07AB1234",
    noVehicle: false,
    idType: "aadhaar",
    idFrontPath: "hotel-id/sub/id-front.jpg",
    idBackPath: "hotel-id/sub/id-back.jpg",
    hasSignature: true,
    tariff: "2500",
    advancePaid: "500",
    ...overrides,
  };
}

describe("Step 6E staff check-in validation, signature PNG & checkout diff chips", () => {
  it("reports all invalid fields in top-to-bottom order and picks exact firstErrorField", () => {
    const res = validateStaffCheckinDraft(
      makeValidDraft({
        guestName: "",
        guestPhone: "123",
        idBackPath: null,
        hasSignature: false,
      }),
    );
    expect(res.ok).toBe(false);
    expect(res.firstErrorField).toBe("guestName");
    expect(res.fieldErrors.guestName).toBeTruthy();
    expect(res.fieldErrors.guestPhone).toBeTruthy();
    expect(res.fieldErrors.idBackPath).toBeTruthy();
    expect(res.fieldErrors.signature).toBeTruthy();
    expect(res.fieldErrors.fatherName).toBeUndefined();
  });

  it("enforces id back for aadhaar, exempts passport, and supports noVehicle", () => {
    expect(
      validateStaffCheckinDraft(makeValidDraft({ idType: "aadhaar", idBackPath: null })).ok,
    ).toBe(false);
    expect(
      validateStaffCheckinDraft(makeValidDraft({ idType: "passport", idBackPath: null })).ok,
    ).toBe(true);
    expect(
      validateStaffCheckinDraft(makeValidDraft({ noVehicle: false, vehicleNumber: "" }))
        .firstErrorField,
    ).toBe("vehicleNumber");
    expect(
      validateStaffCheckinDraft(makeValidDraft({ noVehicle: true, vehicleNumber: "" })).ok,
    ).toBe(true);
  });

  it("rejects checkout before checkin and negative tariff/advance", () => {
    const badDates = validateStaffCheckinDraft(
      makeValidDraft({
        checkinDatetimeLocal: "2026-12-25T14:00",
        checkoutDatetimeLocal: "2026-12-24T11:00",
      }),
    );
    expect(badDates.ok).toBe(false);
    expect(badDates.firstErrorField).toBe("checkoutDatetimeLocal");

    const badTariff = validateStaffCheckinDraft(makeValidDraft({ tariff: "-100" }));
    expect(badTariff.ok).toBe(false);
    expect(badTariff.firstErrorField).toBe("tariff");
  });

  it("validates amend stay checkout date and reason", () => {
    const res = validateAmendStayDraft({
      checkinDate: "2026-12-23",
      amendCheckoutDate: "2026-12-22",
      amendTariff: "2000",
      amendAdvance: "0",
      amendReason: "ok",
    });
    expect(res.ok).toBe(false);
    expect(res.firstErrorField).toBe("amendCheckoutDate");
    expect(res.fieldErrors.amendReason).toBeTruthy();

    const ok = validateAmendStayDraft({
      checkinDate: "2026-12-23",
      amendCheckoutDate: "2026-12-25",
      amendTariff: "2000",
      amendAdvance: "500",
      amendReason: "Extended stay",
    });
    expect(ok.ok).toBe(true);
  });

  it("encodes strokes into a valid PNG byte stream with PNG signature header", () => {
    const bytes = encodeStrokesToPngBytes(
      [[{ x: 10, y: 20 }, { x: 120, y: 80 }]],
      200,
      100,
    );
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50); // P
    expect(bytes[2]).toBe(0x4e); // N
    expect(bytes[3]).toBe(0x47); // G
    expect(bytes[4]).toBe(0x0d);
    expect(bytes[5]).toBe(0x0a);
    expect(bytes[6]).toBe(0x1a);
    expect(bytes[7]).toBe(0x0a);
    const dataUri = pngBytesToDataUri(bytes);
    expect(dataUri.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("formats checkout date diff chips on forensic logs", () => {
    const chips = formatFinancialDiffChips({
      old_planned_checkout_date: "2026-12-24",
      new_planned_checkout_date: "2026-12-26",
      reason: "Extended",
    });
    expect(chips).toContain("Checkout: 2026-12-24 → 2026-12-26");
    expect(chips).toContain("Reason: Extended");
  });

  it("validates guest demographics (men/women/boys/girls) total between 1 and 20", () => {
    const zero = validateStaffCheckinDraft(
      makeValidDraft({ menCount: 0, womenCount: 0, boysCount: 0, girlsCount: 0 }),
    );
    expect(zero.ok).toBe(false);
    expect(zero.firstErrorField).toBe("guestDemographics");
    expect(zero.fieldErrors.guestDemographics).toBeTruthy();
    expect(zero.totalGuests).toBe(0);

    const family = validateStaffCheckinDraft(
      makeValidDraft({ menCount: 2, womenCount: 1, boysCount: 1, girlsCount: 1 }),
    );
    expect(family.ok).toBe(true);
    expect(family.totalGuests).toBe(5);
  });
});
