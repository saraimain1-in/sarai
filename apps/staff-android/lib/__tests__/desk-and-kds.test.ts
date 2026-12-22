import { describe, expect, it } from "vitest";
import {
  buildCheckoutReturnCodeWhatsAppUrl,
  buildRoomLinkWhatsAppUrl,
  buildWelcomeWhatsAppUrl,
  formatBookingsSnapshotCard,
  formatLockoutRemaining,
  isOrderLateOver20m,
} from "../desk-helpers";

describe("Front Desk & Kitchen KDS helpers", () => {
  it("formats the 3-state BOOKINGS snapshot card accurately", () => {
    expect(formatBookingsSnapshotCard(1, "14:00", 2)).toEqual({
      value: "1 Today",
      sub: "at 2:00 PM",
      isActionableEmpty: false,
    });

    expect(formatBookingsSnapshotCard(0, null, 2)).toEqual({
      value: "2",
      sub: "tomorrow",
      isActionableEmpty: false,
    });

    expect(formatBookingsSnapshotCard(0, null, 0)).toEqual({
      value: "0",
      sub: "+ add booking",
      isActionableEmpty: true,
    });
  });

  it("builds valid wa.me welcome and checkout Return Code URLs", () => {
    const welcome = buildWelcomeWhatsAppUrl({
      phoneE164: "+919876543210",
      hotelName: "Hotel Midway",
      roomLabel: "104",
      guestName: "Vikram",
      wifiSsid: "Midway-5G",
      roomUrl: "https://qr.saraidesk.in/c/sc104",
      tariff: 2500,
      advancePaid: 1000,
    });
    expect(welcome).toContain("https://wa.me/919876543210?text=");
    expect(decodeURIComponent(welcome)).toContain("Room: 104");
    expect(decodeURIComponent(welcome)).toContain("Midway-5G");
    expect(decodeURIComponent(welcome)).toContain("https://qr.saraidesk.in/c/sc104");

    const roomLinkWa = buildRoomLinkWhatsAppUrl({
      phoneE164: "+919876543210",
      hotelName: "Hotel Midway",
      roomLabel: "104",
      guestName: "Vikram",
      roomUrl: "https://qr.saraidesk.in/c/sc104",
      wifiSsid: "Midway-5G",
    });
    expect(roomLinkWa).toContain("https://wa.me/919876543210?text=");
    expect(decodeURIComponent(roomLinkWa)).toContain("https://qr.saraidesk.in/c/sc104");

    const checkout = buildCheckoutReturnCodeWhatsAppUrl({
      phoneE164: "+919876543210",
      hotelName: "Hotel Midway",
      roomLabel: "104",
      guestName: "Vikram",
      returnCode: "SARAI-7K4QAB",
      balanceDue: 1500,
    });
    expect(checkout).toContain("https://wa.me/919876543210?text=");
    expect(decodeURIComponent(checkout)).toContain("SARAI-7K4QAB");
  });

  it("detects >20m late orders and formats PIN lockout countdown", () => {
    const now = Date.parse("2026-12-22T10:30:00.000Z");
    expect(isOrderLateOver20m("2026-12-22T10:09:00.000Z", now)).toBe(true);
    expect(isOrderLateOver20m("2026-12-22T10:15:00.000Z", now)).toBe(false);

    expect(formatLockoutRemaining("2026-12-22T10:31:05.000Z", now)).toBe("01:05");
    expect(formatLockoutRemaining("2026-12-22T10:29:00.000Z", now)).toBe("");
  });
});
