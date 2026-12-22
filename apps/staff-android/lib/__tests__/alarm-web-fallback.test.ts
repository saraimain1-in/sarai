import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_OWNER_TRIPWIRE_PAYLOAD,
  DEFAULT_URGENT_ORDER_PAYLOAD,
} from "../alarm-payload";
import {
  CHANNEL_IDS,
  cancelScheduledTestAlarm,
  getActiveAlarmPayload,
  getReadinessStatus,
  isAlarmRinging,
  isNativeAlarmAvailable,
  openBatteryOptimizationSettings,
  openChannelSettings,
  openFullScreenIntentSettings,
  openOemAutostartSettings,
  openUnknownSourcesSettings,
  resetWebSimulationStateForTests,
  scheduleTestAlarm,
  startAlarm,
  stopAlarm,
  subscribeAlarmTriggered,
} from "../../modules/sarai-alarm/index.web";
import { evaluateDeviceReadiness } from "../readiness";

describe("Web Audio alarm fallback & simulated readiness", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetWebSimulationStateForTests();
  });

  afterEach(() => {
    resetWebSimulationStateForTests();
    vi.useRealTimers();
  });

  it("reports non-native mode and flips simulated readiness toggles cleanly to 4/4", () => {
    expect(isNativeAlarmAvailable()).toBe(false);

    const initial = evaluateDeviceReadiness(getReadinessStatus(), false);
    expect(initial.readyCount).toBe(0);
    expect(initial.allCriticalReady).toBe(false);

    openChannelSettings(CHANNEL_IDS.ordersUrgent);
    openBatteryOptimizationSettings();
    openFullScreenIntentSettings();
    openUnknownSourcesSettings();
    const oemRes = openOemAutostartSettings([]);
    expect(oemRes.opened).toBe(true);

    const updated = getReadinessStatus();
    expect(updated.canRequestPackageInstalls).toBe(true);
    const report = evaluateDeviceReadiness(updated, true);
    expect(report.readyCount).toBe(4);
    expect(report.allCriticalReady).toBe(true);
  });

  it("triggers ringing state on startAlarm, auto-stops after 60s, and stops immediately on stopAlarm", () => {
    startAlarm(DEFAULT_OWNER_TRIPWIRE_PAYLOAD);
    expect(isAlarmRinging()).toBe(true);
    expect(getActiveAlarmPayload()?.channel).toBe("owner_tripwire");

    vi.advanceTimersByTime(60_000);
    expect(isAlarmRinging()).toBe(false);
    expect(getActiveAlarmPayload()).toBeNull();

    startAlarm(DEFAULT_URGENT_ORDER_PAYLOAD);
    expect(isAlarmRinging()).toBe(true);
    stopAlarm();
    expect(isAlarmRinging()).toBe(false);
  });

  it("fires subscribeAlarmTriggered after 15s JS timer fallback and supports cancellation", () => {
    const onTrigger = vi.fn();
    const unsub = subscribeAlarmTriggered(onTrigger);

    const sched = scheduleTestAlarm(15, DEFAULT_URGENT_ORDER_PAYLOAD);
    expect(sched.scheduled).toBe(true);
    expect(sched.delaySeconds).toBe(15);

    vi.advanceTimersByTime(14_999);
    expect(onTrigger).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(onTrigger).toHaveBeenCalledWith(DEFAULT_URGENT_ORDER_PAYLOAD);
    expect(isAlarmRinging()).toBe(true);

    stopAlarm();
    scheduleTestAlarm(15, DEFAULT_OWNER_TRIPWIRE_PAYLOAD);
    cancelScheduledTestAlarm();
    vi.advanceTimersByTime(20_000);
    expect(onTrigger).toHaveBeenCalledTimes(1);

    unsub();
  });
});
