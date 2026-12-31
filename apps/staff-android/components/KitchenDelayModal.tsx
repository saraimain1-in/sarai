import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Clock, UtensilsCrossed } from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Input,
  Pill,
  ToggleSwitch,
} from "./ui";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";

export type DiningPolicyMode = "none" | "soft_nudge" | "tray_charge" | "dining_only";

export interface KitchenDelayModalProps {
  visible: boolean;
  hotelId: string | null;
  currentDelayMinutes: number;
  basePrepMinutes: number;
  acceptingLiveOrders?: boolean;
  canToggleNightLock?: boolean;
  diningPolicyMode?: DiningPolicyMode;
  canEditDiningPolicy?: boolean;
  onUpdated: () => Promise<void> | void;
  onClose: () => void;
}

const PRESETS = [0, 15, 30, 45] as const;
const DURATIONS = [60, 120, 180] as const;

const DINING_POLICIES: ReadonlyArray<{
  id: DiningPolicyMode;
  label: string;
  desc: string;
}> = [
  { id: "none", label: "No Prompt", desc: "Guests pick freely" },
  { id: "soft_nudge", label: "Soft Nudge", desc: "Gently suggest dining hall" },
  { id: "tray_charge", label: "Tray Charge", desc: "Show tray fee for room delivery" },
  { id: "dining_only", label: "Dining Only", desc: "Ask guests to eat in dining hall" },
];

