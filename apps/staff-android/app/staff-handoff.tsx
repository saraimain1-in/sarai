import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { LogOut } from "lucide-react-native";
import { SARAI_V2_COLORS } from "@sarai/shared";
import { Button, Card, Pill, ScreenShell } from "../components/ui";
import { useAppContext } from "../lib/app-context";
import { useI18n } from "../lib/i18n";

export default function StaffHandoffScreen() {
  const router = useRouter();
  const { profile, signOut } = useAppContext();
  const { fonts } = useI18n();
  const primary = profile?.staff_memberships[0];

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  return (
    <ScreenShell>
      <Card tone="brand">
        <Pill label="Staff Access Linked" tone="blue" />
        <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
          {primary?.role === "kitchen" ? "Kitchen Role" : "Front Desk Role"}
        </Text>
        <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
          {primary?.hotel_name ?? "Your Hotel"}
        </Text>
      </Card>

      <Text style={[styles.body, { fontFamily: fonts.medium }]}>
        Your phone number is linked to an active staff role — you will not be asked to create a new hotel.
      </Text>

      {(profile?.staff_memberships ?? []).map((m) => (
        <Card key={m.membership_id}>
          <View style={styles.roleRow}>
            <Text style={[styles.roleHotel, { fontFamily: fonts.bold }]}>{m.hotel_name}</Text>
            <Pill label={m.role.replace("_", " ")} tone="green" />
          </View>
        </Card>
      ))}

      <Button
        label="Open My Hotels"
        variant="primary"
        size="lg"
        onPress={() => router.replace("/portfolio-hub")}
      />
      <Button
        label="Sign Out"
        variant="outline"
        size="md"
        leftIcon={<LogOut size={15} color={SARAI_V2_COLORS.inkPrimary} />}
        onPress={() => void handleSignOut()}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 24, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 13.5, color: SARAI_V2_COLORS.inkSecondary },
  body: { fontSize: 13.5, lineHeight: 20, color: SARAI_V2_COLORS.inkSecondary },
  roleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  roleHotel: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
});
