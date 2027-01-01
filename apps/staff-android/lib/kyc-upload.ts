export const MAX_KYC_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export const KYC_FILE_ACCEPT =
  "image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.bmp,.gif,.tif,.tiff";

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
  "application/pdf": "pdf",
};

const EXT_TO_MIME: Record<string, { mime: string; ext: string }> = {
  jpg: { mime: "image/jpeg", ext: "jpg" },
  jpeg: { mime: "image/jpeg", ext: "jpg" },
  png: { mime: "image/png", ext: "png" },
  webp: { mime: "image/webp", ext: "webp" },
  heic: { mime: "image/heic", ext: "heic" },
  heif: { mime: "image/heif", ext: "heif" },
  avif: { mime: "image/avif", ext: "avif" },
  gif: { mime: "image/gif", ext: "gif" },
  bmp: { mime: "image/bmp", ext: "bmp" },
  tif: { mime: "image/tiff", ext: "tiff" },
  tiff: { mime: "image/tiff", ext: "tiff" },
  pdf: { mime: "application/pdf", ext: "pdf" },
};

const CANVAS_COMPRESSIBLE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/bmp",
  "image/avif",
  "image/gif",
]);

function extractExtension(fileNameOrUri?: string | null): string | null {
  if (!fileNameOrUri) return null;
  const clean = fileNameOrUri.split(/[?#]/)[0] ?? "";
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx === -1 || dotIdx === clean.length - 1) return null;
  return clean.slice(dotIdx + 1).trim().toLowerCase();
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = "";
  for (let i = start; i < start + len && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

export function detectKycMetaFromMagicBytes(
  bytes?: Uint8Array | null,
): { mime: string; ext: string } | null {
  if (!bytes || bytes.length < 4) return null;

  // PDF: %PDF-
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { mime: "application/pdf", ext: "pdf" };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    readAscii(bytes, 0, 4) === "RIFF" &&
    readAscii(bytes, 8, 4) === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  // GIF: GIF87a / GIF89a
  if (bytes.length >= 6) {
    const header6 = readAscii(bytes, 0, 6);
    if (header6 === "GIF87a" || header6 === "GIF89a") {
      return { mime: "image/gif", ext: "gif" };
    }
  }

  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mime: "image/bmp", ext: "bmp" };
  }

  // TIFF: II*\0 or MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return { mime: "image/tiff", ext: "tiff" };
  }

  // ISO BMFF (AVIF / HEIC / HEIF): ftyp at bytes 4..7, brand at bytes 8..11
  if (bytes.length >= 12 && readAscii(bytes, 4, 4) === "ftyp") {
    const brand = readAscii(bytes, 8, 4).toLowerCase();
    if (brand === "avif" || brand === "avis") {
      return { mime: "image/avif", ext: "avif" };
    }
    if (
      brand === "heic" ||
      brand === "heix" ||
      brand === "hevc" ||
      brand === "hevx" ||
      brand === "mif1" ||
      brand === "msf1" ||
      brand === "heif"
    ) {
      return { mime: "image/heic", ext: "heic" };
    }
  }

  return null;
}

