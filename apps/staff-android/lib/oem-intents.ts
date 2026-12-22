import type { OemIntentCandidate } from "../modules/sarai-alarm";

export type OemFamily =
  | "xiaomi"
  | "vivo"
  | "oppo_realme"
  | "samsung"
  | "generic";

export interface OemAutostartConfig {
  family: OemFamily;
  displayName: string;
  instructions: string;
  candidates: OemIntentCandidate[];
}

export function detectOemFamily(
  manufacturer?: string | null,
  brand?: string | null,
): OemFamily {
  const token = `${manufacturer ?? ""} ${brand ?? ""}`.toLowerCase();

  if (
    token.includes("xiaomi") ||
    token.includes("redmi") ||
    token.includes("poco")
  ) {
    return "xiaomi";
  }
  if (token.includes("vivo") || token.includes("iqoo")) {
    return "vivo";
  }
  if (
    token.includes("oppo") ||
    token.includes("realme") ||
    token.includes("oneplus")
  ) {
    return "oppo_realme";
  }
  if (token.includes("samsung")) {
    return "samsung";
  }
  return "generic";
}

export function getOemAutostartConfig(
  manufacturer?: string | null,
  brand?: string | null,
): OemAutostartConfig {
  const family = detectOemFamily(manufacturer, brand);

  switch (family) {
    case "xiaomi":
      return {
        family,
        displayName: "Xiaomi / HyperOS / MIUI",
        instructions:
          "Enable Autostart, set Battery Saver to No restrictions, and enable Show on Lock screen + Display pop-up windows while running in background.",
        candidates: [
          {
            packageName: "com.miui.securitycenter",
            className:
              "com.miui.permcenter.autostart.AutoStartManagementActivity",
          },
          {
            packageName: "com.miui.securitycenter",
            className:
              "com.miui.powerkeeper.ui.HiddenAppsConfigActivity",
          },
        ],
      };

    case "vivo":
      return {
        family,
        displayName: "Vivo / iQOO (FuntouchOS)",
        instructions:
          "Enable High Background Power Consumption and Autostart so orders wake the locked screen overnight.",
        candidates: [
          {
            packageName: "com.iqoo.secure",
            className:
              "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager",
          },
          {
            packageName: "com.vivo.permissionmanager",
            className:
              "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
          },
          {
            packageName: "com.iqoo.secure",
            className:
              "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity",
          },
        ],
      };

    case "oppo_realme":
      return {
        family,
        displayName: "Oppo / Realme / OnePlus (ColorOS)",
        instructions:
          "Turn ON Allow Auto-launch and Allow Background Activity under Battery usage.",
        candidates: [
          {
            packageName: "com.coloros.safecenter",
            className:
              "com.coloros.safecenter.permission.startup.StartupAppListActivity",
          },
          {
            packageName: "com.coloros.safecenter",
            className:
              "com.coloros.safecenter.startupapp.StartupAppListActivity",
          },
          {
            packageName: "com.oplus.battery",
            className:
              "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity",
          },
          {
            packageName: "com.oppo.safe",
            className:
              "com.oppo.safe.permission.startup.StartupAppListActivity",
          },
        ],
      };

    case "samsung":
      return {
        family,
        displayName: "Samsung (One UI)",
        instructions:
          "Add Sarai Desk to Never sleeping apps and set Battery to Unrestricted.",
        candidates: [
          {
            packageName: "com.samsung.android.lool",
            className:
              "com.samsung.android.sm.battery.ui.BatteryActivity",
          },
          {
            packageName: "com.samsung.android.sm",
            className:
              "com.samsung.android.sm.ui.battery.BatteryActivity",
          },
        ],
      };

    default:
      return {
        family: "generic",
        displayName: manufacturer?.trim() || "Android Device",
        instructions:
          "Open App Info > Battery and choose Unrestricted, and ensure background activity is allowed.",
        candidates: [],
      };
  }
}
