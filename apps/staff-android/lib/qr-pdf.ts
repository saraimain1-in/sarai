import QRCode from "qrcode";

export interface QrStickerRoom {
  id: string;
  label: string;
  shortCode: string;
}

export function getConfiguredQrDomain(): string {
  const raw = process.env.EXPO_PUBLIC_QR_DOMAIN?.trim();
  if (!raw) return "saraidesk.in";
  return raw.replace(/^https?:\/\//i, "").replace(/^qr\./i, "").replace(/\/.*$/, "");
}

/**
 * Always builds a permanent owned redirect URL (https://qr.<domain>/c/<short_code>).
 * Never encodes localhost, raw framework routes, or third-party vendor URLs.
 */
export function buildRoomQrUrl(shortCode: string, domain = getConfiguredQrDomain()): string {
  const cleanDomain = domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^qr\./i, "")
    .replace(/\/.*$/, "");
  const cleanCode = encodeURIComponent(shortCode.trim());
  return `https://qr.${cleanDomain || "saraidesk.in"}/c/${cleanCode}`;
}

/**
 * Always builds the permanent Reception Counter Hotel Self-Check-in QR URL
 * (https://qr.<domain>/checkin/<checkin_short_code>). Never encodes localhost.
 */
export function buildHotelCheckinQrUrl(
  checkinShortCode: string,
  domain = getConfiguredQrDomain(),
): string {
  const cleanDomain = domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^qr\./i, "")
    .replace(/\/.*$/, "");
  const cleanCode = encodeURIComponent(checkinShortCode.trim());
  return `https://qr.${cleanDomain || "saraidesk.in"}/checkin/${cleanCode}`;
}

/**
 * Builds the guest-shareable Hotel Self-Check-in URL (uses EXPO_PUBLIC_GUEST_WEB_URL
 * for local Chrome testing when set, otherwise falls back to permanent qr.<domain>).
 */
export function buildHotelCheckinShareUrl(
  checkinShortCode: string,
  guestWebBaseUrl = process.env.EXPO_PUBLIC_GUEST_WEB_URL,
  domain = getConfiguredQrDomain(),
): string {
  const cleanCode = encodeURIComponent(checkinShortCode.trim());
  const base = guestWebBaseUrl?.trim().replace(/\/+$/, "");
  if (base) {
    return `${base}/checkin/${cleanCode}`;
  }
  return buildHotelCheckinQrUrl(checkinShortCode, domain);
}

/**
 * Builds the guest-shareable room URL. Uses EXPO_PUBLIC_GUEST_WEB_URL when set
 * (e.g. local Chrome testing on http://localhost:3000), otherwise falls back to
 * the permanent owned shortlink domain (https://qr.<domain>/c/<short_code>).
 */
export function buildRoomShareUrl(
  shortCode: string,
  guestWebBaseUrl = process.env.EXPO_PUBLIC_GUEST_WEB_URL,
  domain = getConfiguredQrDomain(),
): string {
  const cleanCode = encodeURIComponent(shortCode.trim());
  const base = guestWebBaseUrl?.trim().replace(/\/+$/, "");
  if (base) {
    return `${base}/c/${cleanCode}`;
  }
  return buildRoomQrUrl(shortCode, domain);
}

/**
 * Builds the opaque stay-bound session QR URL (https://qr.<domain>/s/<token>)
 * that automatically expires on checkout or room shift.
 */
export function buildStaySessionQrUrl(
  sessionToken: string,
  domain = getConfiguredQrDomain(),
): string {
  const cleanDomain = domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^qr\./i, "")
    .replace(/\/.*$/, "");
  const cleanToken = encodeURIComponent(sessionToken.trim());
  return `https://qr.${cleanDomain || "saraidesk.in"}/s/${cleanToken}`;
}

/**
 * Builds the guest-shareable stay-bound session URL. Uses EXPO_PUBLIC_GUEST_WEB_URL
 * when set (local testing), else falls back to https://qr.<domain>/s/<token>.
 */
