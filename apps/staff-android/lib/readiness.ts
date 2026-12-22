import type { DeviceReadinessStatus } from "../modules/sarai-alarm";
import { getOemAutostartConfig } from "./oem-intents";

export type ReadinessStepId =
  | "notifications"
  | "battery"
  | "oem_autostart"
  | "fullscreen_dnd";

export type ReadinessStepState = "ready" | "action_required" | "manual_verify";

export interface ReadinessStep {
  id: ReadinessStepId;
  index: number;
  title: string;
  detail: string;
  state: ReadinessStepState;
  actionLabel: string;
  secondaryActionLabel?: string;
}

export interface DeviceReadinessReport {
  oemDisplayName: string;
  steps: ReadinessStep[];
  readyCount: number;
  allCriticalReady: boolean;
}

export function evaluateDeviceReadiness(
  status: DeviceReadinessStatus,
  manualAutostartConfirmed: boolean,
): DeviceReadinessReport {
  const oem = getOemAutostartConfig(status.manufacturer, status.brand);

  const notificationsReady =
    (status.sdkInt < 33 || status.postNotificationsGranted) &&
    status.notificationsEnabled &&
    !status.urgentChannelBlocked;

  const batteryReady = status.isIgnoringBatteryOptimizations;

  const autostartState: ReadinessStepState = manualAutostartConfirmed
    ? "ready"
    : oem.family === "generic"
      ? "manual_verify"
      : "action_required";

  const fullScreenOk = status.sdkInt < 34 || status.canUseFullScreenIntent;
  const fullScreenDndReady = fullScreenOk && status.urgentChannelCanBypassDnd;

  const steps: ReadinessStep[] = [
    {
      id: "notifications",
      index: 1,
      title: "Notifications & Urgent Channel",
      detail: notificationsReady
        ? "POST_NOTIFICATIONS granted and orders_urgent_v1 active."
        : status.urgentChannelBlocked
          ? "orders_urgent_v1 channel is blocked. Re-enable immediately."
          : "Grant notification permission so urgent orders can fire.",
      state: notificationsReady ? "ready" : "action_required",
      actionLabel: notificationsReady ? "CHANNEL SETTINGS" : "ALLOW NOTIFICATIONS",
    },
    {
      id: "battery",
      index: 2,
      title: "Unrestricted Battery",
      detail: batteryReady
        ? "Battery optimization bypassed for Sarai Desk."
        : "Allow Sarai Desk to run unrestricted so Android Doze never kills alarms.",
      state: batteryReady ? "ready" : "action_required",
      actionLabel: batteryReady ? "REVIEW" : "DISABLE OPTIMIZATION",
    },
    {
      id: "oem_autostart",
      index: 3,
      title: `OEM Autostart (${oem.displayName})`,
      detail: manualAutostartConfirmed
        ? "Confirmed enabled by operator."
        : oem.instructions,
      state: autostartState,
      actionLabel: "OPEN OEM SETTINGS",
      secondaryActionLabel: manualAutostartConfirmed ? "RESET CHECK" : "MARK DONE",
    },
    {
      id: "fullscreen_dnd",
      index: 4,
      title: "Lock-Screen Full-Screen & DND Override",
      detail: fullScreenDndReady
        ? "Full-screen lock takeover and DND bypass enabled."
        : !fullScreenOk
          ? "Android 14+ requires explicit Full-Screen Intent toggle."
          : "Enable Override Do Not Disturb on orders_urgent_v1 channel.",
      state: fullScreenDndReady ? "ready" : "action_required",
      actionLabel: !fullScreenOk ? "ALLOW FULL-SCREEN" : "OPEN DND SETTING",
      secondaryActionLabel: "CHANNEL DND",
    },
  ];

  const readyCount = steps.filter((s) => s.state === "ready").length;
  const allCriticalReady =
    notificationsReady && batteryReady && fullScreenOk;

  return {
    oemDisplayName: oem.displayName,
    steps,
    readyCount,
    allCriticalReady,
  };
}
