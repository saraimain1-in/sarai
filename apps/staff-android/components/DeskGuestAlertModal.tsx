import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Bell, MessageCircle, Send, X } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  roomGuestAlertReadinessSchema,
  type RoomGuestAlertReadiness,
} from "@sarai/shared";
import { supabase } from "../lib/supabase";

interface DeskGuestAlertModalProps {
  visible: boolean;
  hotelId: string | null;
  roomId: string | null;
  roomLabel: string;
  orderId?: string | null;
  onClose: () => void;
  onSent?: (summary: string) => void;
}

const ALERT_PRESETS = [
  {
    kind: "food_ready_dining" as const,
    label: "Food Ready (Dining Hall)",
    title: "Food Ready in Dining Hall",
    message: "Your food is piping hot and ready in the Dining Hall. Please come down!",
  },
  {
    kind: "order_on_the_way" as const,
    label: "On the Way to Room",
    title: "Order on the Way",
    message: "Our staff is heading to your room with your order right now.",
  },
  {
    kind: "item_swap_suggestion" as const,
    label: "Item Swap Needed",
    title: "Chef Swap Suggestion",
    message: "One item is unavailable today — would you like to swap with our fresh chef special?",
  },
  {
    kind: "dining_announcement" as const,
    label: "Tonight's Dinner Update",
    title: "Dinner Ready Tonight",
    message: "Hot dinner is being served in the Dining Hall. Pre-order from your room QR!",
  },
] as const;

