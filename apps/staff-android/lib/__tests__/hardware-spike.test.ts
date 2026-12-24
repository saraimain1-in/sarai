import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { DeviceReadinessStatus } from "../../modules/sarai-alarm";

vi.mock("../../modules/sarai-alarm", () => ({
  getFcmToken: vi.fn(async () => null),
}));
vi.mock("../supabase", () => ({
  supabase: { rpc: vi.fn(async () => ({ error: null })) },
}));

import {
  clearDeviceFcmToken,
  resetPushRegistrationCacheForTests,
  syncDeviceFcmToken,
} from "../push-registration";
import {
  DEFAULT_OWNER_TRIPWIRE_PAYLOAD,
  DEFAULT_URGENT_ORDER_PAYLOAD,
  buildIncomingRingHref,
  normalizeAlarmChannel,
  parseIncomingRingParams,
} from "../alarm-payload";
import { detectOemFamily, getOemAutostartConfig } from "../oem-intents";
import { evaluateDeviceReadiness } from "../readiness";
import { checkAppReleaseGate } from "../release-gate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

describe("OEM Autostart intent resolver", () => {
  it("maps Xiaomi, Redmi, and Poco to Xiaomi HyperOS/MIUI autostart candidates", () => {
    for (const [mfr, brand] of [
      ["Xiaomi", "xiaomi"],
      ["Xiaomi", "Redmi"],
      ["Xiaomi", "POCO"],
    ]) {
      expect(detectOemFamily(mfr, brand)).toBe("xiaomi");
      const cfg = getOemAutostartConfig(mfr, brand);
      expect(cfg.candidates.length).toBeGreaterThanOrEqual(2);
      expect(cfg.candidates[0]!.packageName).toBe("com.miui.securitycenter");
    }
  });

  it("maps Vivo/iQOO, Oppo/Realme/OnePlus, Samsung, and generic devices cleanly", () => {
    expect(detectOemFamily("vivo", "vivo")).toBe("vivo");
    expect(detectOemFamily("vivo", "iQOO")).toBe("vivo");
    expect(getOemAutostartConfig("vivo", "vivo").candidates.length).toBeGreaterThan(0);

    expect(detectOemFamily("OPPO", "oppo")).toBe("oppo_realme");
    expect(detectOemFamily("realme", "realme")).toBe("oppo_realme");
    expect(getOemAutostartConfig("realme", "realme").candidates.length).toBeGreaterThan(0);

    expect(detectOemFamily("samsung", "samsung")).toBe("samsung");
    expect(getOemAutostartConfig("samsung", "samsung").candidates.length).toBeGreaterThan(0);

    expect(detectOemFamily("Google", "google")).toBe("generic");
    expect(getOemAutostartConfig("Google", "google").candidates).toEqual([]);
  });
});

describe("4-step device readiness evaluator", () => {
  const baseStatus: DeviceReadinessStatus = {
    sdkInt: 34,
    manufacturer: "Xiaomi",
    brand: "Redmi",
    postNotificationsGranted: true,
    notificationsEnabled: true,
    urgentChannelBlocked: false,
    urgentChannelCanBypassDnd: true,
    isIgnoringBatteryOptimizations: true,
    canUseFullScreenIntent: true,
    canRequestPackageInstalls: true,
  };

  it("marks all 4 steps ready on API 34 when permissions and autostart are confirmed", () => {
    const report = evaluateDeviceReadiness(baseStatus, true);
    expect(report.readyCount).toBe(4);
    expect(report.allCriticalReady).toBe(true);
    expect(report.steps.every((s) => s.state === "ready")).toBe(true);
  });

  it("flags Android 14+ missing USE_FULL_SCREEN_INTENT as critical action_required", () => {
    const report = evaluateDeviceReadiness(
      { ...baseStatus, canUseFullScreenIntent: false },
      true,
    );
    expect(report.allCriticalReady).toBe(false);
    const step4 = report.steps.find((s) => s.id === "fullscreen_dnd");
    expect(step4?.state).toBe("action_required");
    expect(step4?.actionLabel).toBe("ALLOW FULL-SCREEN");
  });

  it("treats pre-API-33 POST_NOTIFICATIONS and pre-API-34 fullScreenIntent as satisfied", () => {
    const api30 = evaluateDeviceReadiness(
      {
        ...baseStatus,
        sdkInt: 30,
        postNotificationsGranted: false,
        canUseFullScreenIntent: false,
      },
      false,
    );
    expect(api30.allCriticalReady).toBe(true);
    expect(api30.steps.find((s) => s.id === "notifications")?.state).toBe("ready");
    expect(api30.steps.find((s) => s.id === "fullscreen_dnd")?.state).toBe("ready");
  });

  it("flags blocked urgent channel and missing battery exemption", () => {
    const report = evaluateDeviceReadiness(
      {
        ...baseStatus,
        urgentChannelBlocked: true,
        isIgnoringBatteryOptimizations: false,
      },
      false,
    );
    expect(report.allCriticalReady).toBe(false);
    expect(report.steps.find((s) => s.id === "notifications")?.state).toBe(
      "action_required",
    );
    expect(report.steps.find((s) => s.id === "battery")?.state).toBe(
      "action_required",
    );
  });
});