export function buildStaySessionShareUrl(
  sessionToken: string,
  guestWebBaseUrl = process.env.EXPO_PUBLIC_GUEST_WEB_URL,
  domain = getConfiguredQrDomain(),
): string {
  const cleanToken = encodeURIComponent(sessionToken.trim());
  const base = guestWebBaseUrl?.trim().replace(/\/+$/, "");
  if (base) {
    return `${base}/s/${cleanToken}`;
  }
  return buildStaySessionQrUrl(sessionToken, domain);
}

/**
 * Generates a single crisp SVG path string for react-native-svg (identical on
 * Android and Chrome Web, avoiding SvgXml web incompatibilities).
 */
export function buildQrSvgPathData(url: string): { size: number; path: string } {
  const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
  const modules = qr.modules;
  const count = modules.size;
  const margin = 1;
  const parts: string[] = [];

  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) {
        const x = col + margin;
        const y = row + margin;
        parts.push(`M${x},${y}h1v1h-1z`);
      }
    }
  }

  return {
    size: count + margin * 2,
    path: parts.join(""),
  };
}

export async function generateQrSvgString(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 1,
    color: {
      dark: "#0A0A0A",
      light: "#FFFFFF",
    },
  });
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Builds a sharp, print-ready A4 HTML wall QR sticker sheet (4 stickers per A4 page,
 * dashed cut guides, embedded vector SVGs, zero serif fonts).
 */
