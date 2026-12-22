import { normalizeIndianPhoneE164 } from "@sarai/shared";
import { supabase } from "./supabase";

export interface AuthOtpProvider {
  sendOtp(phoneInput: string): Promise<{ phoneE164: string }>;
  verifyOtp(phoneInput: string, code: string): Promise<{ userId: string }>;
}

/**
 * Default pluggable OTP provider backed by Supabase Phone Auth.
 * In local dev, zero-cost deterministic test_otp numbers are configured in
 * packages/supabase/supabase/config.jsonc (+919800000001 -> 123456).
 * Production can swap this implementation for Firebase Phone Auth or Meta WhatsApp Cloud Auth.
 */
export const supabasePhoneOtpProvider: AuthOtpProvider = {
  async sendOtp(phoneInput: string) {
    const phoneE164 = normalizeIndianPhoneE164(phoneInput);
    const { error } = await supabase.auth.signInWithOtp({ phone: phoneE164 });
    if (error) {
      throw new Error(error.message);
    }
    return { phoneE164 };
  },

  async verifyOtp(phoneInput: string, code: string) {
    const phoneE164 = normalizeIndianPhoneE164(phoneInput);
    const cleanCode = code.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      throw new Error("Enter the 6-digit OTP code");
    }

    const { data, error } = await supabase.auth.verifyOtp({
      phone: phoneE164,
      token: cleanCode,
      type: "sms",
    });
    if (error || !data.user) {
      throw new Error(error?.message ?? "OTP verification failed");
    }
    return { userId: data.user.id };
  },
};

export const DEV_TEST_OTP_ACCOUNTS = [
  { label: "Owner 1", phone: "+919800000001", otp: "123456" },
  { label: "Owner 2", phone: "+919800000002", otp: "123456" },
] as const;
