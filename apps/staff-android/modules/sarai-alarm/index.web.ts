import type {
  AlarmChannel,
  AlarmPayload,
  DeviceReadinessStatus,
  OemIntentCandidate,
  OemLaunchResult,
  ScheduledAlarmResult,
} from "./index";

export const CHANNEL_IDS = {
  ordersUrgent: "orders_urgent_v1",
  ownerTripwire: "owner_tripwire_v1",
} as const;

const MAX_RING_DURATION_MS = 60_000;

let ringing = false;
let activePayload: AlarmPayload | null = null;
let audioCtx: AudioContext | null = null;
let chimeInterval: ReturnType<typeof setInterval> | null = null;
let autoStopTimer: ReturnType<typeof setTimeout> | null = null;
let scheduledTimer: ReturnType<typeof setTimeout> | null = null;

const listeners = new Set<(payload: AlarmPayload) => void>();

// Simulated 4-step readiness state for Chrome Desktop preview
const simStatus: DeviceReadinessStatus = {
  sdkInt: 34,
  manufacturer: "Chrome Web",
  brand: "WebPreview",
  postNotificationsGranted: false,
  notificationsEnabled: false,
  urgentChannelBlocked: false,
  urgentChannelCanBypassDnd: false,
  isIgnoringBatteryOptimizations: false,
  canUseFullScreenIntent: false,
  canRequestPackageInstalls: false,
};

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx || audioCtx.state === "closed") {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// Unlock Web Audio on the user's first pointer/key gesture so Realtime chimes play audibly
if (typeof window !== "undefined") {
  const unlockAudio = () => {
    getAudioContext();
    window.removeEventListener("pointerdown", unlockAudio);
    window.removeEventListener("keydown", unlockAudio);
  };
  window.addEventListener("pointerdown", unlockAudio, { passive: true });
  window.addEventListener("keydown", unlockAudio, { passive: true });
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(
    gainPeak,
    ctx.currentTime + startOffsetSec + 0.012,
  );
  gain.gain.exponentialRampToValueAtTime(
    0.0001,
    ctx.currentTime + startOffsetSec + durationSec,
  );

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffsetSec);
  osc.stop(ctx.currentTime + startOffsetSec + durationSec + 0.02);
}

function playChimeBurst(channel: AlarmChannel) {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (channel === "owner_tripwire") {
    // Urgent 880Hz / 660Hz + B5 siren matching owner_tripwire_chime.wav
    playTone(ctx, 880.0, 0.0, 0.22, 0.22);
    playTone(ctx, 660.0, 0.26, 0.22, 0.22);
    playTone(ctx, 880.0, 0.52, 0.22, 0.22);
    playTone(ctx, 660.0, 0.78, 0.22, 0.22);
    playTone(ctx, 987.77, 1.04, 0.28, 0.25);
  } else {
    // Bright ascending C6-E6-G6 double bell matching orders_urgent_chime.wav
    playTone(ctx, 1046.5, 0.0, 0.24, 0.18);
    playTone(ctx, 1318.51, 0.22, 0.24, 0.18);
    playTone(ctx, 1567.98, 0.44, 0.34, 0.2);
    playTone(ctx, 1046.5, 0.96, 0.24, 0.18);
    playTone(ctx, 1318.51, 1.18, 0.24, 0.18);
    playTone(ctx, 1567.98, 1.4, 0.42, 0.2);
  }
}

export function isNativeAlarmAvailable(): boolean {
  return false;
}

export function ensureChannels(): boolean {
  return true;
}

export function startAlarm(payload: AlarmPayload): boolean {
  stopAlarm();
  ringing = true;
  activePayload = { ...payload };

  playChimeBurst(payload.channel);
  const loopMs = payload.channel === "owner_tripwire" ? 1800 : 2000;
  chimeInterval = setInterval(() => {
    if (!ringing) return;
    playChimeBurst(payload.channel);
  }, loopMs);

  // Hard 60-second safety auto-stop mirroring native ForegroundService
  autoStopTimer = setTimeout(() => {
    stopAlarm();
  }, MAX_RING_DURATION_MS);

  return true;
}

export function stopAlarm(): boolean {
  ringing = false;
  activePayload = null;
  if (chimeInterval !== null) {
    clearInterval(chimeInterval);
    chimeInterval = null;
  }
  if (autoStopTimer !== null) {
    clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }
  return true;
}

export function isAlarmRinging(): boolean {
  return ringing;
}

export function getActiveAlarmPayload(): AlarmPayload | null {
  return activePayload;
}

export function scheduleTestAlarm(
  delaySeconds: number,
  payload: AlarmPayload,
): ScheduledAlarmResult {
  cancelScheduledTestAlarm();
  const clampedSeconds = Math.max(3, Math.min(120, Math.round(delaySeconds)));
  const triggerAtMs = Date.now() + clampedSeconds * 1000;

  scheduledTimer = setTimeout(() => {
    scheduledTimer = null;
    startAlarm(payload);
    for (const listener of listeners) {
      listener(payload);
    }
  }, clampedSeconds * 1000);

  return {
    scheduled: true,
    mode: "allow_while_idle_fallback",
    delaySeconds: clampedSeconds,
    triggerAtMs,
  };
}

export function cancelScheduledTestAlarm(): boolean {
  if (scheduledTimer !== null) {
    clearTimeout(scheduledTimer);
    scheduledTimer = null;
  }
  return true;
}

export function getReadinessStatus(): DeviceReadinessStatus {
  return { ...simStatus };
}

export function openFullScreenIntentSettings(): boolean {
  simStatus.canUseFullScreenIntent = true;
  return true;
}

export function openBatteryOptimizationSettings(): boolean {
  simStatus.isIgnoringBatteryOptimizations = true;
  return true;
}

export function openChannelSettings(_channelId: string): boolean {
  simStatus.postNotificationsGranted = true;
  simStatus.notificationsEnabled = true;
  simStatus.urgentChannelBlocked = false;
  simStatus.urgentChannelCanBypassDnd = true;
  return true;
}

export function openUnknownSourcesSettings(): boolean {
  simStatus.canRequestPackageInstalls = true;
  return true;
}

export function openOemAutostartSettings(
  _candidates: OemIntentCandidate[],
): OemLaunchResult {
  return {
    opened: true,
    fallback: false,
    target: "web_simulation_toggle",
  };
}

export function setShowWhenLocked(_enabled: boolean): boolean {
  return true;
}

export async function getFcmToken(): Promise<string | null> {
  return null;
}

export function subscribeAlarmTriggered(
  listener: (payload: AlarmPayload) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetWebSimulationStateForTests(): void {
  stopAlarm();
  cancelScheduledTestAlarm();
  listeners.clear();
  simStatus.postNotificationsGranted = false;
  simStatus.notificationsEnabled = false;
  simStatus.urgentChannelBlocked = false;
  simStatus.urgentChannelCanBypassDnd = false;
  simStatus.isIgnoringBatteryOptimizations = false;
  simStatus.canUseFullScreenIntent = false;
  simStatus.canRequestPackageInstalls = false;
}
