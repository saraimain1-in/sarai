import { StyleSheet, Text, View } from "react-native";
import { SARAI_V2_COLORS } from "@sarai/shared";
import { OwnerCheckinRecordsTab } from "../../components/OwnerCheckinRecordsTab";
import { ScreenShell } from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";

/**
 * Front Desk Guest Records — strictly NO Earnings or Owner Calendar Log!
 */
export default function FrontDeskRegisterScreen() {
  const { activeHotelId } = useAppContext();
  const { fonts, lang } = useI18n();

  return (
    <ScreenShell
      scroll={false}
      header={
        <View style={styles.header}>
          <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "गेस्ट रजिस्टर" : "Guest Records"}
          </Text>
          <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
            {lang === "hi"
              ? "चेक-इन जानकारी, ID फोटो और बिल देखें"
              : "Search check-ins, view IDs & open stay bills"}
          </Text>
        </View>
      }
    >
      <OwnerCheckinRecordsTab hotelId={activeHotelId} role="front_desk" />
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
