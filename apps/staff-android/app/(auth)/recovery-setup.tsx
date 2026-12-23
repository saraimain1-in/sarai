import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, Check, Copy, ShieldAlert } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerRecoverySetupSchema,
} from "@sarai/shared";
import { useAppContext } from "../../lib/app-context";
import { supabase } from "../../lib/supabase";

export default function RecoverySetupScreen() {
  const router = useRouter();
  const { session, profile, refreshProfile } = useAppContext();

  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [recoveryEmail, setRecoveryEmail] = useState(
    profile?.recovery_email ?? "",
  );
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmitProfile = async () => {
    setError(null);
    const parsed = ownerRecoverySetupSchema.safeParse({
      full_name: fullName,
      recovery_email: recoveryEmail,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your name and email.");
      return;
    }

    setLoading(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "complete_profile_onboarding",
        {
          p_full_name: parsed.data.full_name,
          p_recovery_email: parsed.data.recovery_email,
          p_phone_e164: session?.user.phone || undefined,
          p_skip_recovery: false,
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Could not save recovery setup");
      }
      const res = data as unknown as { recovery_code: string | null };
      if (res.recovery_code) {
        setGeneratedCode(res.recovery_code);
      } else {
        await refreshProfile();
        router.replace("/portfolio-hub");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setLoading(false);
    }
  };

  const handleSkipEmail = async () => {
    setError(null);
    setLoading(true);
    try {
      const { error: rpcErr } = await supabase.rpc(
        "complete_profile_onboarding",
        {
          p_full_name: fullName.trim() || undefined,
          p_phone_e164: session?.user.phone || undefined,
          p_skip_recovery: true,
        },
      );
      if (rpcErr) {
        throw new Error(rpcErr.message);
      }
      await refreshProfile();
      router.replace("/portfolio-hub");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not continue right now");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedCode) return;
    await Clipboard.setStringAsync(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleContinue = async () => {
    setLoading(true);
    try {
      await refreshProfile();
      router.replace("/portfolio-hub");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
        <View style={styles.darkStage}>
          {profile?.recovery_setup_completed ? (
            <Pressable
              onPress={() =>
                router.canGoBack() ? router.back() : router.replace("/portfolio-hub")
              }
              style={styles.backBtn}
            >
              <ArrowLeft size={16} color="#FFFFFF" />
            </Pressable>
          ) : null}
          <Text style={styles.eyebrow}>
            {generatedCode ? "SAVE RECOVERY CODE ONCE" : "LOGIN SUCCESSFUL"}
          </Text>
          <Text style={styles.title}>
            {generatedCode
              ? "SIM-loss backup key"
              : "Set up your profile"}
          </Text>
          {!generatedCode ? (
            <Text style={styles.subDark}>
              Recovery email is optional — skip now and add it anytime from your home hub.
            </Text>
          ) : null}
        </View>

        <View style={styles.lightSheet}>
          {!generatedCode ? (
            <>
              <Text style={styles.label}>YOUR FULL NAME</Text>
              <TextInput
                style={styles.input}
                value={fullName}
                onChangeText={setFullName}
                placeholder="Ashish Belwal"
                placeholderTextColor="#A1A1AA"
              />

              <Text style={styles.label}>RECOVERY EMAIL (OPTIONAL · RECOMMENDED)</Text>
              <TextInput
                style={styles.input}
                value={recoveryEmail}
                onChangeText={setRecoveryEmail}
                placeholder="you@hotelmidway.in"
                placeholderTextColor="#A1A1AA"
                autoCapitalize="none"
                keyboardType="email-address"
              />

              <View style={styles.noteBox}>
                <ShieldAlert size={16} color={SARAI_COLORS.amberBg} />
                <Text style={styles.noteText}>
                  If your SIM is ever lost, your Recovery Email + 8-character
                  Recovery Code lets you reclaim your properties without losing data.
                </Text>
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                disabled={loading}
                onPress={() => void handleSubmitProfile()}
                style={[styles.cta, loading && { opacity: 0.6 }]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.ctaText}>Save &amp; Generate Recovery Code  →</Text>
                )}
              </Pressable>

              <Pressable
                disabled={loading}
                onPress={() => void handleSkipEmail()}
                style={[styles.skipBtn, loading && { opacity: 0.5 }]}
              >
                <Text style={styles.skipBtnText}>Skip Email for Now  →</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.body}>
                Save this 8-character Recovery Code somewhere safe (WhatsApp
                notes, email, or physical safe). For security, we store only a
                salted bcrypt hash — it cannot be shown again.
              </Text>

              <View style={styles.codeBox}>
                <Text style={styles.codeText}>{generatedCode}</Text>
                <Pressable onPress={() => void handleCopy()} style={styles.copyBtn}>
                  {copied ? (
                    <Check size={14} color="#FFFFFF" />
                  ) : (
                    <Copy size={14} color="#FFFFFF" />
                  )}
                  <Text style={styles.copyBtnText}>
                    {copied ? "COPIED" : "COPY"}
                  </Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => setConfirmedSaved((prev) => !prev)}
                style={styles.confirmRow}
              >
                <View
                  style={[
                    styles.checkbox,
                    confirmedSaved && styles.checkboxChecked,
                  ]}
                >
                  {confirmedSaved ? <Check size={12} color="#FFFFFF" /> : null}
                </View>
                <Text style={styles.confirmText}>
                  I have saved my Recovery Code safely.
                </Text>
              </Pressable>

              <Pressable
                disabled={!confirmedSaved || loading}
                onPress={() => void handleContinue()}
                style={[
                  styles.cta,
                  (!confirmedSaved || loading) && { opacity: 0.45 },
                ]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.ctaText}>Go to Home Hub  →</Text>
                )}
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 24,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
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
    lineHeight: 33,
    letterSpacing: -0.7,
    color: "#FFFFFF",
  },
  subDark: {
    marginTop: 8,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 18,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 24 },
  label: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 16,
    borderRadius: SARAI_RADIUS.none,
  },
  noteBox: {
    flexDirection: "row",
    gap: 10,
    borderWidth: 1,
    borderColor: "#FDE68A",
    backgroundColor: "#FFFBEB",
    padding: 12,
    marginBottom: 20,
    borderRadius: SARAI_RADIUS.none,
  },
  noteText: {
    flex: 1,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_COLORS.amberBg,
  },
  body: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 18,
  },
  codeBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 2,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FAFAFA",
    paddingLeft: 18,
    paddingRight: 10,
    paddingVertical: 12,
    marginBottom: 18,
    borderRadius: SARAI_RADIUS.none,
  },
  codeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 22,
    letterSpacing: 3,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  copyBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  confirmRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 22,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  checkboxChecked: { backgroundColor: SARAI_COLORS.canvasDark },
  confirmText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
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
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  ctaText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: "#FFFFFF",
  },
  skipBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 14,
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
  },
  skipBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
});
