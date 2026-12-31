import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, MapPin, Search, X } from "lucide-react-native";
import {
  placesSearchResponseSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type HotelPlaceCandidate,
  type PlaceProvider,
} from "@sarai/shared";
import { Button, Input } from "./ui";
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
  const { t, fonts, lang } = useI18n();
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
      <Text style={[styles.label, { fontFamily: fonts.semibold }]}>
        {lang === "hi" ? "होटल का नाम या एरिया खोजें" : "Search Hotel Name or Area"}
      </Text>
      <View style={styles.searchBox}>
        <Search size={16} color={SARAI_V2_COLORS.brandPrimary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("place.searchPlaceholder")}
          placeholderTextColor={SARAI_V2_COLORS.inkMuted}
          style={[styles.searchInput, { fontFamily: fonts.medium }]}
        />
        {loading ? (
          <ActivityIndicator size="small" color={SARAI_V2_COLORS.brandPrimary} />
        ) : query.length > 0 ? (
          <Pressable
            onPress={() => {
              setQuery("");
              setResults([]);
              setSearched(false);
            }}
            hitSlop={8}
          >
            <X size={16} color={SARAI_V2_COLORS.inkSecondary} />
          </Pressable>
        ) : null}
      </View>

      {results.length > 0 ? (
        <View style={styles.dropdown}>
          {results.map((item, idx) => (
            <Pressable
              key={item.place_id}
              onPress={() => {
                onSelectCandidate(item);
                setQuery("");
                setResults([]);
                setSearched(false);
              }}
              style={[
                styles.resultRow,
                idx === 0 && styles.resultRowFirst,
              ]}
            >
              <MapPin
                size={15}
                color={idx === 0 ? SARAI_V2_COLORS.brandPrimary : SARAI_V2_COLORS.inkMuted}
              />
              <View style={styles.resultBody}>
                <Text style={[styles.resultName, { fontFamily: fonts.bold }]} numberOfLines={1}>
                  {item.name}
                </Text>
                {item.formatted_address ? (
                  <Text style={[styles.resultAddr, { fontFamily: fonts.regular }]} numberOfLines={2}>
                    {item.formatted_address}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
        </View>
      ) : searched && !loading ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
            {provider === "manual" ? t("place.unavailable") : t("place.noResults")}
          </Text>
        </View>
      ) : null}

      {hasPin ? (
        <View style={styles.pinBar}>
          <Check size={14} color={SARAI_V2_COLORS.green} strokeWidth={2.5} />
          <Text style={[styles.pinText, { fontFamily: fonts.bold }]} numberOfLines={1}>
            {lang === "hi"
              ? `मैप पर पिन किया गया · ${selectedPin.latitude!.toFixed(4)}, ${selectedPin.longitude!.toFixed(4)}`
              : `Pinned · ${selectedPin.latitude!.toFixed(4)}° N, ${selectedPin.longitude!.toFixed(4)}° E`}
          </Text>
          <Pressable onPress={onClearPin} hitSlop={8}>
            <Text style={[styles.clearLink, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "हटाएं" : "Clear"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable
        onPress={() => setShowManual((prev) => !prev)}
        style={styles.manualToggle}
      >
        <Text style={[styles.manualToggleText, { fontFamily: fonts.semibold }]}>
          {showManual
            ? (lang === "hi" ? "मैप कोऑर्डिनेट बंद करें" : "Hide manual location")
            : (lang === "hi" ? "खुद से location डालें" : "Enter location manually")}
        </Text>
      </Pressable>

      {showManual ? (
        <View style={styles.manualBox}>
          <View style={styles.coordRow}>
            <View style={{ flex: 1 }}>
              <Input
                label="Latitude"
                value={latDraft}
                onChangeText={setLatDraft}
                placeholder="30.4270"
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label="Longitude"
                value={lngDraft}
                onChangeText={setLngDraft}
                placeholder="78.2432"
                keyboardType="decimal-pad"
              />
            </View>
          </View>
          {coordErr ? (
            <Text style={[styles.errText, { fontFamily: fonts.medium }]}>{coordErr}</Text>
          ) : null}
          <Button
            label={lang === "hi" ? "लोकेशन सेव करें" : "Save Pin"}
            variant="soft"
            size="sm"
            onPress={handleApplyManual}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  label: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    minWidth: 0,
  },
  dropdown: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    overflow: "hidden",
  },
  resultRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
  },
  resultRowFirst: {
    borderTopWidth: 0,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
  },
  resultBody: {
    flex: 1,
    gap: 1,
  },
  resultName: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  resultAddr: {
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  emptyBox: {
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    padding: 10,
  },
  emptyText: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  pinBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  pinText: {
    flex: 1,
    fontSize: 11,
    color: SARAI_V2_COLORS.green,
  },
  clearLink: {
    fontSize: 11,
    color: SARAI_V2_COLORS.red,
  },
  manualToggle: {
    alignSelf: "flex-start",
  },
  manualToggleText: {
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  manualBox: {
    gap: 8,
    paddingTop: 6,
  },
  coordRow: {
    flexDirection: "row",
    gap: 10,
  },
  errText: {
    fontSize: 11,
    color: SARAI_V2_COLORS.red,
  },
});
