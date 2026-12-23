import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "Sarai Desk",
  slug: "sarai-desk",
  scheme: "saraidesk",
  version: "0.1.0",
  icon: "./assets/images/sarai-logo.png",
  platforms: ["android", "web"],
  userInterfaceStyle: "dark",
  web: {
    bundler: "metro",
    output: "single",
    favicon: "./assets/images/sarai-logo.png",
  },
  runtimeVersion: {
    policy: "appVersion",
  },
  updates: {
    enabled: true,
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
  },
  android: {
    package: "com.saraidesk.staff",
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: "./assets/images/sarai-logo.png",
      backgroundColor: "#0A0A0A",
    },
  },
  plugins: [
    "expo-router",
    "expo-sqlite",
    "expo-font",
    "expo-secure-store",
    "expo-sharing",
    "./plugins/withSaraiAlarm",
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
