import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useKeepAwake } from "expo-keep-awake";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { setShowWhenLocked, stopAlarm } from "../modules/sarai-alarm";
import { parseIncomingRingParams } from "../lib/alarm-payload";
import { supabase } from "../lib/supabase";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function IncomingRingScreen() {
  useKeepAwake();
  const router = useRouter();
  const params = useLocalSearchParams<{
    channel?: string;
    title?: string;
    subtitle?: string;
    roomLabel?: string;
    orderId?: string;
    hotelId?: string;
    alertId?: string;
  }>();

  const payload = parseIncomingRingParams(params);
  const isTripwire = payload.channel === "owner_tripwire";
  const canOpenAlert = isTripwire && Boolean(payload.alertId);
  const canAcceptOrder =
    !isTripwire &&
    Boolean(payload.hotelId) &&
    UUID_REGEX.test(payload.orderId);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    setShowWhenLocked(true);
    return () => {
      setShowWhenLocked(false);
    };
  }, []);

  const handleSilence = async () => {
    stopAlarm();
    setShowWhenLocked(false);
    if (canAcceptOrder && payload.hotelId) {
      setAccepting(true);
      try {
        await supabase.rpc("update_order_status", {
          p_hotel_id: payload.hotelId,
          p_order_id: payload.orderId,
          p_new_status: "preparing",
        });
      } catch {
        // Silence still succeeds even if status update fails offline
      } finally {
        setAccepting(false);
      }
    }
    if (canOpenAlert && payload.alertId) {
      router.replace({
        pathname: "/(owner)/home",
        params: { openAlertId: payload.alertId },
      });
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <View
        style={[
          styles.headerBand,
          isTripwire ? styles.headerTripwire : styles.headerUrgent,
        ]}
      >
        <Text
          style={[
            styles.bandEyebrow,
            isTripwire ? styles.bandEyebrowDark : styles.bandEyebrowLight,
          ]}
        >
          {isTripwire
            ? "OWNER TRIPWIRE · owner_tripwire_v1"
            : "URGENT ORDER · orders_urgent_v1"}
        </Text>
        <Text
          style={[
            styles.roomBadge,
            isTripwire ? styles.roomBadgeDark : styles.roomBadgeLight,
          ]}
        >
          RM {payload.roomLabel}
        </Text>
      </View>

      <View style={styles.body}>
        <Text style={styles.streamTag}>
          USAGE_ALARM LOOP · 60S SAFETY AUTO-TIMEOUT
        </Text>
        <Text style={styles.title}>{payload.title}</Text>
        <Text style={styles.subtitle}>{payload.subtitle}</Text>
        <Text style={styles.orderId}>REF: {payload.orderId}</Text>
      </View>

      <View style={styles.footer}>
        <Pressable
          disabled={accepting}
          onPress={() => void handleSilence()}
          style={[styles.silenceBtn, accepting && { opacity: 0.7 }]}
        >
          <Text style={styles.silenceBtnText}>
            {canOpenAlert
              ? "SILENCE & OPEN ALERT →"
              : canAcceptOrder
                ? "SILENCE & ACCEPT ORDER →"
                : "SILENCE & ACKNOWLEDGE →"}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SARAI_COLORS.canvasDark,
    justifyContent: "space-between",
  },
  headerBand: {
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 24,
    borderRadius: SARAI_RADIUS.none,
  },
  headerTripwire: {
    backgroundColor: SARAI_COLORS.crimsonBg,
  },
  headerUrgent: {
    backgroundColor: SARAI_COLORS.surfaceLight,
  },
  bandEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.6,
    marginBottom: 12,
  },
  bandEyebrowDark: {
    color: "#FECACA",
  },
  bandEyebrowLight: {
    color: SARAI_COLORS.inkSecondary,
  },
  roomBadge: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 52,
    letterSpacing: -1,
    fontVariant: ["tabular-nums"],
  },
  roomBadgeDark: {
    color: "#FFFFFF",
  },
  roomBadgeLight: {
    color: SARAI_COLORS.inkPrimary,
  },
  body: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  streamTag: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.4,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 12,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 30,
    letterSpacing: -0.75,
    color: SARAI_COLORS.inkOnDark,
    marginBottom: 10,
  },
  subtitle: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 16,
    lineHeight: 23,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 20,
  },
  orderId: {
    fontFamily: "JetBrainsMono_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkMutedOnDark,
    fontVariant: ["tabular-nums"],
  },
  footer: {
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  silenceBtn: {
    backgroundColor: SARAI_COLORS.surfaceLight,
    paddingVertical: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  silenceBtnText: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 15,
    letterSpacing: 0.6,
    color: SARAI_COLORS.inkPrimary,
  },
});
