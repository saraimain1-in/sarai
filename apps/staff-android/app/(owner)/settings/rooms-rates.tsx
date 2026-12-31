import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Plus, Trash2 } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { ConfirmModal } from "../../../components/ConfirmModal";
import { InfoTipButton } from "../../../components/InfoTipButton";
import {
  AlertBanner,
  AppHeader,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  ToggleSwitch,
} from "../../../components/ui";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

interface EditableRoom {
  id: string;
  label: string;
  originalLabel: string;
  tier: string;
  status: "vacant" | "occupied" | "cleaning" | "maintenance";
  grid_order: number;
  floor_rate_off_season: string;
  floor_rate_peak_season: string;
}

const ROOM_TIERS = ["standard", "deluxe", "suite"] as const;

export default function RoomsRatesScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId } = useAppContext();
  const { fonts, lang, t } = useI18n();

  const handleBack = () => {
    if (from === "home") {
      if (router.canGoBack()) router.back();
      router.navigate("/(owner)/home");
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/(owner)/settings");
  };

  const [rooms, setRooms] = useState<EditableRoom[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Add Room sheet
  const [addOpen, setAddOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newTier, setNewTier] = useState<(typeof ROOM_TIERS)[number]>("deluxe");
  const [newOffRate, setNewOffRate] = useState("1500");
  const [newPeakRate, setNewPeakRate] = useState("3000");

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState<EditableRoom | null>(null);

  const loadRooms = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("rooms")
      .select("id, label, tier, status, grid_order, floor_rate_off_season, floor_rate_peak_season")
      .eq("hotel_id", activeHotelId)
      .eq("is_active", true)
      .order("grid_order", { ascending: true });
    setRooms(
      (data ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        originalLabel: r.label,
        tier: r.tier,
        status: r.status,
        grid_order: r.grid_order,
        floor_rate_off_season: String(r.floor_rate_off_season),
        floor_rate_peak_season: String(r.floor_rate_peak_season),
      })),
    );
  }, [activeHotelId]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  const handleSave = async () => {
    if (!activeHotelId) return;
    setMsg(null);
    setError(null);
    setBusy(true);
    try {
      for (const r of rooms) {
        if (r.label.trim() && r.label.trim() !== r.originalLabel) {
          const { error: renErr } = await supabase.rpc("rename_room_label", {
            p_hotel_id: activeHotelId,
            p_room_id: r.id,
            p_new_label: r.label.trim(),
          });
          if (renErr) throw new Error(renErr.message);
        }
      }

      const { error: saveErr } = await supabase.rpc("update_room_floor_rates_and_order", {
        p_hotel_id: activeHotelId,
        p_rooms: rooms.map((r, idx) => ({
          id: r.id,
          tier: r.tier,
          grid_order: idx,
          floor_rate_off_season: Math.max(0, Number(r.floor_rate_off_season) || 0),
          floor_rate_peak_season: Math.max(0, Number(r.floor_rate_peak_season) || 0),
        })),
      });
      if (saveErr) throw new Error(saveErr.message);

      setMsg("Room names & minimum rates saved.");
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save room changes.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddRoom = async () => {
    if (!activeHotelId) return;
    const clean = newLabel.trim();
    if (!clean) {
      setError("Enter a room label (e.g., 111 or Cottage 2).");
      return;
    }
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: addErr } = await supabase.rpc("add_hotel_room", {
        p_hotel_id: activeHotelId,
        p_label: clean,
        p_tier: newTier,
        p_floor_rate_off_season: Math.max(0, Number(newOffRate) || 0),
        p_floor_rate_peak_season: Math.max(0, Number(newPeakRate) || 0),
      });
      if (addErr) throw new Error(addErr.message);

      setNewLabel("");
      setAddOpen(false);
      setMsg(`Room ${clean} added with a Wall QR ready to print.`);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add room.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDoNotBook = async (r: EditableRoom) => {
    if (!activeHotelId || r.status === "occupied") return;
    const nextStatus = r.status === "maintenance" ? "vacant" : "maintenance";
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: stErr } = await supabase.rpc("set_room_status", {
        p_hotel_id: activeHotelId,
        p_room_id: r.id,
        p_status: nextStatus,
      });
      if (stErr) throw new Error(stErr.message);
      setMsg(
        nextStatus === "maintenance"
          ? `Room ${r.label} marked Do Not Book.`
          : `Room ${r.label} is open for check-ins again.`,
      );
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update room status.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!activeHotelId || !archiveTarget) return;
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      const { error: arcErr } = await supabase.rpc("archive_hotel_room", {
        p_hotel_id: activeHotelId,
        p_room_id: archiveTarget.id,
        p_reason: "Removed from Edit Rooms",
      });
      if (arcErr) throw new Error(arcErr.message);
      setMsg(`Room ${archiveTarget.label} removed from grid (past stays kept).`);
      setArchiveTarget(null);
      await loadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove room.");
      setArchiveTarget(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "कमरे और न्यूनतम किराया" : "Rooms & Minimum Rates"}
          subtitle="Silent owner alert only if checked in below this minimum"
          onBack={handleBack}
          right={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <InfoTipButton
                title={t("info.roomsTitle")}
                body={t("info.roomsBody")}
                variant="light"
              />
              <Button
                label="+ Room"
                variant="primary"
                size="sm"
                fullWidth={false}
                leftIcon={<Plus size={14} color={SARAI_V2_COLORS.white} />}
                onPress={() => setAddOpen(true)}
              />
            </View>
          }
        />
      }
      footer={
        <Button
          label={busy ? "Saving..." : "Save Room Rates"}
          variant="primary"
          size="lg"
          loading={busy}
          onPress={() => void handleSave()}
        />
      }
    >
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}
      {error ? <AlertBanner tone="red" title={error} onPress={() => setError(null)} /> : null}

      {rooms.map((r) => (
        <Card key={r.id}>
          <View style={styles.cardTop}>
            <View style={{ flex: 1 }}>
              <Input
                label="Room Name / Number"
                value={r.label}
                onChangeText={(v) =>
                  setRooms((prev) =>
                    prev.map((x) => (x.id === r.id ? { ...x, label: v } : x)),
                  )
                }
              />
            </View>
            <Pressable
              onPress={() => setArchiveTarget(r)}
              disabled={r.status === "occupied"}
              style={[styles.trashBtn, r.status === "occupied" && { opacity: 0.4 }]}
              accessibilityLabel={`Remove room ${r.label}`}
            >
              <Trash2 size={16} color={SARAI_V2_COLORS.red} />
            </Pressable>
          </View>

          <View style={styles.chipRow}>
            {ROOM_TIERS.map((tier) => (
              <Pill
                key={tier}
                label={tier.charAt(0).toUpperCase() + tier.slice(1)}
                tone={r.tier === tier ? "brand" : "neutral"}
                solid={r.tier === tier}
                onPress={() =>
                  setRooms((prev) =>
                    prev.map((x) => (x.id === r.id ? { ...x, tier } : x)),
                  )
                }
              />
            ))}
          </View>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Input
                label="Off Season Min"
                prefix="₹"
                value={r.floor_rate_off_season}
                keyboardType="number-pad"
                onChangeText={(v) =>
                  setRooms((prev) =>
                    prev.map((x) =>
                      x.id === r.id
                        ? { ...x, floor_rate_off_season: v.replace(/\D/g, "") }
                        : x,
                    ),
                  )
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                label="Peak Season Min"
                prefix="₹"
                value={r.floor_rate_peak_season}
                keyboardType="number-pad"
                onChangeText={(v) =>
                  setRooms((prev) =>
                    prev.map((x) =>
                      x.id === r.id
                        ? { ...x, floor_rate_peak_season: v.replace(/\D/g, "") }
                        : x,
                    ),
                  )
                }
              />
            </View>
          </View>

          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { fontFamily: fonts.semibold }]}>
              Do Not Book (Maintenance)
            </Text>
            <ToggleSwitch
              value={r.status === "maintenance"}
              disabled={r.status === "occupied"}
              onValueChange={() => void handleToggleDoNotBook(r)}
            />
          </View>
        </Card>
      ))}

      <BottomSheet
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add New Room"
        subtitle="Creates a room + printable Wall QR automatically"
        footer={
          <Button
            label={busy ? "Adding..." : "Add Room"}
            loading={busy}
            onPress={() => void handleAddRoom()}
          />
        }
      >
        <Input
          label="Room Number / Name"
          value={newLabel}
          onChangeText={setNewLabel}
          placeholder="e.g. 111 or Cottage 2"
        />
        <View style={styles.chipRow}>
          {ROOM_TIERS.map((tier) => (
            <Pill
              key={tier}
              label={tier.charAt(0).toUpperCase() + tier.slice(1)}
              size="md"
              tone={newTier === tier ? "brand" : "neutral"}
              solid={newTier === tier}
              onPress={() => setNewTier(tier)}
            />
          ))}
        </View>
        <View style={styles.twoCol}>
          <View style={{ flex: 1 }}>
            <Input
              label="Off Season Min"
              prefix="₹"
              value={newOffRate}
              keyboardType="number-pad"
              onChangeText={(v) => setNewOffRate(v.replace(/\D/g, ""))}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              label="Peak Season Min"
              prefix="₹"
              value={newPeakRate}
              keyboardType="number-pad"
              onChangeText={(v) => setNewPeakRate(v.replace(/\D/g, ""))}
            />
          </View>
        </View>
      </BottomSheet>

      <ConfirmModal
        visible={Boolean(archiveTarget)}
        eyebrow="REMOVE ROOM"
        title={`Remove Room ${archiveTarget?.label ?? ""}?`}
        body="This hides the room from your live grid. All past check-ins and bills are safely kept."
        confirmLabel="Remove"
        declineLabel="Cancel"
        onConfirm={() => void handleConfirmArchive()}
        onDecline={() => setArchiveTarget(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  cardTop: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  trashBtn: {
    width: 44,
    height: 44,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.redSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  twoCol: { flexDirection: "row", gap: 10 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
  },
  switchLabel: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
});
