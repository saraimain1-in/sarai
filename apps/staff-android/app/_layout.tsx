import { useEffect, useRef } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import * as Updates from "expo-updates";
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
  JetBrainsMono_600SemiBold,
  JetBrainsMono_700Bold,
} from "@expo-google-fonts/jetbrains-mono";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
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
import { AppProvider, useAppContext } from "../lib/app-context";
import { LanguageProvider } from "../lib/i18n";
import { isPublicPathname } from "../lib/routing";

function AuthSessionGuard() {
  const router = useRouter();
  const pathname = usePathname();
  const { initializing, session } = useAppContext();

  useEffect(() => {
    if (initializing || session) return;
    if (!isPublicPathname(pathname)) {
      if (router.canDismiss()) {
        router.dismissAll();
      }
      router.replace("/(auth)/welcome");
    }
  }, [initializing, pathname, router, session]);

  return null;
}

function AlarmTakeoverWatcher() {
  const router = useRouter();
  const pathname = usePathname();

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

  return null;
}

function OtaAutoUpdateWatcher() {
  const checkingRef = useRef(false);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    if (Platform.OS === "web" || __DEV__ || !Updates.isEnabled) {
      return;
    }

    const maybeUpdate = async () => {
      const now = Date.now();
      if (checkingRef.current || now - lastCheckRef.current < 5 * 60_000) {
        return;
      }
      if (isAlarmRinging()) {
        return;
      }
      checkingRef.current = true;
      lastCheckRef.current = now;
      try {
        const check = await Updates.checkForUpdateAsync();
        if (!check.isAvailable || isAlarmRinging()) return;
        await Updates.fetchUpdateAsync();
        if (!isAlarmRinging()) {
          await Updates.reloadAsync();
        }
      } catch {
        // Ignore transient network errors on weak hill-station 4G
      } finally {
        checkingRef.current = false;
      }
    };

    void maybeUpdate();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void maybeUpdate();
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  return null;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
    JetBrainsMono_700Bold,
  });

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: SARAI_COLORS.canvasDark }} />
    );
  }

  return (
    <SafeAreaProvider>
      <LanguageProvider>
      <AppProvider>
        <StatusBar style="light" />
        <View style={styles.desktopBackdrop}>
          <View style={styles.mobileShell}>
            <AuthSessionGuard />
            <AlarmTakeoverWatcher />
            <OtaAutoUpdateWatcher />
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)/welcome" />
              <Stack.Screen name="(auth)/phone-otp" />
              <Stack.Screen name="(auth)/recovery-setup" />
              <Stack.Screen name="(auth)/staff-pair" />
              <Stack.Screen name="(auth)/staff-pin" />
              <Stack.Screen name="(auth)/staff-pair-stub" />
              <Stack.Screen name="(onboarding)/create-hotel" />
              <Stack.Screen name="portfolio-hub" />
              <Stack.Screen name="staff-handoff" />
              <Stack.Screen name="(owner)" />
              <Stack.Screen name="(desk)" />
              <Stack.Screen name="(kitchen)" />
              <Stack.Screen name="hardware-spike" />
              <Stack.Screen
                name="incoming-ring"
                options={{
                  presentation: "fullScreenModal",
                  gestureEnabled: false,
                  animation: "none",
                }}
              />
            </Stack>
          </View>
        </View>
      </AppProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  desktopBackdrop: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    alignItems: Platform.OS === "web" ? "center" : "stretch",
  },
  mobileShell: {
    flex: 1,
    width: "100%",
    maxWidth: Platform.OS === "web" ? 430 : undefined,
    backgroundColor: SARAI_COLORS.canvasDark,
    borderLeftWidth: Platform.OS === "web" ? 1 : 0,
    borderRightWidth: Platform.OS === "web" ? 1 : 0,
    borderColor: SARAI_COLORS.hairlineDark,
    overflow: "hidden",
  },
});
