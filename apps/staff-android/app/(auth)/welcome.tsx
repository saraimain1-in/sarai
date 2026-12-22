import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Building2 } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { BrandMark } from "../../components/BrandMark";

export default function WelcomeScreen() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topRow}>
        <Text style={styles.wordmark}>SARAI DESK</Text>
        <BrandMark size={32} color="#FFFFFF" />
      </View>

      <View style={styles.centerArt}>
        <View style={styles.iconFrame}>
          <Building2 size={72} color="#3F3F46" strokeWidth={1.2} />
        </View>
        <Text style={styles.kicker}>PILOT · DHANAULTI CORRIDOR</Text>
      </View>

      <View style={styles.bottom}>
        <Text style={styles.eyebrow}>FOR INDEPENDENT HOTEL OWNERS</Text>
        <Text style={styles.headline}>Manage your hotel{"\n"}smartly.</Text>
        <Text style={styles.sub}>
          Live occupancy, room-service QR intercom, and cash-pilferage alerts —
          completely outside GST/accounting books.
        </Text>

        <Pressable
          onPress={() => router.push("/(auth)/phone-otp")}
          style={styles.primaryBtn}
        >
          <Text style={styles.primaryBtnText}>Get Started  →</Text>
        </Pressable>

        <Pressable
          onPress={() => router.push("/(auth)/staff-pair-stub")}
          style={styles.staffLink}
        >
          <Text style={styles.staffLinkText}>
            Staff Device? Pair with 6-Digit Code →
          </Text>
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
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 28,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  wordmark: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 2.2,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  centerArt: {
    alignItems: "center",
    justifyContent: "center",
  },
  iconFrame: {
    width: 140,
    height: 140,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    backgroundColor: SARAI_COLORS.surfaceDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 16,
  },
  kicker: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    letterSpacing: 1.6,
    color: "#52525B",
  },
  bottom: {
    gap: 0,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 10,
  },
  headline: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 34,
    lineHeight: 38,
    letterSpacing: -0.9,
    color: "#FFFFFF",
    marginBottom: 10,
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 24,
  },
  primaryBtn: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 16,
    paddingHorizontal: 22,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 18,
  },
  primaryBtnText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    letterSpacing: -0.1,
  },
  staffLink: {
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.hairlineDark,
    paddingTop: 14,
  },
  staffLinkText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
    letterSpacing: 0.4,
  },
});
