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
import {
  CheckCircle2,
  Phone,
  ShieldCheck,
} from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerAlertResolutionDetailSchema,
  type OwnerAlertResolutionDetail,
} from "@sarai/shared";
import {
  formatFinancialDiffChips,
  formatInrShort,
  getAlertTypeMeta,
} from "../lib/forensic-calendar";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

interface OwnerAlertResolutionModalProps {
  visible: boolean;
  hotelId: string | null;
  alertId: string | null;
  onClose: () => void;
  onResolved: () => void | Promise<void>;
}

export function OwnerAlertResolutionModal({
  visible,
  hotelId,
  alertId,
  onClose,
  onResolved,
}: OwnerAlertResolutionModalProps) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<OwnerAlertResolutionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ownerNote, setOwnerNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!visible || !hotelId || !alertId) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc(
        "get_alert_resolution_detail",
        {
          p_hotel_id: hotelId,
          p_alert_id: alertId,
        },
      );
      if (rpcErr || !data) {
        throw new Error(rpcErr?.message ?? "Could not load alert details.");
      }
      const parsed = ownerAlertResolutionDetailSchema.parse(data);
      setDetail(parsed);
      setOwnerNote(parsed.owner_note ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load alert.");
    } finally {
      setLoading(false);
    }
  }, [alertId, hotelId, visible]);

  useEffect(() => {
    if (visible) {
      void loadDetail();
    } else {
      setDetail(null);
      setOwnerNote("");
      setError(null);
      setNotice(null);
    }
  }, [loadDetail, visible]);

  const handleResolve = async (action: "acknowledge" | "whitelist_phone") => {
    if (!hotelId || !alertId || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const { error: rpcErr } = await supabase.rpc("resolve_owner_alert", {
        p_hotel_id: hotelId,
        p_alert_id: alertId,
        p_action: action,
        p_owner_note: ownerNote.trim() || undefined,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message);
      }
      setNotice(
        action === "whitelist_phone"
          ? t("alertModal.savedWhitelisted")
          : t("alertModal.savedResolved"),
      );
      await onResolved();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resolution failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCallDesk = () => {
    if (!detail?.reception_phone) return;
    void Linking.openURL(`tel:${detail.reception_phone}`);
  };

  const isCrimson = detail?.severity === "crimson";
  const isResolved =
    detail?.status === "acknowledged" ||
    detail?.status === "false_alarm_whitelisted" ||
    detail?.status === "resolved_auto";
  const meta = detail ? getAlertTypeMeta(detail.alert_type) : null;
  const metaChips = detail ? formatFinancialDiffChips(detail.metadata) : [];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View
            style={[
              styles.headerBand,
              isCrimson ? styles.headerCrimson : styles.headerAmber,
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.bandEyebrow}>
                {detail
                  ? `${detail.severity.toUpperCase()} · ${detail.status.replaceAll("_", " ").toUpperCase()}`
                  : t("alertModal.eyebrow")}
              </Text>
              <Text style={styles.bandTitle}>
                {meta?.title ?? t("alertModal.loadingTitle")}
              </Text>
              {detail?.room_label ? (
                <Text style={styles.roomBadge}>ROOM {detail.room_label}</Text>
              ) : null}
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>{t("common.close")}</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={{ paddingBottom: 24 }}>
            {loading ? (
              <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 28 }} />
            ) : error && !detail ? (
              <Text style={styles.errorBox}>{error}</Text>
            ) : detail ? (
              <>
                <Text style={styles.summary}>{detail.summary}</Text>
                <Text style={styles.explanation}>{meta?.explanation}</Text>

                <View style={styles.metaGrid}>
                  <View style={styles.metaCell}>
                    <Text style={styles.metaLabel}>{t("alertModal.recorded")}</Text>
                    <Text style={styles.metaVal}>
                      {new Date(detail.created_at).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </Text>
                  </View>
                  <View style={styles.metaCell}>
                    <Text style={styles.metaLabel}>{t("alertModal.events")}</Text>
                    <Text style={styles.metaVal}>{detail.action_count}×</Text>
                  </View>
                  {detail.trigger_phone_e164 ? (
                    <View style={[styles.metaCell, { width: "100%" }]}>
                      <Text style={styles.metaLabel}>{t("alertModal.triggerPhone")}</Text>
                      <Text style={styles.metaVal}>
                        {detail.trigger_phone_e164}
                        {detail.is_phone_whitelisted ? ` · ${t("alertModal.whitelistedTag")}` : ""}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {metaChips.length > 0 ? (
                  <View style={styles.chipsWrap}>
                    {metaChips.map((chip) => (
                      <View key={chip} style={styles.chip}>
                        <Text style={styles.chipText}>{chip}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {detail.linked_stay ? (
                  <View style={styles.linkedBox}>
                    <Text style={styles.sectionLabel}>{t("alertModal.linkedStay")}</Text>
                    <Text style={styles.linkedTitle}>
                      {detail.linked_stay.guest_name} ({detail.linked_stay.guest_phone_e164})
                    </Text>
                    <Text style={styles.linkedSub}>
                      Tariff {formatInrShort(detail.linked_stay.nightly_tariff)}/nt · Advance{" "}
                      {formatInrShort(detail.linked_stay.advance_paid)} · Status{" "}
                      {detail.linked_stay.status.toUpperCase()}
                    </Text>
                  </View>
                ) : null}

                {detail.linked_order ? (
                  <View style={styles.linkedBox}>
                    <Text style={styles.sectionLabel}>{t("alertModal.linkedOrder")}</Text>
                    <Text style={styles.linkedTitle}>
                      {detail.linked_order.request_kind.replaceAll("_", " ").toUpperCase()} ·{" "}
                      {formatInrShort(detail.linked_order.total_amount)}
                    </Text>
                    <Text style={styles.linkedSub}>
                      {detail.linked_order.department.toUpperCase()} ·{" "}
                      {detail.linked_order.delivery_mode.toUpperCase()} ·{" "}
                      {detail.linked_order.status.toUpperCase()}
                    </Text>
                  </View>
                ) : null}

                {isResolved ? (
                  <View style={styles.resolvedBanner}>
                    <CheckCircle2 size={15} color={SARAI_COLORS.emeraldAccent} />
                    <Text style={styles.resolvedBannerText}>
                      {t("alertModal.resolvedPrefix")} ({detail.status.replaceAll("_", " ")})
                      {detail.resolved_by_name ? ` · ${detail.resolved_by_name}` : ""}
                    </Text>
                  </View>
                ) : null}

                <Text style={[styles.sectionLabel, { marginTop: 14 }]}>
                  {t("alertModal.noteLabel")}
                </Text>
                <TextInput
                  style={styles.noteInput}
                  value={ownerNote}
                  onChangeText={setOwnerNote}
                  multiline
                  numberOfLines={3}
                  maxLength={400}
                  placeholder={t("alertModal.notePlaceholder")}
                  placeholderTextColor="#A1A1AA"
                />

                {error ? <Text style={styles.errorBox}>{error}</Text> : null}
                {notice ? <Text style={styles.noticeBox}>{notice}</Text> : null}

                {detail.reception_phone ? (
                  <Pressable onPress={handleCallDesk} style={styles.callDeskBtn}>
                    <Phone size={14} color={SARAI_COLORS.inkPrimary} />
                    <Text style={styles.callDeskText}>
                      {t("alertModal.callDeskWithPhone", { phone: detail.reception_phone })}
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  disabled={submitting}
                  onPress={() => void handleResolve("acknowledge")}
                  style={[styles.primaryBtn, submitting && { opacity: 0.6 }]}
                >
                  <CheckCircle2 size={15} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>
                    {isResolved ? t("alertModal.updateNoteBtn") : t("alertModal.resolveBtn")}
                  </Text>
                </Pressable>

                {detail.trigger_phone_e164 && !detail.is_phone_whitelisted ? (
                  <Pressable
                    disabled={submitting}
                    onPress={() => void handleResolve("whitelist_phone")}
                    style={[styles.whitelistBtn, submitting && { opacity: 0.6 }]}
                  >
                    <ShieldCheck size={15} color={SARAI_COLORS.emeraldAccent} />
                    <Text style={styles.whitelistBtnText}>
                      {t("alertModal.whitelistBtn")}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  sheet: {
    width: "100%",
    maxWidth: 440,
    maxHeight: "88%",
    backgroundColor: "#FFFFFF",
    borderRadius: SARAI_RADIUS.none,
  },
  headerBand: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  headerCrimson: { backgroundColor: SARAI_COLORS.crimsonBg },
  headerAmber: { backgroundColor: SARAI_COLORS.amberBg },
  bandEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: "#FECACA",
    marginBottom: 4,
  },
  bandTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 20,
    letterSpacing: -0.4,
    color: "#FFFFFF",
  },
  roomBadge: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: "#FFFFFF",
    marginTop: 4,
  },
  closeBtn: {
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.45)",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  closeBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  body: { padding: 18 },
  summary: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 15,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  explanation: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 14,
  },
  metaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    marginBottom: 12,
  },
  metaCell: {
    width: "50%",
    padding: 10,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
  },
  metaLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 2,
  },
  metaVal: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 12,
  },
  chip: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  chipText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  linkedBox: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    backgroundColor: "#FAFAFA",
    padding: 10,
    marginBottom: 10,
  },
  sectionLabel: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.2,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 5,
  },
  linkedTitle: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  linkedSub: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  resolvedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#86EFAC",
    backgroundColor: "#F0FDF4",
    padding: 10,
    marginBottom: 8,
  },
  resolvedBannerText: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    color: "#166534",
  },
  noteInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    padding: 10,
    minHeight: 72,
    textAlignVertical: "top",
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  errorBox: {
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    color: SARAI_COLORS.crimsonBg,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    padding: 10,
    marginBottom: 10,
  },
  noticeBox: {
    borderWidth: 1,
    borderColor: "#86EFAC",
    backgroundColor: "#F0FDF4",
    color: "#166534",
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 11,
    padding: 10,
    marginBottom: 10,
  },
  callDeskBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FFFFFF",
    paddingVertical: 12,
    marginBottom: 10,
  },
  callDeskText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 14,
    marginBottom: 10,
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
    letterSpacing: 0.8,
  },
  whitelistBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.emeraldAccent,
    backgroundColor: "#F0FDF4",
    paddingVertical: 13,
  },
  whitelistBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#166534",
    letterSpacing: 0.6,
  },
});
