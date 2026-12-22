import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AppState,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Application from "expo-application";
import * as Device from "expo-device";
import * as Updates from "expo-updates";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import {
  CHANNEL_IDS,
  cancelScheduledTestAlarm,
  getReadinessStatus,
  isNativeAlarmAvailable,
  openBatteryOptimizationSettings,
  openChannelSettings,
  openFullScreenIntentSettings,
  openOemAutostartSettings,
  openUnknownSourcesSettings,
  scheduleTestAlarm,
  startAlarm,
  type DeviceReadinessStatus,
} from "../modules/sarai-alarm";
import {
  DEFAULT_OWNER_TRIPWIRE_PAYLOAD,
  DEFAULT_URGENT_ORDER_PAYLOAD,
  buildIncomingRingHref,
} from "../lib/alarm-payload";
import { getOemAutostartConfig } from "../lib/oem-intents";
import { evaluateDeviceReadiness, type ReadinessStep } from "../lib/readiness";

const FALLBACK_STATUS: DeviceReadinessStatus = {
  sdkInt: typeof Platform.Version === "number" ? Platform.Version : 34,
  manufacturer: Device.manufacturer ?? "Unknown",
  brand: Device.brand ?? "Unknown",
  postNotificationsGranted: false,
  notificationsEnabled: false,
  urgentChannelBlocked: false,
  urgentChannelCanBypassDnd: false,
  isIgnoringBatteryOptimizations: false,
  canUseFullScreenIntent: false,
  canRequestPackageInstalls: false,
};

