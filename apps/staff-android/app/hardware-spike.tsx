import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AppState,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Application from "expo-application";
import * as Device from "expo-device";
import * as Updates from "expo-updates";
import { useRouter } from "expo-router";
import { BellRing, Clock, RefreshCw } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import {
  AlertBanner,
  AppHeader,
  Button,
  Card,
  Pill,
  ScreenShell,
} from "../components/ui";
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
  DEFAULT_URGENT_ORDER_PAYLOAD,
  buildIncomingRingHref,
} from "../lib/alarm-payload";
import { useI18n } from "../lib/i18n";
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

export default function PhoneAlarmCheckScreen() {
  const router = useRouter();
  const { fonts, lang } = useI18n();
  const [status, setStatus] = useState<DeviceReadinessStatus>(FALLBACK_STATUS);
  const [autostartConfirmed, setAutostartConfirmed] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [lastLog, setLastLog] = useState<string>("Tap Test Ring below to check sound on this phone.");
  const [otaMessage, setOtaMessage] = useState<string>(
    `Version ${Application.nativeApplicationVersion ?? "0.1.0"} · ${Updates.channel ?? "local"}`,
  );

  const nativeReady = isNativeAlarmAvailable();

  const refreshStatus = useCallback(() => {
    const next = getReadinessStatus();
    if (next) setStatus(next);
  }, []);

  useEffect(() => {
    refreshStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshStatus();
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

  const handleTestLiveOrderRing = () => {
    const payload = DEFAULT_URGENT_ORDER_PAYLOAD;
    const ok = startAlarm(payload);
    setLastLog(
      Platform.OS === "web"
        ? "Playing test order chime in browser."
        : ok
          ? "Playing live order ring on this phone."
          : "Alarm sound works in the installed Android app.",
    );
    router.push(buildIncomingRingHref(payload));
  };

  const handleSchedule15s = () => {
    const res = scheduleTestAlarm(15, {
      ...DEFAULT_URGENT_ORDER_PAYLOAD,
      title: "15s Lock-Screen Test",
      subtitle: "Testing live order ring with screen off",
      orderId: "alarm-check-15s",
    });
    if (res?.scheduled) {
      setCountdownSec(res.delaySeconds);
      setLastLog("Scheduled! Lock your phone screen now and wait 15 seconds.");
    } else {
      setLastLog("Lock-screen test requires the installed Android app.");
    }
  };

  const handleCancelScheduled = () => {
    cancelScheduledTestAlarm();
    setCountdownSec(null);
    setLastLog("Scheduled lock-screen test cancelled.");
  };

  const handleStepPrimaryAction = async (step: ReadinessStep) => {
    if (step.id === "notifications") {
      if (Platform.OS === "android" && status.sdkInt >= 33 && !status.postNotificationsGranted) {
        const res = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        setLastLog(`Notification permission: ${res}`);
        refreshStatus();
        return;
      }
      openChannelSettings(CHANNEL_IDS.ordersUrgent);
      setLastLog("Opened notification sound settings.");
      refreshStatus();
      return;
    }

    if (step.id === "battery") {
      openBatteryOptimizationSettings();
      setLastLog("Choose 'Unrestricted' so Android doesn't pause order alerts.");
      refreshStatus();
      return;
    }

    if (step.id === "oem_autostart") {
      const result = openOemAutostartSettings(oemConfig.candidates);
      if (Platform.OS === "web") setAutostartConfirmed(true);
      setLastLog(
        result.fallback
          ? "Opened App Info. Allow background activity & autostart."
          : "Opened phone autostart settings.",
      );
      refreshStatus();
      return;
    }

    if (step.id === "fullscreen_dnd") {
      if (status.sdkInt >= 34 && !status.canUseFullScreenIntent) {
        openFullScreenIntentSettings();
        setLastLog("Turn ON Full-Screen Alerts so new orders wake your screen.");
      } else {
        openChannelSettings(CHANNEL_IDS.ordersUrgent);
        setLastLog("Opened Do Not Disturb setting for order alerts.");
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
      setLastLog("Opened Do Not Disturb setting.");
      refreshStatus();
    }
  };

  const handleCheckOta = async () => {
    try {
      if (!Updates.isEnabled) {
        setOtaMessage("Automatic updates are turned on in the installed APK.");
        return;
      }
      setOtaMessage("Checking for updates...");
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        setOtaMessage("You are on the latest version.");
        return;
      }
      await Updates.fetchUpdateAsync();
      setOtaMessage("Update downloaded — restarting...");
      await Updates.reloadAsync();
    } catch (err) {
      setOtaMessage(err instanceof Error ? `Update check failed: ${err.message}` : "Update error");
    }
  };

  const readyCount = report.steps.filter((s) => s.state === "ready").length;

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "फोन अलार्म और बैटरी जाँच" : "Phone Alarm & Battery Setup"}
          subtitle={`${report.oemDisplayName} · ${nativeReady ? "Ready for Android" : Platform.OS === "web" ? "Browser Preview" : "Preview"}`}
          onBack={() =>
            router.canGoBack() ? router.back() : router.replace("/(owner)/settings")
          }
          right={
            <Pill
              label={`${readyCount}/${report.steps.length} Ready`}
              tone={readyCount === report.steps.length ? "green" : "amber"}
            />
          }
        />
      }
    >
      {/* Test Ring Actions */}
      <Card tone="brand">
        <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
          Test Order Ring Sound
        </Text>
        <Text style={[styles.cardSub, { fontFamily: fonts.medium }]}>
          Make sure new orders & self check-ins ring loudly on this phone even when the screen is off.
        </Text>
        <Button
          label="Test Live Order Ring"
          variant="primary"
          size="lg"
          leftIcon={<BellRing size={17} color={SARAI_V2_COLORS.white} />}
          onPress={handleTestLiveOrderRing}
        />
        <Button
          label={
            countdownSec === null
              ? "Schedule 15s Lock-Screen Ring"
              : `Cancel Test (${countdownSec}s left — lock screen now)`
          }
          variant="outline"
          size="md"
          leftIcon={<Clock size={15} color={SARAI_V2_COLORS.inkPrimary} />}
          onPress={countdownSec === null ? handleSchedule15s : handleCancelScheduled}
        />
        <Text style={[styles.logLine, { fontFamily: fonts.semibold }]}>{lastLog}</Text>
      </Card>

      {/* 4-Step Phone Readiness Checklist */}
      <View style={styles.sectionHead}>
        <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
          Setup Checklist ({readyCount}/{report.steps.length} Ready)
        </Text>
        <Button
          label="Refresh"
          variant="outline"
          size="sm"
          fullWidth={false}
          leftIcon={<RefreshCw size={13} color={SARAI_V2_COLORS.inkPrimary} />}
          onPress={refreshStatus}
        />
      </View>

      {report.steps.map((step, idx) => {
        const isReady = step.state === "ready";
        const isVerify = step.state === "manual_verify";
        return (
          <Card key={step.id} tone={isReady ? "green" : "default"}>
            <View style={styles.stepTop}>
              <Text style={[styles.stepNum, { fontFamily: fonts.bold }]}>
                0{idx + 1}
              </Text>
              <Text style={[styles.stepTitle, { fontFamily: fonts.extrabold }]}>
                {step.title}
              </Text>
              <Pill
                label={isReady ? "Ready" : isVerify ? "Verify" : "Action Needed"}
                tone={isReady ? "green" : "amber"}
                size="sm"
              />
            </View>
            <Text style={[styles.stepDesc, { fontFamily: fonts.medium }]}>
              {step.detail}
            </Text>
            <View style={styles.stepBtns}>
              <Button
                label={step.actionLabel}
                variant={isReady ? "outline" : "primary"}
                size="sm"
                fullWidth={false}
                style={{ flex: 1 }}
                onPress={() => void handleStepPrimaryAction(step)}
              />
              {step.id === "oem_autostart" ? (
                <Button
                  label={autostartConfirmed ? "Undo" : "Mark Done"}
                  variant="soft"
                  size="sm"
                  fullWidth={false}
                  onPress={() => handleStepSecondaryAction(step)}
                />
              ) : null}
              {step.id === "fullscreen_dnd" ? (
                <Button
                  label="DND Setting"
                  variant="outline"
                  size="sm"
                  fullWidth={false}
                  onPress={() => handleStepSecondaryAction(step)}
                />
              ) : null}
            </View>
          </Card>
        );
      })}

      <AlertBanner
        tone="blue"
        title="App Updates"
        subtitle={otaMessage}
        actionLabel="Check"
        onAction={() => void handleCheckOta()}
      />

      {Platform.OS === "android" ? (
        <Button
          label="Allow App APK Updates (Unknown Sources)"
          variant="outline"
          size="md"
          onPress={openUnknownSourcesSettings}
        />
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  cardTitle: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  cardSub: { fontSize: 12.5, color: SARAI_V2_COLORS.inkSecondary, lineHeight: 18 },
  logLine: {
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  sectionTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  stepTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepNum: { fontSize: 12, color: SARAI_V2_COLORS.brandPrimary },
  stepTitle: { flex: 1, fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  stepDesc: { fontSize: 12.5, color: SARAI_V2_COLORS.inkSecondary, lineHeight: 18 },
  stepBtns: { flexDirection: "row", gap: 8, alignItems: "center" },
});
