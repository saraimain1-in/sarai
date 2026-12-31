import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ChevronRight } from "lucide-react-native";
import {
  memberAlertPreferencesSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type MemberAlertPreferences,
  type OwnerAlertScope,
} from "@sarai/shared";
import {
  AlertBanner,
  BottomSheet,
  Button,
  SegmentedControl,
  ToggleSwitch,
} from "./ui";
import { useI18n } from "../lib/i18n";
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
 * Daylight Blue Quick Alert Controls BottomSheet.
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
  const { fonts, t } = useI18n();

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
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t("alerts.quickEyebrow")}
      subtitle={muted ? "Sound muted on this device" : "Order & check-in alerts active"}
    >
      {error ? <AlertBanner tone="red" title={error} /> : null}

      <View style={[styles.rowBox, muted && styles.rowBoxMuted]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { fontFamily: fonts.extrabold }]}>
            {t("alerts.muteLabel")}
          </Text>
          <Text style={[styles.rowSub, { fontFamily: fonts.medium }]}>
            {t("alerts.muteSub")}
          </Text>
        </View>
        <ToggleSwitch
          value={!muted}
          disabled={busy}
          onValueChange={(nextOn) => void updatePref({ p_muted: !nextOn })}
          accessibilityLabel={t("alerts.muteLabel")}
        />
      </View>

      {isOwner ? (
        <View style={{ gap: 8 }}>
          <Text style={[styles.label, { fontFamily: fonts.bold }]}>
            {t("alerts.scopeLabel")}
          </Text>
          <SegmentedControl<OwnerAlertScope>
            options={[
              { value: "owner_only", label: "Owner Checks Only" },
              { value: "all_alerts", label: "All Orders + Checks" },
            ]}
            value={alertScope}
            onChange={(next) => void updatePref({ p_alert_scope: next })}
          />
        </View>
      ) : null}

      {onOpenFullSettings ? (
        <Button
          label="Open Full Alert & Sound Settings"
          variant="soft"
          size="md"
          leftIcon={<ChevronRight size={15} color={SARAI_V2_COLORS.brandPrimary} />}
          onPress={() => {
            onClose();
            onOpenFullSettings();
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  rowBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    borderWidth: 1,
    borderColor: "#BBF7D0",
  },
  rowBoxMuted: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderColor: "#FDE68A",
  },
  rowTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  rowSub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, marginTop: 2 },
  label: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
});
