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
import { ArrowLeft, KeyRound } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../../lib/app-context";
import { pairStaffDeviceViaEdgeFunction } from "../../lib/staff-device";

export default function StaffPairScreen() {
  const router = useRouter();
  const { setPairedSession } = useAppContext();

  const [step, setStep] = useState<"code" | "pin">("code");
  const [pairingCode, setPairingCode] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleContinueCode = () => {
    setError(null);
    const digits = pairingCode.replace(/\D/g, "");
    if (digits.length !== 6) {
      setError("Enter the 6-digit pairing code shown on your Owner's phone.");
      return;
    }
    setPairingCode(digits);
    setStep("pin");
  };

  const handlePair = async () => {
    setError(null);
    const cleanPin = pin.replace(/\D/g, "");
    const cleanConfirm = confirmPin.replace(/\D/g, "");

    if (cleanPin.length !== 4) {
      setError("Choose a 4-digit daily PIN.");
      return;
    }
    if (cleanPin !== cleanConfirm) {
      setError("Both 4-digit PIN entries must match.");
      return;
    }

    setLoading(true);
    try {
      const outcome = await pairStaffDeviceViaEdgeFunction({
        pairingCode,
        pin: cleanPin,
      });

      if (!outcome.ok) {
        setError(outcome.message);
        if (
          outcome.code === "INVALID_OR_EXPIRED_PAIRING_CODE" ||
          outcome.code === "MEMBERSHIP_REVOKED"
        ) {
          setStep("code");
        }
        return;
      }

      setPairedSession(outcome.device);
      router.replace(
        outcome.device.role === "kitchen" ? "/(kitchen)/kds" : "/(desk)/home",
      );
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
              onPress={() => (step === "pin" ? setStep("code") : router.back())}
              style={styles.backBtn}
            >
              <ArrowLeft size={18} color="#FFFFFF" />
            </Pressable>
            <Text style={styles.eyebrow}>
              {step === "code"
                ? "FRONT DESK & KITCHEN · NO SMS OTP"
                : "SET 4-DIGIT DAILY SHIFT PIN"}
            </Text>
            <Text style={styles.title}>
              {step === "code" ? "Pair Staff Device" : "Lock This Phone"}
            </Text>
            <Text style={styles.sub}>
              {step === "code"
                ? "Ask your Hotel Owner for the 6-digit code in Settings → Staff & Pairing Codes."
                : "You will enter this 4-digit PIN to unlock shifts on this paired device."}
            </Text>
          </View>

          <View style={styles.lightSheet}>
            <View style={styles.iconBox}>
              <KeyRound size={24} color={SARAI_COLORS.inkPrimary} />
            </View>

            {step === "code" ? (
              <>
                <Text style={styles.label}>6-DIGIT PAIRING CODE</Text>
                <TextInput
                  style={styles.codeInput}
                  value={pairingCode}
                  onChangeText={(v) => setPairingCode(v.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  placeholderTextColor="#A1A1AA"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoFocus
                />
                <Text style={styles.hint}>
                  Codes expire after 15 minutes and can only be claimed once.
                </Text>

                {error ? <Text style={styles.error}>{error}</Text> : null}

                <Pressable onPress={handleContinueCode} style={styles.cta}>
                  <Text style={styles.ctaText}>Continue to PIN →</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.label}>4-DIGIT DAILY PIN</Text>
                <TextInput
                  style={styles.pinInput}
                  value={pin}
                  onChangeText={(v) => setPin(v.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  placeholderTextColor="#A1A1AA"
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                  autoFocus
                />

                <Text style={[styles.label, { marginTop: 14 }]}>CONFIRM 4-DIGIT PIN</Text>
                <TextInput
                  style={styles.pinInput}
                  value={confirmPin}
                  onChangeText={(v) => setConfirmPin(v.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  placeholderTextColor="#A1A1AA"
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                />

                {error ? <Text style={styles.error}>{error}</Text> : null}

                <Pressable
                  disabled={loading}
                  onPress={() => void handlePair()}
                  style={[styles.cta, loading && { opacity: 0.6 }]}
                >
                  {loading ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.ctaText}>PAIR DEVICE &amp; ENTER →</Text>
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
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24 },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
    borderRadius: SARAI_RADIUS.none,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 6,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 28,
    letterSpacing: -0.7,
    color: "#FFFFFF",
    marginBottom: 6,
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 24 },
  iconBox: {
    width: 48,
    height: 48,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
    borderRadius: SARAI_RADIUS.none,
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  codeInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 28,
    letterSpacing: 10,
    textAlign: "center",
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
    borderRadius: SARAI_RADIUS.none,
  },
  pinInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 26,
    letterSpacing: 14,
    textAlign: "center",
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
    borderRadius: SARAI_RADIUS.none,
  },
  hint: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 8,
    marginBottom: 18,
  },
  error: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    padding: 10,
    marginTop: 12,
    marginBottom: 12,
  },
  cta: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 16,
    borderRadius: SARAI_RADIUS.none,
  },
  ctaText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
});
