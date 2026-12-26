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
  SARAI_COLORS,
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
              <X size={18} color="#FFFFFF" />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {/* Readiness Indicator */}
            {loading ? (
              <ActivityIndicator size="small" color="#0A0A0A" style={{ marginBottom: 12 }} />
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
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "flex-end" },
  sheet: { maxHeight: "90%", backgroundColor: "#FFFFFF", borderTopWidth: 2, borderTopColor: "#0A0A0A" },
  darkHeader: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
  },
  eyebrow: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 9, letterSpacing: 1.2, color: "#A1A1AA" },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 20, color: "#FFFFFF", marginTop: 2 },
  closeBtn: { width: 34, height: 34, borderWidth: 1, borderColor: "#27272A", alignItems: "center", justifyContent: "center" },
  body: { padding: 16, paddingBottom: 32 },
  readyBox: { padding: 12, borderWidth: 1, marginBottom: 14 },
  readyGreen: { backgroundColor: "#DCFCE7", borderColor: "#86EFAC" },
  readyGray: { backgroundColor: "#F4F4F5", borderColor: "#D4D4D8" },
  readyText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 0.8 },
  readySub: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 12, color: "#3F3F46", marginTop: 4 },
  label: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 1.1, color: "#52525B", marginBottom: 6 },
  presetsGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 14 },
  presetBtn: { borderWidth: 1, borderColor: "#D4D4D8", backgroundColor: "#FAFAFA", paddingHorizontal: 10, paddingVertical: 8 },
  presetBtnActive: { backgroundColor: "#0A0A0A", borderColor: "#0A0A0A" },
  presetText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 11, color: "#0D0D0D" },
  input: {
    borderWidth: 1,
    borderColor: "#0A0A0A",
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: "#0D0D0D",
  },
  errText: { padding: 8, backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FCA5A5", color: "#991B1B", fontSize: 12, marginBottom: 10 },
  okText: { padding: 8, backgroundColor: "#DCFCE7", borderWidth: 1, borderColor: "#86EFAC", color: "#166534", fontSize: 12, fontFamily: "PlusJakartaSans_600SemiBold", marginBottom: 10 },
  sendBtn: { backgroundColor: "#0A0A0A", paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 8 },
  sendBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, letterSpacing: 1, color: "#FFFFFF" },
  waBtn: { borderWidth: 1, borderColor: "#16A34A", backgroundColor: "#F0FDF4", paddingVertical: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waBtnPrimary: { backgroundColor: "#15803D", borderColor: "#15803D" },
  waBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, letterSpacing: 1, color: "#166534" },
});
