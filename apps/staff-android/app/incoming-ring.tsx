import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { BellRing, ShieldAlert } from "lucide-react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { Button, Pill } from "../components/ui";
import { setShowWhenLocked, stopAlarm } from "../modules/sarai-alarm";
import { parseIncomingRingParams } from "../lib/alarm-payload";
import { useI18n } from "../lib/i18n";
import {
  clearRingCoordinator,
  setRingScreenOpen,
  subscribeRingCoordinator,
  type BatchedRingOrder,
} from "../lib/order-ring-coordinator";
import { supabase } from "../lib/supabase";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function IncomingRingScreen() {
  useEffect(() => {
    if (Platform.OS === "web") return;
    let active = true;
    let activated = false;
    const tag = "sarai-incoming-ring";
    void activateKeepAwakeAsync(tag)
      .then(() => {
        if (!active) {
          void deactivateKeepAwake(tag).catch(() => {});
          return;
        }
        activated = true;
      })
      .catch(() => {});
    return () => {
      active = false;
      if (activated) {
        void deactivateKeepAwake(tag).catch(() => {});
      }
    };
  }, []);
  const router = useRouter();
  const { fonts, t } = useI18n();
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
  const [batchedOrders, setBatchedOrders] = useState<BatchedRingOrder[]>([]);
  const [accepting, setAccepting] = useState(false);

  const isMultiOrder = !isTripwire && batchedOrders.length > 1;
  const canAcceptSingleOrder =
    !isTripwire &&
    !isMultiOrder &&
    Boolean(payload.hotelId) &&
    UUID_REGEX.test(payload.orderId);

  useEffect(() => {
    setShowWhenLocked(true);
    if (!isTripwire) setRingScreenOpen(true);
    const unsub = isTripwire
      ? () => {}
      : subscribeRingCoordinator((orders) => setBatchedOrders(orders));
    return () => {
      unsub();
      if (!isTripwire) {
        stopAlarm();
        clearRingCoordinator();
        setRingScreenOpen(false);
      }
      setShowWhenLocked(false);
    };
  }, [isTripwire]);

  const handleSilence = async () => {
    stopAlarm();
    setShowWhenLocked(false);
    if (!isTripwire) clearRingCoordinator();
    if (canAcceptSingleOrder && payload.hotelId) {
      setAccepting(true);
      try {
        await supabase.rpc("update_order_status", {
          p_hotel_id: payload.hotelId,
          p_order_id: payload.orderId,
          p_new_status: "preparing",
        });
      } catch {
        // Silence still succeeds offline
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
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const uniqueRooms = Array.from(new Set(batchedOrders.map((o) => o.roomLabel))).slice(0, 12);

  return (
    <SafeAreaView
      style={[
        styles.root,
        { backgroundColor: isTripwire ? SARAI_V2_COLORS.redSoft : SARAI_V2_COLORS.canvas },
      ]}
    >
      <View
        style={[
          styles.heroCard,
          { backgroundColor: isTripwire ? SARAI_V2_COLORS.red : SARAI_V2_COLORS.brandPrimary },
        ]}
      >
        <View style={styles.heroTop}>
          {isTripwire ? (
            <ShieldAlert size={22} color="#FFFFFF" />
          ) : (
            <BellRing size={22} color="#FFFFFF" />
          )}
          <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
            {isTripwire
              ? t("ring.ownerTripwire")
              : isMultiOrder
                ? `${batchedOrders.length} NEW ORDERS`
                : t("ring.incomingOrder")}
          </Text>
        </View>
        <Text style={[styles.roomBadge, { fontFamily: fonts.extrabold }]}>
          {isMultiOrder ? `${batchedOrders.length} Orders` : `Room ${payload.roomLabel}`}
        </Text>
      </View>

      <View style={styles.body}>
        <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
          {isMultiOrder ? `${batchedOrders.length} Incoming Orders` : payload.title}
        </Text>
        <Text style={[styles.subtitle, { fontFamily: fonts.medium }]}>
          {isMultiOrder
            ? "Tap below to stop ringing and open your live orders."
            : payload.subtitle}
        </Text>
        {isMultiOrder ? (
          <View style={styles.chipsWrap}>
            {uniqueRooms.map((rm) => (
              <Pill key={rm} label={`Room ${rm}`} tone="amber" size="md" />
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Button
          label={
            canOpenAlert
              ? t("ring.openAlert")
              : isMultiOrder
                ? t("ring.viewAllOrders")
                : canAcceptSingleOrder
                  ? t("ring.acceptOrder")
                  : t("ring.acknowledge")
          }
          variant={isTripwire ? "danger" : "green"}
          size="lg"
          loading={accepting}
          onPress={() => void handleSilence()}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "space-between", padding: 16 },
  heroCard: {
    borderRadius: SARAI_V2_RADIUS.card,
    padding: 24,
    marginTop: 12,
    gap: 10,
  },
  heroTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  eyebrow: { fontSize: 12, color: "rgba(255,255,255,0.9)", letterSpacing: 0.6 },
  roomBadge: { fontSize: 42, color: "#FFFFFF", letterSpacing: -1 },
  body: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 8,
    gap: 10,
  },
  title: { fontSize: 26, color: SARAI_V2_COLORS.inkPrimary },
  subtitle: { fontSize: 16, lineHeight: 23, color: SARAI_V2_COLORS.inkSecondary },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  footer: { paddingBottom: 12 },
});
