import { useCallback, useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as Application from "expo-application";
import * as Clipboard from "expo-clipboard";
import * as Updates from "expo-updates";
import { useRouter } from "expo-router";
import {
  BellRing,
  Building2,
  ChevronRight,
  KeyRound,
  LogOut,
  QrCode,
  ReceiptText,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type HotelPlaceCandidate,
  type PlaceProvider,
} from "@sarai/shared";
import { HotelPlaceSearchField } from "../../../components/HotelPlaceSearchField";
import { LanguageToggle } from "../../../components/LanguageToggle";
import {
  AlertBanner,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  SegmentedControl,
} from "../../../components/ui";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function OwnerSettingsScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel, refreshProfile, signOut } = useAppContext();
  const { fonts, lang } = useI18n();

  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [upiVpa, setUpiVpa] = useState("");
  const [receptionPhone, setReceptionPhone] = useState("");
  const [gstin, setGstin] = useState("");
  const [billHeaderNote, setBillHeaderNote] = useState("");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [externalPlaceId, setExternalPlaceId] = useState<string | null>(null);
  const [placeProvider, setPlaceProvider] = useState<PlaceProvider | null>(null);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [activeSeason, setActiveSeason] = useState<"off_season" | "peak_season">("off_season");
  const [diningPolicy, setDiningPolicy] = useState<
    "none" | "soft_nudge" | "tray_charge" | "dining_only"
  >("none");
  const [trayFee, setTrayFee] = useState("0");
  const [savingBilling, setSavingBilling] = useState(false);
  const [savingHotel, setSavingHotel] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [regenCode, setRegenCode] = useState<string | null>(null);
  const [otaStatus, setOtaStatus] = useState<string | null>(null);
  const [checkingOta, setCheckingOta] = useState(false);

  const handleCheckOta = async () => {
    if (Platform.OS === "web" || checkingOta) return;
    if (!Updates.isEnabled) {
      setOtaStatus("Updates disabled in this build");
      return;
    }
    setCheckingOta(true);
    setOtaStatus("Checking for update...");
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        setOtaStatus("App is up to date");
        return;
      }
      setOtaStatus("Downloading update...");
      await Updates.fetchUpdateAsync();
      setOtaStatus("Applying update...");
      await Updates.reloadAsync();
    } catch (e) {
      setOtaStatus(e instanceof Error ? e.message : "Could not check update");
    } finally {
      setCheckingOta(false);
    }
  };

  const loadHotel = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("hotels")
      .select(
        "city, address, external_place_id, place_provider, latitude, longitude, wifi_ssid, wifi_password, upi_vpa, reception_phone, gstin, bill_header_note, active_season, dining_hall_policy, room_service_tray_fee",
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
      setGstin(data.gstin ?? "");
      setBillHeaderNote(data.bill_header_note ?? "");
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

  const handleSaveBilling = async () => {
    if (!activeHotelId) return;
    setSavingBilling(true);
    setMsg(null);
    setErr(null);
    try {
      const { error } = await supabase.rpc("update_hotel_gst_settings", {
        p_hotel_id: activeHotelId,
        p_gstin: gstin.trim().toUpperCase() || undefined,
        p_bill_header_note: billHeaderNote.trim() || undefined,
      });
      if (error) throw new Error(error.message);
      setMsg("Billing & GSTIN details saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save billing details.");
    } finally {
      setSavingBilling(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!activeHotelId) return;
    setSavingHotel(true);
    setMsg(null);
    setErr(null);
    try {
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
      if (error || diningErr) {
        throw new Error(error?.message ?? diningErr?.message ?? "Save failed");
      }
      setMsg("Hotel settings saved.");
      await refreshProfile();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save settings.");
    } finally {
      setSavingHotel(false);
    }
  };

  const handleRegenerateRecovery = async () => {
    setErr(null);
    const { data, error } = await supabase.rpc("regenerate_owner_recovery_code");
    if (error || !data) {
      setErr(error?.message ?? "Could not regenerate backup code");
      return;
    }
    const res = data as unknown as { recovery_code: string };
    setRegenCode(res.recovery_code);
    await Clipboard.setStringAsync(res.recovery_code);
    setMsg("New 8-character Backup Code generated & copied.");
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  const navItems = [
    {
      label: lang === "hi" ? "कमरे और न्यूनतम किराया" : "Rooms & Minimum Rates",
      sub: "Add/edit rooms, labels & seasonal minimums",
      route: "/(owner)/settings/rooms-rates" as const,
      Icon: SlidersHorizontal,
    },
    {
      label: lang === "hi" ? "QR स्टिकर प्रिंट करें" : "Print QR Stickers",
      sub: "Room wall QRs & reception check-in poster",
      route: "/(owner)/settings/qr-print" as const,
      Icon: QrCode,
    },
    {
      label: lang === "hi" ? "स्टाफ और इनवाइट कोड" : "Staff & Invite Codes",
      sub: "Add Front Desk, Kitchen or Co-Owner",
      route: "/(owner)/settings/staff" as const,
      Icon: Users,
    },
    {
      label: lang === "hi" ? "अलर्ट और साउंड सेटिंग" : "Alerts & Sound",
      sub: "Full-screen ring, push & Telegram alerts",
      route: "/(owner)/settings/alerts" as const,
      Icon: BellRing,
    },
    {
      label: lang === "hi" ? "सुरक्षित फोन नंबर" : "Whitelisted Phones",
      sub: "Numbers exempt from vacant-room alerts",
      route: "/(owner)/settings/whitelist" as const,
      Icon: ShieldCheck,
    },
    {
      label: lang === "hi" ? "मेरे होटल" : "My Hotels",
      sub: "Switch property or add another hotel",
      route: "/portfolio-hub" as const,
      Icon: Building2,
    },
    {
      label: lang === "hi" ? "फोन बैटरी और अलार्म जाँचें" : "Check Phone Alarm & Battery",
      sub: "Make sure orders ring even when screen is off",
      route: "/hardware-spike" as const,
      Icon: BellRing,
    },
  ];

  return (
    <ScreenShell
      header={
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "सेटिंग्स" : "Settings"}
            </Text>
            <Text style={[styles.sub, { fontFamily: fonts.medium }]} numberOfLines={1}>
              {activeHotel?.hotel_name ?? "Sarai Hotel"}
            </Text>
          </View>
          <LanguageToggle variant="light" />
        </View>
      }
    >
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}
      {err ? <AlertBanner tone="red" title={err} onPress={() => setErr(null)} /> : null}

      {/* Navigation List Card */}
      <Card padding={0} style={{ overflow: "hidden" }}>
        {navItems.map(({ label, sub, route, Icon }, idx) => (
          <Pressable
            key={route}
            onPress={() => router.push(route)}
            style={({ pressed }) => [
              styles.navRow,
              idx > 0 && styles.navDivider,
              pressed && { backgroundColor: SARAI_V2_COLORS.subtle },
            ]}
          >
            <View style={styles.navIcon}>
              <Icon size={17} color={SARAI_V2_COLORS.brandPrimary} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.navTitle, { fontFamily: fonts.bold }]}>{label}</Text>
              <Text style={[styles.navSub, { fontFamily: fonts.medium }]} numberOfLines={1}>
                {sub}
              </Text>
            </View>
            <ChevronRight size={17} color={SARAI_V2_COLORS.inkMuted} />
          </Pressable>
        ))}
      </Card>

      {/* GSTIN & Bill Header Card */}
      <Card>
        <View style={styles.sectionHead}>
          <ReceiptText size={16} color={SARAI_V2_COLORS.brandPrimary} />
          <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "GSTIN और बिल हेडर" : "GSTIN & Bill Header"}
          </Text>
        </View>
        <Input
          label="Hotel GSTIN (Optional)"
          value={gstin}
          onChangeText={(v) => setGstin(v.toUpperCase().slice(0, 15))}
          autoCapitalize="characters"
          placeholder="05ABCDE1234F1Z5"
        />
        <Input
          label="Bill Header / Address Note"
          value={billHeaderNote}
          onChangeText={setBillHeaderNote}
          placeholder="e.g. Opp. Eco Park, Dhanaulti"
        />
        <Button
          label={lang === "hi" ? "बिलिंग जानकारी सेव करें" : "Save Billing Details"}
          variant="outline"
          size="md"
          loading={savingBilling}
          onPress={() => void handleSaveBilling()}
        />
      </Card>

      {/* Hotel & Season Settings Card */}
      <Card>
        <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
          {lang === "hi" ? "होटल और सीज़न सेटिंग्स" : "Hotel & Season Settings"}
        </Text>
        <SegmentedControl
          options={[
            { value: "off_season", label: "Off Season" },
            { value: "peak_season", label: "Peak Season" },
          ]}
          value={activeSeason}
          onChange={setActiveSeason}
        />
        <Input label="Wi-Fi Name" value={wifiSsid} onChangeText={setWifiSsid} />
        <Input label="Wi-Fi Password" value={wifiPassword} onChangeText={setWifiPassword} />
        <Input label="Reception Phone" value={receptionPhone} onChangeText={setReceptionPhone} />
        <Input
          label="UPI ID (Optional)"
          value={upiVpa}
          onChangeText={setUpiVpa}
          autoCapitalize="none"
        />

        <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>
          Hotel Map Location
        </Text>
        <HotelPlaceSearchField
          cityBias={city}
          selectedPin={{ externalPlaceId, placeProvider, latitude, longitude }}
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

        <Text style={[styles.fieldLabel, { fontFamily: fonts.semibold }]}>
          Dining Hall Guidance (Full Meals)
        </Text>
        <View style={styles.chipWrap}>
          {(
            [
              { id: "none", label: "Off" },
              { id: "soft_nudge", label: "Soft Nudge" },
              { id: "tray_charge", label: "Tray Charge" },
              { id: "dining_only", label: "Dining Only" },
            ] as const
          ).map((opt) => (
            <Pill
              key={opt.id}
              label={opt.label}
              size="md"
              tone={diningPolicy === opt.id ? "brand" : "neutral"}
              solid={diningPolicy === opt.id}
              onPress={() => setDiningPolicy(opt.id)}
            />
          ))}
        </View>
        {diningPolicy === "tray_charge" ? (
          <Input
            label="Tray Fee (₹)"
            prefix="₹"
            value={trayFee}
            onChangeText={(v) => setTrayFee(v.replace(/[^0-9.]/g, ""))}
            keyboardType="decimal-pad"
            placeholder="50"
          />
        ) : null}

        <Button
          label={lang === "hi" ? "होटल सेटिंग्स सेव करें" : "Save Hotel Settings"}
          variant="primary"
          size="md"
          loading={savingHotel}
          onPress={() => void handleSaveSettings()}
        />
      </Card>

      {/* Account & Backup Card */}
      <Card>
        <View style={styles.sectionHead}>
          <KeyRound size={16} color={SARAI_V2_COLORS.inkPrimary} />
          <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "बैकअप कोड और अकाउंट" : "Backup Code & Account"}
          </Text>
        </View>
        <Text style={[styles.navSub, { fontFamily: fonts.medium }]}>
          Use this 8-character code to recover your hotel if you ever lose your SIM.
        </Text>
        {regenCode ? (
          <View style={styles.codeBox}>
            <Text style={[styles.codeText, { fontFamily: fonts.extrabold }]}>{regenCode}</Text>
          </View>
        ) : null}
        <Button
          label={lang === "hi" ? "नया बैकअप कोड बनाएं" : "Generate New Backup Code"}
          variant="outline"
          size="md"
          onPress={() => void handleRegenerateRecovery()}
        />
        <Button
          label={lang === "hi" ? "लॉग आउट" : "Sign Out"}
          variant="danger"
          size="md"
          leftIcon={<LogOut size={15} color={SARAI_V2_COLORS.red} />}
          onPress={() => void handleSignOut()}
        />
        <Text style={[styles.buildMeta, { fontFamily: fonts.medium }]}>
          {`v${Application.nativeApplicationVersion ?? "0.2.0"} · ${Platform.OS === "web" ? "web" : (Updates.channel ?? "local")} · OTA: ${Platform.OS === "web" ? "n/a" : (Updates.updateId?.slice(0, 8) ?? "embedded")}`}
        </Text>
        {Platform.OS !== "web" ? (
          <View style={styles.otaRow}>
            <Pressable
              onPress={() => void handleCheckOta()}
              disabled={checkingOta}
              style={({ pressed }) => [styles.otaBtn, pressed && { opacity: 0.7 }]}
            >
              <Text style={[styles.otaBtnText, { fontFamily: fonts.bold }]}>
                {checkingOta ? "Checking..." : "Check for Update"}
              </Text>
            </Pressable>
            {otaStatus ? (
              <Text style={[styles.otaStatusText, { fontFamily: fonts.medium }]}>
                {otaStatus}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Card>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    gap: 10,
  },
  title: { fontSize: 21, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  navDivider: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
  },
  navIcon: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  navTitle: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  navSub: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  fieldLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 4 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  codeBox: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 12,
    alignItems: "center",
  },
  codeText: { fontSize: 20, letterSpacing: 3, color: SARAI_V2_COLORS.brandPrimary },
  buildMeta: {
    fontSize: 10.5,
    color: SARAI_V2_COLORS.inkMuted,
    textAlign: "center",
    marginTop: 4,
  },
  otaRow: {
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  otaBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: SARAI_V2_RADIUS.sm,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
  },
  otaBtnText: {
    fontSize: 11,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  otaStatusText: {
    fontSize: 10.5,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
  },
});
