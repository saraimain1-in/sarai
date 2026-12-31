import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Delete, Lock, LogOut } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { AlertBanner, Card, Pill, ScreenShell } from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { formatLockoutRemaining } from "../../lib/desk-helpers";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

const KEYPAD_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["", "0", "DEL"],
] as const;

export default function StaffPinScreen() {
  const router = useRouter();
  const { pairedDevice, unlockPin, unpairDevice } = useAppContext();
  const { fonts } = useI18n();

  const [pin, setPin] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (Date.parse(lockedUntil) <= current) setLockedUntil(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const lockoutText = formatLockoutRemaining(lockedUntil, nowMs);

  const handleVerify = async (candidatePin: string) => {
    if (!pairedDevice || candidatePin.length !== 4 || verifying || lockoutText) return;
    setVerifying(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc("verify_staff_pin", {
        p_membership_id: pairedDevice.membershipId,
        p_device_id: pairedDevice.deviceId,
        p_pin: candidatePin,
      });

      if (rpcErr) {
        setPin("");
        if (rpcErr.message.includes("MEMBERSHIP_NOT_ACTIVE")) {
          setError("Access removed by Owner. Unpair this device to reset.");
        } else if (rpcErr.message.includes("DEVICE_MISMATCH")) {
          setError("Paired to a different phone. Get a new invite code from your Owner.");
        } else {
          setError(rpcErr.message);
        }
        return;
      }

      const res = data as unknown as {
        verified?: boolean;
        locked?: boolean;
        locked_until?: string;
        remaining_attempts?: number;
        role?: "front_desk" | "kitchen";
      };

      if (res.locked) {
        setPin("");
        setLockedUntil(res.locked_until ?? null);
        setError("Too many wrong PIN attempts. Locked for 15 minutes.");
        return;
      }

      if (!res.verified) {
        setPin("");
        setError(
          `Wrong PIN. ${res.remaining_attempts ?? 0} attempt${res.remaining_attempts === 1 ? "" : "s"} left.`,
        );
        return;
      }

      unlockPin();
      const targetRole = res.role ?? pairedDevice.role;
      router.replace(targetRole === "kitchen" ? "/(kitchen)/kds" : "/(desk)/home");
    } finally {
      setVerifying(false);
    }
  };

  const handlePressDigit = (key: string) => {
    if (verifying || lockoutText) return;
    if (key === "DEL") {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    if (!key) return;
    const next = `${pin}${key}`.slice(0, 4);
    setPin(next);
    if (next.length === 4) void handleVerify(next);
  };

  const handleUnpair = async () => {
    await unpairDevice();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  return (
    <ScreenShell>
      <Card style={styles.topCard}>
        <Pill
          label={`${(pairedDevice?.role ?? "front_desk").replace("_", " ")} · Paired Phone`}
          tone="blue"
          leftIcon={<Lock size={12} color={SARAI_V2_COLORS.blue} />}
        />
        <Text style={[styles.hotel, { fontFamily: fonts.extrabold }]}>
          {pairedDevice?.hotelName ?? "Sarai Hotel"}
        </Text>
        <Text style={[styles.staff, { fontFamily: fonts.medium }]}>
          {pairedDevice?.displayName ?? "Staff Shift"}
        </Text>
      </Card>

      <View style={styles.pinSection}>
        <Text style={[styles.prompt, { fontFamily: fonts.bold }]}>
          {lockoutText ? `Locked · Try again in ${lockoutText}` : "Enter 4-Digit Shift PIN"}
        </Text>

        <View style={styles.dotsRow}>
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            return (
              <View
                key={idx}
                style={[
                  styles.dotBox,
                  filled && styles.dotBoxFilled,
                  Boolean(lockoutText) && styles.dotBoxLocked,
                ]}
              >
                {filled ? <View style={styles.dotCore} /> : null}
              </View>
            );
          })}
        </View>

        {verifying ? (
          <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
        ) : error ? (
          <AlertBanner tone="red" title={error} />
        ) : null}
      </View>

      <View style={styles.keypad}>
        {KEYPAD_ROWS.map((row, rIdx) => (
          <View key={rIdx} style={styles.keyRow}>
            {row.map((key, kIdx) => {
              if (!key) return <View key={`empty-${kIdx}`} style={styles.keySpacer} />;
              return (
                <Pressable
                  key={key}
                  onPress={() => handlePressDigit(key)}
                  style={({ pressed }) => [styles.keyBtn, pressed && styles.keyPressed]}
                >
                  {key === "DEL" ? (
                    <Delete size={22} color={SARAI_V2_COLORS.inkPrimary} />
                  ) : (
                    <Text style={[styles.keyText, { fontFamily: fonts.extrabold }]}>{key}</Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      <Pressable onPress={() => void handleUnpair()} style={styles.unpairBtn}>
        <LogOut size={15} color={SARAI_V2_COLORS.red} />
        <Text style={[styles.unpairText, { fontFamily: fonts.bold }]}>Unpair This Device</Text>
      </Pressable>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  topCard: { alignItems: "center", paddingVertical: 18 },
  hotel: { fontSize: 22, color: SARAI_V2_COLORS.inkPrimary, marginTop: 4 },
  staff: { fontSize: 13.5, color: SARAI_V2_COLORS.inkSecondary },
  pinSection: { alignItems: "center", gap: 14, paddingVertical: 12 },
  prompt: { fontSize: 13.5, color: SARAI_V2_COLORS.inkSecondary },
  dotsRow: { flexDirection: "row", gap: 14 },
  dotBox: {
    width: 52,
    height: 56,
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  dotBoxFilled: {
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
  },
  dotBoxLocked: {
    borderColor: SARAI_V2_COLORS.red,
    backgroundColor: SARAI_V2_COLORS.redSoft,
  },
  dotCore: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  keypad: { gap: 10, paddingHorizontal: 12, marginTop: 8 },
  keyRow: { flexDirection: "row", gap: 10 },
  keySpacer: { flex: 1, height: 62 },
  keyBtn: {
    flex: 1,
    height: 62,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  keyPressed: { backgroundColor: SARAI_V2_COLORS.brandPrimarySoft },
  keyText: { fontSize: 22, color: SARAI_V2_COLORS.inkPrimary },
  unpairBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    marginTop: 10,
  },
  unpairText: { fontSize: 13, color: SARAI_V2_COLORS.red },
});
