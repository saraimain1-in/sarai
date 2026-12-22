import { StyleSheet, Text, View } from "react-native";
import { SARAI_COLORS, SARAI_RADIUS, SARAI_TYPOGRAPHY } from "@sarai/shared";

export default function HealthScreen() {
  return (
    <View style={styles.root}>
      <View style={styles.card}>
        <Text style={styles.eyebrow}>
          {SARAI_TYPOGRAPHY.monoFont.toUpperCase()} // 0PX
        </Text>
        <Text style={styles.title}>SARAI DESK // FOUNDATION READY</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  card: {
    width: "100%",
    padding: 24,
    backgroundColor: SARAI_COLORS.surfaceDark,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    borderRadius: SARAI_RADIUS.none,
  },
  eyebrow: {
    color: SARAI_COLORS.inkMutedOnDark,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    marginBottom: 8,
  },
  title: {
    color: SARAI_COLORS.inkOnDark,
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 20,
    letterSpacing: -0.5,
  },
});