export default function HardwareSpikeScreen() {
  const router = useRouter();
  const [status, setStatus] = useState<DeviceReadinessStatus>(FALLBACK_STATUS);
  const [autostartConfirmed, setAutostartConfirmed] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [scheduleMode, setScheduleMode] = useState<string | null>(null);
  const [lastLog, setLastLog] = useState<string>("Ready for physical phone test.");
  const [otaMessage, setOtaMessage] = useState<string>(
    `runtime ${Updates.runtimeVersion ?? "0.1.0"} · channel ${Updates.channel ?? "local"}`,
  );

  const nativeReady = isNativeAlarmAvailable();
  const refreshStatus = useCallback(() => {
    const next = getReadinessStatus();
    if (next) {
      setStatus(next);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        refreshStatus();
      }
    });
    return () => sub.remove();
  }, [refreshStatus]);

  useEffect(() => {
    if (countdownSec === null) return;
    if (countdownSec <= 0) {
      setCountdownSec(null);
      return;
    }
    const timer = setTimeout(() => {
      setCountdownSec((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdownSec]);

  const report = useMemo(
    () => evaluateDeviceReadiness(status, autostartConfirmed),
    [status, autostartConfirmed],
  );

  const oemConfig = useMemo(
    () => getOemAutostartConfig(status.manufacturer, status.brand),
    [status.manufacturer, status.brand],
  );

  const handleTriggerNow = (mode: "orders_urgent" | "owner_tripwire") => {
    const payload =
      mode === "owner_tripwire"
        ? DEFAULT_OWNER_TRIPWIRE_PAYLOAD
        : DEFAULT_URGENT_ORDER_PAYLOAD;
    const ok = startAlarm(payload);
    setLastLog(
      Platform.OS === "web"
        ? `Started Web Audio synthesized chime loop on ${payload.channel}.`
        : ok
          ? `Started native USAGE_ALARM loop on ${payload.channel}.`
          : "Native module unavailable (rebuild APK via prebuild).",
    );
    router.push(buildIncomingRingHref(payload));
  };

  const handleSchedule15s = () => {
    const res = scheduleTestAlarm(15, {
      ...DEFAULT_URGENT_ORDER_PAYLOAD,
      title: "15s Lock-Screen Wake Test",
      subtitle: "AlarmManager woke device & looped USAGE_ALARM",
      orderId: "spike-lock-15s",
    });
    if (res?.scheduled) {
      setCountdownSec(res.delaySeconds);
      setScheduleMode(res.mode);
      setLastLog(
        `Scheduled via ${res.mode}. Lock the phone screen now and wait 15s.`,
      );
    } else {
      setLastLog("Could not schedule alarm — native module not linked.");
    }
  };

  const handleCancelScheduled = () => {
    cancelScheduledTestAlarm();
    setCountdownSec(null);
    setScheduleMode(null);
    setLastLog("Scheduled lock-screen test cancelled.");
  };

  const handleStepPrimaryAction = async (step: ReadinessStep) => {
    if (step.id === "notifications") {
      if (Platform.OS === "android" && status.sdkInt >= 33 && !status.postNotificationsGranted) {
        const res = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        setLastLog(`POST_NOTIFICATIONS result: ${res}`);
        refreshStatus();
        return;
      }
      openChannelSettings(CHANNEL_IDS.ordersUrgent);
      setLastLog("Opened orders_urgent_v1 notification channel settings.");
      refreshStatus();
      return;
    }

    if (step.id === "battery") {
      openBatteryOptimizationSettings();
      setLastLog("Opened battery optimization settings.");
      refreshStatus();
      return;
    }

    if (step.id === "oem_autostart") {
      const result = openOemAutostartSettings(oemConfig.candidates);
      if (Platform.OS === "web") {
        setAutostartConfirmed(true);
      }
      setLastLog(
        result.fallback
          ? "OEM activity not found — opened App Info fallback safely."
          : `Opened OEM settings: ${result.target}`,
      );
      refreshStatus();
      return;
    }

    if (step.id === "fullscreen_dnd") {
      if (status.sdkInt >= 34 && !status.canUseFullScreenIntent) {
        openFullScreenIntentSettings();
        setLastLog("Opened Android 14+ Full-Screen Intent permission screen.");
      } else {
        openChannelSettings(CHANNEL_IDS.ordersUrgent);
        setLastLog("Opened orders_urgent_v1 DND override setting.");
      }
      refreshStatus();
    }
  };

  const handleStepSecondaryAction = (step: ReadinessStep) => {
    if (step.id === "oem_autostart") {
      setAutostartConfirmed((prev) => !prev);
      return;
    }
    if (step.id === "fullscreen_dnd") {
      openChannelSettings(CHANNEL_IDS.ordersUrgent);
      setLastLog("Opened orders_urgent_v1 channel DND setting.");
      refreshStatus();
    }
  };

  const handleCheckOta = async () => {
    try {
      if (!Updates.isEnabled) {
        setOtaMessage("OTA disabled in dev client — test on preview APK.");
        return;
      }
      setOtaMessage("Checking expo-updates manifest...");
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        setOtaMessage(
          `Up to date (runtime ${Updates.runtimeVersion ?? "0.1.0"}).`,
        );
        return;
      }
      await Updates.fetchUpdateAsync();
      setOtaMessage("Update downloaded — restarting...");
      await Updates.reloadAsync();
    } catch (err) {
      setOtaMessage(
        err instanceof Error ? `OTA check failed: ${err.message}` : "OTA error",
      );
    }
  };

  const appVersion = Application.nativeApplicationVersion ?? "0.1.0";
  const buildVersion = Application.nativeBuildVersion ?? "1";

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {/* PITCH-BLACK TOP OPERATIONAL STAGE */}
        <View style={styles.darkStage}>
          <Pressable
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/(owner)/settings")
            }
            style={{
              alignSelf: "flex-start",
              borderWidth: 1,
              borderColor: SARAI_COLORS.hairlineDark,
              paddingHorizontal: 10,
              paddingVertical: 6,
              marginBottom: 14,
            }}
          >
            <Text
              style={{
                fontFamily: "JetBrainsMono_700Bold",
                fontSize: 10,
                color: "#FFFFFF",
              }}
            >
              ← BACK
            </Text>
          </Pressable>
          <Text style={styles.eyebrow}>
            SARAI DESK // SPIKE 0A · HARDWARE RING TEST
          </Text>
          <Text style={styles.heroTitle}>Ringing & Lock-Screen Harness</Text>
          <View style={styles.metaStrip}>
            <Text style={styles.metaText}>
              {report.oemDisplayName.toUpperCase()} · API {status.sdkInt} · v{appVersion} ({buildVersion})
            </Text>
            <Text
              style={[
                styles.metaBadge,
                nativeReady || Platform.OS === "web"
                  ? styles.metaBadgeOk
                  : styles.metaBadgeWarn,
              ]}
            >
              {nativeReady
                ? "NATIVE LINKED"
                : Platform.OS === "web"
                  ? "WEB AUDIO SIM"
                  : "JS PREVIEW"}
            </Text>
          </View>

          <Pressable
            onPress={() => handleTriggerNow("orders_urgent")}
            style={styles.primaryTrigger}
          >
            <Text style={styles.primaryTriggerText}>
              TRIGGER URGENT ORDER RING NOW →
            </Text>
            <Text style={styles.primaryTriggerSub}>
              orders_urgent_v1 · USAGE_ALARM loop · 60s cap
            </Text>
          </Pressable>

          <View style={styles.secondaryTriggerRow}>
            <Pressable
              onPress={
                countdownSec === null ? handleSchedule15s : handleCancelScheduled
              }
              style={[styles.secondaryTrigger, { flex: 1 }]}
            >
              <Text style={styles.secondaryTriggerText}>
                {countdownSec === null
                  ? "SCHEDULE LOCK-SCREEN RING (15S)"
                  : `CANCEL WAKE TEST (${countdownSec}S)`}
              </Text>
              <Text style={styles.secondaryTriggerSub}>
                {countdownSec === null
                  ? "Tap, lock screen, wait 15s"
                  : `Mode: ${scheduleMode ?? "alarm_clock"} · Lock screen now`}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => handleTriggerNow("owner_tripwire")}
              style={styles.tripwireTrigger}
            >
              <Text style={styles.tripwireTriggerText}>TRIPWIRE</Text>
              <Text style={styles.tripwireTriggerSub}>SIREN</Text>
            </Pressable>
          </View>

          <View style={styles.logBox}>
            <Text style={styles.logText}>{lastLog}</Text>
          </View>
        </View>

        {/* STARK WHITE 4-STEP OEM READINESS SHEET */}
        <View style={styles.lightSheet}>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.sheetEyebrow}>DEVICE READINESS CHECKLIST</Text>
              <Text style={styles.sheetTitle}>
                {report.readyCount}/4 Ready
              </Text>
            </View>
            <Pressable onPress={refreshStatus} style={styles.refreshBtn}>
              <Text style={styles.refreshBtnText}>REFRESH</Text>
            </Pressable>
          </View>

          {report.steps.map((step) => {
            const isReady = step.state === "ready";
            return (
              <View key={step.id} style={styles.stepRow}>
                <View style={styles.stepTop}>
                  <View style={styles.stepTitleWrap}>
                    <Text style={styles.stepIndex}>0{step.index}</Text>
                    <Text style={styles.stepTitle}>{step.title}</Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      isReady ? styles.statusReady : styles.statusAction,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        isReady
                          ? styles.statusReadyText
                          : styles.statusActionText,
                      ]}
                    >
                      {isReady
                        ? "READY"
                        : step.state === "manual_verify"
                          ? "VERIFY"
                          : "ACTION"}
                    </Text>
                  </View>
                </View>

                <Text style={styles.stepDetail}>{step.detail}</Text>

                <View style={styles.stepActions}>
                  <Pressable
                    onPress={() => void handleStepPrimaryAction(step)}
                    style={styles.stepBtnPrimary}
                  >
                    <Text style={styles.stepBtnPrimaryText}>
                      {step.actionLabel}
                    </Text>
                  </Pressable>
                  {step.secondaryActionLabel ? (
                    <Pressable
                      onPress={() => handleStepSecondaryAction(step)}
                      style={styles.stepBtnSecondary}
                    >
                      <Text style={styles.stepBtnSecondaryText}>
                        {step.secondaryActionLabel}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}

          {/* OTA & NATIVE APK SELF-UPDATE GATE */}
          <View style={styles.otaCard}>
            <Text style={styles.sheetEyebrow}>OTA & APK RELEASE GATE</Text>
            <Text style={styles.otaDetail}>{otaMessage}</Text>
            <View style={styles.stepActions}>
              <Pressable
                onPress={() => void handleCheckOta()}
                style={styles.stepBtnPrimary}
              >
                <Text style={styles.stepBtnPrimaryText}>CHECK OTA UPDATE</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  openUnknownSourcesSettings();
                  setLastLog("Opened Install Unknown Apps setting.");
                  refreshStatus();
                }}
                style={styles.stepBtnSecondary}
              >
                <Text style={styles.stepBtnSecondaryText}>
                  {status.canRequestPackageInstalls
                    ? "APK INSTALL: ON"
                    : "ALLOW APK UPDATE"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
  },
  scroll: {
    flex: 1,
    backgroundColor: SARAI_COLORS.surfaceLight,
  },
  scrollContent: {
    paddingBottom: 32,
  },
  darkStage: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 22,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 8,
  },
  heroTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: SARAI_COLORS.inkOnDark,
    marginBottom: 12,
  },
  metaStrip: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingVertical: 10,
    marginBottom: 16,
    gap: 8,
  },
  metaText: {
    flex: 1,
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 10,
    color: SARAI_COLORS.inkMutedOnDark,
    fontVariant: ["tabular-nums"],
  },
  metaBadge: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: SARAI_RADIUS.none,
    overflow: "hidden",
  },
  metaBadgeOk: {
    backgroundColor: SARAI_COLORS.emeraldAccent,
    color: "#FFFFFF",
  },
  metaBadgeWarn: {
    backgroundColor: SARAI_COLORS.amberBg,
    color: "#FFFFFF",
  },
  primaryTrigger: {
    backgroundColor: SARAI_COLORS.surfaceLight,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: SARAI_RADIUS.none,
    marginBottom: 10,
  },
  primaryTriggerText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    letterSpacing: 0.4,
    color: SARAI_COLORS.inkPrimary,
  },
  primaryTriggerSub: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 10,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 4,
    fontVariant: ["tabular-nums"],
  },
  secondaryTriggerRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  secondaryTrigger: {
    backgroundColor: SARAI_COLORS.surfaceDark,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  secondaryTriggerText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 12,
    color: SARAI_COLORS.inkOnDark,
  },
  secondaryTriggerSub: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 10,
    color: SARAI_COLORS.inkMutedOnDark,
    marginTop: 4,
    fontVariant: ["tabular-nums"],
  },
  tripwireTrigger: {
    backgroundColor: SARAI_COLORS.crimsonBg,
    paddingVertical: 14,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  tripwireTriggerText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
  },
  tripwireTriggerSub: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 9,
    color: "#FECACA",
    marginTop: 2,
  },
  logBox: {
    backgroundColor: SARAI_COLORS.surfaceDark,
    borderLeftWidth: 2,
    borderLeftColor: SARAI_COLORS.amberAccent,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  logText: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
  },
  lightSheet: {
    backgroundColor: SARAI_COLORS.surfaceLight,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingBottom: 14,
  },
  sheetEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.6,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 4,
  },
  sheetTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 20,
    letterSpacing: -0.5,
    color: SARAI_COLORS.inkPrimary,
  },
  refreshBtn: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: SARAI_RADIUS.none,
  },
  refreshBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  stepRow: {
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 16,
  },
  stepTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  stepTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepIndex: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  stepTitle: {
    flex: 1,
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: SARAI_RADIUS.none,
  },
  statusReady: {
    backgroundColor: "#DCFCE7",
  },
  statusAction: {
    backgroundColor: "#FEF3C7",
  },
  statusBadgeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
  },
  statusReadyText: {
    color: "#166534",
  },
  statusActionText: {
    color: "#92400E",
  },
  stepDetail: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 10,
  },
  stepActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  stepBtnPrimary: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: SARAI_RADIUS.none,
  },
  stepBtnPrimaryText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
    color: "#FFFFFF",
  },
  stepBtnSecondary: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: SARAI_RADIUS.none,
  },
  stepBtnSecondaryText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
  otaCard: {
    marginTop: 18,
    padding: 16,
    backgroundColor: "#F4F4F5",
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    borderRadius: SARAI_RADIUS.none,
  },
  otaDetail: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 12,
    fontVariant: ["tabular-nums"],
  },
});
