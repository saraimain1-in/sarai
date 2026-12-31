import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BellRing, Send } from "lucide-react-native";
import {
  ownerAlertPreferencesSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type OwnerAlertPreferences,
} from "@sarai/shared";
import { InfoTipButton } from "../../../components/InfoTipButton";
import {
  AlertBanner,
  AppHeader,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  ToggleSwitch,
} from "../../../components/ui";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function OwnerAlertPreferencesScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel } = useAppContext();
  const { fonts, lang, t } = useI18n();

  const [prefs, setPrefs] = useState<OwnerAlertPreferences | null>(null);
  const [telegramChatId, setTelegramChatId] = useState("");
  const [fcmEnabled, setFcmEnabled] = useState(true);
  const [telegramEnabled, setTelegramEnabled] = useState(true);
  const [fullscreenRing, setFullscreenRing] = useState(true);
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
      setFullscreenRing(parsed.alert_prefs.fullscreen_ring_enabled ?? true);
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
          crimson_alarm: false,
          fullscreen_ring_enabled: fullscreenRing,
        },
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to save.");
      setPrefs(ownerAlertPreferencesSchema.parse(data));
      setMsg("Alert preferences saved.");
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
        setMsg(
          `Local test skipped: ${error.message || "Telegram Edge Function not running locally."}`,
        );
        return;
      }
      const res = data as { sent?: boolean; message?: string; code?: string } | null;
      if (res?.code === "NOT_CONFIGURED") {
        setMsg(res.message ?? "Telegram bot not configured yet.");
      } else if (res?.sent) {
        setMsg("Test Telegram alert sent!");
      } else {
        setErr(res?.message ?? "Telegram test did not succeed.");
      }
    } catch (e) {
      setMsg(
        `Local test skipped: ${e instanceof Error ? e.message : "Edge Function offline."}`,
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "अलर्ट और साउंड" : "Alerts & Sound"}
          subtitle={activeHotel?.hotel_name ?? "Sarai Hotel"}
          onBack={() =>
            router.canGoBack() ? router.back() : router.replace("/(owner)/settings")
          }
          right={
            <InfoTipButton
              title={t("info.alertsTitle")}
              body={t("info.alertsBody")}
              variant="light"
            />
          }
        />
      }
    >
      {/* Clear 3-Tier Alert Rules Summary */}
      <Card tone="blue">
        <Text style={[styles.infoTitle, { fontFamily: fonts.extrabold }]}>
          How Alerts Work
        </Text>
        <View style={styles.tierRow}>
          <Pill label="Ring" tone="red" size="sm" />
          <Text style={[styles.tierText, { fontFamily: fonts.medium }]}>
            Live Orders & Self Check-ins only — and only when away from Home or Orders screen.
          </Text>
        </View>
        <View style={styles.tierRow}>
          <Pill label="1 Push" tone="amber" size="sm" />
          <Text style={[styles.tierText, { fontFamily: fonts.medium }]}>
            Overdue checkouts, arriving bookings & ready orders (never a siren).
          </Text>
        </View>
        <View style={styles.tierRow}>
          <Pill label="Quiet Log" tone="green" size="sm" />
          <Text style={[styles.tierText, { fontFamily: fonts.medium }]}>
            Owner-only checks (rate, short-stay, short-collection) use Open → Review Later → Resolved dots.
          </Text>
        </View>
      </Card>

      {err ? <AlertBanner tone="red" title={err} onPress={() => setErr(null)} /> : null}
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}

      {loading ? (
        <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 20 }} />
      ) : (
        <>
          <Card>
            <View style={styles.toggleRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.toggleTitle, { fontFamily: fonts.bold }]}>
                  Full-Screen Ring (Orders & Check-ins)
                </Text>
                <Text style={[styles.toggleSub, { fontFamily: fonts.medium }]}>
                  Default ON. Rings when you are not on Home or Orders.
                </Text>
              </View>
              <ToggleSwitch value={fullscreenRing} onValueChange={setFullscreenRing} />
            </View>

            <View style={[styles.toggleRow, styles.rowBorder]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.toggleTitle, { fontFamily: fonts.bold }]}>
                  Phone Push Notifications
                </Text>
                <Text style={[styles.toggleSub, { fontFamily: fonts.medium }]}>
                  Quiet push for overdue checkouts & owner checks.
                </Text>
              </View>
              <ToggleSwitch value={fcmEnabled} onValueChange={setFcmEnabled} />
            </View>

            <View style={[styles.toggleRow, styles.rowBorder]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.toggleTitle, { fontFamily: fonts.bold }]}>
                  Telegram Alerts
                </Text>
                <Text style={[styles.toggleSub, { fontFamily: fonts.medium }]}>
                  Only major owner flags (unregistered QR, overstay, below minimum rate).
                </Text>
              </View>
              <ToggleSwitch value={telegramEnabled} onValueChange={setTelegramEnabled} />
            </View>

            <Input
              label="Telegram Chat ID (Optional)"
              value={telegramChatId}
              onChangeText={setTelegramChatId}
              placeholder="e.g. 123456789"
              keyboardType="numbers-and-punctuation"
            />

            <Button
              label={saving ? "Saving..." : "Save Alert Preferences"}
              variant="primary"
              size="md"
              loading={saving}
              onPress={() => void handleSave()}
            />
            <Button
              label={testing ? "Sending..." : "Send Test Telegram"}
              variant="outline"
              size="md"
              loading={testing}
              leftIcon={<Send size={14} color={SARAI_V2_COLORS.inkPrimary} />}
              onPress={() => void handleTestTelegram()}
            />
          </Card>

          <Button
            label="Check Phone Battery & Alarm Setup"
            variant="soft"
            size="md"
            leftIcon={<BellRing size={16} color={SARAI_V2_COLORS.brandPrimary} />}
            onPress={() => router.push("/hardware-spike")}
          />

          <Card>
            <Text style={[styles.infoTitle, { fontFamily: fonts.extrabold }]}>
              Recent Deliveries ({prefs?.recent_deliveries.length ?? 0})
            </Text>
            {(prefs?.recent_deliveries.length ?? 0) === 0 ? (
              <Text style={[styles.toggleSub, { fontFamily: fonts.medium }]}>
                No notification deliveries logged yet.
              </Text>
            ) : (
              prefs?.recent_deliveries.map((d) => (
                <View key={d.id} style={styles.deliveryRow}>
                  <Text style={[styles.deliveryChan, { fontFamily: fonts.bold }]}>
                    {d.channel.toUpperCase()} · {d.status.toUpperCase()}
                  </Text>
                  <Text style={[styles.toggleSub, { fontFamily: fonts.medium }]}>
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
          </Card>
        </>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  infoTitle: { fontSize: 14.5, color: SARAI_V2_COLORS.inkPrimary },
  tierRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  tierText: { flex: 1, fontSize: 12, color: SARAI_V2_COLORS.inkPrimary, lineHeight: 17 },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
  },
  rowBorder: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 12,
  },
  toggleTitle: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  toggleSub: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary, marginTop: 2 },
  deliveryRow: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 8,
    borderRadius: SARAI_V2_RADIUS.sm,
  },
  deliveryChan: { fontSize: 12, color: SARAI_V2_COLORS.inkPrimary },
});
