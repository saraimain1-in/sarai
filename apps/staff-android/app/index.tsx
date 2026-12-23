import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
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
        <Text style={styles.eyebrow}>BOOTSTRAP ERROR</Text>
        <Text style={styles.errorText}>{bootstrapError}</Text>
        <View style={styles.row}>
          <Pressable onPress={() => void refreshProfile()} style={styles.btnPrimary}>
            <Text style={styles.btnPrimaryText}>RETRY</Text>
          </Pressable>
          <Pressable onPress={() => void signOut()} style={styles.btnSecondary}>
            <Text style={styles.btnSecondaryText}>SIGN OUT</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <BrandMark size={48} color="#FFFFFF" />
      <ActivityIndicator color="#FFFFFF" style={{ marginTop: 24 }} />
      <Text style={styles.caption}>Loading Sarai Desk...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  caption: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
    marginTop: 12,
    letterSpacing: 0.8,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.6,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 8,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkOnDark,
    textAlign: "center",
    marginBottom: 20,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  btnPrimary: {
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  btnPrimaryText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  btnSecondary: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  btnSecondaryText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
  },
});
