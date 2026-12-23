import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, BellRing, Send } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  ownerAlertPreferencesSchema,
  type OwnerAlertPreferences,
} from "@sarai/shared";
import { InfoTipButton } from "../../../components/InfoTipButton";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function OwnerAlertPreferencesScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel } = useAppContext();
  const { t } = useI18n();

  const [prefs, setPrefs] = useState<OwnerAlertPreferences | null>(null);
  const [telegramChatId, setTelegramChatId] = useState("");
  const [fcmEnabled, setFcmEnabled] = useState(true);
  const [telegramEnabled, setTelegramEnabled] = useState(true);
  const [crimsonAlarm, setCrimsonAlarm] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadPrefs = useCallback(async () => {
    if (!activeHotelId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("get_owner_alert_preferences", {
        p_hotel_id: activeHotelId,
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to load alert prefs.");
      const parsed = ownerAlertPreferencesSchema.parse(data);
      setPrefs(parsed);
      setTelegramChatId(parsed.telegram_chat_id ?? "");
      setFcmEnabled(parsed.alert_prefs.fcm);
      setTelegramEnabled(parsed.alert_prefs.telegram);
      setCrimsonAlarm(parsed.alert_prefs.crimson_alarm);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load alert preferences.");
    } finally {
      setLoading(false);
    }
  }, [activeHotelId]);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const handleSave = async () => {
    if (!activeHotelId || saving) return;
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const { data, error } = await supabase.rpc("update_owner_alert_preferences", {
        p_hotel_id: activeHotelId,
        p_telegram_chat_id: telegramChatId.trim(),
        p_alert_prefs: {
          fcm: fcmEnabled,
          telegram: telegramEnabled,
          crimson_alarm: crimsonAlarm,
        },
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to save.");
      setPrefs(ownerAlertPreferencesSchema.parse(data));
      setMsg(t("alertPage.savedMsg"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    if (!activeHotelId || testing) return;
    setTesting(true);
    setErr(null);
    setMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke("dispatch-notifications", {
        body: { mode: "test_telegram", hotel_id: activeHotelId },
      });
      if (error) {
        const errorText = error.message || "Telegram bot test unavailable.";
        if (errorText.includes("503") || errorText.includes("NOT_CONFIGURED")) {
          setMsg(t("alertPage.telegramNotConfigured"));
          return;
        }
        throw new Error(errorText);
      }
      const res = data as { sent?: boolean; message?: string; code?: string } | null;
      if (res?.code === "NOT_CONFIGURED") {
        setMsg(res.message ?? t("alertPage.telegramNotConfigured"));
      } else if (res?.sent) {
        setMsg(t("alertPage.telegramSent"));
      } else {
        setErr(res?.message ?? "Telegram test did not succeed.");
      }
    } catch (e) {
      setMsg(
        `Local test skipped: ${
          e instanceof Error ? e.message : "Edge Function not running locally."
        } Start supabase functions serve to test live.`,
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        <View style={styles.darkStage}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/(owner)/settings"))}
              style={[styles.backRow, { marginBottom: 0 }]}
            >
              <ArrowLeft size={16} color="#FFFFFF" />
              <Text style={styles.backText}>{t("tab.settings")}</Text>
            </Pressable>
            <InfoTipButton
              title={t("info.alertsTitle")}
              body={t("info.alertsBody")}
              variant="dark"
            />
          </View>
          <Text style={styles.eyebrow}>
            {t("alertPage.eyebrow")} · {activeHotel?.hotel_name ?? "HOTEL"}
          </Text>
          <Text style={styles.title}>{t("alertPage.title")}</Text>
        </View>

        <View style={styles.lightSheet}>
          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : (
            <>
              <Text style={styles.sectionLabel}>{t("alertPage.channelsLabel")}</Text>
              {(
                [
                  {
                    label: t("alertPage.loudAlarmTitle"),
                    sub: t("alertPage.loudAlarmSub"),
                    val: crimsonAlarm,
                    toggle: () => setCrimsonAlarm((v) => !v),
                  },
                  {
                    label: t("alertPage.phonePushTitle"),
                    sub: t("alertPage.phonePushSub"),
                    val: fcmEnabled,
                    toggle: () => setFcmEnabled((v) => !v),
                  },
                  {
                    label: t("alertPage.telegramTitle"),
                    sub: t("alertPage.telegramSub"),
                    val: telegramEnabled,
                    toggle: () => setTelegramEnabled((v) => !v),
                  },
                ] as const
              ).map((item) => (
                <Pressable key={item.label} onPress={item.toggle} style={styles.toggleRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.toggleTitle}>{item.label}</Text>
                    <Text style={styles.toggleSub}>{item.sub}</Text>
                  </View>
                  <View
                    style={[
                      styles.togglePill,
                      item.val ? styles.toggleOn : styles.toggleOff,
                    ]}
                  >
                    <Text
                      style={[
                        styles.togglePillText,
                        item.val ? { color: "#FFFFFF" } : { color: SARAI_COLORS.inkSecondary },
                      ]}
                    >
                      {item.val ? t("common.on") : t("common.off")}
                    </Text>
                  </View>
                </Pressable>
              ))}

              <Text style={[styles.sectionLabel, { marginTop: 18 }]}>
                {t("alertPage.telegramIdLabel")}
              </Text>
              <Text style={styles.helper}>
                {t("alertPage.telegramHelp")}
              </Text>
              <TextInput
                style={styles.input}
                value={telegramChatId}
                onChangeText={setTelegramChatId}
                placeholder="e.g. 123456789"
                placeholderTextColor="#A1A1AA"
                keyboardType="numbers-and-punctuation"
              />

              <Pressable
                disabled={saving}
                onPress={() => void handleSave()}
                style={[styles.primaryBtn, saving && { opacity: 0.6 }]}
              >
                <Text style={styles.primaryBtnText}>
                  {saving ? t("alertPage.saving") : t("alertPage.saveBtn")}
                </Text>
              </Pressable>

              <Pressable
                disabled={testing}
                onPress={() => void handleTestTelegram()}
                style={[styles.secondaryBtn, testing && { opacity: 0.6 }]}
              >
                <Send size={13} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.secondaryBtnText}>
                  {testing ? t("alertPage.testing") : t("alertPage.testTelegramBtn")}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => router.push("/hardware-spike")}
                style={styles.secondaryBtn}
              >
                <BellRing size={13} color={SARAI_COLORS.inkPrimary} />
                <Text style={styles.secondaryBtnText}>
                  {t("alertPage.phoneCheckBtn")}
                </Text>
              </Pressable>

              {err ? <Text style={styles.errBox}>{err}</Text> : null}
              {msg ? <Text style={styles.msgBox}>{msg}</Text> : null}

              <Text style={[styles.sectionLabel, { marginTop: 22 }]}>
                {t("alertPage.recentLabel", { count: prefs?.recent_deliveries.length ?? 0 })}
              </Text>
              {(prefs?.recent_deliveries.length ?? 0) === 0 ? (
                <Text style={styles.helper}>{t("alertPage.noDeliveries")}</Text>
              ) : (
                prefs?.recent_deliveries.map((d) => (
                  <View key={d.id} style={styles.deliveryRow}>
                    <Text style={styles.deliveryChan}>
                      {d.channel.toUpperCase()} · {d.status.toUpperCase()}
                    </Text>
                    <Text style={styles.deliveryMeta}>
                      {new Date(d.created_at).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                      {d.retry_count > 0 ? ` · Retry ${d.retry_count}` : ""}
                      {d.last_error ? ` · ${d.last_error}` : ""}
                    </Text>
                  </View>
                ))
              )}
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 20 },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 },
  backText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: "#FFFFFF", letterSpacing: 1.2 },
  eyebrow: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 10, letterSpacing: 1.4, color: SARAI_COLORS.inkMutedOnDark, marginBottom: 4 },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 26, letterSpacing: -0.6, color: "#FFFFFF" },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF", padding: 20 },
  sectionLabel: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 1.3, color: SARAI_COLORS.inkSecondary, marginBottom: 8 },
  helper: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12, color: SARAI_COLORS.inkSecondary, marginBottom: 10 },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 12,
  },
  toggleTitle: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 13, color: SARAI_COLORS.inkPrimary },
  toggleSub: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 11, color: SARAI_COLORS.inkSecondary, marginTop: 2 },
  togglePill: { paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1 },
  toggleOn: { backgroundColor: SARAI_COLORS.canvasDark, borderColor: SARAI_COLORS.canvasDark },
  toggleOff: { backgroundColor: "#FAFAFA", borderColor: SARAI_COLORS.dividerLight },
  togglePillText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10 },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 12,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtn: { backgroundColor: SARAI_COLORS.canvasDark, paddingVertical: 13, alignItems: "center", marginBottom: 10 },
  primaryBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#FFFFFF", letterSpacing: 0.8 },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingVertical: 12,
    marginBottom: 10,
  },
  secondaryBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, color: SARAI_COLORS.inkPrimary },
  errBox: { borderWidth: 1, borderColor: "#FCA5A5", backgroundColor: "#FEF2F2", color: SARAI_COLORS.crimsonBg, fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11, padding: 10, marginTop: 6 },
  msgBox: { borderWidth: 1, borderColor: "#86EFAC", backgroundColor: "#F0FDF4", color: "#166534", fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11, padding: 10, marginTop: 6 },
  deliveryRow: { borderBottomWidth: 1, borderBottomColor: SARAI_COLORS.dividerLight, paddingVertical: 8 },
  deliveryChan: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: SARAI_COLORS.inkPrimary },
  deliveryMeta: { fontFamily: "JetBrainsMono_500Medium", fontSize: 10, color: SARAI_COLORS.inkSecondary, marginTop: 2 },
});
