import { describe, expect, it } from "vitest";
import {
  buildHotelCheckinPosterHtml,
  buildHotelCheckinQrUrl,
  buildHotelCheckinShareUrl,
} from "../qr-pdf";

describe("step6c hotel self-check-in QR helpers", () => {
  it("builds permanent owned redirect URLs for counter QR stickers", () => {
    expect(buildHotelCheckinQrUrl("h-1234abcd", "saraidesk.in")).toBe(
      "https://qr.saraidesk.in/checkin/h-1234abcd",
    );
    expect(buildHotelCheckinQrUrl("h-1234abcd", "https://qr.example.com/")).toBe(
      "https://qr.example.com/checkin/h-1234abcd",
    );
  });

  it("uses guest web base URL when provided for local testing, else permanent domain", () => {
    expect(
      buildHotelCheckinShareUrl("h-1234abcd", "http://localhost:3000/", "saraidesk.in"),
    ).toBe("http://localhost:3000/checkin/h-1234abcd");
    expect(
      buildHotelCheckinShareUrl("h-1234abcd", "", "saraidesk.in"),
    ).toBe("https://qr.saraidesk.in/checkin/h-1234abcd");
  });

  it("generates sharp A4 poster HTML containing vector SVG and permanent URL (zero localhost)", async () => {
    const html = await buildHotelCheckinPosterHtml({
      hotelName: "Hotel Midway",
      city: "Dhanaulti",
      checkinShortCode: "h-deadbeef",
      receptionPhone: "+919876543210",
      qrDomain: "saraidesk.in",
    });
    expect(html).toContain("SCAN FOR SELF CHECK-IN");
    expect(html).toContain("<svg");
    expect(html).toContain("https://qr.saraidesk.in/checkin/h-deadbeef");
    expect(html).toContain("HOTEL MIDWAY");
    expect(html).not.toContain("localhost");
  });
});
