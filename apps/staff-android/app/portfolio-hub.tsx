import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Plus } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useAppContext } from "../lib/app-context";
import { supabase } from "../lib/supabase";

interface PortfolioHotel {
  hotel_id: string;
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
  const { selectHotel, signOut, profile } = useAppContext();
  const [hotels, setHotels] = useState<PortfolioHotel[]>([]);
  const [loading, setLoading] = useState(true);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await supabase.rpc("get_owner_portfolio_summary");
      const parsed = data as unknown as { hotels?: PortfolioHotel[] } | null;
      setHotels(parsed?.hotels ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  const handleOpenHotel = (hotelId: string) => {
    selectHotel(hotelId);
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(owner)/home");
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(auth)/welcome");
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: 28 }}>
        <View style={styles.darkStage}>
          <Text style={styles.eyebrow}>
            PORTFOLIO HUB · {profile?.full_name || "OWNER"}
          </Text>
          <Text style={styles.title}>Your Properties</Text>
          <Text style={styles.sub}>
            {hotels.length} active hotel{hotels.length === 1 ? "" : "s"} under
            this account
          </Text>
        </View>

        <View style={styles.lightSheet}>
          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} />
          ) : (
            hotels.map((hotel) => (
              <Pressable
                key={hotel.hotel_id}
                onPress={() => handleOpenHotel(hotel.hotel_id)}
                style={styles.card}
              >
                <View style={styles.cardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.hotelCity}>
                      {hotel.city.toUpperCase()} ·{" "}
                      {hotel.active_season === "peak_season" ? "PEAK" : "OFF-SEASON"}
                    </Text>
                    <Text style={styles.hotelName}>{hotel.name}</Text>
                  </View>
                  {hotel.open_alerts_count > 0 ? (
                    <View style={styles.alertBadge}>
                      <Text style={styles.alertBadgeText}>
                        {hotel.open_alerts_count} ALERT
                        {hotel.open_alerts_count === 1 ? "" : "S"}
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.okBadge}>
                      <Text style={styles.okBadgeText}>CLEAR</Text>
                    </View>
                  )}
                </View>

                <View style={styles.statsRow}>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>LOGGED REV.</Text>
                    <Text style={styles.statVal}>
                      ₹{Number(hotel.logged_revenue_today).toLocaleString("en-IN")}
                    </Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>ROOMS</Text>
                    <Text style={styles.statVal}>
                      {hotel.occupied_rooms}/{hotel.total_rooms}
                    </Text>
                  </View>
                  <View style={styles.statCell}>
                    <Text style={styles.statLabel}>ORDERS</Text>
                    <Text style={styles.statVal}>{hotel.active_orders_count}</Text>
                  </View>
                </View>
              </Pressable>
            ))
          )}

          <Pressable
            onPress={() => router.push("/(onboarding)/create-hotel")}
            style={styles.addBtn}
          >
            <Plus size={16} color="#FFFFFF" />
            <Text style={styles.addBtnText}>Add Another Hotel →</Text>
          </Pressable>

          <Pressable onPress={() => void handleSignOut()} style={styles.signOutBtn}>
            <Text style={styles.signOutText}>SIGN OUT</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 24 },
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
  card: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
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
  hotelCity: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 2,
  },
  hotelName: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    letterSpacing: -0.4,
    color: SARAI_COLORS.inkPrimary,
  },
  alertBadge: {
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: SARAI_RADIUS.none,
  },
  alertBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  okBadge: {
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: SARAI_RADIUS.none,
  },
  okBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#166534",
  },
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
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 15,
    marginTop: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  addBtnText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#FFFFFF",
  },
  signOutBtn: {
    marginTop: 14,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    borderRadius: SARAI_RADIUS.none,
  },
  signOutText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
  },
});
