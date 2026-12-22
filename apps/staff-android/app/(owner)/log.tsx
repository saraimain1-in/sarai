import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CalendarDays } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";

export default function OwnerLogStubScreen() {
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>OWNER AUDIT LOG</Text>
        <Text style={styles.title}>Forensic Calendar Log</Text>
      </View>

      <View style={styles.lightSheet}>
        <View style={styles.iconBox}>
          <CalendarDays size={26} color={SARAI_COLORS.inkPrimary} />
        </View>
        <Text style={styles.heading}>Arrives in Step 4</Text>
        <Text style={styles.body}>
          The 30/60/90-day forensic timeline, tripwire resolution queue,
          1-tap false-alarm phone whitelisting, and multi-owner Telegram bot
          fan-out unlock in Step 4.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24 },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 6,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 26,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 24 },
  iconBox: {
    width: 52,
    height: 52,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
    borderRadius: SARAI_RADIUS.none,
  },
  heading: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
  },
  body: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 20,
    color: SARAI_COLORS.inkSecondary,
  },
});
