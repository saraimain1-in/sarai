import { StyleSheet, Text, View } from "react-native";
import { ArrowRight } from "lucide-react-native";
import {
  resolveAlertDotTransition,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type AlertDotColor,
} from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

const DOT_COLOR: Record<AlertDotColor, string> = {
  red: SARAI_V2_COLORS.red,
  yellow: SARAI_V2_COLORS.amber,
  green: SARAI_V2_COLORS.green,
};

const BG_COLOR: Record<"open" | "review_later" | "resolved", string> = {
  open: SARAI_V2_COLORS.redSoft,
  review_later: SARAI_V2_COLORS.amberSoft,
  resolved: SARAI_V2_COLORS.greenSoft,
};

export interface ResolutionDotProps {
  status: string;
  initialSeverity: "info" | "amber" | "crimson";
}

/**
 * Renders the 3-state Owner alert indicator:
 * - Open: 🔴 Open
 * - Review Later: 🔴 → 🟡 Review Later
 * - Resolved / Whitelisted: 🔴 → 🟢 Resolved
 */
export function ResolutionDot({ status, initialSeverity }: ResolutionDotProps) {
  const { fonts } = useI18n();
  const tr = resolveAlertDotTransition(status, initialSeverity);
  const bg =
    tr.state === "open" && tr.currentDot === "yellow"
      ? SARAI_V2_COLORS.amberSoft
      : BG_COLOR[tr.state];

  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {tr.showTransition && tr.fromDot ? (
        <>
          <View style={[styles.dot, { backgroundColor: DOT_COLOR[tr.fromDot] }]} />
          <ArrowRight size={10} color={SARAI_V2_COLORS.inkSecondary} strokeWidth={2.5} />
        </>
      ) : null}
      <View style={[styles.dot, { backgroundColor: DOT_COLOR[tr.currentDot] }]} />
      <Text style={[styles.label, { fontFamily: fonts.bold, color: DOT_COLOR[tr.currentDot] }]}>{tr.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: SARAI_V2_RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 5,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  label: {
    fontSize: 10,
  },
});