export async function buildWallQrSheetHtml(input: {
  hotelName: string;
  wifiSsid?: string | null;
  rooms: QrStickerRoom[];
  qrDomain?: string;
}): Promise<string> {
  const domain = input.qrDomain ?? getConfiguredQrDomain();
  const pages: QrStickerRoom[][] = [];
  for (let i = 0; i < input.rooms.length; i += 4) {
    pages.push(input.rooms.slice(i, i + 4));
  }

  const pageHtmlParts: string[] = [];
  for (const pageRooms of pages) {
    const cards: string[] = [];
    for (const room of pageRooms) {
      const url = buildRoomQrUrl(room.shortCode, domain);
      const svg = await generateQrSvgString(url);
      cards.push(`
        <div class="sticker">
          <div class="sticker-top">
            <div class="hotel">${escapeHtml(input.hotelName.toUpperCase())}</div>
            <div class="room">ROOM ${escapeHtml(room.label.toUpperCase())}</div>
          </div>
          <div class="qr-wrap">${svg}</div>
          <div class="instructions">
            <div class="headline">Scan for Wi-Fi, Food &amp; Room Service</div>
            <div class="sub">${
              input.wifiSsid
                ? `Wi-Fi: ${escapeHtml(input.wifiSsid)} · Instant unlock after scan`
                : "Instant in-room ordering &amp; front-desk requests"
            }</div>
            <div class="url">${escapeHtml(url)}</div>
          </div>
          <div class="brand">POWERED BY SARAI DESK · NO APP REQUIRED</div>
        </div>
      `);
    }
    pageHtmlParts.push(`<section class="a4-page">${cards.join("\n")}</section>`);
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(input.hotelName)} — Wall QR Stickers</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; border-radius: 0; }
    body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #0D0D0D;
      font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
    }
    .a4-page {
      width: 190mm;
      height: 277mm;
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      gap: 6mm;
      page-break-after: always;
    }
    .a4-page:last-child { page-break-after: auto; }
    .sticker {
      border: 1px dashed #71717A;
      padding: 8mm 7mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: center;
      text-align: center;
      background: #FFFFFF;
    }
    .sticker-top { width: 100%; border-bottom: 2px solid #0A0A0A; padding-bottom: 4mm; }
    .hotel {
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 0.16em;
      color: #52525B;
      margin-bottom: 2mm;
    }
    .room {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 24pt;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: #0A0A0A;
    }
    .qr-wrap {
      width: 56mm;
      height: 56mm;
      padding: 2mm;
      border: 1px solid #0A0A0A;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 4mm 0;
    }
    .qr-wrap svg { width: 100%; height: 100%; display: block; }
    .headline { font-size: 11pt; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 1.5mm; }
    .sub { font-size: 8.5pt; color: #52525B; margin-bottom: 2mm; }
    .url {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 7pt;
      color: #71717A;
      word-break: break-all;
    }
    .brand {
      width: 100%;
      border-top: 1px solid #EBEBEB;
      padding-top: 2.5mm;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 7pt;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: #0A0A0A;
    }
  </style>
</head>
<body>
  ${pageHtmlParts.join("\n")}
</body>
</html>`;
}

/**
 * Generates a sharp single-page A4 Reception Counter Poster PDF HTML
 * for Hotel Self-Check-in QR (/checkin/<checkin_short_code>).
 */
export async function buildHotelCheckinPosterHtml(input: {
  hotelName: string;
  city?: string | null;
  checkinShortCode: string;
  receptionPhone?: string | null;
  qrDomain?: string;
}): Promise<string> {
  const domain = input.qrDomain ?? getConfiguredQrDomain();
  const url = buildHotelCheckinQrUrl(input.checkinShortCode, domain);
  const svg = await generateQrSvgString(url);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(input.hotelName)} — Reception Self Check-in QR</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; border-radius: 0; }
    body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #0A0A0A;
      font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
    }
    .poster {
      width: 186mm;
      min-height: 270mm;
      border: 3px solid #0A0A0A;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .header {
      background: #0A0A0A;
      color: #FFFFFF;
      padding: 16mm 14mm 12mm;
      text-align: center;
    }
    .eyebrow {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 0.2em;
      color: #A1A1AA;
      margin-bottom: 4mm;
    }
    .hotel {
      font-size: 28pt;
      font-weight: 800;
      letter-spacing: -0.03em;
      margin: 0;
    }
    .city {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 10pt;
      letter-spacing: 0.14em;
      color: #D4D4D8;
      margin-top: 3mm;
    }
    .body {
      padding: 14mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
    }
    .headline {
      font-size: 22pt;
      font-weight: 800;
      letter-spacing: -0.02em;
      margin: 0 0 8mm;
    }
    .qr-box {
      width: 104mm;
      height: 104mm;
      padding: 5mm;
      border: 2px solid #0A0A0A;
      margin-bottom: 8mm;
    }
    .qr-box svg { width: 100%; height: 100%; display: block; }
    .steps {
      width: 100%;
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 4mm;
      margin-bottom: 6mm;
    }
    .step {
      border: 1px solid #D4D4D8;
      padding: 4mm;
      text-align: left;
    }
    .step-num {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 8.5pt;
      font-weight: 700;
      color: #059669;
      margin-bottom: 1.5mm;
    }
    .step-txt { font-size: 9.5pt; font-weight: 600; color: #0D0D0D; }
    .url {
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 8.5pt;
      color: #52525B;
      word-break: break-all;
    }
    .footer {
      border-top: 2px solid #0A0A0A;
      padding: 6mm 14mm;
      display: flex;
      justify-content: space-between;
      font-family: "JetBrains Mono", ui-monospace, monospace;
      font-size: 8pt;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
  </style>
</head>
<body>
  <div class="poster">
    <div class="header">
      <div class="eyebrow">RECEPTION COUNTER · SELF CHECK-IN</div>
      <h1 class="hotel">${escapeHtml(input.hotelName.toUpperCase())}</h1>
      ${input.city ? `<div class="city">${escapeHtml(input.city.toUpperCase())}</div>` : ""}
    </div>
    <div class="body">
      <h2 class="headline">SCAN FOR SELF CHECK-IN</h2>
      <div class="qr-box">${svg}</div>
      <div class="steps">
        <div class="step">
          <div class="step-num">01 · SCAN</div>
          <div class="step-txt">Open camera &amp; choose your room</div>
        </div>
        <div class="step">
          <div class="step-num">02 · REGISTER</div>
          <div class="step-txt">Upload ID photo &amp; sign digitally</div>
        </div>
        <div class="step">
          <div class="step-num">03 · APPROVE</div>
          <div class="step-txt">Reception approves &amp; unlocks room menu</div>
        </div>
      </div>
      <div class="url">${escapeHtml(url)}</div>
    </div>
    <div class="footer">
      <span>NO APP INSTALL REQUIRED</span>
      <span>${input.receptionPhone ? `RECEPTION: ${escapeHtml(input.receptionPhone)}` : "SARAI DESK"}</span>
    </div>
  </div>
</body>
</html>`;
}