export function resolveKycFileMeta(
  rawMime?: string | null,
  fileNameOrUri?: string | null,
  magicBytes?: Uint8Array | null,
): { mime: string; ext: string } {
  const normalizedMime = (rawMime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    normalizedMime &&
    normalizedMime !== "application/octet-stream" &&
    normalizedMime !== "text/plain"
  ) {
    const extFromMime = MIME_TO_EXT[normalizedMime];
    if (extFromMime) {
      return {
        mime: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
        ext: extFromMime,
      };
    }
  }

  const extFromName = extractExtension(fileNameOrUri);
  if (extFromName && EXT_TO_MIME[extFromName]) {
    return EXT_TO_MIME[extFromName]!;
  }

  const fromMagic = detectKycMetaFromMagicBytes(magicBytes);
  if (fromMagic) {
    return fromMagic;
  }

  if (normalizedMime.startsWith("image/") && normalizedMime !== "image/svg+xml") {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  throw new Error(
    "Unsupported file type. Upload an image (JPG, PNG, WebP, HEIC, etc.) or PDF.",
  );
}

export function isPdfKycAsset(pathOrUriOrMime?: string | null): boolean {
  if (!pathOrUriOrMime) return false;
  const trimmed = pathOrUriOrMime.trim().toLowerCase();
  if (trimmed === "application/pdf" || trimmed.startsWith("data:application/pdf")) {
    return true;
  }
  return extractExtension(trimmed) === "pdf";
}

export function formatKycBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

async function compressWebImageToJpeg(
  blob: Blob,
  maxDim = 1800,
  quality = 0.82,
): Promise<Blob | null> {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode_failed"));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) return null;

    // Skip re-encoding if already small and within max dimensions
    if (Math.max(natW, natH) <= maxDim && blob.size <= 1.2 * 1024 * 1024) {
      return null;
    }

    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!compressed || compressed.size <= 0) return null;
    // Keep original if compression somehow made it larger
    if (compressed.size >= blob.size && Math.max(natW, natH) <= maxDim) {
      return null;
    }
    return compressed;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface PreparedKycUpload {
  body: ArrayBuffer;
  byteLength: number;
  mime: string;
  ext: string;
  previewUri: string;
  isPdf: boolean;
}

export async function prepareKycUploadPayload(input: {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  blob?: Blob;
  bytes?: Uint8Array | ArrayBuffer;
}): Promise<PreparedKycUpload> {
  let uint8Bytes: Uint8Array = new Uint8Array(0);
  let nativeMime: string | undefined;
  let nativeName: string | undefined;
  let sourceMime: string | undefined;
  let previewUri = input.uri;
  let forcedMeta: { mime: string; ext: string } | null = null;

  if (input.bytes) {
    uint8Bytes =
      input.bytes instanceof Uint8Array
        ? input.bytes
        : new Uint8Array(input.bytes);
  } else if (input.blob) {
    if (input.blob.size <= 0) {
      throw new Error("Selected file is empty. Please choose another file.");
    }
    sourceMime = input.blob.type || undefined;
    let finalBlob = input.blob;
    const preMeta = resolveKycFileMeta(
      input.mimeType || sourceMime,
      input.fileName || input.uri,
      null,
    );
    if (CANVAS_COMPRESSIBLE_MIMES.has(preMeta.mime)) {
      const compressed = await compressWebImageToJpeg(input.blob, 1800, 0.82);
      if (compressed) {
        finalBlob = compressed;
        forcedMeta = { mime: "image/jpeg", ext: "jpg" };
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          previewUri = URL.createObjectURL(compressed);
        }
      }
    }
    if (finalBlob.size > MAX_KYC_FILE_BYTES) {
      throw new Error(
        `File is too large (${formatKycBytes(finalBlob.size)}). Maximum allowed size is 25 MB.`,
      );
    }
    uint8Bytes = new Uint8Array(await finalBlob.arrayBuffer());
  } else if (typeof document === "undefined") {
    let loadedNative = false;
    try {
      const { File: ExpoFsFile } = await import("expo-file-system");
      const f = new ExpoFsFile(input.uri);
      if (typeof f.size === "number" && f.size > MAX_KYC_FILE_BYTES) {
        throw new Error(
          `File is too large (${formatKycBytes(f.size)}). Maximum allowed size is 25 MB.`,
        );
      }
      nativeMime = f.type || undefined;
      nativeName = f.name || undefined;
      uint8Bytes = await f.bytes();
      loadedNative = true;
    } catch (err) {
      if (err instanceof Error && /Maximum allowed size is 25 MB/i.test(err.message)) {
        throw err;
      }
    }
    if (!loadedNative) {
      const res = await fetch(input.uri);
      sourceMime = res.headers.get("content-type") || undefined;
      uint8Bytes = new Uint8Array(await res.arrayBuffer());
    }
  } else {
    const res = await fetch(input.uri);
    const sourceBlob = await res.blob();
    if (sourceBlob.size <= 0) {
      throw new Error("Selected file is empty. Please choose another file.");
    }
    sourceMime = sourceBlob.type || undefined;
    let finalBlob = sourceBlob;
    const preMeta = resolveKycFileMeta(
      input.mimeType || sourceMime,
      input.fileName || input.uri,
      null,
    );
    if (CANVAS_COMPRESSIBLE_MIMES.has(preMeta.mime)) {
      const compressed = await compressWebImageToJpeg(sourceBlob, 1800, 0.82);
      if (compressed) {
        finalBlob = compressed;
        forcedMeta = { mime: "image/jpeg", ext: "jpg" };
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          previewUri = URL.createObjectURL(compressed);
        }
      }
    }
    if (finalBlob.size > MAX_KYC_FILE_BYTES) {
      throw new Error(
        `File is too large (${formatKycBytes(finalBlob.size)}). Maximum allowed size is 25 MB.`,
      );
    }
    uint8Bytes = new Uint8Array(await finalBlob.arrayBuffer());
  }

  if (uint8Bytes.byteLength <= 0) {
    throw new Error("Selected file is empty. Please choose another file.");
  }
  if (uint8Bytes.byteLength > MAX_KYC_FILE_BYTES) {
    throw new Error(
      `File is too large (${formatKycBytes(uint8Bytes.byteLength)}). Maximum allowed size is 25 MB.`,
    );
  }

  const meta =
    forcedMeta ??
    resolveKycFileMeta(
      input.mimeType || nativeMime || sourceMime,
      input.fileName || nativeName || input.uri,
      uint8Bytes,
    );

  const body = toExactArrayBuffer(uint8Bytes);

  return {
    body,
    byteLength: body.byteLength,
    mime: meta.mime,
    ext: meta.ext,
    previewUri,
    isPdf: meta.ext === "pdf",
  };
}