export function DeskGuestAlertModal({
  visible,
  hotelId,
  roomId,
  roomLabel,
  orderId = null,
  onClose,
  onSent,
}: DeskGuestAlertModalProps) {
  const [readiness, setReadiness] = useState<RoomGuestAlertReadiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedKind, setSelectedKind] = useState<(typeof ALERT_PRESETS)[number]["kind"]>("food_ready_dining");
  const [title, setTitle] = useState<string>(ALERT_PRESETS[0].title);
  const [message, setMessage] = useState<string>(ALERT_PRESETS[0].message);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReadiness = useCallback(async () => {
    if (!hotelId || !roomId) return;
    setLoading(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc("get_room_guest_alert_readiness", {
        p_hotel_id: hotelId,
        p_room_id: roomId,
      });
      if (rpcErr || !Array.isArray(data) || data.length === 0) return;
      const parsed = roomGuestAlertReadinessSchema.safeParse(data[0]);
      if (parsed.success) setReadiness(parsed.data);
    } finally {
      setLoading(false);
    }
  }, [hotelId, roomId]);

  useEffect(() => {
    if (visible) {
      setStatusMsg(null);
      setError(null);
      void loadReadiness();
    }
  }, [visible, loadReadiness]);

  const handleOpenWhatsApp = () => {
    const digits = (readiness?.guest_phone_e164 ?? "").replace(/\D/g, "");
    const text = encodeURIComponent(`Room ${roomLabel} — ${title}\n${message}`);
    const url = digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
    void Linking.openURL(url);
  };

  const handleSendAlert = async () => {
    if (!hotelId || !roomId || !title.trim() || !message.trim()) return;
    setSending(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc("send_guest_desk_alert", {
        p_hotel_id: hotelId,
        p_room_id: roomId,
        p_order_id: orderId ?? undefined,
        p_alert_kind: selectedKind,
        p_title: title.trim(),
        p_message: message.trim(),
        p_delivery_channel: readiness?.push_ready ? "web_and_push" : "whatsapp_manual",
      });
      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }
      const res = data as { push_ready_count?: number; whatsapp_recommended?: boolean };
      const summary =
        (res.push_ready_count ?? 0) > 0
          ? `Sent instant alert to Room ${roomLabel} (${res.push_ready_count} phone push active).`
          : `Saved live alert on Room ${roomLabel} page. Tap WhatsApp below to ping their locked phone.`;
      setStatusMsg(summary);
      onSent?.(summary);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.darkHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>FRONT DESK COMMAND · ROOM {roomLabel}</Text>
              <Text style={styles.title}>Alert Guest</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={18} color={SARAI_V2_COLORS.inkPrimary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {/* Readiness Indicator */}
            {loading ? (
              <ActivityIndicator size="small" color={SARAI_V2_COLORS.brandPrimary} style={{ marginBottom: 12 }} />
            ) : readiness ? (
              <View
                style={[
                  styles.readyBox,
                  readiness.push_ready ? styles.readyGreen : styles.readyGray,
                ]}
              >
                <Text
                  style={[
                    styles.readyText,
                    readiness.push_ready ? { color: "#166534" } : { color: "#3F3F46" },
                  ]}
                >
                  {readiness.push_ready
                    ? `● INSTANT PHONE ALERT READY (${readiness.push_subscription_count})`
                    : "○ IPHONE / NO BROWSER PUSH — USE WHATSAPP"}
                </Text>
                {readiness.guest_name ? (
                  <Text style={styles.readySub}>
                    {readiness.guest_name}
                    {readiness.guest_phone_e164 ? ` · ${readiness.guest_phone_e164}` : ""}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* 4 One-Tap Presets */}
            <Text style={styles.label}>ONE-TAP PRESETS</Text>
            <View style={styles.presetsGrid}>
              {ALERT_PRESETS.map((p) => {
                const active = selectedKind === p.kind;
                return (
                  <Pressable
                    key={p.kind}
                    onPress={() => {
                      setSelectedKind(p.kind);
                      setTitle(p.title);
                      setMessage(p.message);
                    }}
                    style={[styles.presetBtn, active && styles.presetBtnActive]}
                  >
                    <Text style={[styles.presetText, active && { color: "#FFFFFF" }]}>
                      {p.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>TITLE</Text>
            <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={80} />

            <Text style={styles.label}>MESSAGE</Text>
            <TextInput
              style={[styles.input, { minHeight: 68 }]}
              value={message}
              onChangeText={setMessage}
              multiline
              maxLength={240}
            />

            {error ? <Text style={styles.errText}>{error}</Text> : null}
            {statusMsg ? <Text style={styles.okText}>{statusMsg}</Text> : null}

            <Pressable
              onPress={() => void handleSendAlert()}
              disabled={sending || !title.trim() || !message.trim()}
              style={styles.sendBtn}
            >
              {readiness?.push_ready ? (
                <Bell size={15} color="#FFFFFF" />
              ) : (
                <Send size={15} color="#FFFFFF" />
              )}
              <Text style={styles.sendBtnText}>
                {sending
                  ? "SENDING..."
                  : readiness?.push_ready
                    ? "SEND INSTANT ALERT"
                    : "SEND LIVE PAGE ALERT"}
              </Text>
            </Pressable>

            <Pressable
              onPress={handleOpenWhatsApp}
              style={[
                styles.waBtn,
                readiness && !readiness.push_ready && styles.waBtnPrimary,
              ]}
            >
              <MessageCircle
                size={15}
                color={readiness && !readiness.push_ready ? "#FFFFFF" : "#166534"}
              />
              <Text
                style={[
                  styles.waBtnText,
                  readiness && !readiness.push_ready && { color: "#FFFFFF" },
                ]}
              >
                SEND ON WHATSAPP (wa.me)
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.48)", justifyContent: "flex-end" },
  sheet: { maxHeight: "90%", backgroundColor: SARAI_V2_COLORS.surface, borderTopLeftRadius: SARAI_V2_RADIUS.sheet, borderTopRightRadius: SARAI_V2_RADIUS.sheet, overflow: "hidden" },
  darkHeader: {
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
  },
  eyebrow: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 10.5, color: SARAI_V2_COLORS.brandPrimary },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 19, color: SARAI_V2_COLORS.inkPrimary, marginTop: 2 },
  closeBtn: { width: 34, height: 34, borderRadius: SARAI_V2_RADIUS.md, backgroundColor: SARAI_V2_COLORS.subtle, alignItems: "center", justifyContent: "center" },
  body: { padding: 16, paddingBottom: 32 },
  readyBox: { padding: 12, borderRadius: SARAI_V2_RADIUS.md, borderWidth: 1, marginBottom: 14 },
  readyGreen: { backgroundColor: SARAI_V2_COLORS.greenSoft, borderColor: "#BBF7D0" },
  readyGray: { backgroundColor: SARAI_V2_COLORS.subtle, borderColor: SARAI_V2_COLORS.borderSubtle },
  readyText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 11.5 },
  readySub: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 4 },
  label: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 11, color: SARAI_V2_COLORS.inkSecondary, marginBottom: 6 },
  presetsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 14 },
  presetBtn: { borderWidth: 1, borderColor: SARAI_V2_COLORS.borderSubtle, borderRadius: SARAI_V2_RADIUS.pill, backgroundColor: SARAI_V2_COLORS.subtle, paddingHorizontal: 12, paddingVertical: 8 },
  presetBtnActive: { backgroundColor: SARAI_V2_COLORS.brandPrimary, borderColor: SARAI_V2_COLORS.brandPrimary },
  presetText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 11.5, color: SARAI_V2_COLORS.inkPrimary },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  errText: { padding: 10, borderRadius: SARAI_V2_RADIUS.md, backgroundColor: SARAI_V2_COLORS.redSoft, color: SARAI_V2_COLORS.red, fontSize: 12, marginBottom: 10 },
  okText: { padding: 10, borderRadius: SARAI_V2_RADIUS.md, backgroundColor: SARAI_V2_COLORS.greenSoft, color: SARAI_V2_COLORS.green, fontSize: 12, fontFamily: "PlusJakartaSans_600SemiBold", marginBottom: 10 },
  sendBtn: { backgroundColor: SARAI_V2_COLORS.brandPrimary, borderRadius: SARAI_V2_RADIUS.md, paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 8 },
  sendBtnText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 13, color: "#FFFFFF" },
  waBtn: { borderWidth: 1, borderColor: SARAI_V2_COLORS.green, borderRadius: SARAI_V2_RADIUS.md, backgroundColor: SARAI_V2_COLORS.greenSoft, paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waBtnPrimary: { backgroundColor: SARAI_V2_COLORS.green, borderColor: SARAI_V2_COLORS.green },
  waBtnText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 13, color: SARAI_V2_COLORS.green },
});
