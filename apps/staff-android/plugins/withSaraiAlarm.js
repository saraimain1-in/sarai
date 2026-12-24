const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withProjectBuildGradle,
} = require("expo/config-plugins");

const REQUIRED_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.WAKE_LOCK",
  "android.permission.VIBRATE",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.REQUEST_INSTALL_PACKAGES",
  "android.permission.SCHEDULE_EXACT_ALARM",
  "android.permission.RECEIVE_BOOT_COMPLETED",
];

const SOUND_FILES = [
  "orders_urgent_chime.wav",
  "owner_tripwire_chime.wav",
];

/**
 * Pure helper exported for Vitest verification of AndroidManifest transformations.
 */
function applySaraiAlarmManifest(androidManifest) {
  const manifest = androidManifest.manifest ?? androidManifest;

  if (!Array.isArray(manifest["uses-permission"])) {
    manifest["uses-permission"] = [];
  }

  for (const permission of REQUIRED_PERMISSIONS) {
    const exists = manifest["uses-permission"].some(
      (entry) => entry?.$?.["android:name"] === permission,
    );
    if (!exists) {
      manifest["uses-permission"].push({
        $: { "android:name": permission },
      });
    }
  }

  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  const mainActivity = AndroidConfig.Manifest.getMainActivityOrThrow(androidManifest);
  mainActivity.$ = {
    ...mainActivity.$,
    "android:showWhenLocked": "true",
    "android:turnScreenOn": "true",
  };

  if (!Array.isArray(application.service)) {
    application.service = [];
  }
  const serviceName = "com.saraidesk.alarm.SaraiAlarmForegroundService";
  const existingService = application.service.find(
    (entry) => entry?.$?.["android:name"] === serviceName,
  );
  const serviceEntry = {
    $: {
      "android:name": serviceName,
      "android:enabled": "true",
      "android:exported": "false",
      "android:foregroundServiceType": "mediaPlayback",
    },
  };
  if (existingService) {
    existingService.$ = serviceEntry.$;
  } else {
    application.service.push(serviceEntry);
  }

  if (!Array.isArray(application.receiver)) {
    application.receiver = [];
  }
  const receiverName = "com.saraidesk.alarm.SaraiAlarmReceiver";
  const existingReceiver = application.receiver.find(
    (entry) => entry?.$?.["android:name"] === receiverName,
  );
  const receiverEntry = {
    $: {
      "android:name": receiverName,
      "android:enabled": "true",
      "android:exported": "false",
    },
  };
  if (existingReceiver) {
    existingReceiver.$ = receiverEntry.$;
  } else {
    application.receiver.push(receiverEntry);
  }

  const fcmServiceName = "com.saraidesk.alarm.SaraiFirebaseMessagingService";
  const existingFcmService = application.service.find(
    (entry) => entry?.$?.["android:name"] === fcmServiceName,
  );
  const fcmServiceEntry = {
    $: {
      "android:name": fcmServiceName,
      "android:enabled": "true",
      "android:exported": "false",
    },
    "intent-filter": [
      {
        action: [
          {
            $: {
              "android:name": "com.google.firebase.MESSAGING_EVENT",
            },
          },
        ],
      },
    ],
  };
  if (existingFcmService) {
    existingFcmService.$ = fcmServiceEntry.$;
    existingFcmService["intent-filter"] = fcmServiceEntry["intent-filter"];
  } else {
    application.service.push(fcmServiceEntry);
  }

  return androidManifest;
}

/**
 * Pure helper exported for Vitest verification of optional google-services.json discovery.
 */
function resolveGoogleServicesPath(projectRoot, envPath = process.env.GOOGLE_SERVICES_JSON) {
  const candidates = [];
  if (envPath && String(envPath).trim().length > 0) {
    const trimmed = String(envPath).trim();
    candidates.push(path.isAbsolute(trimmed) ? trimmed : path.resolve(projectRoot, trimmed));
  }
  candidates.push(path.join(projectRoot, "google-services.json"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function withOptionalGoogleServices(config) {
  const withCopy = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const gsPath = resolveGoogleServicesPath(modConfig.modRequest.projectRoot);
      if (!gsPath) {
        return modConfig;
      }
      const destPath = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app",
        "google-services.json",
      );
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(gsPath, destPath);
      return modConfig;
    },
  ]);

  const withRootGradle = withProjectBuildGradle(withCopy, (modConfig) => {
    const gsPath = resolveGoogleServicesPath(modConfig.modRequest.projectRoot);
    if (!gsPath) return modConfig;
    const contents = modConfig.modResults.contents;
    if (contents.includes("com.google.gms:google-services")) {
      return modConfig;
    }
    const classpathLine = "classpath('com.google.gms:google-services:4.4.2')";
    if (/dependencies\s*\{/.test(contents)) {
      modConfig.modResults.contents = contents.replace(
        /dependencies\s*\{/,
        `dependencies {\n        ${classpathLine}`,
      );
    }
    return modConfig;
  });

  return withAppBuildGradle(withRootGradle, (modConfig) => {
    const gsPath = resolveGoogleServicesPath(modConfig.modRequest.projectRoot);
    if (!gsPath) return modConfig;
    const contents = modConfig.modResults.contents;
    if (contents.includes("com.google.gms.google-services")) {
      return modConfig;
    }
    modConfig.modResults.contents = `${contents.trimEnd()}\n\napply plugin: 'com.google.gms.google-services'\n`;
    return modConfig;
  });
}

function withSaraiAlarmSounds(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, "assets", "sounds");
      const rawDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "raw",
      );

      fs.mkdirSync(rawDir, { recursive: true });
      for (const fileName of SOUND_FILES) {
        const srcPath = path.join(srcDir, fileName);
        if (!fs.existsSync(srcPath)) {
          throw new Error(
            `Missing alarm sound asset: ${srcPath}. Run 'pnpm --filter @sarai/staff-android run generate:sounds'.`,
          );
        }
        fs.copyFileSync(srcPath, path.join(rawDir, fileName));
      }

      return modConfig;
    },
  ]);
}

function withSaraiAlarm(config) {
  const updated = withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = applySaraiAlarmManifest(modConfig.modResults);
    return modConfig;
  });
  return withOptionalGoogleServices(withSaraiAlarmSounds(updated));
}

withSaraiAlarm.applySaraiAlarmManifest = applySaraiAlarmManifest;
withSaraiAlarm.resolveGoogleServicesPath = resolveGoogleServicesPath;
withSaraiAlarm.REQUIRED_PERMISSIONS = REQUIRED_PERMISSIONS;
withSaraiAlarm.SOUND_FILES = SOUND_FILES;

module.exports = withSaraiAlarm;
