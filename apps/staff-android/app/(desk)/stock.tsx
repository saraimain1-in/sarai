import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BellRing, Pencil } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { EditMenuModal } from "../../components/EditMenuModal";
import { KitchenMenuBoard } from "../../components/KitchenMenuBoard";
import {
  AlertBanner,
  Button,
  Card,
  Input,
  ScreenShell,
  SegmentedControl,
} from "../../components/ui";
import { useAppContext } from "../../lib/app-context";
import { useI18n } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";

interface DeskRoomRow {
  id: string;
  label: string;
  originalLabel: string;
}

export default function FrontDeskStockScreen() {
  const router = useRouter();
  const { activeStaff } = useAppContext();
  const { fonts, lang } = useI18n();
  const hotelId = activeStaff?.hotel_id ?? null;

  const [tab, setTab] = useState<"kitchen" | "room_service">("kitchen");
  const [rooms, setRooms] = useState<DeskRoomRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [editMenuOpen, setEditMenuOpen] = useState(false);
  const [boardRefreshSignal, setBoardRefreshSignal] = useState(0);

  const loadRooms = useCallback(async () => {
    if (!hotelId) return;
    const { data } = await supabase
      .from("rooms")
      .select("id, label")
      .eq("hotel_id", hotelId)
      .order("grid_order", { ascending: true });
    setRooms(
      (data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
      })),
    );
  }, [hotelId]);

  useEffect(() => {
    if (tab === "room_service") void loadRooms();
  }, [loadRooms, tab]);

  const handleRenameRoom = async (r: DeskRoomRow) => {
    if (!hotelId || !r.label.trim() || r.label.trim() === r.originalLabel) return;
    const { error } = await supabase.rpc("rename_room_label", {
      p_hotel_id: hotelId,
      p_room_id: r.id,
      p_new_label: r.label.trim(),
    });
    setMsg(error ? error.message : `Renamed ${r.originalLabel} → ${r.label.trim()} (logged).`);
    await loadRooms();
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
            <Button
              label={lang === "hi" ? "बदलें" : "Edit Menu"}
              variant="soft"
              size="sm"
              fullWidth={false}
              leftIcon={<Pencil size={13} color={SARAI_V2_COLORS.brandPrimary} />}
              onPress={() => setEditMenuOpen(true)}
            />
          </View>
          <SegmentedControl
            options={[
              { value: "kitchen", label: lang === "hi" ? "किचन" : "Kitchen" },
              { value: "room_service", label: lang === "hi" ? "रूम आइटम" : "Room Items" },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>
      }
    >
      {hotelId ? (
        <KitchenMenuBoard
          hotelId={hotelId}
          role="front_desk"
          departmentFilter={tab}
          refreshSignal={boardRefreshSignal}
          footerExtra={
            tab === "room_service" ? (
              <View style={styles.footerExtras}>
                <Card>
                  <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
                    {lang === "hi"
                      ? `कमरे के नाम (${rooms.length})`
                      : `Room Labels (${rooms.length})`}
                  </Text>
                  <Text style={[styles.cardSub, { fontFamily: fonts.medium }]}>
                    {lang === "hi"
                      ? "नाम बदलने पर मालिक के लॉग में रिकॉर्ड होगा।"
                      : "Any room rename is logged for the owner."}
                  </Text>
                  {msg ? (
                    <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} />
                  ) : null}
                  {rooms.map((r) => {
                    const changed =
                      r.label.trim() !== r.originalLabel && r.label.trim().length > 0;
                    return (
                      <View key={r.id} style={styles.roomRow}>
                        <Text style={[styles.roomOrig, { fontFamily: fonts.bold }]}>
                          {r.originalLabel}
                        </Text>
                        <View style={{ flex: 1 }}>
                          <Input
                            value={r.label}
                            onChangeText={(val) =>
                              setRooms((prev) =>
                                prev.map((x) => (x.id === r.id ? { ...x, label: val } : x)),
                              )
                            }
                          />
                        </View>
                        {changed ? (
                          <Button
                            label="Save"
                            size="sm"
                            fullWidth={false}
                            onPress={() => void handleRenameRoom(r)}
                          />
                        ) : null}
                      </View>
                    );
                  })}
                </Card>

                <Button
                  label={
                    lang === "hi"
                      ? "फोन अलार्म और बैटरी जाँचें"
                      : "Check Phone Alarm & Battery Setup"
                  }
                  variant="outline"
                  size="md"
                  leftIcon={<BellRing size={15} color={SARAI_V2_COLORS.inkPrimary} />}
                  onPress={() => router.push("/hardware-spike")}
                />
              </View>
            ) : undefined
          }
        />
      ) : null}

      {hotelId ? (
        <EditMenuModal
          visible={editMenuOpen}
          hotelId={hotelId}
          role="front_desk"
          initialDepartment={tab}
          onChanged={() => setBoardRefreshSignal((n) => n + 1)}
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
  footerExtras: { marginTop: 6, gap: 12 },
  cardTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  cardSub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: -4 },
  roomRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 10,
    borderRadius: SARAI_V2_RADIUS.sm,
  },
  roomOrig: {
    width: 48,
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkSecondary,
  },
});
