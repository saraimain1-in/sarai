import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { CheckCircle2, Clock, Phone, ShieldCheck } from "lucide-react-native";
import {
  ownerAlertResolutionDetailSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OwnerAlertResolutionDetail,
} from "@sarai/shared";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Input,
  Pill,
  ResolutionDot,
} from "./ui";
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
  const { fonts, lang } = useI18n();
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
      if (rpcErr) throw new Error(rpcErr.message);
      setNotice(
        action === "whitelist_phone"
          ? "Saved & phone whitelisted."
          : "Marked as resolved.",
      );
      await onResolved();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resolution failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewLater = async () => {
    if (!hotelId || !alertId || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const { error: rpcErr } = await supabase.rpc("mark_alert_review_later", {
        p_hotel_id: hotelId,
        p_alert_id: alertId,
        p_note: ownerNote.trim() || undefined,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      setNotice("Moved to Review Later.");
      await onResolved();
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update alert.");
    } finally {
      setSubmitting(false);
    }
  };

  const isResolved =
    detail?.status === "acknowledged" ||
    detail?.status === "false_alarm_whitelisted" ||
    detail?.status === "resolved_auto";
  const isReviewLater = detail?.status === "review_later";
  const meta = detail ? getAlertTypeMeta(detail.alert_type) : null;
  const metaChips = detail ? formatFinancialDiffChips(detail.metadata) : [];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={meta?.title ?? "Alert Details"}
      subtitle={detail?.room_label ? `Room ${detail.room_label}` : undefined}
      footer={
        detail ? (
          <View style={styles.footerBtns}>
            <Button
              label={
                isResolved
                  ? lang === "hi"
                    ? "नोट अपडेट करें"
                    : "Update Note"
                  : lang === "hi"
                    ? "हल हो गया (हरा)"
                    : "Mark Resolved"
              }
              variant="green"
              size="md"
              loading={submitting}
              leftIcon={<CheckCircle2 size={16} color={SARAI_V2_COLORS.white} />}
              onPress={() => void handleResolve("acknowledge")}
            />
            {!isResolved && !isReviewLater ? (
              <Button
                label={lang === "hi" ? "बाद में देखें (पीला)" : "Check Later"}
                variant="outline"
                size="md"
                disabled={submitting}
                leftIcon={<Clock size={15} color={SARAI_V2_COLORS.amber} />}
                onPress={() => void handleReviewLater()}
              />
            ) : null}
            {detail.trigger_phone_e164 && !detail.is_phone_whitelisted ? (
              <Button
                label={
                  lang === "hi"
                    ? "गलत अलार्म — नंबर सुरक्षित करें"
                    : "False Alarm — Whitelist Phone"
                }
                variant="soft"
                size="md"
                disabled={submitting}
                leftIcon={<ShieldCheck size={15} color={SARAI_V2_COLORS.brandPrimary} />}
                onPress={() => void handleResolve("whitelist_phone")}
              />
            ) : null}
          </View>
        ) : undefined
      }
    >
      {loading ? (
        <ActivityIndicator
          color={SARAI_V2_COLORS.brandPrimary}
          style={{ marginVertical: 28 }}
        />
      ) : error && !detail ? (
        <AlertBanner tone="red" title={error} />
      ) : detail ? (
        <>
          {/* 3-State Resolution Indicator */}
          <View style={styles.statusRow}>
            <ResolutionDot
              status={detail.status}
              initialSeverity={detail.initial_severity ?? detail.severity}
            />
            <Text style={[styles.countText, { fontFamily: fonts.semibold }]}>
              {detail.action_count}× {detail.action_count === 1 ? "event" : "events"}
            </Text>
          </View>

          <Text style={[styles.summary, { fontFamily: fonts.extrabold }]}>
            {detail.summary}
          </Text>
          {meta?.explanation ? (
            <Text style={[styles.explanation, { fontFamily: fonts.medium }]}>
              {meta.explanation}
            </Text>
          ) : null}

          <View style={styles.metaGrid}>
            <View style={styles.metaCell}>
              <Text style={[styles.metaLabel, { fontFamily: fonts.semibold }]}>
                Recorded
              </Text>
              <Text style={[styles.metaVal, { fontFamily: fonts.bold }]}>
                {new Date(detail.created_at).toLocaleString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </Text>
            </View>
            {detail.trigger_phone_e164 ? (
              <View style={styles.metaCell}>
                <Text style={[styles.metaLabel, { fontFamily: fonts.semibold }]}>
                  Phone
                </Text>
                <Text style={[styles.metaVal, { fontFamily: fonts.bold }]}>
                  {detail.trigger_phone_e164}
                  {detail.is_phone_whitelisted ? " (Safe)" : ""}
                </Text>
              </View>
            ) : null}
          </View>

          {metaChips.length > 0 ? (
            <View style={styles.chipWrap}>
              {metaChips.map((chip) => (
                <Pill key={chip} label={chip} tone="amber" size="sm" />
              ))}
            </View>
          ) : null}

          {detail.linked_stay ? (
            <View style={styles.linkedBox}>
              <Text style={[styles.metaLabel, { fontFamily: fonts.bold }]}>Linked Stay</Text>
              <Text style={[styles.linkedTitle, { fontFamily: fonts.extrabold }]}>
                {detail.linked_stay.guest_name} ({detail.linked_stay.guest_phone_e164})
              </Text>
              <Text style={[styles.linkedSub, { fontFamily: fonts.medium }]}>
                Rate {formatInrShort(detail.linked_stay.nightly_tariff)}/night · Adv{" "}
                {formatInrShort(detail.linked_stay.advance_paid)} ·{" "}
                {detail.linked_stay.status.replace("_", " ")}
              </Text>
            </View>
          ) : null}

          {detail.linked_order ? (
            <View style={styles.linkedBox}>
              <Text style={[styles.metaLabel, { fontFamily: fonts.bold }]}>Linked Order</Text>
              <Text style={[styles.linkedTitle, { fontFamily: fonts.extrabold }]}>
                {detail.linked_order.request_kind.replaceAll("_", " ")} ·{" "}
                {formatInrShort(detail.linked_order.total_amount)}
              </Text>
              <Text style={[styles.linkedSub, { fontFamily: fonts.medium }]}>
                {detail.linked_order.department.replace("_", " ")} ·{" "}
                {detail.linked_order.status}
              </Text>
            </View>
          ) : null}

          {detail.reception_phone ? (
            <Button
              label={`Call Reception (${detail.reception_phone})`}
              variant="outline"
              size="sm"
              leftIcon={<Phone size={14} color={SARAI_V2_COLORS.inkPrimary} />}
              onPress={() => void Linking.openURL(`tel:${detail.reception_phone}`)}
            />
          ) : null}

          <Input
            label={lang === "hi" ? "मालिक का निजी नोट" : "Private Owner Note"}
            value={ownerNote}
            onChangeText={setOwnerNote}
            multiline
            maxLength={400}
            placeholder="Write what you checked (hidden from staff)"
          />

          {error ? <AlertBanner tone="red" title={error} /> : null}
          {notice ? <AlertBanner tone="green" title={notice} /> : null}
        </>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  footerBtns: { gap: 8 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  countText: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  summary: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  explanation: { fontSize: 12.5, lineHeight: 18, color: SARAI_V2_COLORS.inkSecondary },
  metaGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
  },
  metaCell: { minWidth: "44%", gap: 2 },
  metaLabel: { fontSize: 10.5, color: SARAI_V2_COLORS.inkSecondary },
  metaVal: { fontSize: 12.5, color: SARAI_V2_COLORS.inkPrimary },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  linkedBox: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 2,
  },
  linkedTitle: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  linkedSub: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
});
