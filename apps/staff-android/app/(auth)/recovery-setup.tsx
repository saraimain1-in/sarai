import { useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { Check, Copy, MessageCircle, ShieldCheck } from "lucide-react-native";
import {
  ownerRecoverySetupSchema,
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
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

export default function RecoverySetupScreen() {
  const router = useRouter();
  const { session, profile, refreshProfile } = useAppContext();
  const { t, fonts, lang } = useI18n();

  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [recoveryEmail, setRecoveryEmail] = useState(profile?.recovery_email ?? "");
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
        throw new Error(rpcErr?.message ?? "Could not save profile");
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
      if (rpcErr) throw new Error(rpcErr.message);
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

  const handleSaveWhatsApp = async () => {
    if (!generatedCode) return;
    const msg = encodeURIComponent(
      `Sarai Desk Backup Code (keep safe): ${generatedCode}`,
    );
    await Linking.openURL(`https://wa.me/?text=${msg}`);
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
    <ScreenShell
      keyboardAvoiding
      header={
        <AppHeader
          title={generatedCode ? (lang === "hi" ? "बैकअप कोड" : "Backup Code") : t("auth.recoveryTitle")}
          subtitle={generatedCode ? (lang === "hi" ? "इसे सुरक्षित रखें" : "Keep this safe") : t("auth.recoveryEyebrow")}
          onBack={
            profile?.recovery_setup_completed
              ? () => (router.canGoBack() ? router.back() : router.replace("/portfolio-hub"))
              : undefined
          }
          right={
            <Pill
              label={generatedCode ? (lang === "hi" ? "चरण 2 / 2" : "Step 2 of 2") : (lang === "hi" ? "चरण 1 / 2" : "Step 1 of 2")}
              tone="brand"
            />
          }
        />
      }
      footer={
        !generatedCode ? (
          <View style={styles.footerStack}>
            <Button
              label={t("auth.recoverySaveBtn")}
              variant="primary"
              size="lg"
              loading={loading}
              onPress={() => void handleSubmitProfile()}
            />
            <Button
              label={t("auth.recoverySkipBtn")}
              variant="outline"
              size="md"
              disabled={loading}
              onPress={() => void handleSkipEmail()}
            />
          </View>
        ) : (
          <Button
            label={t("auth.recoveryContinueBtn")}
            variant="primary"
            size="lg"
            disabled={!confirmedSaved}
            loading={loading}
            onPress={() => void handleContinue()}
          />
        )
      }
    >
      {!generatedCode ? (
        <Card>
          <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "अपनी जानकारी भरें" : "Tell us your name"}
          </Text>
          <Input
            label={t("auth.recoveryNameLabel")}
            value={fullName}
            onChangeText={setFullName}
            placeholder={lang === "hi" ? "आपका पूरा नाम" : "e.g. Ashish Belwal"}
            autoFocus
          />
          <Input
            label={t("auth.recoveryEmailLabel")}
            hint={lang === "hi" ? "फ़ोन खोने पर मदद के लिए" : "For SIM loss recovery"}
            value={recoveryEmail}
            onChangeText={setRecoveryEmail}
            placeholder="you@yourhotel.com"
            autoCapitalize="none"
            keyboardType="email-address"
            error={error}
          />
          <View style={styles.infoBox}>
            <ShieldCheck size={17} color={SARAI_V2_COLORS.blue} strokeWidth={2.2} />
            <Text style={[styles.infoText, { fontFamily: fonts.regular }]}>
              {t("auth.recoverySub")}
            </Text>
          </View>
        </Card>
      ) : (
        <>
          <Card style={styles.codeCard}>
            <Pill
              label={lang === "hi" ? "केवल एक बार दिखेगा" : "SHOWN ONLY ONCE"}
              tone="amber"
            />
            <Text style={[styles.codeHeading, { fontFamily: fonts.extrabold }]}>
              {t("auth.recoveryCodeTitle")}
            </Text>
            <View style={styles.codeBox}>
              <Text style={[styles.codeText, { fontFamily: fonts.extrabold }]}>
                {generatedCode.split("").join(" ")}
              </Text>
            </View>
            <View style={styles.codeActions}>
              <Button
                label={copied ? t("common.copied") : (lang === "hi" ? "कॉपी करें" : "Copy Code")}
                variant="outline"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={
                  copied ? (
                    <Check size={16} color={SARAI_V2_COLORS.green} />
                  ) : (
                    <Copy size={16} color={SARAI_V2_COLORS.inkPrimary} />
                  )
                }
                onPress={() => void handleCopy()}
              />
              <Button
                label={lang === "hi" ? "WA पर भेजें" : "Save on WA"}
                variant="soft"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={<MessageCircle size={16} color={SARAI_V2_COLORS.brandPrimary} />}
                onPress={() => void handleSaveWhatsApp()}
              />
            </View>
            <View style={styles.warnBox}>
              <Text style={[styles.warnText, { fontFamily: fonts.medium }]}>
                {lang === "hi"
                  ? "स्क्रीनशॉट लें या अपने WhatsApp पर भेजकर रखें। सुरक्षा के लिए हम यह कोड दोबारा नहीं दिखा सकते।"
                  : "Screenshot this or send it to your own WhatsApp. For safety, we cannot show this code again."}
              </Text>
            </View>
          </Card>

          <Card
            tone={confirmedSaved ? "green" : "default"}
            onPress={() => setConfirmedSaved((prev) => !prev)}
            accessibilityLabel="Confirm backup code saved"
          >
            <View style={styles.checkRow}>
              <View style={[styles.checkbox, confirmedSaved && styles.checkboxOn]}>
                {confirmedSaved ? <Check size={13} color={SARAI_V2_COLORS.white} strokeWidth={3} /> : null}
              </View>
              <Text style={[styles.checkLabel, { fontFamily: fonts.bold }]}>
                {lang === "hi"
                  ? "मैंने अपना बैकअप कोड सुरक्षित रख लिया है"
                  : "I have saved my backup code safely"}
              </Text>
            </View>
          </Card>
        </>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  heading: {
    fontSize: 20,
    color: SARAI_V2_COLORS.inkPrimary,
    letterSpacing: -0.3,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: SARAI_V2_COLORS.blueSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 12,
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  codeCard: {
    alignItems: "center",
    paddingVertical: SARAI_V2_SPACING.xl,
  },
  codeHeading: {
    fontSize: 21,
    lineHeight: 28,
    textAlign: "center",
    color: SARAI_V2_COLORS.inkPrimary,
  },
  codeBox: {
    width: "100%",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.card,
    paddingVertical: 18,
    alignItems: "center",
  },
  codeText: {
    fontSize: 24,
    letterSpacing: 2,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  codeActions: {
    flexDirection: "row",
    width: "100%",
    gap: 10,
  },
  warnBox: {
    width: "100%",
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 11,
  },
  warnText: {
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  checkboxOn: {
    backgroundColor: SARAI_V2_COLORS.green,
    borderColor: SARAI_V2_COLORS.green,
  },
  checkLabel: {
    flex: 1,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  footerStack: {
    gap: 8,
  },
});
