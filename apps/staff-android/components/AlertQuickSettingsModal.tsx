import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Bell, BellOff, ChevronRight, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  memberAlertPreferencesSchema,
  type MemberAlertPreferences,
  type OwnerAlertScope,
} from "@sarai/shared";
import { supabase } from "../lib/supabase";

interface AlertQuickSettingsModalProps {
  visible: boolean;
  hotelId: string | null;
  role: "owner" | "front_desk" | "kitchen";
  muted: boolean;
  alertScope?: OwnerAlertScope;
  onUpdated: (next: MemberAlertPreferences) => void;
  onOpenFullSettings?: () => void;
  onClose: () => void;
}

/**
 * Sharp 0px Navbar Quick Alert Controls modal.
 * - Front Desk / Kitchen: 1-tap Mute (Leave / Sleep Mode) while Room Grid badges stay visible.
 * - Owner: Mute + `Owner Alerts Only` vs `All Alerts` (includes Desk orders & approvals) + link to Telegram/Outbox.
 */
export function AlertQuickSettingsModal({
  visible,
  hotelId,
  role,
  muted,
  alertScope = "owner_only",
  onUpdated,
  onOpenFullSettings,
  onClose,
}: AlertQuickSettingsModalProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updatePref = async (patch: {
    p_muted?: boolean;
    p_alert_scope?: OwnerAlertScope;
  }) => {
    if (!hotelId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "update_member_alert_preferences",
        {
          p_hotel_id: hotelId,
          p_role: role,
          ...patch,
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Could not update alert setting.");
      }
      onUpdated(memberAlertPreferencesSchema.parse(data));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  const isOwner = role === "owner";

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {muted ? (
                <BellOff size={15} color="#FCD34D" />
              ) : (
                <Bell size={15} color="#FFFFFF" />
              )}
              <Text style={styles.eyebrow}>
                {isOwner ? "OWNER ALERT CONTROLS" : `${role.replace("_", " ").toUpperCase()} ALERTS`}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8}>
              <X size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          <View style={styles.body}>
            {/* 1-tap Mute / Sleep Mode */}
            <Pressable
              disabled={busy}
              onPress={() => void updatePref({ p_muted: !muted })}
              style={[styles.muteRow, muted && styles.muteRowActive]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, muted && { color: "#92400E" }]}>
                  {muted ? "Alerts Muted (Sleep / Leave)" : "Mute Alerts (Sleep / Leave)"}
                </Text>
                <Text style={styles.rowSub}>
                  {muted
                    ? "Sound & popups are paused. Room Grid badges still appear."
                    : "Tap to silence ringing without hiding Room Grid badges."}
                </Text>
              </View>
              <View style={[styles.pill, muted && styles.pillMuted]}>
                <Text style={[styles.pillText, muted && { color: "#FFFFFF" }]}>
                  {muted ? "MUTED" : "ON"}
                </Text>
              </View>
            </Pressable>

            {/* Owner Alert Scope: Owner Only vs All Alerts */}
            {isOwner ? (
              <View style={styles.scopeWrap}>
                <Text style={styles.sectionLabel}>WHICH ALERTS SHOULD RING?</Text>
                <View style={styles.scopeRow}>
                  <Pressable
                    disabled={busy}
                    onPress={() => void updatePref({ p_alert_scope: "owner_only" })}
                    style={[
                      styles.scopeCard,
                      alertScope === "owner_only" && styles.scopeCardActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.scopeTitle,
                        alertScope === "owner_only" && { color: "#FFFFFF" },
                      ]}
                    >
                      OWNER ONLY
                    </Text>
                    <Text
                      style={[
                        styles.scopeSub,
                        alertScope === "owner_only" && { color: "#D4D4D8" },
                      ]}
                    >
                      Unauthorized &amp; tripwire alerts only
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={() => void updatePref({ p_alert_scope: "all_alerts" })}
                    style={[
                      styles.scopeCard,
                      alertScope === "all_alerts" && styles.scopeCardActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.scopeTitle,
                        alertScope === "all_alerts" && { color: "#FFFFFF" },
                      ]}
                    >
                      ALL ALERTS
                    </Text>
                    <Text
                      style={[
                        styles.scopeSub,
                        alertScope === "all_alerts" && { color: "#D4D4D8" },
                      ]}
                    >
                      Owner tripwires + Desk orders &amp; check-ins
                    </Text>
                  </Pressable>
                </View>

                {onOpenFullSettings ? (
                  <Pressable
                    onPress={() => {
                      onClose();
                      onOpenFullSettings();
                    }}
                    style={styles.fullLink}
                  >
                    <Text style={styles.fullLinkText}>
                      TELEGRAM &amp; CHANNEL SETTINGS
                    </Text>
                    <ChevronRight size={14} color={SARAI_COLORS.inkPrimary} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    borderRadius: SARAI_RADIUS.none,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: "#FFFFFF",
  },
  body: { padding: 16, gap: 14 },
  muteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 12,
  },
  muteRowActive: {
    borderColor: "#D97706",
    backgroundColor: "#FFFBEB",
  },
  rowTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  rowSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    lineHeight: 15,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  pill: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#FFFFFF",
  },
  pillMuted: {
    backgroundColor: "#92400E",
    borderColor: "#92400E",
  },
  pillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  scopeWrap: { gap: 8 },
  sectionLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
  },
  scopeRow: { flexDirection: "row", gap: 8 },
  scopeCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    padding: 10,
    backgroundColor: "#FFFFFF",
  },
  scopeCardActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  scopeTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 3,
  },
  scopeSub: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 10,
    lineHeight: 14,
    color: SARAI_COLORS.inkSecondary,
  },
  fullLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
  },
  fullLinkText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: SARAI_COLORS.inkPrimary,
  },
  error: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonBg,
  },
});
