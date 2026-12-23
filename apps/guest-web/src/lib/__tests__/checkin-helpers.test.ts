import { describe, expect, it } from "vitest";
import {
  isIdBackRequired,
  validateSelfCheckinDraft,
  type SelfCheckinDraft,
} from "../checkin-helpers";

function makeValidDraft(overrides: Partial<SelfCheckinDraft> = {}): SelfCheckinDraft {
  return {
    roomId: "00000000-0000-4000-8000-000000000001",
    checkinMode: "walk_in",
    guestName: "Rahul Verma",
    fatherName: "Suresh Verma",
    nationality: "Indian",
    guestAddress: "14 Rajpur Road, Dehradun",
    guestPhone: "9876543210",
    menCount: 1,
    womenCount: 1,
    boysCount: 0,
    girlsCount: 0,
    checkinDatetimeLocal: "2026-12-23T14:00",
    checkoutDatetimeLocal: "2026-12-24T11:00",
    comingFrom: "Dehradun",
    goingTo: "Kanatal",
    idType: "aadhaar",
    idFrontPath: "pending/h-deadbeef/sub/id-front.jpg",
    idBackPath: "pending/h-deadbeef/sub/id-back.jpg",
    vehicleNumber: "UK07AB1234",
    noVehicle: false,
    hasSignatureStroke: true,
    ...overrides,
  };
}

describe("checkin-helpers validation", () => {
  it("requires ID back photo for aadhaar/dl/voter_id/govt_id but NOT passport", () => {
    expect(isIdBackRequired("aadhaar")).toBe(true);
    expect(isIdBackRequired("driving_licence")).toBe(true);
    expect(isIdBackRequired("voter_id")).toBe(true);
    expect(isIdBackRequired("govt_id")).toBe(true);
    expect(isIdBackRequired("passport")).toBe(false);

    expect(
      validateSelfCheckinDraft(makeValidDraft({ idType: "aadhaar", idBackPath: null })).ok,
    ).toBe(false);
    expect(
      validateSelfCheckinDraft(makeValidDraft({ idType: "passport", idBackPath: null })).ok,
    ).toBe(true);
  });

  it("enforces vehicle number unless noVehicle checkbox is checked", () => {
    expect(
      validateSelfCheckinDraft(makeValidDraft({ noVehicle: false, vehicleNumber: "" })).ok,
    ).toBe(false);
    expect(
      validateSelfCheckinDraft(makeValidDraft({ noVehicle: true, vehicleNumber: "" })).ok,
    ).toBe(true);
  });

  it("rejects checkout datetime before checkin datetime and invalid Indian phones", () => {
    expect(
      validateSelfCheckinDraft(
        makeValidDraft({
          checkinDatetimeLocal: "2026-12-24T12:00",
          checkoutDatetimeLocal: "2026-12-24T10:00",
        }),
      ).ok,
    ).toBe(false);

    expect(
      validateSelfCheckinDraft(makeValidDraft({ guestPhone: "12345" })).ok,
    ).toBe(false);

    const ok = validateSelfCheckinDraft(makeValidDraft());
    expect(ok.ok).toBe(true);
    expect(ok.normalizedPhoneE164).toBe("+919876543210");
  });

  it("requires signature stroke and returns fieldErrors + firstErrorField in top-to-bottom order", () => {
    const noSig = validateSelfCheckinDraft(makeValidDraft({ hasSignatureStroke: false }));
    expect(noSig.ok).toBe(false);
    expect(noSig.firstErrorField).toBe("signature");
    expect(noSig.fieldErrors.signature).toBeTruthy();

    const multi = validateSelfCheckinDraft(
      makeValidDraft({
        guestName: "",
        guestPhone: "12345",
        idBackPath: null,
        hasSignatureStroke: false,
      }),
    );
    expect(multi.ok).toBe(false);
    expect(multi.firstErrorField).toBe("guestName");
    expect(multi.fieldErrors.guestName).toBeTruthy();
    expect(multi.fieldErrors.guestPhone).toBeTruthy();
    expect(multi.fieldErrors.idBackPath).toBeTruthy();
    expect(multi.fieldErrors.signature).toBeTruthy();
  });

  it("validates guest demographics breakdown requires at least 1 guest (max 20)", () => {
    const zero = validateSelfCheckinDraft(
      makeValidDraft({ menCount: 0, womenCount: 0, boysCount: 0, girlsCount: 0 }),
    );
    expect(zero.ok).toBe(false);
    expect(zero.firstErrorField).toBe("guestDemographics");
    expect(zero.fieldErrors.guestDemographics).toBeTruthy();

    const ok = validateSelfCheckinDraft(
      makeValidDraft({ menCount: 1, womenCount: 2, boysCount: 0, girlsCount: 1 }),
    );
    expect(ok.ok).toBe(true);
  });
});
