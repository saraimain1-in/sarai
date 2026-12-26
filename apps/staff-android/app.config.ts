import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "Sarai Desk",
  slug: "sarai-desk",
  owner: "morpheus_code",
  scheme: "saraidesk",
  version: "0.2.0",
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
    url: "https://u.expo.dev/619dfa4b-b341-457c-b21f-289d1b7de7e6",
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 15000,
  },
  android: {
    package: "com.saraidesk.staff",
    versionCode: 3,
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
    [
      "expo-audio",
      {
        microphonePermission:
          "Allow Sarai Desk to record short voice updates for kitchen menu availability.",
      },
    ],
    "./plugins/withSaraiAlarm",
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    eas: {
      projectId: "619dfa4b-b341-457c-b21f-289d1b7de7e6",
    },
  },
};

export default config;
