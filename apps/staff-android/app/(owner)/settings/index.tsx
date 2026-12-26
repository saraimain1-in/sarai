import { useCallback, useEffect, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Updates from "expo-updates";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  BellRing,
  Building2,
  ChevronRight,
  KeyRound,
  LogOut,
  QrCode,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS, type HotelPlaceCandidate, type PlaceProvider } from "@sarai/shared";
import { HotelPlaceSearchField } from "../../../components/HotelPlaceSearchField";
import { InfoTipButton } from "../../../components/InfoTipButton";
import { LanguageToggle } from "../../../components/LanguageToggle";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function OwnerSettingsScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel, refreshProfile, signOut } = useAppContext();
  const { t } = useI18n();

  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [upiVpa, setUpiVpa] = useState("");
  const [receptionPhone, setReceptionPhone] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [externalPlaceId, setExternalPlaceId] = useState<string | null>(null);
  const [placeProvider, setPlaceProvider] = useState<PlaceProvider | null>(null);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [activeSeason, setActiveSeason] = useState<"off_season" | "peak_season">(
    "off_season",
  );
  const [diningPolicy, setDiningPolicy] = useState<
    "none" | "soft_nudge" | "tray_charge" | "dining_only"
  >("none");
  const [trayFee, setTrayFee] = useState("0");
  const [msg, setMsg] = useState<string | null>(null);
  const [regenCode, setRegenCode] = useState<string | null>(null);

  const loadHotel = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("hotels")
      .select(
        "city, address, external_place_id, place_provider, latitude, longitude, wifi_ssid, wifi_password, upi_vpa, reception_phone, active_season, dining_hall_policy, room_service_tray_fee",
      )
      .eq("id", activeHotelId)
      .maybeSingle();
    if (data) {
      setCity(data.city ?? "");
      setAddress(data.address ?? "");
      setExternalPlaceId(data.external_place_id ?? null);
      setPlaceProvider((data.place_provider as PlaceProvider | null) ?? null);
      setLatitude(typeof data.latitude === "number" ? data.latitude : null);
      setLongitude(typeof data.longitude === "number" ? data.longitude : null);
      setWifiSsid(data.wifi_ssid ?? "");
      setWifiPassword(data.wifi_password ?? "");
      setUpiVpa(data.upi_vpa ?? "");
      setReceptionPhone(data.reception_phone ?? "");
      setActiveSeason(data.active_season);
      setDiningPolicy(
        (data.dining_hall_policy as "none" | "soft_nudge" | "tray_charge" | "dining_only") ?? "none",
      );
      setTrayFee(String(data.room_service_tray_fee ?? 0));
    }
  }, [activeHotelId]);

  useEffect(() => {
    void loadHotel();
  }, [loadHotel]);

  const handleSaveSettings = async () => {
    if (!activeHotelId) return;
    const { error } = await supabase.rpc("update_hotel_settings", {
      p_hotel_id: activeHotelId,
      p_city: city || undefined,
      p_address: address || undefined,
      p_wifi_ssid: wifiSsid || undefined,
      p_wifi_password: wifiPassword || undefined,
      p_upi_vpa: upiVpa || undefined,
      p_reception_phone: receptionPhone || undefined,
      p_active_season: activeSeason,
      p_external_place_id: externalPlaceId ?? undefined,
      p_place_provider: placeProvider ?? undefined,
      p_latitude: latitude ?? undefined,
      p_longitude: longitude ?? undefined,
    });
    const feeNum = Math.max(0, Number.parseFloat(trayFee) || 0);
    const { error: diningErr } = await supabase.rpc("update_kitchen_board_and_dining_policy", {
      p_hotel_id: activeHotelId,
      p_dining_hall_policy: diningPolicy,
      p_room_service_tray_fee: diningPolicy === "tray_charge" ? feeNum : 0,
    });
    setMsg(error?.message ?? diningErr?.message ?? "Hotel settings saved.");
    await refreshProfile();
  };

  const handleRegenerateRecovery = async () => {
    const { data, error } = await supabase.rpc("regenerate_owner_recovery_code");
    if (error || !data) {
      setMsg(error?.message ?? "Could not regenerate recovery code");
      return;
    }
    const res = data as unknown as { recovery_code: string };
    setRegenCode(res.recovery_code);
    await Clipboard.setStringAsync(res.recovery_code);
    setMsg("New 8-character Recovery Code generated & copied.");
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace("/(auth)/welcome");
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={styles.darkStage}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.eyebrow}>{t("tab.settings")} · {activeHotel?.hotel_name ?? "HOTEL"}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <InfoTipButton
                title={t("info.settingsTitle")}
                body={t("info.settingsBody")}
                variant="dark"
              />
              <LanguageToggle variant="dark" />
            </View>
          </View>
          <Text style={styles.title}>{t("settings.title")}</Text>
        </View>

        <View style={styles.lightSheet}>
          {/* QUICK NAVIGATION */}
          <Text style={styles.sectionLabel}>{t("settings.opsLabel")}</Text>
          {(
            [
              { label: t("settings.roomsRates"), sub: t("settings.roomsRatesSub"), route: "/(owner)/settings/rooms-rates", Icon: SlidersHorizontal },
              { label: t("settings.qrPrint"), sub: t("settings.qrPrintSub"), route: "/(owner)/settings/qr-print", Icon: QrCode },
              { label: t("settings.staff"), sub: t("settings.staffSub"), route: "/(owner)/settings/staff", Icon: Users },
              { label: t("settings.alerts"), sub: t("settings.alertsSub"), route: "/(owner)/settings/alerts", Icon: BellRing },
              { label: t("settings.whitelist"), sub: t("settings.whitelistSub"), route: "/(owner)/settings/whitelist", Icon: ShieldCheck },
              { label: t("settings.myHotels"), sub: t("settings.myHotelsSub"), route: "/portfolio-hub", Icon: Building2 },
              { label: t("settings.phoneCheck"), sub: t("settings.phoneCheckSub"), route: "/hardware-spike", Icon: BellRing },
            ] as const
          ).map(({ label, sub, route, Icon }) => (
            <Pressable
              key={route}
              onPress={() => router.push(route)}
              style={styles.navRow}
            >
              <View style={styles.navIcon}>
                <Icon size={16} color={SARAI_COLORS.inkPrimary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.navTitle}>{label}</Text>
                <Text style={styles.navSub}>{sub}</Text>
              </View>
              <ChevronRight size={16} color={SARAI_COLORS.inkSecondary} />
            </Pressable>
          ))}

          {/* ACTIVE SEASON & HOTEL SETTINGS */}
          <Text style={[styles.sectionLabel, { marginTop: 22 }]}>
            {t("settings.seasonLabel")}
          </Text>
          <View style={styles.pillRow}>
            {(
              [
                { id: "off_season", label: t("settings.offSeason") },
                { id: "peak_season", label: t("settings.peakSeason") },
              ] as const
            ).map((s) => (
              <Pressable
                key={s.id}
                onPress={() => setActiveSeason(s.id)}
                style={[styles.pill, activeSeason === s.id && styles.pillActive]}
              >
                <Text
                  style={[
                    styles.pillText,
                    activeSeason === s.id && styles.pillTextActive,
                  ]}
                >
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.fieldLabel}>{t("settings.wifiName")}</Text>
          <TextInput style={styles.input} value={wifiSsid} onChangeText={setWifiSsid} />

          <Text style={styles.fieldLabel}>{t("settings.wifiPassword")}</Text>
          <TextInput style={styles.input} value={wifiPassword} onChangeText={setWifiPassword} />

          <Text style={styles.fieldLabel}>{t("settings.receptionPhone")}</Text>
          <TextInput style={styles.input} value={receptionPhone} onChangeText={setReceptionPhone} />

          <Text style={styles.fieldLabel}>{t("settings.upiId")}</Text>
          <TextInput style={styles.input} value={upiVpa} onChangeText={setUpiVpa} autoCapitalize="none" />

          <Text style={[styles.sectionLabel, { marginTop: 10 }]}>
            {t("settings.locationLabel")}
          </Text>
          <HotelPlaceSearchField
            cityBias={city}
            selectedPin={{
              externalPlaceId,
              placeProvider,
              latitude,
              longitude,
            }}
            onSelectCandidate={(candidate: HotelPlaceCandidate) => {
              if (candidate.city) setCity(candidate.city);
              if (candidate.formatted_address) setAddress(candidate.formatted_address);
              setExternalPlaceId(candidate.place_id);
              setPlaceProvider(candidate.provider);
              setLatitude(candidate.latitude);
              setLongitude(candidate.longitude);
            }}
            onManualCoords={(lat, lng) => {
              setLatitude(lat);
              setLongitude(lng);
              setExternalPlaceId(null);
              setPlaceProvider(lat !== null && lng !== null ? "manual" : null);
            }}
            onClearPin={() => {
              setExternalPlaceId(null);
              setPlaceProvider(null);
              setLatitude(null);
              setLongitude(null);
            }}
          />

          <Text style={[styles.sectionLabel, { marginTop: 14 }]}>
            DINING HALL STEERING (FULL MEALS)
          </Text>
          <View style={[styles.pillRow, { flexWrap: "wrap" }]}>
            {(
              [
                { id: "none", label: "OFF (ROOM DEFAULT)" },
                { id: "soft_nudge", label: "SOFT NUDGE" },
                { id: "tray_charge", label: "TRAY CHARGE (+₹)" },
                { id: "dining_only", label: "DINING HALL ONLY" },
              ] as const
            ).map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => setDiningPolicy(opt.id)}
                style={[styles.pill, { minWidth: "46%" }, diningPolicy === opt.id && styles.pillActive]}
              >
                <Text
                  style={[
                    styles.pillText,
                    diningPolicy === opt.id && styles.pillTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {diningPolicy === "tray_charge" ? (
            <>
              <Text style={styles.fieldLabel}>ROOM-SERVICE TRAY FEE (₹)</Text>
              <TextInput
                style={styles.input}
                value={trayFee}
                onChangeText={(v) => setTrayFee(v.replace(/[^0-9.]/g, ""))}
                keyboardType="decimal-pad"
                placeholder="50"
              />
            </>
          ) : null}

          <Pressable onPress={() => void handleSaveSettings()} style={styles.primaryBtn}>
            <Text style={styles.primaryBtnText}>{t("settings.saveHotelBtn")}</Text>
          </Pressable>

          {/* RECOVERY CODE REGENERATION */}
          <View style={styles.recoveryBox}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <KeyRound size={14} color={SARAI_COLORS.inkPrimary} />
              <Text style={styles.navTitle}>{t("settings.backupTitle")}</Text>
            </View>
            <Text style={styles.navSub}>{t("settings.backupSub")}</Text>
            {regenCode ? (
              <Text style={styles.regenCode}>{regenCode}</Text>
            ) : null}
            <Pressable
              onPress={() => void handleRegenerateRecovery()}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>{t("settings.backupBtn")}</Text>
            </Pressable>
          </View>

          {msg ? <Text style={styles.msg}>{msg}</Text> : null}

          <Pressable onPress={() => void handleSignOut()} style={styles.signOutBtn}>
            <LogOut size={14} color={SARAI_COLORS.crimsonBg} />
            <Text style={styles.signOutText}>{t("common.signOut")}</Text>
          </Pressable>

          <Text style={styles.buildMeta}>
            {`v0.1.0 (b2) · ${Platform.OS === "web" ? "web" : (Updates.channel ?? "local")} · OTA: ${Platform.OS === "web" ? "n/a" : (Updates.updateId?.slice(0, 8) ?? "embedded")}`}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20 },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 26,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 20 },
  sectionLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 10,
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 13,
  },
  navIcon: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  navTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
  },
  navSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 1,
  },
  pillRow: { flexDirection: "row", gap: 8, marginBottom: 14 },
  pill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  pillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  pillTextActive: { color: "#FFFFFF" },
  fieldLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 13,
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
    letterSpacing: 0.8,
  },
  recoveryBox: {
    marginTop: 20,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 14,
  },
  regenCode: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 20,
    letterSpacing: 3,
    color: SARAI_COLORS.inkPrimary,
    marginVertical: 10,
  },
  secondaryBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  msg: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.emeraldAccent,
    marginTop: 12,
  },
  signOutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 22,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    paddingVertical: 13,
  },
  signOutText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonBg,
  },
  buildMeta: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9.5,
    color: "#71717A",
    textAlign: "center",
    marginTop: 14,
  },
});
