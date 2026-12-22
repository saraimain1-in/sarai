import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "Sarai Desk",
  slug: "sarai-desk",
  scheme: "saraidesk",
  version: "0.1.0",
  platforms: ["android"],
  userInterfaceStyle: "dark",
  runtimeVersion: {
    policy: "appVersion",
  },
  android: {
    package: "com.saraidesk.staff",
    adaptiveIcon: {
      backgroundColor: "#0A0A0A",
    },
  },
  plugins: [
    "expo-router",
    "expo-sqlite",
    "expo-font",
    "expo-secure-store",
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
