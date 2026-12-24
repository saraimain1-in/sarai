import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { MapPin, Search, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  placesSearchResponseSchema,
  type HotelPlaceCandidate,
  type PlaceProvider,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export interface SelectedHotelPin {
  externalPlaceId: string | null;
  placeProvider: PlaceProvider | null;
  latitude: number | null;
  longitude: number | null;
}

export interface HotelPlaceSearchFieldProps {
  cityBias?: string;
  selectedPin: SelectedHotelPin;
  onSelectCandidate: (candidate: HotelPlaceCandidate) => void;
  onManualCoords: (lat: number | null, lng: number | null) => void;
  onClearPin: () => void;
}

export function HotelPlaceSearchField({
  cityBias,
  selectedPin,
  onSelectCandidate,
  onManualCoords,
  onClearPin,
}: HotelPlaceSearchFieldProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<HotelPlaceCandidate[]>([]);
  const [provider, setProvider] = useState<PlaceProvider | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [latDraft, setLatDraft] = useState(
    selectedPin.latitude !== null ? String(selectedPin.latitude) : "",
  );
  const [lngDraft, setLngDraft] = useState(
    selectedPin.longitude !== null ? String(selectedPin.longitude) : "",
  );
  const [coordErr, setCoordErr] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (selectedPin.latitude !== null && selectedPin.longitude !== null) {
      setLatDraft(String(selectedPin.latitude));
      setLngDraft(String(selectedPin.longitude));
    }
  }, [selectedPin.latitude, selectedPin.longitude]);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearched(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    timerRef.current = setTimeout(async () => {
      try {
        const { data, error } = await supabase.functions.invoke("places-search", {
          body: {
            query: trimmed,
            ...(cityBias && cityBias.trim().length >= 2 ? { city_bias: cityBias.trim() } : {}),
          },
        });
        if (error || !data) {
          setResults([]);
          setProvider("manual");
          setSearched(true);
          return;
        }
        const parsed = placesSearchResponseSchema.safeParse(data);
        if (!parsed.success) {
          setResults([]);
          setProvider("manual");
          setSearched(true);
          return;
        }
        setProvider(parsed.data.provider);
        setResults(parsed.data.results);
        setSearched(true);
      } catch {
        setResults([]);
        setProvider("manual");
        setSearched(true);
      } finally {
        setLoading(false);
      }
    }, 350);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [cityBias, query]);

  const handleApplyManual = () => {
    setCoordErr(null);
    const lat = Number.parseFloat(latDraft.trim());
    const lng = Number.parseFloat(lngDraft.trim());
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setCoordErr(t("place.invalidCoords"));
      return;
    }
    onManualCoords(lat, lng);
    setShowManual(false);
  };

  const hasPin = selectedPin.latitude !== null && selectedPin.longitude !== null;

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{t("place.searchLabel")}</Text>
      <View style={styles.searchBox}>
        <Search size={14} color={SARAI_COLORS.inkSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("place.searchPlaceholder")}
          placeholderTextColor="#A1A1AA"
          style={styles.searchInput}
        />
        {loading ? (
          <ActivityIndicator size="small" color={SARAI_COLORS.inkPrimary} />
        ) : query.length > 0 ? (
          <Pressable
            onPress={() => {
              setQuery("");
              setResults([]);
              setSearched(false);
            }}
            hitSlop={8}
          >
            <X size={14} color={SARAI_COLORS.inkSecondary} />
          </Pressable>
        ) : null}
      </View>

      {results.length > 0 ? (
        <View style={styles.dropdown}>
          {results.map((item) => (
            <Pressable
              key={item.place_id}
              onPress={() => {
                onSelectCandidate(item);
                setQuery("");
                setResults([]);
                setSearched(false);
              }}
              style={styles.resultRow}
            >
              <View style={styles.resultTop}>
                <Text style={styles.resultName} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.providerBadge}>
                  {item.provider.toUpperCase()}
                </Text>
              </View>
              {item.formatted_address ? (
                <Text style={styles.resultAddr} numberOfLines={2}>
                  {item.formatted_address}
                </Text>
              ) : null}
              <Text style={styles.resultCoords}>
                {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : searched && !loading ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            {provider === "manual" ? t("place.unavailable") : t("place.noResults")}
          </Text>
        </View>
      ) : null}

      {results.length === 0 && !hasPin ? (
        <Text style={styles.tipText}>{t("place.shareLinkTip")}</Text>
      ) : null}

      {hasPin ? (
        <View style={styles.pinBar}>
          <MapPin size={13} color="#15803D" />
          <Text style={styles.pinText} numberOfLines={1}>
            {t("place.pinnedBadge", {
              coords: `${selectedPin.latitude!.toFixed(5)}, ${selectedPin.longitude!.toFixed(5)}`,
              provider: (selectedPin.placeProvider ?? "manual").toUpperCase(),
            })}
          </Text>
          <Pressable onPress={onClearPin} hitSlop={8}>
            <Text style={styles.clearLink}>{t("common.clear")}</Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable
        onPress={() => setShowManual((prev) => !prev)}
        style={styles.manualToggle}
      >
        <Text style={styles.manualToggleText}>
          {showManual ? t("place.hideManual") : t("place.manualToggle")}
        </Text>
      </Pressable>

      {showManual ? (
        <View style={styles.manualBox}>
          <View style={styles.coordRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.miniLbl}>LATITUDE</Text>
              <TextInput
                style={styles.miniInput}
                value={latDraft}
                onChangeText={setLatDraft}
                placeholder="e.g. 28.6139"
                placeholderTextColor="#A1A1AA"
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.miniLbl}>LONGITUDE</Text>
              <TextInput
                style={styles.miniInput}
                value={lngDraft}
                onChangeText={setLngDraft}
                placeholder="e.g. 77.2090"
                placeholderTextColor="#A1A1AA"
                keyboardType="decimal-pad"
              />
            </View>
          </View>
          {coordErr ? <Text style={styles.errText}>{coordErr}</Text> : null}
          <Pressable onPress={handleApplyManual} style={styles.applyBtn}>
            <Text style={styles.applyBtnText}>{t("place.applyPin")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FAFAFA",
    padding: 12,
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  label: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 6,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    height: 42,
    borderRadius: SARAI_RADIUS.none,
  },
  searchInput: {
    flex: 1,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    minWidth: 0,
  },
  dropdown: {
    borderWidth: 1.5,
    borderTopWidth: 0,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
  },
  resultRow: {
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
  },
  resultTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  resultName: {
    flex: 1,
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  providerBadge: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 0.8,
    color: "#FFFFFF",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  resultAddr: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  resultCoords: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9.5,
    color: "#71717A",
    marginTop: 3,
    fontVariant: ["tabular-nums"],
  },
  emptyBox: {
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FFFFFF",
    padding: 10,
  },
  emptyText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
  },
  tipText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 10.5,
    color: "#71717A",
    marginTop: 6,
    lineHeight: 14,
  },
  pinBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#15803D",
    backgroundColor: "#F0FDF4",
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 8,
  },
  pinText: {
    flex: 1,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    color: "#14532D",
    fontVariant: ["tabular-nums"],
  },
  clearLink: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    color: "#DC2626",
  },
  manualToggle: {
    marginTop: 8,
    alignSelf: "flex-start",
  },
  manualToggleText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    textDecorationLine: "underline",
  },
  manualBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: SARAI_COLORS.dividerLight,
  },
  coordRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  miniLbl: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
  },
  miniInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    height: 36,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  errText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: "#DC2626",
    marginBottom: 6,
  },
  applyBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 9,
    alignItems: "center",
  },
  applyBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
    letterSpacing: 0.7,
  },
});
