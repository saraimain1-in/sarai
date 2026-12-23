export interface SigPoint {
  x: number;
  y: number;
}

export type SigStroke = SigPoint[];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % MOD;
    b = (b + a) % MOD;
  }
  return (((b << 16) | a) >>> 0);
}

function writeU32BE(target: Uint8Array, offset: number, val: number): void {
  target[offset] = (val >>> 24) & 0xff;
  target[offset + 1] = (val >>> 16) & 0xff;
  target[offset + 2] = (val >>> 8) & 0xff;
  target[offset + 3] = val & 0xff;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  writeU32BE(out, 8 + data.length, crc32(crcInput));
  return out;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + blockCount * 5 + raw.length + 4);
  let pos = 0;
  // zlib header (deflate, 32K window)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  for (let i = 0; i < raw.length || i === 0; i += maxBlock) {
    const end = Math.min(raw.length, i + maxBlock);
    const len = end - i;
    const isFinal = end >= raw.length ? 1 : 0;
    const nlen = (~len) & 0xffff;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(i, end), pos);
    pos += len;
    if (end >= raw.length) break;
  }

  writeU32BE(out, pos, adler32(raw));
  return out;
}

function plotThickPixel(
  rgb: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
): void {
  const r2 = radius * radius;
  const minY = Math.max(0, cy - radius);
  const maxY = Math.min(height - 1, cy + radius);
  const minX = Math.max(0, cx - radius);
  const maxX = Math.min(width - 1, cx + radius);
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const idx = (y * width + x) * 3;
        // #0A0A0A ink
        rgb[idx] = 10;
        rgb[idx + 1] = 10;
        rgb[idx + 2] = 10;
      }
    }
  }
}

function drawLine(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const sx = ix0 < ix1 ? 1 : -1;
  const dy = -Math.abs(iy1 - iy0);
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx + dy;

  for (;;) {
    plotThickPixel(rgb, width, height, ix0, iy0, radius);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ix0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

/**
 * Pure TypeScript stroke-to-PNG encoder (zero dependencies).
 * Outputs a valid 24-bit RGB PNG on #FFFFFF canvas with #0A0A0A ink.
 */
export function encodeStrokesToPngBytes(
  strokes: SigStroke[],
  width = 360,
  height = 150,
  sourceWidth = width,
  sourceHeight = height,
): Uint8Array {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scaleX = sourceWidth > 0 ? w / sourceWidth : 1;
  const scaleY = sourceHeight > 0 ? h / sourceHeight : 1;

  const rgb = new Uint8Array(w * h * 3);
  rgb.fill(255); // #FFFFFF background

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      const p = stroke[0]!;
      plotThickPixel(rgb, w, h, Math.round(p.x * scaleX), Math.round(p.y * scaleY), 1);
      continue;
    }
    for (let i = 1; i < stroke.length; i += 1) {
      const a = stroke[i - 1]!;
      const b = stroke[i]!;
      drawLine(
        rgb,
        w,
        h,
        a.x * scaleX,
        a.y * scaleY,
        b.x * scaleX,
        b.y * scaleY,
        1,
      );
    }
  }

  // Filter byte 0 per scanline
  const scanlines = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const dest = y * (w * 3 + 1);
    scanlines[dest] = 0;
    const src = y * w * 3;
    scanlines.set(rgb.subarray(src, src + w * 3), dest + 1);
  }

  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, w);
  writeU32BE(ihdr, 4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrChunk = makeChunk("IHDR", ihdr);
  const idatChunk = makeChunk("IDAT", zlibStore(scanlines));
  const iendChunk = makeChunk("IEND", new Uint8Array(0));

  const total = sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length;
  const png = new Uint8Array(total);
  let pos = 0;
  png.set(sig, pos);
  pos += sig.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);
  return png;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function uint8ToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(n >>> 18) & 63];
    out += B64_CHARS[(n >>> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(n >>> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_CHARS[n & 63] : "=";
  }
  return out;
}

export function pngBytesToDataUri(bytes: Uint8Array): string {
  return `data:image/png;base64,${uint8ToBase64(bytes)}`;
}

export function strokesToSvgPath(stroke: SigStroke): string {
  if (stroke.length === 0) return "";
  const first = stroke[0]!;
  if (stroke.length === 1) {
    return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${(first.x + 0.5).toFixed(1)} ${(first.y + 0.5).toFixed(1)}`;
  }
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < stroke.length; i += 1) {
    const pt = stroke[i]!;
    d += ` L ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }
  return d;
}
