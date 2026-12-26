import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS } from "@sarai/shared";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";

export default function KitchenStockScreen() {
  const { activeStaff } = useAppContext();
  const { t } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkHeader}>
        <Text style={styles.eyebrow}>{t("kitchen.stockEyebrow")}</Text>
        <Text style={styles.title}>{t("kitchen.stockTitle")}</Text>
      </View>
      {hotelId ? (
        <KitchenMenuBoard
          hotelId={hotelId}
          role="kitchen"
          departmentFilter="kitchen"
          compactHeader
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkHeader: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
});