export function KitchenDelayModal({
  visible,
  hotelId,
  currentDelayMinutes,
  basePrepMinutes,
  acceptingLiveOrders = true,
  canToggleNightLock = false,
  diningPolicyMode = "none",
  canEditDiningPolicy = false,
  onUpdated,
  onClose,
}: KitchenDelayModalProps) {
  const { fonts, lang } = useI18n();
  const [delayMinutes, setDelayMinutes] = useState(currentDelayMinutes);
  const [customInput, setCustomInput] = useState(
    currentDelayMinutes > 0 ? String(currentDelayMinutes) : "",
  );
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [liveOrdersOn, setLiveOrdersOn] = useState(acceptingLiveOrders);
  const [policy, setPolicy] = useState<DiningPolicyMode>(diningPolicyMode);
  const [togglingLock, setTogglingLock] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setDelayMinutes(currentDelayMinutes);
    setCustomInput(currentDelayMinutes > 0 ? String(currentDelayMinutes) : "");
    setDurationMinutes(60);
    setLiveOrdersOn(acceptingLiveOrders);
    setPolicy(diningPolicyMode);
    setError(null);
  }, [visible, currentDelayMinutes, acceptingLiveOrders, diningPolicyMode]);

  const effectiveEta = basePrepMinutes + Math.max(0, Math.min(120, delayMinutes));
  const etaUpper = effectiveEta + (effectiveEta >= 35 ? 10 : 5);

  const handleToggleNightLock = async (next: boolean) => {
    if (!hotelId) return;
    setTogglingLock(true);
    setError(null);
    setLiveOrdersOn(next);
    try {
      const { error: lockErr } = await supabase.rpc("toggle_night_lock", {
        p_hotel_id: hotelId,
        p_accepting_live_orders: next,
      });
      if (lockErr) {
        setLiveOrdersOn(!next);
        throw new Error(lockErr.message);
      }
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not toggle live orders");
    } finally {
      setTogglingLock(false);
    }
  };

  const handleChangePolicy = async (nextPolicy: DiningPolicyMode) => {
    if (!hotelId) return;
    setSavingPolicy(true);
    setError(null);
    setPolicy(nextPolicy);
    try {
      const { error: polErr } = await supabase.rpc("update_kitchen_board_and_dining_policy", {
        p_hotel_id: hotelId,
        p_dining_hall_policy: nextPolicy,
      });
      if (polErr) throw new Error(polErr.message);
      await onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save dining guidance");
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSelectPreset = (mins: number) => {
    setDelayMinutes(mins);
    setCustomInput(mins === 0 ? "" : String(mins));
    setError(null);
  };

  const handleCustomChange = (val: string) => {
    const digits = val.replace(/[^0-9]/g, "").slice(0, 3);
    setCustomInput(digits);
    const parsed = Number.parseInt(digits || "0", 10);
    setDelayMinutes(Number.isNaN(parsed) ? 0 : Math.min(120, parsed));
    setError(null);
  };

  const handleSave = async () => {
    if (!hotelId) return;
    if (delayMinutes < 0 || delayMinutes > 120) {
      setError("Enter a delay between 0 and 120 minutes.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { error: rpcErr } = await supabase.rpc("set_kitchen_busy_delay", {
        p_hotel_id: hotelId,
        p_delay_minutes: delayMinutes,
        p_duration_minutes: durationMinutes,
        p_apply_to_active_orders: false,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save kitchen delay");
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={lang === "hi" ? "किचन कंट्रोल" : "Kitchen Controls"}
      subtitle={
        lang === "hi"
          ? "लाइव ऑर्डर, देरी का समय और डाइनिंग गाइड"
          : "Live order switch, busy delay & dining guidance"
      }
      footer={
        <Button
          label={
            delayMinutes > 0
              ? `Save +${delayMinutes}m Delay`
              : "Save Normal Pace"
          }
          variant="primary"
          size="md"
          loading={saving}
          onPress={() => void handleSave()}
        />
      }
    >
      {error ? <AlertBanner tone="red" title={error} /> : null}

      {canToggleNightLock ? (
        <View style={[styles.sectionBox, !liveOrdersOn && styles.sectionOff]}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? "लाइव ऑर्डर चालू हैं" : "Accepting Live Orders"}
              </Text>
              <Text style={[styles.sectionSub, { fontFamily: fonts.medium }]}>
                {lang === "hi"
                  ? "बंद होने पर भी मेहमान सुबह के नाश्ते का प्री-ऑर्डर कर सकते हैं।"
                  : "When OFF, guests can still pre-order breakfast for morning."}
              </Text>
            </View>
            <ToggleSwitch
              value={liveOrdersOn}
              disabled={togglingLock}
              onValueChange={(next) => void handleToggleNightLock(next)}
              accessibilityLabel="Toggle accepting live orders"
            />
          </View>
        </View>
      ) : null}

      <View style={styles.block}>
        <View style={styles.labelRow}>
          <Clock size={14} color={SARAI_V2_COLORS.amber} />
          <Text style={[styles.blockTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? "किचन व्यस्त देरी (ETA)" : "Kitchen Busy Delay"}
          </Text>
        </View>
        <Text style={[styles.sectionSub, { fontFamily: fonts.medium }]}>
          {lang === "hi"
            ? "भीड़ होने पर मेहमान को सही समय दिखाएँ।"
            : "Adds extra minutes to guest order wait time automatically."}
        </Text>

        <View style={styles.chipRow}>
          {PRESETS.map((mins) => (
            <Pill
              key={mins}
              label={mins === 0 ? "Normal" : `+${mins} min`}
              size="md"
              tone={delayMinutes === mins ? (mins === 0 ? "green" : "amber") : "neutral"}
              solid={delayMinutes === mins}
              onPress={() => handleSelectPreset(mins)}
            />
          ))}
        </View>

        <Input
          label="Custom Extra Minutes (0–120)"
          value={customInput}
          onChangeText={handleCustomChange}
          placeholder="0"
          keyboardType="number-pad"
        />

        {delayMinutes > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.miniLabel, { fontFamily: fonts.semibold }]}>
              Auto-reset back to Normal after
            </Text>
            <View style={styles.chipRow}>
              {DURATIONS.map((dur) => (
                <Pill
                  key={dur}
                  label={`${dur / 60} ${dur === 60 ? "hr" : "hrs"}`}
                  size="sm"
                  tone={durationMinutes === dur ? "brand" : "neutral"}
                  solid={durationMinutes === dur}
                  onPress={() => setDurationMinutes(dur)}
                />
              ))}
            </View>
          </View>
        ) : null}

        <View
          style={[
            styles.previewBox,
            delayMinutes === 0 ? styles.previewNormal : styles.previewBusy,
          ]}
        >
          <Text style={[styles.previewLabel, { fontFamily: fonts.semibold }]}>
            Guests see estimated wait:
          </Text>
          <Text
            style={[
              styles.previewValue,
              {
                fontFamily: fonts.extrabold,
                color: delayMinutes === 0 ? SARAI_V2_COLORS.green : SARAI_V2_COLORS.amber,
              },
            ]}
          >
            {effectiveEta}–{etaUpper} mins
          </Text>
        </View>
      </View>

      {canEditDiningPolicy ? (
        <View style={styles.block}>
          <View style={styles.labelRow}>
            <UtensilsCrossed size={14} color={SARAI_V2_COLORS.blue} />
            <Text style={[styles.blockTitle, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "डाइनिंग हॉल गाइड" : "Dining Hall Guidance"}
            </Text>
          </View>
          <View style={styles.chipRow}>
            {DINING_POLICIES.map((p) => (
              <Pill
                key={p.id}
                label={p.label}
                size="md"
                tone={policy === p.id ? "blue" : "neutral"}
                solid={policy === p.id}
                onPress={() => {
                  if (!savingPolicy) void handleChangePolicy(p.id);
                }}
              />
            ))}
          </View>
          <Text style={[styles.sectionSub, { fontFamily: fonts.medium }]}>
            {DINING_POLICIES.find((p) => p.id === policy)?.desc}
          </Text>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sectionBox: {
    padding: 14,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    borderWidth: 1,
    borderColor: "#BBF7D0",
  },
  sectionOff: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderColor: "#FECACA",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  sectionTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  sectionSub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary, lineHeight: 16 },
  block: { gap: 8, paddingTop: 4 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  blockTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  miniLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  previewBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: SARAI_V2_RADIUS.md,
    borderWidth: 1,
  },
  previewNormal: {
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    borderColor: "#BBF7D0",
  },
  previewBusy: {
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderColor: "#FDE68A",
  },
  previewLabel: { fontSize: 12, color: SARAI_V2_COLORS.inkPrimary },
  previewValue: { fontSize: 14 },
});
