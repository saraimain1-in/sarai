import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { BrandMark } from "../components/BrandMark";
import { useAppContext } from "../lib/app-context";
import { resolvePostAuthRoute } from "../lib/routing";

export default function GateRouter() {
  const router = useRouter();
  const {
    initializing,
    session,
    profile,
    activeHotelId,
    activeSelection,
    pairedDevice,
    pinUnlocked,
    bootstrapError,
    refreshProfile,
    signOut,
  } = useAppContext();

  useEffect(() => {
    if (initializing) return;
    if (session && !profile && bootstrapError) return;

    const target = resolvePostAuthRoute({
      hasSession: Boolean(session),
      recoverySetupCompleted: Boolean(profile?.recovery_setup_completed),
      ownerMemberships: profile?.owner_memberships ?? [],
      staffMemberships: profile?.staff_memberships ?? [],
      activeHotelId,
      activeSelection,
      pairedDevice,
      pinUnlocked,
    });

    router.replace(target);
  }, [
    activeHotelId,
    activeSelection,
    bootstrapError,
    initializing,
    pairedDevice,
    pinUnlocked,
    profile,
    router,
    session,
  ]);

  if (bootstrapError) {
    return (
      <View style={styles.root}>
        <View style={styles.errorCard}>
          <Text style={styles.eyebrow}>Could not load account</Text>
          <Text style={styles.errorText}>{bootstrapError}</Text>
          <View style={styles.row}>
            <Pressable onPress={() => void refreshProfile()} style={styles.btnPrimary}>
              <Text style={styles.btnPrimaryText}>Try Again</Text>
            </Pressable>
            <Pressable onPress={() => void signOut()} style={styles.btnSecondary}>
              <Text style={styles.btnSecondaryText}>Sign Out</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <BrandMark size={52} color={SARAI_V2_COLORS.brandPrimary} />
      <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginTop: 24 }} />
      <Text style={styles.caption}>Loading Sarai Desk...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.canvas,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  errorCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    padding: 24,
    alignItems: "center",
  },
  caption: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 12,
  },
  eyebrow: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 16,
    color: SARAI_V2_COLORS.red,
    marginBottom: 8,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
    marginBottom: 20,
    lineHeight: 20,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  btnPrimary: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  btnPrimaryText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#FFFFFF",
  },
  btnSecondary: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  btnSecondaryText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
});
