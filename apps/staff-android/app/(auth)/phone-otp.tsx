import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ShieldCheck } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import {
  AppHeader,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
} from "../../components/ui";
import {
  DEV_TEST_OTP_ACCOUNTS,
  supabasePhoneOtpProvider,
} from "../../lib/auth-otp";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { isLocalDevSupabase } from "../../lib/supabase";

export default function PhoneOtpScreen() {
  const router = useRouter();
  const { refreshProfile } = useAppContext();
  const { t, fonts, lang } = useI18n();

  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLocal = isLocalDevSupabase();

  const handleSendOtp = async (overridePhone?: string) => {
    setError(null);
    setLoading(true);
    try {
      const { phoneE164 } = await supabasePhoneOtpProvider.sendOtp(
        overridePhone ?? phoneInput,
      );
      setNormalizedPhone(phoneE164);
      setStep("otp");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : lang === "hi"
            ? "OTP नहीं भेजा जा सका।"
            : "Could not send OTP.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (overrideOtp?: string) => {
    setError(null);
    setLoading(true);
    try {
      await supabasePhoneOtpProvider.verifyOtp(
        normalizedPhone || phoneInput,
        overrideOtp ?? otp,
      );
      await refreshProfile();
      router.replace("/");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : lang === "hi"
            ? "गलत OTP कोड।"
            : "Invalid OTP code.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenShell
      keyboardAvoiding
      header={
        <AppHeader
          title={step === "phone" ? t("auth.otpTitle") : lang === "hi" ? "OTP डालें" : "Verify OTP"}
          subtitle={
            step === "phone"
              ? t("auth.otpEyebrow")
              : lang === "hi"
                ? `${normalizedPhone} पर भेजा गया`
                : `Sent to ${normalizedPhone}`
          }
          onBack={() => (step === "otp" ? setStep("phone") : router.back())}
        />
      }
      footer={
        step === "phone" ? (
          <Button
            label={t("auth.otpSendBtn")}
            variant="primary"
            size="lg"
            loading={loading}
            onPress={() => void handleSendOtp()}
          />
        ) : (
          <Button
            label={t("auth.otpVerifyBtn")}
            variant="primary"
            size="lg"
            loading={loading}
            onPress={() => void handleVerifyOtp()}
          />
        )
      }
    >
      {step === "phone" ? (
        <>
          <Card>
            <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
              {t("auth.enterPhoneTitle")}
            </Text>
            <Text style={[styles.body, { fontFamily: fonts.regular }]}>
              {lang === "hi"
                ? "हम लॉग इन के लिए 6 अंकों का SMS कोड भेजेंगे। ओनर और स्टाफ — सभी इसी से लॉग इन करते हैं।"
                : "We will send a 6-digit SMS code to sign you in. Owners and staff use the same login."}
            </Text>

            <Input
              label={t("auth.otpPhoneLabel")}
              prefix="🇮🇳 +91"
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="98765 43210"
              keyboardType="phone-pad"
              maxLength={14}
              autoFocus
              error={error}
              style={{ fontFamily: fonts.bold, fontSize: 16, letterSpacing: 0.4 }}
            />

            <View style={styles.trustRow}>
              <ShieldCheck size={16} color={SARAI_V2_COLORS.green} strokeWidth={2.2} />
              <Text style={[styles.trustText, { fontFamily: fonts.semibold }]}>
                {lang === "hi"
                  ? "कोई स्पैम नहीं · केवल लॉग इन और ज़रूरी अलर्ट के लिए"
                  : "No spam · Used only for login & urgent alerts"}
              </Text>
            </View>
          </Card>

          {isLocal ? (
            <Card style={styles.devCard}>
              <Text style={[styles.devTitle, { fontFamily: fonts.bold }]}>
                Local test numbers (no SMS cost)
              </Text>
              <View style={styles.devWrap}>
                {DEV_TEST_OTP_ACCOUNTS.map((acct) => (
                  <Pill
                    key={acct.phone}
                    label={`${acct.label}: ${acct.phone.slice(3)} (${acct.otp})`}
                    tone="blue"
                    size="md"
                    onPress={() => {
                      setPhoneInput(acct.phone.slice(3));
                      void handleSendOtp(acct.phone);
                    }}
                  />
                ))}
              </View>
            </Card>
          ) : null}
        </>
      ) : (
        <Card>
          <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
            {t("auth.otpCodeLabel")}
          </Text>
          <View style={styles.sentRow}>
            <Text style={[styles.body, { fontFamily: fonts.regular }]}>
              {normalizedPhone}
            </Text>
            <Pressable onPress={() => setStep("phone")} hitSlop={8}>
              <Text style={[styles.link, { fontFamily: fonts.bold }]}>
                {t("auth.otpChangePhone")}
              </Text>
            </Pressable>
          </View>

          <Input
            label={t("auth.otpCodeLabel")}
            value={otp}
            onChangeText={(txt) => setOtp(txt.replace(/\D/g, "").slice(0, 6))}
            placeholder="• • • • • •"
            keyboardType="number-pad"
            maxLength={6}
            autoFocus
            error={error}
            style={{
              fontFamily: fonts.extrabold,
              fontSize: 22,
              letterSpacing: 8,
              textAlign: "center",
            }}
          />

          {isLocal ? (
            <Pill
              label="Quick Fill Test OTP: 123456 →"
              tone="blue"
              size="md"
              onPress={() => {
                setOtp("123456");
                void handleVerifyOtp("123456");
              }}
            />
          ) : null}

          <View style={styles.resendRow}>
            <Pressable onPress={() => void handleSendOtp(normalizedPhone)} hitSlop={8}>
              <Text style={[styles.link, { fontFamily: fonts.bold }]}>
                {lang === "hi" ? "OTP फिर से भेजें" : "Resend OTP"}
              </Text>
            </Pressable>
          </View>
        </Card>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  heading: {
    fontSize: 21,
    color: SARAI_V2_COLORS.inkPrimary,
    letterSpacing: -0.3,
  },
  body: {
    fontSize: 13,
    lineHeight: 20,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  trustRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  trustText: {
    flex: 1,
    fontSize: 12,
    color: SARAI_V2_COLORS.green,
  },
  sentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  resendRow: {
    alignItems: "flex-start",
    paddingTop: 4,
  },
  link: {
    fontSize: 13,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  devCard: {
    gap: SARAI_V2_SPACING.sm,
  },
  devTitle: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  devWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
});
