import { describe, expect, it } from "vitest";
import {
  detectKycMetaFromMagicBytes,
  isPdfKycAsset,
  MAX_KYC_FILE_BYTES,
  prepareKycUploadPayload,
  resolveKycFileMeta,
} from "../kyc-upload";

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const HEIC_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
]);

describe("kyc-upload helper", () => {
  it("resolves common image MIME types and PDF", () => {
    expect(resolveKycFileMeta("image/jpeg")).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(resolveKycFileMeta("image/jpg")).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(resolveKycFileMeta("image/png")).toEqual({ mime: "image/png", ext: "png" });
    expect(resolveKycFileMeta("image/webp")).toEqual({ mime: "image/webp", ext: "webp" });
    expect(resolveKycFileMeta("image/heic")).toEqual({ mime: "image/heic", ext: "heic" });
    expect(resolveKycFileMeta("image/heif")).toEqual({ mime: "image/heif", ext: "heif" });
    expect(resolveKycFileMeta("image/avif")).toEqual({ mime: "image/avif", ext: "avif" });
    expect(resolveKycFileMeta("application/pdf")).toEqual({
      mime: "application/pdf",
      ext: "pdf",
    });
  });

  it("falls back to filename extension when MIME is empty, octet-stream, or text/plain", () => {
    expect(resolveKycFileMeta("application/octet-stream", "aadhaar.PDF")).toEqual({
      mime: "application/pdf",
      ext: "pdf",
    });
    expect(resolveKycFileMeta("text/plain", "photo.JPG")).toEqual({
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(resolveKycFileMeta("", "IMG_1234.HEIC")).toEqual({
      mime: "image/heic",
      ext: "heic",
    });
    expect(resolveKycFileMeta(undefined, "https://example.com/id.tiff?token=abc")).toEqual({
      mime: "image/tiff",
      ext: "tiff",
    });
  });

  it("detects MIME and extension from magic bytes for headerless Android content:// URIs", () => {
    const contentUri = "content://com.android.providers.downloads.documents/document/42";
    expect(detectKycMetaFromMagicBytes(PDF_BYTES)).toEqual({
      mime: "application/pdf",
      ext: "pdf",
    });
    expect(detectKycMetaFromMagicBytes(JPEG_BYTES)).toEqual({
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(detectKycMetaFromMagicBytes(PNG_BYTES)).toEqual({
      mime: "image/png",
      ext: "png",
    });
    expect(detectKycMetaFromMagicBytes(WEBP_BYTES)).toEqual({
      mime: "image/webp",
      ext: "webp",
    });
    expect(detectKycMetaFromMagicBytes(HEIC_BYTES)).toEqual({
      mime: "image/heic",
      ext: "heic",
    });

    expect(resolveKycFileMeta("text/plain", contentUri, JPEG_BYTES)).toEqual({
      mime: "image/jpeg",
      ext: "jpg",
    });
    expect(resolveKycFileMeta("application/octet-stream", contentUri, PDF_BYTES)).toEqual({
      mime: "application/pdf",
      ext: "pdf",
    });
    expect(resolveKycFileMeta("", contentUri, HEIC_BYTES)).toEqual({
      mime: "image/heic",
      ext: "heic",
    });
  });

  it("rejects unsupported formats clearly", () => {
    expect(() => resolveKycFileMeta("application/zip", "id.zip")).toThrow(
      /Unsupported file type/i,
    );
  });

  it("detects PDF paths, MIME types, and signed URLs", () => {
    expect(isPdfKycAsset("hotel/sub/id-front.pdf")).toBe(true);
    expect(
      isPdfKycAsset(
        "https://x.supabase.co/storage/v1/object/sign/guest-kyc/a.pdf?token=123",
      ),
    ).toBe(true);
    expect(isPdfKycAsset("application/pdf")).toBe(true);
    expect(isPdfKycAsset("hotel/sub/id-front.jpg")).toBe(false);
    expect(isPdfKycAsset(null)).toBe(false);
  });

  it("returns exact ArrayBuffer (never Blob) for uploads under 25 MB and detects type from bytes", async () => {
    const okPdf = new Blob([PDF_BYTES], { type: "application/pdf" });
    const prepared = await prepareKycUploadPayload({
      uri: "file:///tmp/aadhaar.pdf",
      mimeType: "application/pdf",
      fileName: "aadhaar.pdf",
      blob: okPdf,
    });
    expect(prepared.body).toBeInstanceOf(ArrayBuffer);
    expect(prepared.body).not.toBeInstanceOf(Blob);
    expect(prepared.byteLength).toBe(PDF_BYTES.byteLength);
    expect(prepared.isPdf).toBe(true);
    expect(prepared.ext).toBe("pdf");
    expect(prepared.mime).toBe("application/pdf");

    const fromBytes = await prepareKycUploadPayload({
      uri: "content://com.android.providers.downloads.documents/document/99",
      mimeType: "text/plain",
      bytes: JPEG_BYTES,
    });
    expect(fromBytes.body).toBeInstanceOf(ArrayBuffer);
    expect(fromBytes.mime).toBe("image/jpeg");
    expect(fromBytes.ext).toBe("jpg");
    expect(fromBytes.isPdf).toBe(false);

    const huge = new Blob([new Uint8Array(MAX_KYC_FILE_BYTES + 1)], {
      type: "application/pdf",
    });
    await expect(
      prepareKycUploadPayload({
        uri: "file:///tmp/huge.pdf",
        mimeType: "application/pdf",
        fileName: "huge.pdf",
        blob: huge,
      }),
    ).rejects.toThrow(/25 MB/i);
  });
});
