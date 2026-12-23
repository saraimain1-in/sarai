import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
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
  const { t } = useI18n();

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
      setError(err instanceof Error ? err.message : "Could not send OTP");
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
      setError(err instanceof Error ? err.message : "Invalid OTP code");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
          <View style={styles.darkStage}>
            <Pressable
              onPress={() => (step === "otp" ? setStep("phone") : router.back())}
              style={styles.backBtn}
            >
              <ArrowLeft size={18} color="#FFFFFF" />
            </Pressable>

            <Text style={styles.eyebrow}>
              {step === "phone" ? t("auth.phoneEyebrow") : t("auth.verifyEyebrow")}
            </Text>
            <Text style={styles.title}>
              {step === "phone"
                ? t("auth.enterPhoneTitle")
                : t("auth.enterOtpTitle")}
            </Text>
            {step === "otp" ? (
              <Text style={styles.phoneEcho}>{normalizedPhone}</Text>
            ) : null}
          </View>

          <View style={styles.lightSheet}>
            {step === "phone" ? (
              <>
                <Text style={styles.label}>{t("auth.phoneFieldLabel")}</Text>
                <View style={styles.phoneRow}>
                  <View style={styles.prefixBox}>
                    <Text style={styles.prefixText}>+91</Text>
                  </View>
                  <TextInput
                    style={styles.phoneInput}
                    value={phoneInput}
                    onChangeText={setPhoneInput}
                    placeholder="98000 00001"
                    placeholderTextColor="#A1A1AA"
                    keyboardType="phone-pad"
                    maxLength={14}
                    autoFocus
                  />
                </View>

                {isLocal ? (
                  <View style={styles.devBox}>
                    <Text style={styles.devEyebrow}>
                      LOCAL DEV TEST OTPs (ZERO SMS COST)
                    </Text>
                    <View style={styles.devRow}>
                      {DEV_TEST_OTP_ACCOUNTS.map((acct) => (
                        <Pressable
                          key={acct.phone}
                          onPress={() => {
                            setPhoneInput(acct.phone.slice(3));
                            void handleSendOtp(acct.phone);
                          }}
                          style={styles.devChip}
                        >
                          <Text style={styles.devChipText}>
                            {acct.label}: {acct.phone.slice(3)} ({acct.otp})
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                {error ? <Text style={styles.error}>{error}</Text> : null}

                <Pressable
                  disabled={loading}
                  onPress={() => void handleSendOtp()}
                  style={[styles.cta, loading && { opacity: 0.6 }]}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.ctaText}>{t("auth.otpSendBtn")}</Text>
                  )}
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.label}>{t("auth.otpCodeLabel")}</Text>
                <TextInput
                  style={styles.otpInput}
                  value={otp}
                  onChangeText={(t) => setOtp(t.replace(/\D/g, "").slice(0, 6))}
                  placeholder="• • • • • •"
                  placeholderTextColor="#A1A1AA"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                />

                {isLocal ? (
                  <Pressable
                    onPress={() => {
                      setOtp("123456");
                      void handleVerifyOtp("123456");
                    }}
                    style={styles.devChip}
                  >
                    <Text style={styles.devChipText}>
                      DEV QUICK FILL: OTP 123456 →
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  onPress={() => void handleSendOtp(normalizedPhone)}
                  style={styles.resendWrap}
                >
                  <Text style={styles.resendText}>
                    {t("auth.resendPrompt")}{" "}
                    <Text style={styles.resendLink}>{t("auth.resendLink")}</Text>
                  </Text>
                </Pressable>

                {error ? <Text style={styles.error}>{error}</Text> : null}

                <Pressable
                  disabled={loading}
                  onPress={() => void handleVerifyOtp()}
                  style={[styles.cta, loading && { opacity: 0.6 }]}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.ctaText}>{t("auth.proceedBtn")}</Text>
                  )}
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 28,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 28,
    borderRadius: SARAI_RADIUS.none,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 8,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 28,
    letterSpacing: -0.7,
    color: "#FFFFFF",
  },
  phoneEcho: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 14,
    color: SARAI_COLORS.inkMutedOnDark,
    marginTop: 8,
    fontVariant: ["tabular-nums"],
  },
  lightSheet: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    padding: 24,
  },
  label: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  phoneRow: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    marginBottom: 16,
    borderRadius: SARAI_RADIUS.none,
  },
  prefixBox: {
    paddingHorizontal: 14,
    justifyContent: "center",
    borderRightWidth: 1,
    borderRightColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#F4F4F5",
  },
  prefixText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  phoneInput: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  otpInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 16,
    paddingVertical: 16,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 24,
    letterSpacing: 10,
    color: SARAI_COLORS.inkPrimary,
    textAlign: "center",
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
    fontVariant: ["tabular-nums"],
  },
  devBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 12,
    marginBottom: 16,
  },
  devEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  devRow: {
    gap: 8,
  },
  devChip: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#F4F4F5",
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  devChipText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  resendWrap: {
    marginBottom: 18,
  },
  resendText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
  },
  resendLink: {
    fontFamily: "PlusJakartaSans_700Bold",
    color: SARAI_COLORS.inkPrimary,
    textDecorationLine: "underline",
  },
  error: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 14,
  },
  cta: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 16,
    paddingHorizontal: 22,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
    minWidth: 160,
    alignItems: "center",
  },
  ctaText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: "#FFFFFF",
  },
});
