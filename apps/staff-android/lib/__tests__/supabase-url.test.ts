import { describe, expect, it } from "vitest";
import { getMobileSupabaseUrl, resolveSupabaseUrl } from "../supabase-url";

describe("Android Emulator Supabase URL resolver", () => {
  it("maps local 127.0.0.1 and localhost HTTP URLs to 10.0.2.2 on Android", () => {
    expect(resolveSupabaseUrl("http://127.0.0.1:54321", "android")).toBe(
      "http://10.0.2.2:54321",
    );
    expect(resolveSupabaseUrl("http://localhost:54321", "android")).toBe(
      "http://10.0.2.2:54321",
    );
    expect(
      resolveSupabaseUrl("http://localhost:54321/rest/v1?select=*", "android"),
    ).toBe("http://10.0.2.2:54321/rest/v1?select=*");
  });

  it("keeps 127.0.0.1 and localhost untouched on web, ios, and node", () => {
    for (const os of ["web", "ios", "node"]) {
      expect(resolveSupabaseUrl("http://127.0.0.1:54321", os)).toBe(
        "http://127.0.0.1:54321",
      );
      expect(resolveSupabaseUrl("http://localhost:54321", os)).toBe(
        "http://localhost:54321",
      );
    }
  });

  it("leaves HTTPS staging/prod URLs and explicit LAN IPs untouched on Android", () => {
    expect(
      resolveSupabaseUrl("https://xyzcompany.supabase.co", "android"),
    ).toBe("https://xyzcompany.supabase.co");
    expect(
      resolveSupabaseUrl("http://192.168.1.42:54321", "android"),
    ).toBe("http://192.168.1.42:54321");
    expect(resolveSupabaseUrl("https://localhost:54321", "android")).toBe(
      "https://localhost:54321",
    );
  });

  it("reads default loopback env URL cleanly via getMobileSupabaseUrl", () => {
    const prev = process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    try {
      expect(getMobileSupabaseUrl("android")).toBe("http://10.0.2.2:54321");
      expect(getMobileSupabaseUrl("web")).toBe("http://127.0.0.1:54321");
    } finally {
      if (prev === undefined) {
        delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      } else {
        process.env.EXPO_PUBLIC_SUPABASE_URL = prev;
      }
    }
  });
});
