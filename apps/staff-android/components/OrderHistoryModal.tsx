import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { FileDown, X } from "lucide-react-native";
import {
  orderHistoryResponseSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OrderHistoryResponse,
} from "@sarai/shared";
import { AlertBanner, Button, Card, Input, Pill, type PillTone } from "./ui";
import { useI18n } from "../lib/i18n";
import {
  computeOrderHistoryRange,
  formatIstShortDateTime,
} from "../lib/menu-active-updates";
import { supabase } from "../lib/supabase";

type RangePreset = "today" | "yesterday" | "7d" | "custom";

export interface OrderHistoryModalProps {
  visible: boolean;
  hotelId: string;
  hotelName?: string;
  role: "owner" | "front_desk";
  rooms?: Array<{ id: string; label: string }>;
  onClose: () => void;
}

function statusPill(status: string): { label: string; tone: PillTone } {
  switch (status) {
    case "delivered":
      return { label: "Delivered", tone: "green" };
    case "cancelled":
      return { label: "Cancelled", tone: "red" };
    case "ready":
      return { label: "Ready", tone: "blue" };
    case "preparing":
      return { label: "Preparing", tone: "amber" };
    default:
      return { label: "New", tone: "purple" };
  }
}

export function OrderHistoryModal({
  visible,
  hotelId,
  hotelName = "Sarai Hotel",
  role,
  rooms = [],
  onClose,
}: OrderHistoryModalProps) {
  const { fonts, lang } = useI18n();
  const [preset, setPreset] = useState<RangePreset>("today");
  const [customDate, setCustomDate] = useState("");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [history, setHistory] = useState<OrderHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!hotelId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const range = computeOrderHistoryRange(preset, customDate);
      const { data, error } = await supabase.rpc("get_order_history", {
        p_hotel_id: hotelId,
        p_from_date: range.fromDate,
        p_to_date: range.toDate,
        p_room_id: roomId ?? undefined,
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to load order history");
      setHistory(orderHistoryResponseSchema.parse(data));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load history");
    } finally {
      setLoading(false);
    }
  }, [hotelId, preset, customDate, roomId]);

  useEffect(() => {
    if (!visible) return;
    void loadHistory();
  }, [visible, loadHistory]);

  const showOwnerTotals = role === "owner" && history?.food_total !== null && history?.food_total !== undefined;

  const handleExportPdf = async () => {
    if (!history) return;
    setExporting(true);
    try {
      const range = computeOrderHistoryRange(preset, customDate);
      const escape = (s: string) =>
        s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
      const rowsHtml = history.orders
        .map((o) => {
          const itemsStr = o.items.map((it) => `${it.quantity} × ${it.name}`).join(", ");
          const amountCell = showOwnerTotals
            ? `<td style="text-align:right;font-weight:700;">₹${Math.round(o.total_amount).toLocaleString("en-IN")}</td>`
            : "";
          return `
            <tr>
              <td>${escape(formatIstShortDateTime(o.created_at))}</td>
              <td><b>RM ${escape(o.room_label)}</b>${o.guest_name ? `<br/><span style="color:#64748B;font-size:11px;">${escape(o.guest_name)}</span>` : ""}</td>
              <td>${escape(itemsStr || o.note || "Service request")}</td>
              <td>${escape(o.status.toUpperCase())}</td>
              ${amountCell}
            </tr>`;
        })
        .join("");

      const html = `
        <!doctype html>
        <html>
          <head>
            <meta charset="utf-8" />
            <style>
              body { font-family: system-ui, sans-serif; color: #0F172A; padding: 24px; }
              h1 { margin: 0 0 4px; font-size: 20px; }
              .meta { color: #64748B; font-size: 12px; margin-bottom: 16px; }
              .summary { display: flex; gap: 16px; margin-bottom: 16px; font-size: 13px; }
              .box { border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 14px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border-bottom: 1px solid #E2E8F0; padding: 8px 6px; text-align: left; vertical-align: top; }
              th { background: #F8FAFC; color: #475569; font-weight: 700; }
            </style>
          </head>
          <body>
            <h1>${escape(hotelName)} — Order History</h1>
            <div class="meta">${range.fromDate}${range.fromDate !== range.toDate ? ` to ${range.toDate}` : ""}</div>
            <div class="summary">
              <div class="box"><b>Orders:</b> ${history.orders_count}</div>
              ${showOwnerTotals ? `<div class="box"><b>Food Total:</b> ₹${Math.round(history.food_total!).toLocaleString("en-IN")}</div>` : ""}
              <div class="box"><b>Cancelled:</b> ${history.cancelled_count}</div>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Time</th><th>Room</th><th>Items</th><th>Status</th>
                  ${showOwnerTotals ? `<th style="text-align:right;">Total</th>` : ""}
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </body>
        </html>`;

      const { uri } = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: "Share Order History PDF" });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not export PDF");
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea} edges={["top", "left", "right", "bottom"]}>
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close Order History"
            style={styles.closeBtn}
          >
            <X size={20} color={SARAI_V2_COLORS.inkPrimary} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "ऑर्डर हिस्ट्री" : "Order History"}
            </Text>
          </View>
          <Button
            label={lang === "hi" ? "PDF" : "Export"}
            variant="outline"
            size="sm"
            fullWidth={false}
            loading={exporting}
            disabled={!history || history.orders.length === 0}
            leftIcon={<FileDown size={14} color={SARAI_V2_COLORS.inkPrimary} />}
            onPress={() => void handleExportPdf()}
          />
        </View>

        <View style={styles.filters}>
          <View style={styles.presetRow}>
            {(
              [
                { id: "today", label: lang === "hi" ? "आज" : "Today" },
                { id: "yesterday", label: lang === "hi" ? "कल" : "Yesterday" },
                { id: "7d", label: lang === "hi" ? "7 दिन" : "7 Days" },
                { id: "custom", label: lang === "hi" ? "तारीख चुनें" : "Pick Date" },
              ] as const
            ).map((p) => (
              <Pill
                key={p.id}
                label={p.label}
                size="md"
                tone={preset === p.id ? "dark" : "neutral"}
                onPress={() => setPreset(p.id)}
              />
            ))}
          </View>

          {preset === "custom" ? (
            <Input
              label="Date (YYYY-MM-DD)"
              value={customDate}
              onChangeText={setCustomDate}
              placeholder="2026-12-31"
            />
          ) : null}

          {rooms.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6 }}
            >
              <Pill
                label={lang === "hi" ? "सभी कमरे" : "All Rooms"}
                tone={roomId === null ? "brand" : "neutral"}
                solid={roomId === null}
                onPress={() => setRoomId(null)}
              />
              {rooms.map((r) => (
                <Pill
                  key={r.id}
                  label={`RM ${r.label}`}
                  tone={roomId === r.id ? "brand" : "neutral"}
                  solid={roomId === r.id}
                  onPress={() => setRoomId(r.id)}
                />
              ))}
            </ScrollView>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {errorMsg ? <AlertBanner tone="red" title={errorMsg} /> : null}

          <View style={styles.summaryRow}>
            <View style={styles.summaryBox}>
              <Text style={[styles.summaryVal, { fontFamily: fonts.extrabold }]}>
                {history?.orders_count ?? 0}
              </Text>
              <Text style={[styles.summaryLbl, { fontFamily: fonts.semibold }]}>
                {lang === "hi" ? "ऑर्डर" : "Orders"}
              </Text>
            </View>
            {showOwnerTotals ? (
              <View style={styles.summaryBox}>
                <Text
                  style={[
                    styles.summaryVal,
                    { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.green },
                  ]}
                >
                  ₹{Math.round(history!.food_total!).toLocaleString("en-IN")}
                </Text>
                <Text style={[styles.summaryLbl, { fontFamily: fonts.semibold }]}>
                  {lang === "hi" ? "खाने की रकम" : "Food Total"}
                </Text>
              </View>
            ) : null}
            <View style={styles.summaryBox}>
              <Text
                style={[
                  styles.summaryVal,
                  { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.red },
                ]}
              >
                {history?.cancelled_count ?? 0}
              </Text>
              <Text style={[styles.summaryLbl, { fontFamily: fonts.semibold }]}>
                {lang === "hi" ? "रद्द" : "Cancelled"}
              </Text>
            </View>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
            </View>
          ) : !history || history.orders.length === 0 ? (
            <Card>
              <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
                {lang === "hi"
                  ? "इस तारीख के लिए कोई ऑर्डर नहीं मिला।"
                  : "No orders found for this date range."}
              </Text>
            </Card>
          ) : (
            history.orders.map((order) => {
              const badge = statusPill(order.status);
              return (
                <Card key={order.id} tone={order.status === "cancelled" ? "red" : "default"}>
                  <View style={styles.orderTop}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.roomTitle, { fontFamily: fonts.extrabold }]}>
                        Room {order.room_label}
                        {order.guest_name ? ` · ${order.guest_name}` : ""}
                      </Text>
                      <Text style={[styles.timeText, { fontFamily: fonts.medium }]}>
                        {formatIstShortDateTime(order.created_at)}
                        {order.delivery_mode === "morning_scheduled" ? " · Morning Pre-Order" : ""}
                      </Text>
                    </View>
                    <Pill label={badge.label} tone={badge.tone} />
                  </View>

                  <View style={styles.itemsBox}>
                    {order.items.length > 0 ? (
                      order.items.map((it, idx) => (
                        <Text key={idx} style={[styles.itemLine, { fontFamily: fonts.semibold }]}>
                          {it.quantity} × {it.name}
                        </Text>
                      ))
                    ) : (
                      <Text style={[styles.itemLine, { fontFamily: fonts.semibold }]}>
                        {order.note || "Service request"}
                      </Text>
                    )}
                  </View>

                  {order.note && order.items.length > 0 ? (
                    <Text style={[styles.noteText, { fontFamily: fonts.medium }]}>
                      Note: {order.note}
                    </Text>
                  ) : null}

                  {role === "owner" ? (
                    <Text style={[styles.totalText, { fontFamily: fonts.extrabold }]}>
                      ₹{Math.round(order.total_amount).toLocaleString("en-IN")}
                    </Text>
                  ) : null}
                </Card>
              );
            })
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 18, color: SARAI_V2_COLORS.inkPrimary },
  filters: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  content: { padding: 16, gap: 10, paddingBottom: 36 },
  summaryRow: { flexDirection: "row", gap: 8 },
  summaryBox: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.lg,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    paddingVertical: 12,
    alignItems: "center",
    gap: 2,
  },
  summaryVal: { fontSize: 18, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  summaryLbl: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  center: { paddingVertical: 36, alignItems: "center" },
  emptyText: { fontSize: 13, color: SARAI_V2_COLORS.inkSecondary, textAlign: "center", paddingVertical: 10 },
  orderTop: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  roomTitle: { fontSize: 14.5, color: SARAI_V2_COLORS.inkPrimary },
  timeText: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary, marginTop: 1 },
  itemsBox: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 3,
  },
  itemLine: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  noteText: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  totalText: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary, alignSelf: "flex-end" },
});
