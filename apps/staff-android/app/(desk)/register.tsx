import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS } from "@sarai/shared";
import { OwnerCheckinRecordsTab } from "../../components/OwnerCheckinRecordsTab";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";

export default function FrontDeskRegisterScreen() {
  const { activeHotelId } = useAppContext();
  const { t } = useI18n();

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>{t("m6.registerEyebrow")}</Text>
        <Text style={styles.title}>{t("m6.registerTitle")}</Text>
        <Text style={styles.sub}>{t("m6.registerSubtitle")}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <OwnerCheckinRecordsTab hotelId={activeHotelId} role="front_desk" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  header: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.hairlineDark,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.5,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 22,
    color: "#FFFFFF",
    letterSpacing: -0.4,
  },
  sub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    color: "#A1A1AA",
    marginTop: 2,
  },
});
