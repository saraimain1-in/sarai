import { useCallback, useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Camera, Check, Pencil } from "lucide-react-native";
import {
  inferMenuItemMetadata,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import { DietaryBadge } from "../../components/DietaryBadge";
import { EditMenuModal } from "../../components/EditMenuModal";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import {
  AlertBanner,
  Button,
  Card,
  ScreenShell,
  SegmentedControl,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { extractMenuFromPhotos, mergeOcrMenuItems } from "../../lib/menu-ocr";
import { supabase } from "../../lib/supabase";

interface ScannedDraftItem {
  key: string;
  selected: boolean;
  category: string;
  department: "kitchen" | "room_service";
  name: string;
  price: string;
  dietary: "veg" | "non_veg" | "egg";
  isMorningPreorderEligible: boolean;
  sortOrder: number;
}

export default function OwnerMenuScreen() {
  const { activeHotelId } = useAppContext();
  const { fonts, lang } = useI18n();

  const [activeTab, setActiveTab] = useState<"kitchen" | "room_service">("kitchen");
  const [kitchenCount, setKitchenCount] = useState(0);
  const [roomCount, setRoomCount] = useState(0);
  const [boardRefreshSignal, setBoardRefreshSignal] = useState(0);
  const [editMenuOpen, setEditMenuOpen] = useState(false);

  // Scanned paper menu review queue (shown ONLY after scanning a photo)
  const [scannedDrafts, setScannedDrafts] = useState<ScannedDraftItem[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("menu_items")
      .select("department")
      .eq("hotel_id", activeHotelId);

    let kCount = 0;
    let rCount = 0;
    for (const row of data ?? []) {
      if (row.department === "room_service") rCount += 1;
      else kCount += 1;
    }
    setKitchenCount(kCount);
    setRoomCount(rCount);
  }, [activeHotelId]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts, boardRefreshSignal]);

  const selectedScanCount = scannedDrafts.filter((d) => d.selected).length;

  const handleScanMenu = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const pickerRes = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: 8,
      base64: true,
      quality: 0.7,
    });

    if (pickerRes.canceled) return;

    const photos = (pickerRes.assets ?? [])
      .filter((asset) => Boolean(asset.base64))
      .slice(0, 8)
      .map((asset) => {
        const mimeRaw = asset.mimeType ?? "image/jpeg";
        const mimeType: "image/jpeg" | "image/png" | "image/webp" =
          mimeRaw === "image/png" || mimeRaw === "image/webp" ? mimeRaw : "image/jpeg";
        return {
          imageBase64: asset.base64!,
          mimeType,
          fileName: asset.fileName ?? undefined,
        };
      });

    if (photos.length === 0) {
      setErrorMessage("Selected image(s) could not be read. Try JPEG, PNG, or WebP.");
      return;
    }

    setOcrLoading(true);
    setOcrProgress(photos.length > 1 ? `Scan 1/${photos.length}` : "Scanning...");
    try {
      const outcome = await extractMenuFromPhotos({
        hotelId: activeHotelId,
        photos,
        onProgress: (current, total) => {
          setOcrProgress(total > 1 ? `Scan ${current}/${total}` : "Scanning...");
        },
      });

      if (!outcome.ok) {
        setErrorMessage(outcome.message);
        return;
      }

      const existingOcrItems = scannedDrafts.map((d) => ({
        category: d.category,
        department: d.department,
        name: d.name,
        price: Math.max(0, Number.parseFloat(d.price) || 0),
        dietary: d.dietary,
        is_morning_preorder_eligible: d.isMorningPreorderEligible,
      }));

      const mergedItems = mergeOcrMenuItems(existingOcrItems, outcome.items);
      const stamp = Date.now();
      const nextDrafts: ScannedDraftItem[] = mergedItems.map((item, idx) => ({
        key: `ocr-${stamp}-${idx}`,
        selected: true,
        category: item.category,
        department: item.department,
        name: item.name,
        price: String(item.price),
        dietary: item.dietary,
        isMorningPreorderEligible: item.is_morning_preorder_eligible ?? false,
        sortOrder: idx + 1,
      }));

      setScannedDrafts(nextDrafts);
      setStatusMessage(
        `Scanned ${outcome.scannedPages} page${outcome.scannedPages === 1 ? "" : "s"} — ${nextDrafts.length} item${nextDrafts.length === 1 ? "" : "s"} ready to save.`,
      );
      if (outcome.failedPages > 0) {
        setErrorMessage(
          `${outcome.failedPages} page${outcome.failedPages === 1 ? "" : "s"} failed: ${outcome.warnings.join(" | ")}`,
        );
      }
    } finally {
      setOcrLoading(false);
      setOcrProgress(null);
    }
  };

  const handleSaveScanned = async () => {
    if (!activeHotelId) return;
    setErrorMessage(null);
    setStatusMessage(null);

    const items = scannedDrafts
      .filter((d) => d.selected && d.name.trim().length > 0)
      .map((d) => {
        const meta = inferMenuItemMetadata(d.name.trim(), d.category, d.department);
        return {
          category: d.category,
          department: d.department,
          name: d.name.trim(),
          price: Math.max(0, Number.parseFloat(d.price) || 0),
          dietary: d.dietary,
          is_morning_preorder_eligible: d.isMorningPreorderEligible,
          sort_order: d.sortOrder,
          is_available: true,
          service_preference: meta.service_preference,
          pairing_role: meta.pairing_role,
          ingredient_tags: meta.ingredient_tags,
          is_core_always_on: meta.is_core_always_on,
        };
      });

    if (items.length === 0) {
      setErrorMessage("Tick at least 1 scanned item to save.");
      return;
    }

    setPublishing(true);
    try {
      const { data, error } = await supabase.rpc("bulk_upsert_menu_items", {
        p_hotel_id: activeHotelId,
        p_items: items,
      });
      if (error) throw new Error(error.message);
      const res = data as unknown as { upserted_count: number };
      setScannedDrafts([]);
      setStatusMessage(`Saved ${res.upserted_count} scanned items to live menu.`);
      setBoardRefreshSignal((n) => n + 1);
      await loadCounts();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Save failed");
    } finally {
      setPublishing(false);
    }
  };

  return (
    <ScreenShell
      scroll={false}
      header={
        <View style={styles.headerWrap}>
          <View style={styles.headerTop}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "मेन्यू और स्टॉक" : "Menu & Stock"}
            </Text>
            <View style={styles.headerActions}>
              <Button
                label={ocrLoading ? ocrProgress ?? "Scan" : lang === "hi" ? "स्कैन" : "Scan"}
                variant="outline"
                size="sm"
                fullWidth={false}
                loading={ocrLoading}
                leftIcon={<Camera size={14} color={SARAI_V2_COLORS.inkPrimary} />}
                onPress={() => void handleScanMenu()}
              />
              <Button
                label={lang === "hi" ? "बदलें" : "Edit Menu"}
                variant="soft"
                size="sm"
                fullWidth={false}
                leftIcon={<Pencil size={13} color={SARAI_V2_COLORS.brandPrimary} />}
                onPress={() => setEditMenuOpen(true)}
              />
            </View>
          </View>

          <SegmentedControl
            options={[
              {
                value: "kitchen",
                label: `${lang === "hi" ? "किचन" : "Kitchen"} (${kitchenCount})`,
              },
              {
                value: "room_service",
                label: `${lang === "hi" ? "रूम आइटम" : "Room Items"} (${roomCount})`,
              },
            ]}
            value={activeTab}
            onChange={(val) => {
              setActiveTab(val);
              setScannedDrafts([]);
              setErrorMessage(null);
            }}
          />
        </View>
      }
    >
      {statusMessage || errorMessage ? (
        <View style={styles.bannerWrap}>
          {statusMessage ? (
            <AlertBanner tone="green" title={statusMessage} onPress={() => setStatusMessage(null)} />
          ) : null}
          {errorMessage ? (
            <AlertBanner tone="red" title={errorMessage} onPress={() => setErrorMessage(null)} />
          ) : null}
        </View>
      ) : null}

      {scannedDrafts.length > 0 ? (
        <View style={styles.scanWrap}>
          <View style={styles.scanBar}>
            <Text style={[styles.scanTitle, { fontFamily: fonts.extrabold }]}>
              Scanned ({selectedScanCount} selected)
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                label="+ Pages"
                variant="outline"
                size="sm"
                fullWidth={false}
                disabled={ocrLoading}
                onPress={() => void handleScanMenu()}
              />
              <Button
                label="Discard"
                variant="danger"
                size="sm"
                fullWidth={false}
                onPress={() => setScannedDrafts([])}
              />
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.scanList}>
            {scannedDrafts.map((item) => (
              <Card key={item.key} padding={0}>
                <View style={styles.draftRow}>
                  <Pressable
                    onPress={() =>
                      setScannedDrafts((prev) =>
                        prev.map((d) =>
                          d.key === item.key ? { ...d, selected: !d.selected } : d,
                        ),
                      )
                    }
                    style={[styles.checkBox, item.selected && styles.checkBoxActive]}
                  >
                    {item.selected ? <Check size={13} color={SARAI_V2_COLORS.white} /> : null}
                  </Pressable>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <DietaryBadge dietary={item.dietary} />
                      <Text style={[styles.draftName, { fontFamily: fonts.bold }]} numberOfLines={1}>
                        {item.name}
                      </Text>
                    </View>
                    <Text style={[styles.draftMeta, { fontFamily: fonts.medium }]}>
                      {item.category} · {item.department === "room_service" ? "Room Item" : "Kitchen"}
                    </Text>
                  </View>
                  <View style={styles.priceBox}>
                    <Text style={[styles.rs, { fontFamily: fonts.bold }]}>₹</Text>
                    <TextInput
                      style={[styles.priceInput, { fontFamily: fonts.bold }]}
                      value={item.price}
                      keyboardType="number-pad"
                      onChangeText={(val) =>
                        setScannedDrafts((prev) =>
                          prev.map((d) =>
                            d.key === item.key
                              ? { ...d, price: val.replace(/[^0-9.]/g, "") }
                              : d,
                          ),
                        )
                      }
                    />
                  </View>
                </View>
              </Card>
            ))}
          </ScrollView>

          <View style={styles.scanFooter}>
            <Button
              label={`Save ${selectedScanCount} Items to Live Menu`}
              variant="primary"
              size="lg"
              loading={publishing}
              onPress={() => void handleSaveScanned()}
            />
          </View>
        </View>
      ) : activeHotelId ? (
        <KitchenMenuBoard
          hotelId={activeHotelId}
          role="owner"
          departmentFilter={activeTab}
          refreshSignal={boardRefreshSignal}
        />
      ) : null}

      {activeHotelId ? (
        <EditMenuModal
          visible={editMenuOpen}
          hotelId={activeHotelId}
          role="owner"
          initialDepartment={activeTab}
          onChanged={() => {
            setBoardRefreshSignal((n) => n + 1);
            void loadCounts();
          }}
          onClose={() => setEditMenuOpen(false)}
        />
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  headerWrap: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: { fontSize: 20, color: SARAI_V2_COLORS.inkPrimary },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  bannerWrap: { paddingHorizontal: 16, paddingTop: 10, gap: 6 },
  scanWrap: { flex: 1 },
  scanBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  scanTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  scanList: { paddingHorizontal: 16, paddingBottom: 92, gap: 8 },
  draftRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    gap: 10,
  },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  checkBoxActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  draftName: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary, flexShrink: 1 },
  draftMeta: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  priceBox: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.sm,
    paddingHorizontal: 8,
    height: 36,
    backgroundColor: SARAI_V2_COLORS.subtle,
    width: 78,
  },
  rs: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginRight: 2 },
  priceInput: { flex: 1, fontSize: 13, color: SARAI_V2_COLORS.inkPrimary, paddingVertical: 0 },
  scanFooter: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 12,
  },
});
