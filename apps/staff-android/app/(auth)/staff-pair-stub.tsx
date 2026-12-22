import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, KeyRound } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";

export default function StaffPairStubScreen() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.darkStage}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <ArrowLeft size={18} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.eyebrow}>FRONT DESK &amp; KITCHEN</Text>
        <Text style={styles.title}>Pair Staff Device</Text>
      </View>

      <View style={styles.lightSheet}>
        <View style={styles.iconBox}>
          <KeyRound size={28} color={SARAI_COLORS.inkPrimary} />
        </View>
        <Text style={styles.heading}>6-Digit Pairing Code + 4-Digit PIN</Text>
        <Text style={styles.body}>
          Hotel Owners can already generate 6-digit 15-minute Device Pairing
          Codes and 4-digit daily PINs inside Owner Settings → Staff &amp;
          Pairing Codes.
        </Text>
        <Text style={styles.bodyMuted}>
          The Front Desk check-in desk &amp; Kitchen KDS login consumer screens
          arrive in Step 2.
        </Text>

        <Pressable onPress={() => router.back()} style={styles.cta}>
          <Text style={styles.ctaText}>← Back to Welcome</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 28 },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 24,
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
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 24 },
  iconBox: {
    width: 56,
    height: 56,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
    borderRadius: SARAI_RADIUS.none,
  },
  heading: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
  },
  body: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 20,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
  },
  bodyMuted: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 11,
    lineHeight: 17,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 24,
  },
  cta: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 15,
    paddingHorizontal: 20,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
  },
  ctaText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#FFFFFF",
  },
});
