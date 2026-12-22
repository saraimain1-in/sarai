import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Delete, Lock, LogOut } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../../lib/app-context";
import { formatLockoutRemaining } from "../../lib/desk-helpers";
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
      if (Date.parse(lockedUntil) <= current) {
        setLockedUntil(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const lockoutText = formatLockoutRemaining(lockedUntil, nowMs);

  const handleVerify = async (candidatePin: string) => {
    if (!pairedDevice || candidatePin.length !== 4 || verifying || lockoutText) {
      return;
    }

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
          setError("Access revoked by Owner. Unpair this device to reset.");
        } else if (rpcErr.message.includes("DEVICE_MISMATCH")) {
          setError("This account was paired to a different phone. Re-pair with a new code.");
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
        setError("Too many failed PIN attempts. Locked for 15 minutes.");
        return;
      }

      if (!res.verified) {
        setPin("");
        setError(
          `Incorrect PIN. ${res.remaining_attempts ?? 0} attempt${res.remaining_attempts === 1 ? "" : "s"} remaining.`,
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
    if (next.length === 4) {
      void handleVerify(next);
    }
  };

  const handleUnpair = async () => {
    await unpairDevice();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(auth)/welcome");
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.top}>
        <View style={styles.roleRow}>
          <Lock size={14} color={SARAI_COLORS.amberAccent} />
          <Text style={styles.eyebrow}>
            {(pairedDevice?.role ?? "front_desk").replace("_", " ").toUpperCase()} · PAIRED DEVICE
          </Text>
        </View>
        <Text style={styles.hotel}>{pairedDevice?.hotelName ?? "Sarai Property"}</Text>
        <Text style={styles.staff}>{pairedDevice?.displayName ?? "Staff Shift"}</Text>
      </View>

      <View style={styles.center}>
        <Text style={styles.prompt}>
          {lockoutText
            ? `LOCKED · TRY IN ${lockoutText}`
            : "ENTER 4-DIGIT DAILY PIN"}
        </Text>

        <View style={styles.dotsRow}>
          {[0, 1, 2, 3].map((idx) => (
            <View
              key={idx}
              style={[
                styles.dotBox,
                idx < pin.length && styles.dotBoxFilled,
                Boolean(lockoutText) && styles.dotBoxLocked,
              ]}
            >
              {idx < pin.length ? <View style={styles.dotCore} /> : null}
            </View>
          ))}
        </View>

        {verifying ? (
          <ActivityIndicator color="#FFFFFF" style={{ marginTop: 14 }} />
        ) : error ? (
          <Text style={styles.error}>{error}</Text>
        ) : (
          <Text style={styles.subHint}>5 failed attempts trigger a 15-minute lockout</Text>
        )}
      </View>

      <View style={styles.keypad}>
        {KEYPAD_ROWS.map((row, rowIdx) => (
          <View key={rowIdx} style={styles.keyRow}>
            {row.map((key, colIdx) => {
              if (!key) {
                return <View key={`${rowIdx}-${colIdx}`} style={styles.keyEmpty} />;
              }
              return (
                <Pressable
                  key={key}
                  disabled={Boolean(lockoutText) || verifying}
                  onPress={() => handlePressDigit(key)}
                  style={({ pressed }) => [
                    styles.keyBtn,
                    pressed && styles.keyBtnPressed,
                    Boolean(lockoutText) && { opacity: 0.35 },
                  ]}
                >
                  {key === "DEL" ? (
                    <Delete size={20} color="#FFFFFF" />
                  ) : (
                    <Text style={styles.keyText}>{key}</Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        ))}

        <Pressable onPress={() => void handleUnpair()} style={styles.unpairBtn}>
          <LogOut size={13} color={SARAI_COLORS.inkMutedOnDark} />
          <Text style={styles.unpairText}>UNPAIR DEVICE / SIGN OUT</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
  },
  top: { alignItems: "center" },
  roleRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.amberAccent,
  },
  hotel: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  staff: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 12,
    color: SARAI_COLORS.inkMutedOnDark,
    marginTop: 2,
  },
  center: { alignItems: "center", paddingHorizontal: 12 },
  prompt: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.5,
    color: "#FFFFFF",
    marginBottom: 16,
    fontVariant: ["tabular-nums"],
  },
  dotsRow: { flexDirection: "row", gap: 14 },
  dotBox: {
    width: 48,
    height: 48,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  dotBoxFilled: { borderColor: "#FFFFFF" },
  dotBoxLocked: { borderColor: SARAI_COLORS.crimsonBg },
  dotCore: { width: 12, height: 12, backgroundColor: "#FFFFFF" },
  error: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#FCA5A5",
    textAlign: "center",
    marginTop: 14,
  },
  subHint: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 10,
    color: "#71717A",
    marginTop: 14,
  },
  keypad: { gap: 8 },
  keyRow: { flexDirection: "row", gap: 8 },
  keyEmpty: { flex: 1, height: 58 },
  keyBtn: {
    flex: 1,
    height: 58,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  keyBtnPressed: { backgroundColor: "#27272A" },
  keyText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 22,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  unpairBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    marginTop: 4,
  },
  unpairText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkMutedOnDark,
  },
});
