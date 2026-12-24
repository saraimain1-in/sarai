import { requireOptionalNativeModule } from "expo-modules-core";

export type AlarmChannel = "orders_urgent" | "owner_tripwire";

export interface AlarmPayload {
  channel: AlarmChannel;
  title: string;
  subtitle: string;
  roomLabel: string;
  orderId: string;
  hotelId?: string;
  alertId?: string;
}

export interface DeviceReadinessStatus {
  sdkInt: number;
  manufacturer: string;
  brand: string;
  postNotificationsGranted: boolean;
  notificationsEnabled: boolean;
  urgentChannelBlocked: boolean;
  urgentChannelCanBypassDnd: boolean;
  isIgnoringBatteryOptimizations: boolean;
  canUseFullScreenIntent: boolean;
  canRequestPackageInstalls: boolean;
}

export interface OemIntentCandidate {
  packageName: string;
  className: string;
}

export interface OemLaunchResult {
  opened: boolean;
  fallback: boolean;
  target: string;
}

export interface ScheduledAlarmResult {
  scheduled: boolean;
  mode: "alarm_clock" | "allow_while_idle_fallback";
  delaySeconds: number;
  triggerAtMs: number;
}

interface SaraiAlarmNativeModule {
  ensureChannels(): boolean;
  startAlarm(payload: AlarmPayload): boolean;
  stopAlarm(): boolean;
  isAlarmRinging(): boolean;
  getActiveAlarmPayload(): AlarmPayload | null;
  scheduleTestAlarm(
    delaySeconds: number,
    payload: AlarmPayload,
  ): ScheduledAlarmResult;
  cancelScheduledTestAlarm(): boolean;
  getReadinessStatus(): DeviceReadinessStatus;
  openFullScreenIntentSettings(): boolean;
  openBatteryOptimizationSettings(): boolean;
  openChannelSettings(channelId: string): boolean;
  openUnknownSourcesSettings(): boolean;
  openOemAutostartSettings(candidates: OemIntentCandidate[]): OemLaunchResult;
  setShowWhenLocked(enabled: boolean): boolean;
  getFcmToken(): Promise<string | null>;
}

const nativeModule =
  requireOptionalNativeModule<SaraiAlarmNativeModule>("SaraiAlarm");

export const CHANNEL_IDS = {
  ordersUrgent: "orders_urgent_v1",
  ownerTripwire: "owner_tripwire_v1",
} as const;

export function isNativeAlarmAvailable(): boolean {
  return nativeModule !== null;
}

export function ensureChannels(): boolean {
  return nativeModule?.ensureChannels() ?? false;
}

export function startAlarm(payload: AlarmPayload): boolean {
  return nativeModule?.startAlarm(payload) ?? false;
}

export function stopAlarm(): boolean {
  return nativeModule?.stopAlarm() ?? false;
}

export function isAlarmRinging(): boolean {
  return nativeModule?.isAlarmRinging() ?? false;
}

export function getActiveAlarmPayload(): AlarmPayload | null {
  return nativeModule?.getActiveAlarmPayload() ?? null;
}

export function scheduleTestAlarm(
  delaySeconds: number,
  payload: AlarmPayload,
): ScheduledAlarmResult | null {
  return nativeModule?.scheduleTestAlarm(delaySeconds, payload) ?? null;
}

export function cancelScheduledTestAlarm(): boolean {
  return nativeModule?.cancelScheduledTestAlarm() ?? false;
}

export function getReadinessStatus(): DeviceReadinessStatus | null {
  return nativeModule?.getReadinessStatus() ?? null;
}

export function openFullScreenIntentSettings(): boolean {
  return nativeModule?.openFullScreenIntentSettings() ?? false;
}

export function openBatteryOptimizationSettings(): boolean {
  return nativeModule?.openBatteryOptimizationSettings() ?? false;
}

export function openChannelSettings(channelId: string): boolean {
  return nativeModule?.openChannelSettings(channelId) ?? false;
}

export function openUnknownSourcesSettings(): boolean {
  return nativeModule?.openUnknownSourcesSettings() ?? false;
}

export function openOemAutostartSettings(
  candidates: OemIntentCandidate[],
): OemLaunchResult {
  return (
    nativeModule?.openOemAutostartSettings(candidates) ?? {
      opened: false,
      fallback: true,
      target: "native_unavailable",
    }
  );
}

export function setShowWhenLocked(enabled: boolean): boolean {
  return nativeModule?.setShowWhenLocked(enabled) ?? false;
}

export async function getFcmToken(): Promise<string | null> {
  if (!nativeModule?.getFcmToken) {
    return null;
  }
  try {
    const token = await nativeModule.getFcmToken();
    return token && token.trim().length > 0 ? token.trim() : null;
  } catch {
    return null;
  }
}

export function subscribeAlarmTriggered(
  _listener: (payload: AlarmPayload) => void,
): () => void {
  // On Android native, lock-screen takeover is driven by Notification fullScreenIntent
  // deep-link + AppState foreground resume checking isAlarmRinging().
  return () => {};
}
