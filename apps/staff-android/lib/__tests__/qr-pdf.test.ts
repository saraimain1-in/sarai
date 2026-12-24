import { describe, expect, it } from "vitest";
import {
  buildQrSvgPathData,
  buildRoomQrUrl,
  buildRoomShareUrl,
  buildStaySessionQrUrl,
  buildStaySessionShareUrl,
  buildWallQrSheetHtml,
} from "../qr-pdf";

describe("A4 Wall QR SVG & PDF HTML generator", () => {
  it("always encodes permanent owned https://qr.<domain>/c/<short_code> URLs", () => {
    expect(buildRoomQrUrl("a1b2c3d4e5", "saraidesk.in")).toBe(
      "https://qr.saraidesk.in/c/a1b2c3d4e5",
    );
    expect(buildRoomQrUrl("rm101", "https://qr.midway.in/")).toBe(
      "https://qr.midway.in/c/rm101",
    );
    const url = buildRoomQrUrl("abc123", "saraidesk.in");
    expect(url).not.toContain("localhost");
    expect(url).not.toContain("127.0.0.1");

    expect(buildRoomShareUrl("abc123", "http://localhost:3000/", "saraidesk.in")).toBe(
      "http://localhost:3000/c/abc123",
    );
    expect(buildRoomShareUrl("abc123", "", "saraidesk.in")).toBe(
      "https://qr.saraidesk.in/c/abc123",
    );

    expect(buildStaySessionQrUrl("st_123e4567", "saraidesk.in")).toBe(
      "https://qr.saraidesk.in/s/st_123e4567",
    );
    expect(
      buildStaySessionShareUrl("st_123e4567", "http://localhost:3000/", "saraidesk.in"),
    ).toBe("http://localhost:3000/s/st_123e4567");
    expect(buildStaySessionShareUrl("st_123e4567", "", "saraidesk.in")).toBe(
      "https://qr.saraidesk.in/s/st_123e4567",
    );

    const qrData = buildQrSvgPathData("https://qr.saraidesk.in/c/abc123");
    expect(qrData.size).toBeGreaterThan(20);
    expect(qrData.path.startsWith("M")).toBe(true);
  });

  it("embeds vector SVGs, custom room labels, paginates 4 stickers per A4 sheet, and uses zero serif fonts", async () => {
    const rooms = Array.from({ length: 6 }, (_, i) => ({
      id: `r-${i}`,
      label: `10${i + 1}`,
      shortCode: `sc00${i}`,
    }));

    const html = await buildWallQrSheetHtml({
      hotelName: "Hotel Midway Dhanaulti",
      wifiSsid: "Midway-5G",
      rooms,
      qrDomain: "saraidesk.in",
    });

    // 6 rooms -> 2 A4 pages (4 + 2)
    expect((html.match(/<section class="a4-page">/g) ?? []).length).toBe(2);
    expect((html.match(/<svg/g) ?? []).length).toBe(6);
    expect(html).toContain("ROOM 101");
    expect(html).toContain("ROOM 106");
    expect(html).toContain("https://qr.saraidesk.in/c/sc000");
    expect(html).toContain("Midway-5G");

    // Zero serif font declarations
    const lower = html.toLowerCase();
    for (const banned of ["playfair", "georgia", "times", "merriweather"]) {
      expect(lower).not.toContain(banned);
    }
    // Only sans-serif / monospace allowed (no standalone 'font-family: serif')
    expect(lower).not.toMatch(/font-family:[^;]*\b(?<!sans-)serif\b/);
  });
});
