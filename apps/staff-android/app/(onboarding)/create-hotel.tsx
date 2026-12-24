import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  hotelWizardInputSchema,
  type HotelPlaceCandidate,
  type PlaceProvider,
  type RoomSetupItem,
} from "@sarai/shared";
import { HotelPlaceSearchField } from "../../components/HotelPlaceSearchField";
import { useAppContext } from "../../lib/app-context";
import {
  buildRoomsFromPreset,
  validateUniqueRoomLabels,
  type RoomPresetId,
} from "../../lib/room-presets";
import { supabase } from "../../lib/supabase";

export default function CreateHotelScreen() {
  const router = useRouter();
  const { refreshProfile, selectHotel, profile } = useAppContext();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [city, setCity] = useState("Dhanaulti");
  const [stateName, setStateName] = useState("Uttarakhand");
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
  const [roomCount, setRoomCount] = useState("10");
  const [rooms, setRooms] = useState<RoomSetupItem[]>(() =>
    buildRoomsFromPreset("numeric_101", 10, 1500, 3000),
  );

  const [activeSeason, setActiveSeason] = useState<"off_season" | "peak_season">(
    "off_season",
  );
  const [defaultOff, setDefaultOff] = useState("1500");
  const [defaultPeak, setDefaultPeak] = useState("3000");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (nextPreset: RoomPresetId, countRaw: string) => {
    setPreset(nextPreset);
    setRoomCount(countRaw);
    const parsedCount = Number.parseInt(countRaw, 10);
    if (!Number.isFinite(parsedCount) || parsedCount < 1) return;
    setRooms(
      buildRoomsFromPreset(
        nextPreset,
        Math.min(50, parsedCount),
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

  const handleNext = () => {
    setError(null);
    if (step === 1) {
      if (name.trim().length < 2) {
        setError("Enter your hotel name.");
        return;
      }
      if (city.trim().length < 2) {
        setError("Enter city or corridor (e.g. Dhanaulti).");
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
      state: stateName.trim() || "Uttarakhand",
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
      if (router.canDismiss()) {
        router.dismissAll();
      }
      router.replace("/(owner)/home");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create hotel");
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: 32 }}>
        <View style={styles.darkStage}>
          <View style={styles.headerRow}>
            <Pressable
              onPress={() =>
                step > 1
                  ? setStep((step - 1) as 1 | 2)
                  : router.canGoBack()
                    ? router.back()
                    : router.replace("/")
              }
              style={styles.backBtn}
            >
              <ArrowLeft size={18} color="#FFFFFF" />
            </Pressable>
            <Text style={styles.stepTag}>STEP 0{step} / 03</Text>
          </View>

          <Text style={styles.eyebrow}>ADD NEW HOTEL</Text>
          <Text style={styles.title}>
            {step === 1
              ? "Tell us about your hotel"
              : step === 2
                ? "Configure room matrix"
                : "Set seasonal floor rates"}
          </Text>
        </View>

        <View style={styles.lightSheet}>
          {step === 1 ? (
            <>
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

              <Text style={styles.label}>HOTEL NAME *</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="Hotel Midway Dhanaulti"
                placeholderTextColor="#A1A1AA"
              />

              <Text style={styles.label}>CITY / CORRIDOR *</Text>
              <TextInput
                style={styles.input}
                value={city}
                onChangeText={setCity}
                placeholder="Dhanaulti"
                placeholderTextColor="#A1A1AA"
              />

              <Text style={styles.label}>ADDRESS</Text>
              <TextInput
                style={styles.input}
                value={address}
                onChangeText={setAddress}
                placeholder="Main Chamba Road, Dhanaulti"
                placeholderTextColor="#A1A1AA"
              />

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>WI-FI SSID</Text>
                  <TextInput
                    style={styles.input}
                    value={wifiSsid}
                    onChangeText={setWifiSsid}
                    placeholder="Midway-5G"
                    placeholderTextColor="#A1A1AA"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>WI-FI PASSWORD</Text>
                  <TextInput
                    style={styles.input}
                    value={wifiPassword}
                    onChangeText={setWifiPassword}
                    placeholder="Optional"
                    placeholderTextColor="#A1A1AA"
                  />
                </View>
              </View>

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>RECEPTION PHONE</Text>
                  <TextInput
                    style={styles.input}
                    value={receptionPhone}
                    onChangeText={setReceptionPhone}
                    placeholder="9800000001"
                    placeholderTextColor="#A1A1AA"
                    keyboardType="phone-pad"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>UPI VPA</Text>
                  <TextInput
                    style={styles.input}
                    value={upiVpa}
                    onChangeText={setUpiVpa}
                    placeholder="midway@upi"
                    placeholderTextColor="#A1A1AA"
                    autoCapitalize="none"
                  />
                </View>
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable onPress={handleNext} style={styles.cta}>
                <Text style={styles.ctaText}>Continue to Rooms  →</Text>
              </Pressable>
            </>
          ) : step === 2 ? (
            <>
              <Text style={styles.label}>NUMBER OF ROOMS (1–50)</Text>
              <TextInput
                style={styles.inputMono}
                value={roomCount}
                onChangeText={(val) => applyPreset(preset, val.replace(/\D/g, ""))}
                keyboardType="number-pad"
                maxLength={2}
              />

              <Text style={styles.label}>NAMING PRESET</Text>
              <View style={styles.pillRow}>
                {(
                  [
                    { id: "numeric_101", label: "101–110" },
                    { id: "ground_g1", label: "G1–G10" },
                    { id: "custom", label: "CUSTOM" },
                  ] as const
                ).map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => applyPreset(item.id, roomCount)}
                    style={[
                      styles.pill,
                      preset === item.id && styles.pillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        preset === item.id && styles.pillTextActive,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>
                TAP ANY LABEL TO EDIT ({rooms.length} ROOMS · IMMUTABLE QR SHORTLINKS)
              </Text>
              <View style={styles.roomGrid}>
                {rooms.map((room, idx) => (
                  <TextInput
                    key={idx}
                    style={styles.roomChipInput}
                    value={room.label}
                    onChangeText={(next) =>
                      setRooms((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, label: next } : r)),
                      )
                    }
                    maxLength={10}
                  />
                ))}
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable onPress={handleNext} style={styles.cta}>
                <Text style={styles.ctaText}>Continue to Floor Rates  →</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={styles.label}>ACTIVE SEASON</Text>
              <View style={styles.pillRow}>
                {(
                  [
                    { id: "off_season", label: "OFF-SEASON" },
                    { id: "peak_season", label: "PEAK SEASON" },
                  ] as const
                ).map((s) => (
                  <Pressable
                    key={s.id}
                    onPress={() => setActiveSeason(s.id)}
                    style={[
                      styles.pill,
                      activeSeason === s.id && styles.pillActive,
                    ]}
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

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>OFF-SEASON FLOOR (₹)</Text>
                  <TextInput
                    style={styles.inputMono}
                    value={defaultOff}
                    onChangeText={setDefaultOff}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>PEAK FLOOR (₹)</Text>
                  <TextInput
                    style={styles.inputMono}
                    value={defaultPeak}
                    onChangeText={setDefaultPeak}
                    keyboardType="number-pad"
                  />
                </View>
              </View>

              <Pressable onPress={applyGlobalFloorRates} style={styles.applyBtn}>
                <Text style={styles.applyBtnText}>
                  APPLY TO ALL {rooms.length} ROOMS
                </Text>
              </Pressable>

              <Text style={styles.hint}>
                Check-ins below the active floor tariff succeed for Front Desk
                while silently firing a Crimson alert to your phone.
              </Text>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                disabled={loading}
                onPress={() => void handleCreateHotel()}
                style={[styles.cta, loading && { opacity: 0.6 }]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.ctaText}>
                    Launch {rooms.length} Rooms &amp; QRs  →
                  </Text>
                )}
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 24 },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 24,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  stepTag: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
    fontVariant: ["tabular-nums"],
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 6,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 26,
    letterSpacing: -0.7,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 24 },
  label: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.3,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  inputMono: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
    fontVariant: ["tabular-nums"],
  },
  twoCol: { flexDirection: "row", gap: 10 },
  pillRow: { flexDirection: "row", gap: 8, marginBottom: 16, flexWrap: "wrap" },
  pill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: SARAI_RADIUS.none,
  },
  pillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  pillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  pillTextActive: { color: "#FFFFFF" },
  roomGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 18,
  },
  roomChipInput: {
    width: "18%",
    minWidth: 56,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
    fontVariant: ["tabular-nums"],
  },
  applyBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 10,
    alignItems: "center",
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  applyBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  hint: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 18,
  },
  error: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 12,
  },
  cta: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 16,
    paddingHorizontal: 22,
    alignSelf: "flex-start",
    borderRadius: SARAI_RADIUS.none,
  },
  ctaText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: "#FFFFFF",
  },
});
