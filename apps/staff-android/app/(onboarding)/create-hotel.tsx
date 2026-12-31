import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { MapPin } from "lucide-react-native";
import {
  hotelWizardInputSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type HotelPlaceCandidate,
  type PlaceProvider,
  type RoomSetupItem,
} from "@sarai/shared";
import { HotelPlaceSearchField } from "../../components/HotelPlaceSearchField";
import {
  AppHeader,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  SegmentedControl,
  Stepper,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import {
  buildRoomsFromPreset,
  validateUniqueRoomLabels,
  type RoomPresetId,
} from "../../lib/room-presets";
import { supabase } from "../../lib/supabase";

const ROOM_TIERS = ["Standard", "Deluxe", "Valley View", "Family", "Suite"] as const;

export default function CreateHotelScreen() {
  const router = useRouter();
  const { refreshProfile, selectHotel, profile } = useAppContext();
  const { fonts, lang } = useI18n();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [address, setAddress] = useState("");
  const [externalPlaceId, setExternalPlaceId] = useState<string | null>(null);
  const [placeProvider, setPlaceProvider] = useState<PlaceProvider | null>(null);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [receptionPhone, setReceptionPhone] = useState(
    profile?.phone_e164?.replace(/^\+91/, "") ?? "",
  );
  const [upiVpa, setUpiVpa] = useState("");

  const [preset, setPreset] = useState<RoomPresetId>("numeric_101");
  const [rooms, setRooms] = useState<RoomSetupItem[]>(() =>
    buildRoomsFromPreset("numeric_101", 10, 1500, 3000),
  );
  const [editingRoomIdx, setEditingRoomIdx] = useState<number | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editTier, setEditTier] = useState("Deluxe");

  const [activeSeason, setActiveSeason] = useState<"off_season" | "peak_season">(
    "off_season",
  );
  const [defaultOff, setDefaultOff] = useState("1500");
  const [defaultPeak, setDefaultPeak] = useState("3000");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (nextPreset: RoomPresetId, nextCount: number) => {
    const safeCount = Math.max(1, Math.min(50, nextCount));
    setPreset(nextPreset);
    setRooms(
      buildRoomsFromPreset(
        nextPreset,
        safeCount,
        Number(defaultOff) || 1500,
        Number(defaultPeak) || 3000,
      ),
    );
  };

  const applyGlobalFloorRates = () => {
    const off = Math.max(0, Number(defaultOff) || 0);
    const peak = Math.max(0, Number(defaultPeak) || 0);
    setRooms((prev) =>
      prev.map((r) => ({
        ...r,
        floor_rate_off_season: off,
        floor_rate_peak_season: peak,
      })),
    );
  };

  const openRoomEditor = (idx: number) => {
    const room = rooms[idx];
    if (!room) return;
    setEditingRoomIdx(idx);
    setEditLabel(room.label);
    setEditTier(room.tier || "Standard");
  };

  const saveRoomEditor = () => {
    if (editingRoomIdx === null) return;
    const trimmed = editLabel.trim();
    if (!trimmed) return;
    setRooms((prev) =>
      prev.map((r, i) =>
        i === editingRoomIdx ? { ...r, label: trimmed, tier: editTier } : r,
      ),
    );
    setEditingRoomIdx(null);
  };

  const handleNext = () => {
    setError(null);
    if (step === 1) {
      if (name.trim().length < 2) {
        setError(lang === "hi" ? "अपने होटल का नाम लिखें।" : "Enter your hotel name.");
        return;
      }
      if (city.trim().length < 2) {
        setError(lang === "hi" ? "शहर का नाम लिखें।" : "Enter your hotel city.");
        return;
      }
      setStep(2);
      return;
    }

    if (step === 2) {
      const labelErr = validateUniqueRoomLabels(rooms);
      if (labelErr) {
        setError(labelErr);
        return;
      }
      setStep(3);
    }
  };

  const handleCreateHotel = async () => {
    setError(null);
    const parsed = hotelWizardInputSchema.safeParse({
      name,
      city,
      state: stateName.trim() || "India",
      corridor_zone: city.trim().toLowerCase(),
      address: address.trim() || undefined,
      wifi_ssid: wifiSsid.trim() || undefined,
      wifi_password: wifiPassword.trim() || undefined,
      reception_phone: receptionPhone.trim() || undefined,
      upi_vpa: upiVpa.trim() || undefined,
      active_season: activeSeason,
      rooms: rooms.map((r, idx) => ({ ...r, grid_order: idx })),
      ...(externalPlaceId ? { external_place_id: externalPlaceId } : {}),
      ...(placeProvider ? { place_provider: placeProvider } : {}),
      ...(latitude !== null && longitude !== null ? { latitude, longitude } : {}),
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please verify hotel details.");
      return;
    }

    setLoading(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "create_hotel_with_rooms",
        {
          p_name: parsed.data.name,
          p_city: parsed.data.city,
          p_state: parsed.data.state,
          p_corridor_zone: parsed.data.corridor_zone,
          p_address: parsed.data.address,
          p_wifi_ssid: parsed.data.wifi_ssid,
          p_wifi_password: parsed.data.wifi_password,
          p_reception_phone: parsed.data.reception_phone,
          p_upi_vpa: parsed.data.upi_vpa,
          p_active_season: parsed.data.active_season,
          p_rooms: parsed.data.rooms,
          p_external_place_id: parsed.data.external_place_id,
          p_place_provider: parsed.data.place_provider,
          p_latitude: parsed.data.latitude,
          p_longitude: parsed.data.longitude,
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Could not create hotel");
      }
      const created = data as unknown as { hotel_id: string };
      await refreshProfile();
      selectHotel(created.hotel_id);
      if (router.canDismiss()) router.dismissAll();
      router.replace("/(owner)/home");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create hotel");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenShell
      keyboardAvoiding
      header={
        <AppHeader
          title={
            step === 1
              ? (lang === "hi" ? "होटल जोड़ें" : "Add Your Hotel")
              : step === 2
                ? (lang === "hi" ? "कमरे सेट करें" : "Set Up Rooms")
                : (lang === "hi" ? "कम से कम रेट" : "Minimum Room Rates")
          }
          subtitle={
            step === 1
              ? (lang === "hi" ? "सभी जानकारी एक आसान फॉर्म में" : "All details in one simple form")
              : step === 2
                ? (lang === "hi" ? "नाम बदलने के लिए कमरे पर टैप करें" : "Tap any room to rename or set type")
                : (lang === "hi" ? "इस कम से कम रेट से नीचे चेक-इन पर ओनर को शांत अलर्ट मिलेगा" : "Silent owner alert only if checked in below this minimum")
          }
          onBack={() =>
            step > 1
              ? setStep((step - 1) as 1 | 2)
              : router.canGoBack()
                ? router.back()
                : router.replace("/portfolio-hub")
          }
          right={
            <Pill
              label={lang === "hi" ? `चरण ${step} / 3` : `Step ${step} of 3`}
              tone="brand"
            />
          }
        />
      }
      footer={
        step === 1 ? (
          <Button
            label={lang === "hi" ? "कमरे सेट करें (चरण 2) →" : "Continue to Rooms (Step 2) →"}
            variant="primary"
            size="lg"
            onPress={handleNext}
          />
        ) : step === 2 ? (
          <Button
            label={lang === "hi" ? "मिनिमम रेट सेट करें (चरण 3) →" : "Continue to Minimum Rates (Step 3) →"}
            variant="primary"
            size="lg"
            onPress={handleNext}
          />
        ) : (
          <Button
            label={
              lang === "hi"
                ? `होटल शुरू करें (${rooms.length} कमरे और QR)`
                : `Launch Hotel (${rooms.length} Rooms & QRs)`
            }
            variant="green"
            size="lg"
            loading={loading}
            onPress={() => void handleCreateHotel()}
          />
        )
      }
    >
      {error ? (
        <Text style={[styles.errorBanner, { fontFamily: fonts.semibold }]}>{error}</Text>
      ) : null}

      {step === 1 ? (
        <>
          <Card>
            <View style={styles.sectionTitleRow}>
              <MapPin size={17} color={SARAI_V2_COLORS.brandPrimary} />
              <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? "1. Google Maps पर होटल खोजें" : "1. Find Hotel on Google Maps"}
              </Text>
            </View>
            <HotelPlaceSearchField
              cityBias={city}
              selectedPin={{
                externalPlaceId,
                placeProvider,
                latitude,
                longitude,
              }}
              onSelectCandidate={(candidate: HotelPlaceCandidate) => {
                setName(candidate.name);
                if (candidate.city) setCity(candidate.city);
                if (candidate.state) setStateName(candidate.state);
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
          </Card>

          <Card>
            <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "2. होटल की जानकारी" : "2. Hotel Details"}
            </Text>
            <Input
              label={lang === "hi" ? "होटल का नाम *" : "Hotel Name *"}
              value={name}
              onChangeText={setName}
              placeholder="e.g. Midway Restaurant & Guest House"
            />
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "शहर *" : "City *"}
                  value={city}
                  onChangeText={setCity}
                  placeholder="Dhanaulti"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "राज्य" : "State"}
                  value={stateName}
                  onChangeText={setStateName}
                  placeholder="Uttarakhand"
                />
              </View>
            </View>
            <Input
              label={lang === "hi" ? "पूरा पता / लैंडमार्क" : "Full Address / Landmark"}
              value={address}
              onChangeText={setAddress}
              placeholder="Street, Landmark, Area"
              multiline
            />
          </Card>

          <Card>
            <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "3. गेस्ट Wi-Fi, फ़ोन और UPI" : "3. Guest Wi-Fi, Phone & UPI"}
            </Text>
            <Text style={[styles.helperText, { fontFamily: fonts.regular }]}>
              {lang === "hi"
                ? "हर रूम QR पेज पर अपने आप दिखेगा ताकि गेस्ट Wi-Fi के लिए कॉल न करें।"
                : "Shown on every Guest Room QR page so guests stop calling reception for Wi-Fi."}
            </Text>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "Wi-Fi नाम" : "Wi-Fi Name"}
                  hint={lang === "hi" ? "वैकल्पिक" : "Optional"}
                  value={wifiSsid}
                  onChangeText={setWifiSsid}
                  placeholder="HotelMidway_5G"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "Wi-Fi पासवर्ड" : "Wi-Fi Password"}
                  hint={lang === "hi" ? "वैकल्पिक" : "Optional"}
                  value={wifiPassword}
                  onChangeText={setWifiPassword}
                  placeholder="midway2026"
                />
              </View>
            </View>
            <Input
              label={lang === "hi" ? "रिसेप्शन फ़ोन *" : "Reception Phone *"}
              prefix="+91"
              value={receptionPhone}
              onChangeText={setReceptionPhone}
              placeholder="98000 00001"
              keyboardType="phone-pad"
            />
            <Input
              label={lang === "hi" ? "होटल UPI ID" : "Hotel UPI ID"}
              hint={lang === "hi" ? "वैकल्पिक" : "Optional"}
              value={upiVpa}
              onChangeText={setUpiVpa}
              placeholder="hotel@upi"
              autoCapitalize="none"
            />
          </Card>
        </>
      ) : step === 2 ? (
        <>
          <Card>
            <Stepper
              label={lang === "hi" ? "कुल कमरे" : "Number of Rooms"}
              value={rooms.length}
              min={1}
              max={50}
              onChange={(next) => applyPreset(preset, next)}
            />
            <View style={styles.chipWrap}>
              {[6, 10, 15, 20].map((cnt) => (
                <Pill
                  key={cnt}
                  label={lang === "hi" ? `${cnt} कमरे` : `${cnt} Rooms`}
                  tone={rooms.length === cnt ? "brand" : "neutral"}
                  solid={rooms.length === cnt}
                  size="md"
                  onPress={() => applyPreset(preset, cnt)}
                />
              ))}
            </View>
            <Text style={[styles.microLabel, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "नाम का तरीका" : "NAMING STYLE"}
            </Text>
            <View style={styles.chipWrap}>
              {(
                [
                  { id: "numeric_101", label: "101, 102, 103" },
                  { id: "ground_g1", label: "G1, G2, G3" },
                  { id: "custom", label: lang === "hi" ? "कस्टम" : "Custom" },
                ] as const
              ).map((item) => (
                <Pill
                  key={item.id}
                  label={item.label}
                  tone={preset === item.id ? "brand" : "neutral"}
                  size="md"
                  onPress={() => applyPreset(item.id, rooms.length)}
                />
              ))}
            </View>
          </Card>

          <Card>
            <View style={styles.matrixHeader}>
              <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? `कमरे (${rooms.length})` : `Rooms (${rooms.length})`}
              </Text>
              <Text style={[styles.tapHint, { fontFamily: fonts.semibold }]}>
                {lang === "hi" ? "बदलने के लिए टैप करें" : "Tap to edit"}
              </Text>
            </View>
            <View style={styles.matrixGrid}>
              {rooms.map((room, idx) => (
                <Pressable
                  key={idx}
                  onPress={() => openRoomEditor(idx)}
                  style={({ pressed }) => [styles.roomTile, pressed && { opacity: 0.78 }]}
                >
                  <View style={styles.roomTileTop}>
                    <Text style={[styles.roomTileNum, { fontFamily: fonts.extrabold }]}>
                      {room.label}
                    </Text>
                    <Pill label={room.tier || "Standard"} tone="neutral" />
                  </View>
                  <Text style={[styles.roomTileSub, { fontFamily: fonts.regular }]}>
                    {lang === "hi" ? "नाम या प्रकार बदलें" : "Edit name / type"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Card>

          <BottomSheet
            visible={editingRoomIdx !== null}
            onClose={() => setEditingRoomIdx(null)}
            title={lang === "hi" ? "कमरे की जानकारी बदलें" : "Edit Room"}
            footer={
              <Button
                label={lang === "hi" ? "सेव करें" : "Save Room"}
                variant="primary"
                size="lg"
                onPress={saveRoomEditor}
              />
            }
          >
            <Input
              label={lang === "hi" ? "कमरे का नाम / नंबर" : "Room Name / Number"}
              value={editLabel}
              onChangeText={setEditLabel}
              maxLength={10}
              autoFocus
            />
            <Text style={[styles.microLabel, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "कमरे का प्रकार" : "ROOM TYPE"}
            </Text>
            <View style={styles.chipWrap}>
              {ROOM_TIERS.map((tier) => (
                <Pill
                  key={tier}
                  label={tier}
                  tone={editTier.toLowerCase() === tier.toLowerCase() ? "brand" : "neutral"}
                  solid={editTier.toLowerCase() === tier.toLowerCase()}
                  size="md"
                  onPress={() => setEditTier(tier)}
                />
              ))}
            </View>
          </BottomSheet>
        </>
      ) : (
        <>
          <Card>
            <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "अभी कौन सा सीज़न चल रहा है?" : "Which season is active right now?"}
            </Text>
            <SegmentedControl
              options={[
                { value: "off_season", label: lang === "hi" ? "ऑफ़ सीज़न (अभी)" : "Off Season (Now)" },
                { value: "peak_season", label: lang === "hi" ? "पीक सीज़न" : "Peak Season" },
              ]}
              value={activeSeason}
              onChange={setActiveSeason}
            />
          </Card>

          <Card>
            <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "सभी कमरों के लिए डिफ़ॉल्ट रेट" : "Set Default Minimum Rate"}
            </Text>
            <View style={styles.twoCol}>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "ऑफ़-सीज़न मिनिमम (₹)" : "Off-Season Min (₹)"}
                  value={defaultOff}
                  onChangeText={(txt) => setDefaultOff(txt.replace(/\D/g, ""))}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Input
                  label={lang === "hi" ? "पीक-सीज़न मिनिमम (₹)" : "Peak Min (₹)"}
                  value={defaultPeak}
                  onChangeText={(txt) => setDefaultPeak(txt.replace(/\D/g, ""))}
                  keyboardType="number-pad"
                />
              </View>
            </View>
            <Button
              label={
                lang === "hi"
                  ? `सभी ${rooms.length} कमरों पर लागू करें`
                  : `Apply to All ${rooms.length} Rooms`
              }
              variant="soft"
              size="md"
              onPress={applyGlobalFloorRates}
            />
          </Card>

          <Card>
            <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "हर कमरे का रेट" : "Per-Room Minimum Rates"}
            </Text>
            {rooms.map((room, idx) => (
              <View key={idx} style={styles.rateRow}>
                <View style={styles.rateInfo}>
                  <Text style={[styles.rateRoom, { fontFamily: fonts.bold }]}>
                    {room.label}
                  </Text>
                  <Text style={[styles.rateTier, { fontFamily: fonts.medium }]}>
                    {room.tier || "Standard"}
                  </Text>
                </View>
                <View style={styles.ratePills}>
                  <Pill label={`Off ₹${room.floor_rate_off_season}`} tone="green" />
                  <Pill label={`Peak ₹${room.floor_rate_peak_season}`} tone="amber" />
                </View>
              </View>
            ))}
          </Card>
        </>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  cardTitle: {
    fontSize: 15,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  twoCol: {
    flexDirection: "row",
    gap: 10,
  },
  errorBanner: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    color: SARAI_V2_COLORS.red,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  microLabel: {
    fontSize: 11,
    letterSpacing: 0.5,
    color: SARAI_V2_COLORS.inkMuted,
  },
  matrixHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  tapHint: {
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  matrixGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  roomTile: {
    width: "48%",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    padding: 12,
    gap: 4,
  },
  roomTileTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  roomTileNum: {
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  roomTileSub: {
    fontSize: 11,
    color: SARAI_V2_COLORS.inkMuted,
  },
  rateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  rateInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rateRoom: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  rateTier: {
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  ratePills: {
    flexDirection: "row",
    gap: 6,
  },
});
