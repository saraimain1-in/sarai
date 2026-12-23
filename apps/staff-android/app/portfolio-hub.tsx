import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { KeyRound, Plus, ShieldAlert, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { BrandMark } from "../components/BrandMark";
import { LanguageToggle } from "../components/LanguageToggle";
import { useAppContext } from "../lib/app-context";
import { useI18n } from "../lib/i18n";
import type { StaffMembershipSummary } from "../lib/routing";
import { supabase } from "../lib/supabase";

interface PortfolioHotel {
  hotel_id: string;
  membership_id?: string;
  name: string;
  city: string;
  active_season: "off_season" | "peak_season";
  accepting_live_orders: boolean;
  occupied_rooms: number;
  total_rooms: number;
  open_alerts_count: number;
  active_orders_count: number;
  logged_revenue_today: number;
}

export default function PortfolioHubScreen() {
  const router = useRouter();
  const {
    profile,
    refreshProfile,
    selectMembership,
    signOut,
  } = useAppContext();
  const { t } = useI18n();

  const [hotels, setHotels] = useState<PortfolioHotel[]>([]);
  const [loading, setLoading] = useState(true);

  // Join Hotel modal (6-digit code from owner)
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const [refreshed, summaryRes] = await Promise.all([
        refreshProfile(),
        supabase.rpc("get_owner_portfolio_summary"),
      ]);
      const parsed = summaryRes.data as unknown as { hotels?: PortfolioHotel[] } | null;
      const summaryHotels = parsed?.hotels ?? [];
      // Merge membership_id from profile so activeSelection matches cleanly
      const ownerMemMap = new Map(
        (refreshed?.owner_memberships ?? []).map((m) => [m.hotel_id, m.membership_id]),
      );
      setHotels(
        summaryHotels.map((h) => ({
          ...h,
          membership_id: ownerMemMap.get(h.hotel_id) ?? h.membership_id,
        })),
      );
    } finally {
      setLoading(false);
    }
  }, [refreshProfile]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  useFocusEffect(
    useCallback(() => {
      void loadPortfolio();
    }, [loadPortfolio]),
  );

  const handleOpenOwnerHotel = (hotel: PortfolioHotel) => {
    const fallbackMem = profile?.owner_memberships.find(
      (m) => m.hotel_id === hotel.hotel_id,
    )?.membership_id;
    const membershipId = hotel.membership_id ?? fallbackMem;
    if (!membershipId) return;
    selectMembership({
      membership_id: membershipId,
      hotel_id: hotel.hotel_id,
      role: "owner",
    });
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(owner)/home");
  };

  const handleOpenStaffHotel = (mem: StaffMembershipSummary) => {
    selectMembership({
      membership_id: mem.membership_id,
      hotel_id: mem.hotel_id,
      role: mem.role,
    });
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace(mem.role === "kitchen" ? "/(kitchen)/kds" : "/(desk)/home");
  };

  const handleJoinHotel = async () => {
    const clean = joinCode.replace(/[^0-9]/g, "");
    if (clean.length !== 6) {
      setJoinError("Enter the 6-digit code shared by the hotel owner.");
      return;
    }
    setJoinBusy(true);
    setJoinError(null);
    setJoinSuccess(null);
    try {
      const { data, error } = await supabase.rpc("join_hotel_with_code", {
        p_pairing_code: clean,
      });
      if (error || !data) {
        throw new Error(error?.message ?? "Invalid or expired 6-digit code.");
      }
      const res = data as unknown as {
        hotel_name: string;
        role: string;
      };
      setJoinCode("");
      setJoinSuccess(
        `Joined ${res.hotel_name} as ${res.role.replace("_", " ").toUpperCase()}.`,
      );
      setJoinOpen(false);
      await loadPortfolio();
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : "Could not join hotel. Check the code.",
      );
    } finally {
      setJoinBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(auth)/welcome");
  };

  const staffMemberships = profile?.staff_memberships ?? [];
  const totalCount = hotels.length + staffMemberships.length;
  const missingRecoveryEmail = !profile?.recovery_email;

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: 32 }}>
        <View style={styles.darkStage}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <BrandMark size={24} />
              <Text style={[styles.eyebrow, { marginBottom: 0 }]}>
                {t("hub.eyebrow")} · {(profile?.full_name || "SARAI USER").toUpperCase()}
              </Text>
            </View>
            <LanguageToggle variant="dark" />
          </View>
          <Text style={styles.title}>{t("hub.title")}</Text>
          <Text style={styles.sub}>{t("hub.sub")}</Text>
        </View>

        <View style={styles.lightSheet}>
          {joinSuccess ? (
            <View style={styles.successBox}>
              <Text style={styles.successText}>{joinSuccess}</Text>
            </View>
          ) : null}

          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 16 }} />
          ) : (
            <>
              {/* OWNER PROPERTIES */}
              {hotels.map((hotel) => (
                <Pressable
                  key={`owner-${hotel.hotel_id}`}
                  onPress={() => handleOpenOwnerHotel(hotel)}
                  style={styles.card}
                >
                  <View style={styles.cardTop}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.badgeLine}>
                        <View style={styles.ownerRolePill}>
                          <Text style={styles.ownerRoleText}>{t("hub.roleOwner")}</Text>
                        </View>
                        <Text style={styles.hotelCity}>
                          {hotel.city.toUpperCase()} ·{" "}
                          {hotel.active_season === "peak_season"
                            ? t("hub.seasonPeak")
                            : t("hub.seasonOff")}
                        </Text>
                      </View>
                      <Text style={styles.hotelName}>{hotel.name}</Text>
                    </View>
                    {hotel.open_alerts_count > 0 ? (
                      <View style={styles.alertBadge}>
                        <Text style={styles.alertBadgeText}>
                          {hotel.open_alerts_count === 1
                            ? t("hub.alertBadge", { count: hotel.open_alerts_count })
                            : t("hub.alertsBadge", { count: hotel.open_alerts_count })}
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.okBadge}>
                        <Text style={styles.okBadgeText}>{t("hub.clearBadge")}</Text>
                      </View>
                    )}
                  </View>

                  <View style={styles.statsRow}>
                    <View style={styles.statCell}>
                      <Text style={styles.statLabel}>{t("hub.statLoggedRev")}</Text>
                      <Text style={styles.statVal}>
                        ₹{Number(hotel.logged_revenue_today).toLocaleString("en-IN")}
                      </Text>
                    </View>
                    <View style={styles.statCell}>
                      <Text style={styles.statLabel}>{t("hub.statRooms")}</Text>
                      <Text style={styles.statVal}>
                        {hotel.occupied_rooms}/{hotel.total_rooms}
                      </Text>
                    </View>
                    <View style={styles.statCell}>
                      <Text style={styles.statLabel}>{t("hub.statOrders")}</Text>
                      <Text style={styles.statVal}>{hotel.active_orders_count}</Text>
                    </View>
                  </View>
                </Pressable>
              ))}

              {/* FRONT DESK / KITCHEN PROPERTIES (ZERO REVENUE / ALERTS LEAKED) */}
              {staffMemberships.map((mem) => (
                <Pressable
                  key={`staff-${mem.membership_id}`}
                  onPress={() => handleOpenStaffHotel(mem)}
                  style={styles.staffCard}
                >
                  <View style={styles.cardTop}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.badgeLine}>
                        <View
                          style={[
                            styles.staffRolePill,
                            mem.role === "kitchen" && { backgroundColor: "#15803D" },
                          ]}
                        >
                          <Text style={styles.ownerRoleText}>
                            {mem.role === "kitchen" ? t("hub.roleKitchen") : t("hub.roleFrontDesk")}
                          </Text>
                        </View>
                        {mem.city ? (
                          <Text style={styles.hotelCity}>{mem.city.toUpperCase()}</Text>
                        ) : null}
                      </View>
                      <Text style={styles.hotelName}>{mem.hotel_name}</Text>
                    </View>
                    <Text style={styles.openArrow}>{t("hub.openArrow")}</Text>
                  </View>

                  <View style={styles.statsRow}>
                    {mem.role === "front_desk" ? (
                      <View style={styles.statCell}>
                        <Text style={styles.statLabel}>{t("hub.statRooms")}</Text>
                        <Text style={styles.statVal}>
                          {mem.occupied_rooms ?? 0}/{mem.total_rooms ?? 0}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.statCell}>
                      <Text style={styles.statLabel}>
                        {mem.role === "kitchen" ? t("hub.statKitchenOrders") : t("hub.statActiveOrders")}
                      </Text>
                      <Text style={styles.statVal}>{mem.active_orders_count ?? 0}</Text>
                    </View>
                  </View>
                </Pressable>
              ))}
            </>
          )}

          {/* TWO PRIMARY ACTION CARDS: ADD HOTEL & JOIN HOTEL */}
          <Text style={styles.sectionEyebrow}>{t("hub.sectionEyebrow")}</Text>

          <Pressable
            onPress={() => router.push("/(onboarding)/create-hotel")}
            style={styles.actionCardDark}
          >
            <View style={styles.actionIconDark}>
              <Plus size={18} color="#0A0A0A" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.actionTitleDark}>{t("hub.addHotelTitle")}</Text>
              <Text style={styles.actionSubDark}>{t("hub.addHotelBody")}</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => {
              setJoinError(null);
              setJoinOpen(true);
            }}
            style={styles.actionCardLight}
          >
            <View style={styles.actionIconLight}>
              <KeyRound size={18} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.actionTitleLight}>{t("hub.joinHotelTitle")}</Text>
              <Text style={styles.actionSubLight}>{t("hub.joinHotelBody")}</Text>
            </View>
          </Pressable>

          <Pressable onPress={() => void handleSignOut()} style={styles.signOutBtn}>
            <Text style={styles.signOutText}>{t("common.signOut")}</Text>
          </Pressable>

          {/* SKIPPED EMAIL REMINDER — ALWAYS AT THE VERY END OF ALL CARDS */}
          {missingRecoveryEmail ? (
            <Pressable
              onPress={() => router.push("/(auth)/recovery-setup")}
              style={styles.recoveryReminder}
            >
              <View style={styles.recoveryTop}>
                <ShieldAlert size={16} color={SARAI_COLORS.amberBg} />
                <Text style={styles.recoveryEyebrow}>
                  {t("auth.recoveryEyebrow")}
                </Text>
              </View>
              <Text style={styles.recoveryTitle}>{t("hub.missingEmailTitle")}</Text>
              <Text style={styles.recoveryBody}>{t("hub.missingEmailBody")}</Text>
              <Text style={styles.recoveryCta}>{t("hub.missingEmailCta")}</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>

      {/* JOIN HOTEL MODAL */}
      <Modal
        visible={joinOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setJoinOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalEyebrow}>{t("hub.joinModalTitle")}</Text>
              <Pressable onPress={() => setJoinOpen(false)}>
                <X size={16} color="#FFFFFF" />
              </Pressable>
            </View>
            <View style={{ padding: 18 }}>
              <Text style={styles.modalBody}>{t("hub.joinModalSub")}</Text>
              <TextInput
                style={styles.codeInput}
                value={joinCode}
                onChangeText={(v) => setJoinCode(v.replace(/[^0-9]/g, "").slice(0, 6))}
                placeholder="000000"
                placeholderTextColor="#A1A1AA"
                keyboardType="number-pad"
                maxLength={6}
              />
              {joinError ? <Text style={styles.modalErr}>{joinError}</Text> : null}
              <Pressable
                disabled={joinBusy}
                onPress={() => void handleJoinHotel()}
                style={[styles.modalSubmit, joinBusy && { opacity: 0.6 }]}
              >
                {joinBusy ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalSubmitText}>{t("hub.joinSubmit")}</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 22 },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 6,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 28,
    letterSpacing: -0.7,
    color: "#FFFFFF",
    marginBottom: 4,
  },
  sub: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 20 },
  successBox: {
    borderWidth: 1,
    borderColor: "#15803D",
    backgroundColor: "#F0FDF4",
    padding: 12,
    marginBottom: 12,
  },
  successText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#15803D",
  },
  card: {
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 16,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  staffCard: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 16,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 14,
  },
  badgeLine: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 5 },
  ownerRolePill: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  staffRolePill: {
    backgroundColor: "#1D4ED8",
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  ownerRoleText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  hotelCity: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkSecondary,
  },
  hotelName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    letterSpacing: -0.4,
    color: SARAI_COLORS.inkPrimary,
  },
  openArrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  alertBadge: {
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  alertBadgeText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF" },
  okBadge: { backgroundColor: "#DCFCE7", paddingHorizontal: 8, paddingVertical: 4 },
  okBadgeText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#166534" },
  statsRow: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.dividerLight,
    paddingTop: 12,
  },
  statCell: { flex: 1 },
  statLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 3,
  },
  statVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  sectionEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 8,
    marginBottom: 10,
  },
  actionCardDark: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 16,
    marginBottom: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  actionIconDark: {
    width: 38,
    height: 38,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  actionTitleDark: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    color: "#FFFFFF",
  },
  actionSubDark: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: "#D4D4D8",
    marginTop: 2,
  },
  actionCardLight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    padding: 16,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  actionIconLight: {
    width: 38,
    height: 38,
    backgroundColor: SARAI_COLORS.canvasDark,
    alignItems: "center",
    justifyContent: "center",
  },
  actionTitleLight: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
  },
  actionSubLight: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  signOutBtn: {
    marginTop: 8,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
  },
  signOutText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
  },
  recoveryReminder: {
    marginTop: 18,
    borderWidth: 1.5,
    borderColor: "#D97706",
    backgroundColor: "#FFFBEB",
    padding: 16,
  },
  recoveryTop: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  recoveryEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: "#92400E",
  },
  recoveryTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  recoveryBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: "#78350F",
    marginBottom: 10,
  },
  recoveryCta: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#92400E",
    textDecorationLine: "underline",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  modalEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: "#FFFFFF",
  },
  modalBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 14,
  },
  codeInput: {
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 14,
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 26,
    letterSpacing: 8,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 12,
  },
  modalErr: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonBg,
    marginBottom: 10,
  },
  modalSubmit: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    alignItems: "center",
  },
  modalSubmitText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
    letterSpacing: 0.8,
  },
});
