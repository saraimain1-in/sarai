import { useEffect } from "react";
import { AppState, View } from "react-native";
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_600SemiBold,
  JetBrainsMono_700Bold,
} from "@expo-google-fonts/jetbrains-mono";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  useFonts,
} from "@expo-google-fonts/plus-jakarta-sans";
import { Stack, usePathname, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SARAI_COLORS } from "@sarai/shared";
import {
  ensureChannels,
  getActiveAlarmPayload,
  isAlarmRinging,
  subscribeAlarmTriggered,
} from "../modules/sarai-alarm";
import { buildIncomingRingHref } from "../lib/alarm-payload";

export default function RootLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_600SemiBold,
    JetBrainsMono_700Bold,
  });

  useEffect(() => {
    ensureChannels();

    const syncActiveRing = () => {
      if (isAlarmRinging() && pathname !== "/incoming-ring") {
        const active = getActiveAlarmPayload();
        if (active) {
          router.replace(buildIncomingRingHref(active));
        }
      }
    };

    syncActiveRing();
    const unsubTriggered = subscribeAlarmTriggered((payload) => {
      router.push(buildIncomingRingHref(payload));
    });
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        syncActiveRing();
      }
    });
    return () => {
      unsubTriggered();
      sub.remove();
    };
  }, [pathname, router]);

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: SARAI_COLORS.canvasDark }} />
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen
          name="incoming-ring"
          options={{
            presentation: "fullScreenModal",
            gestureEnabled: false,
            animation: "none",
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