describe("Alarm payload & deep-link serialization", () => {
  it("round-trips orders_urgent and owner_tripwire payloads safely", () => {
    for (const payload of [
      DEFAULT_URGENT_ORDER_PAYLOAD,
      DEFAULT_OWNER_TRIPWIRE_PAYLOAD,
    ]) {
      const href = buildIncomingRingHref(payload);
      expect(href.pathname).toBe("/incoming-ring");
      expect(parseIncomingRingParams(href.params)).toEqual(payload);
    }

    expect(normalizeAlarmChannel("owner_tripwire_v1")).toBe("owner_tripwire");
    expect(normalizeAlarmChannel("unknown")).toBe("orders_urgent");

    const tripwireWithAlert = {
      ...DEFAULT_OWNER_TRIPWIRE_PAYLOAD,
      alertId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      hotelId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    };
    const tripwireHref = buildIncomingRingHref(tripwireWithAlert);
    expect(parseIncomingRingParams(tripwireHref.params)).toEqual(tripwireWithAlert);
  });
});

describe("Native APK release gate (app_releases)", () => {
  const baseRelease = {
    version_code: 2,
    version_name: "0.2.0",
    apk_url: "https://releases.saraidesk.in/sarai-0.2.0.apk",
    sha256_checksum: "abc123",
    is_mandatory: false,
  };

  it("returns up_to_date when current version matches or exceeds release", () => {
    expect(
      checkAppReleaseGate({
        currentVersionCode: 2,
        latestRelease: baseRelease,
        canRequestPackageInstalls: false,
      }).status,
    ).toBe("up_to_date");

    expect(
      checkAppReleaseGate({
        currentVersionCode: 3,
        latestRelease: null,
        canRequestPackageInstalls: false,
      }).status,
    ).toBe("up_to_date");
  });

  it("flags optional/mandatory updates and unknown-sources permission requirement", () => {
    const optional = checkAppReleaseGate({
      currentVersionCode: 1,
      latestRelease: baseRelease,
      canRequestPackageInstalls: false,
    });
    expect(optional.status).toBe("optional_update");
    expect(optional.requiresUnknownSourcesPermission).toBe(true);

    const mandatory = checkAppReleaseGate({
      currentVersionCode: 1,
      latestRelease: { ...baseRelease, is_mandatory: true },
      canRequestPackageInstalls: true,
    });
    expect(mandatory.status).toBe("mandatory_update");
    expect(mandatory.requiresUnknownSourcesPermission).toBe(false);
  });
});

