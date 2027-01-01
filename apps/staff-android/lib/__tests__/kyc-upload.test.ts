import { describe, expect, it } from "vitest";
import {
  isPdfKycAsset,
  MAX_KYC_FILE_BYTES,
  prepareKycUploadPayload,
  resolveKycFileMeta,
} from "../kyc-upload";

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

  it("falls back to filename extension when MIME is empty or octet-stream", () => {
    expect(resolveKycFileMeta("application/octet-stream", "aadhaar.PDF")).toEqual({
      mime: "application/pdf",
      ext: "pdf",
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

  it("rejects unsupported formats clearly", () => {
    expect(() => resolveKycFileMeta("application/zip", "id.zip")).toThrow(
      /Unsupported file type/i,
    );
  });

  it("detects PDF paths, MIME types, and signed URLs", () => {
    expect(isPdfKycAsset("hotel/sub/id-front.pdf")).toBe(true);
    expect(isPdfKycAsset("https://x.supabase.co/storage/v1/object/sign/guest-kyc/a.pdf?token=123")).toBe(true);
    expect(isPdfKycAsset("application/pdf")).toBe(true);
    expect(isPdfKycAsset("hotel/sub/id-front.jpg")).toBe(false);
    expect(isPdfKycAsset(null)).toBe(false);
  });

  it("accepts PDF blobs under 25 MB and rejects files over 25 MB", async () => {
    const okPdf = new Blob(["%PDF-1.4 sample"], { type: "application/pdf" });
    const prepared = await prepareKycUploadPayload({
      uri: "file:///tmp/aadhaar.pdf",
      mimeType: "application/pdf",
      fileName: "aadhaar.pdf",
      blob: okPdf,
    });
    expect(prepared.isPdf).toBe(true);
    expect(prepared.ext).toBe("pdf");
    expect(prepared.mime).toBe("application/pdf");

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
