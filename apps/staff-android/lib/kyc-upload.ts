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

export function resolveKycFileMeta(
  rawMime?: string | null,
  fileNameOrUri?: string | null,
): { mime: string; ext: string } {
  const normalizedMime = (rawMime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime && normalizedMime !== "application/octet-stream") {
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
  blob: Blob;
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
}): Promise<PreparedKycUpload> {
  const sourceBlob = input.blob ?? (await (await fetch(input.uri)).blob());
  const meta = resolveKycFileMeta(
    input.mimeType || sourceBlob.type,
    input.fileName || input.uri,
  );

  if (sourceBlob.size <= 0) {
    throw new Error("Selected file is empty. Please choose another file.");
  }

  let finalBlob = sourceBlob;
  let finalMime = meta.mime;
  let finalExt = meta.ext;
  let previewUri = input.uri;

  if (CANVAS_COMPRESSIBLE_MIMES.has(meta.mime)) {
    const compressed = await compressWebImageToJpeg(sourceBlob, 1800, 0.82);
    if (compressed) {
      finalBlob = compressed;
      finalMime = "image/jpeg";
      finalExt = "jpg";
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

  return {
    blob: finalBlob,
    mime: finalMime,
    ext: finalExt,
    previewUri,
    isPdf: finalExt === "pdf",
  };
}
