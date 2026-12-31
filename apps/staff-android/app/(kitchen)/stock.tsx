import { StyleSheet, Text, View } from "react-native";
import { SARAI_V2_COLORS } from "@sarai/shared";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import { ScreenShell } from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";

/**
 * Kitchen Menu & Stock — strictly zero Edit Menu, zero prices, zero guest phones.
 */
export default function KitchenStockScreen() {
  const { activeStaff } = useAppContext();
  const { fonts, lang } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  return (
    <ScreenShell
      scroll={false}
      header={
        <View style={styles.header}>
          <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "किचन मेन्यू" : "Kitchen Menu"}
          </Text>
          <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "बंद करें, ताज़ा लगाएँ या बोलकर अपडेट करें"
              : "Mark dishes Out, Fresh, or Speak an update"}
          </Text>
        </View>
      }
    >
      {hotelId ? (
        <KitchenMenuBoard
          hotelId={hotelId}
          role="kitchen"
          departmentFilter="kitchen"
        />
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  title: { fontSize: 20, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 2 },
});
