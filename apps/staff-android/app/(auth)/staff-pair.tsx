import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { KeyRound } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import {
  AlertBanner,
  AppHeader,
  Button,
  Card,
  Input,
  ScreenShell,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { pairStaffDeviceViaEdgeFunction } from "../../lib/staff-device";

export default function StaffPairScreen() {
  const router = useRouter();
  const { setPairedSession } = useAppContext();
  const { fonts } = useI18n();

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
      setError("Enter the 6-digit invite code from your Owner's phone.");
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
    <ScreenShell
      header={
        <AppHeader
          title={step === "code" ? "Pair Shared Phone" : "Set 4-Digit PIN"}
          subtitle="Front Desk & Kitchen · No SMS needed"
          onBack={() => (step === "pin" ? setStep("code") : router.back())}
        />
      }
    >
      <Card>
        <View style={styles.iconBox}>
          <KeyRound size={24} color={SARAI_V2_COLORS.brandPrimary} />
        </View>

        {step === "code" ? (
          <>
            <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
              Enter 6-Digit Invite Code
            </Text>
            <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
              Ask your Hotel Owner for the code in Settings → Staff &amp; Invite Codes. Codes expire after 15 minutes.
            </Text>
            <Input
              label="6-Digit Invite Code"
              value={pairingCode}
              onChangeText={(v) => setPairingCode(v.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              keyboardType="number-pad"
              maxLength={6}
              autoFocus
            />
            {error ? <AlertBanner tone="red" title={error} /> : null}
            <Button
              label="Continue to PIN"
              variant="primary"
              size="lg"
              onPress={handleContinueCode}
            />
          </>
        ) : (
          <>
            <Text style={[styles.heading, { fontFamily: fonts.extrabold }]}>
              Set Shift Unlock PIN
            </Text>
            <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
              Enter this 4-digit PIN to unlock shifts on this shared device.
            </Text>
            <Input
              label="4-Digit PIN"
              value={pin}
              onChangeText={(v) => setPin(v.replace(/\D/g, "").slice(0, 4))}
              placeholder="••••"
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
              autoFocus
            />
            <Input
              label="Confirm 4-Digit PIN"
              value={confirmPin}
              onChangeText={(v) => setConfirmPin(v.replace(/\D/g, "").slice(0, 4))}
              placeholder="••••"
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
            />
            {error ? <AlertBanner tone="red" title={error} /> : null}
            <Button
              label="Pair Device & Continue"
              variant="primary"
              size="lg"
              loading={loading}
              onPress={() => void handlePair()}
            />
          </>
        )}
      </Card>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: { fontSize: 18, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 13, lineHeight: 19, color: SARAI_V2_COLORS.inkSecondary },
});
