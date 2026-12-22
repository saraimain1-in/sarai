import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../lib/app-context";

/**
 * Step 2 Staff Handoff screen.
 * Reached when an invited Front Desk or Kitchen user signs in via Phone OTP with
 * 0 owner memberships and >= 1 active staff membership (prevents accidental hotel creation).
 */
export default function StaffHandoffScreen() {
  const router = useRouter();
  const { profile, signOut } = useAppContext();
  const primary = profile?.staff_memberships[0];

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(auth)/welcome");
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.darkStage}>
        <Text style={styles.eyebrow}>STAFF ACCESS RECOGNIZED</Text>
        <Text style={styles.title}>
          Assigned as {primary?.role === "kitchen" ? "Kitchen" : "Front Desk"}
        </Text>
        <Text style={styles.subtitle}>
          {primary?.hotel_name ?? "Your property"}
        </Text>
      </View>

      <View style={styles.lightSheet}>
        <Text style={styles.body}>
          Your phone number is linked to an active staff role — you will not be
          asked to create a new hotel.
        </Text>
        <Text style={styles.bodyMuted}>
          The Front Desk operational desk &amp; Kitchen KDS screens unlock in Step 2.
          Ask your Hotel Owner for your 6-digit device pairing code once Step 2
          is installed.
        </Text>

        {(profile?.staff_memberships ?? []).map((m) => (
          <View key={m.membership_id} style={styles.roleCard}>
            <Text style={styles.roleHotel}>{m.hotel_name}</Text>
            <Text style={styles.roleTag}>
              {m.role.replace("_", " ").toUpperCase()} · ACTIVE
            </Text>
          </View>
        ))}

        <Pressable onPress={() => void handleSignOut()} style={styles.signOutBtn}>
          <Text style={styles.signOutText}>SIGN OUT →</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  darkStage: {
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 28,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 10,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 26,
    letterSpacing: -0.6,
    color: "#FFFFFF",
    marginBottom: 6,
  },
  subtitle: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    padding: 24,
  },
  body: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    lineHeight: 21,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
  },
  bodyMuted: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 20,
  },
  roleCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 14,
    marginBottom: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  roleHotel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  roleTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: SARAI_COLORS.emeraldAccent,
  },
  signOutBtn: {
    marginTop: 20,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 15,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  signOutText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
});