describe("Synthesized alarm WAV assets & CNG config plugin", () => {
  it("bundles valid RIFF/WAVE chimes for both notification channels", () => {
    for (const fileName of [
      "orders_urgent_chime.wav",
      "owner_tripwire_chime.wav",
    ]) {
      const filePath = path.join(appRoot, "assets", "sounds", fileName);
      expect(existsSync(filePath), `Missing ${filePath}`).toBe(true);
      const buf = readFileSync(filePath);
      expect(buf.length).toBeGreaterThan(10_000);
      expect(buf.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(buf.subarray(8, 12).toString("ascii")).toBe("WAVE");
    }
  });

  it("injects required permissions, lock-screen flags, and mediaPlayback FGS into AndroidManifest", () => {
    const plugin = require("../../plugins/withSaraiAlarm.js");
    const mockManifest = {
      manifest: {
        $: {},
        "uses-permission": [],
        application: [
          {
            $: { "android:name": ".MainApplication" },
            activity: [
              {
                $: { "android:name": ".MainActivity" },
                "intent-filter": [
                  {
                    action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
                    category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const updated = plugin.applySaraiAlarmManifest(mockManifest);
    const perms = updated.manifest["uses-permission"].map(
      (p: { $: { "android:name": string } }) => p.$["android:name"],
    );

    for (const required of [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "android.permission.USE_FULL_SCREEN_INTENT",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      "android.permission.REQUEST_INSTALL_PACKAGES",
      "android.permission.WAKE_LOCK",
    ]) {
      expect(perms).toContain(required);
    }

    const app = updated.manifest.application[0];
    const mainActivity = app.activity[0];
    expect(mainActivity.$["android:showWhenLocked"]).toBe("true");
    expect(mainActivity.$["android:turnScreenOn"]).toBe("true");

    const fgs = app.service.find(
      (s: { $: { "android:name": string } }) =>
        s.$["android:name"] === "com.saraidesk.alarm.SaraiAlarmForegroundService",
    );
    expect(fgs.$["android:foregroundServiceType"]).toBe("mediaPlayback");

    const receiver = app.receiver.find(
      (r: { $: { "android:name": string } }) =>
        r.$["android:name"] === "com.saraidesk.alarm.SaraiAlarmReceiver",
    );
    expect(receiver).toBeDefined();

    const fcmService = app.service.find(
      (s: {
        $: { "android:name": string; "android:exported": string };
        "intent-filter"?: Array<{ action: Array<{ $: { "android:name": string } }> }>;
      }) => s.$["android:name"] === "com.saraidesk.alarm.SaraiFirebaseMessagingService",
    );
    expect(fcmService).toBeDefined();
    expect(fcmService.$["android:exported"]).toBe("false");
    expect(
      fcmService["intent-filter"]?.[0]?.action?.[0]?.$["android:name"],
    ).toBe("com.google.firebase.MESSAGING_EVENT");

    // Idempotent second run should not duplicate permissions or services
    const second = plugin.applySaraiAlarmManifest(updated);
    expect(second.manifest.application[0].service.length).toBe(2);
    expect(second.manifest.application[0].receiver.length).toBe(1);

    // Optional google-services.json resolver returns null cleanly when absent
    expect(
      plugin.resolveGoogleServicesPath(path.join(appRoot, "__no_google_services__"), ""),
    ).toBeNull();
  });
});

describe("FCM push registration lifecycle", () => {
  it("deduplicates unchanged (userId, token), re-registers on rotation or user switch, and clears on sign-out", async () => {
    resetPushRegistrationCacheForTests();
    let currentToken: string | null = "fcm-token-device-abc12345";
    const registerRpc = vi.fn(async () => ({ error: null }));
    const unregisterRpc = vi.fn(async () => ({ error: null }));
    const deps = {
      getToken: async () => currentToken,
      registerRpc,
      unregisterRpc,
    };

    // First sync registers
    const first = await syncDeviceFcmToken("user-1", deps);
    expect(first.synced).toBe(true);
    expect(registerRpc).toHaveBeenCalledTimes(1);
    expect(registerRpc).toHaveBeenLastCalledWith("fcm-token-device-abc12345");

    // Repeat with same user + token deduplicates
    const dup = await syncDeviceFcmToken("user-1", deps);
    expect(dup.synced).toBe(false);
    expect(registerRpc).toHaveBeenCalledTimes(1);

    // Token rotation re-registers
    currentToken = "fcm-token-device-rotated999";
    const rotated = await syncDeviceFcmToken("user-1", deps);
    expect(rotated.synced).toBe(true);
    expect(registerRpc).toHaveBeenCalledTimes(2);
    expect(registerRpc).toHaveBeenLastCalledWith("fcm-token-device-rotated999");

    // Different user on same device re-registers
    const user2 = await syncDeviceFcmToken("user-2", deps);
    expect(user2.synced).toBe(true);
    expect(registerRpc).toHaveBeenCalledTimes(3);

    // Clear on sign-out calls unregister with cached token and resets dedup cache
    const cleared = await clearDeviceFcmToken(deps);
    expect(cleared).toBe(true);
    expect(unregisterRpc).toHaveBeenCalledTimes(1);
    expect(unregisterRpc).toHaveBeenLastCalledWith("fcm-token-device-rotated999");

    // Subsequent login re-registers cleanly
    const afterLogout = await syncDeviceFcmToken("user-2", deps);
    expect(afterLogout.synced).toBe(true);
    expect(registerRpc).toHaveBeenCalledTimes(4);
  });
});
