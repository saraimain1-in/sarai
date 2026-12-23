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
import { ArrowLeft, ShieldCheck, Trash2 } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  normalizeIndianPhoneE164,
  whitelistedPhonesListSchema,
  type WhitelistedPhonesList,
} from "@sarai/shared";
import { InfoTipButton } from "../../../components/InfoTipButton";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function WhitelistSettingsScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel } = useAppContext();
  const { t } = useI18n();

  const [list, setList] = useState<WhitelistedPhonesList | null>(null);
  const [loading, setLoading] = useState(true);
  const [phoneInput, setPhoneInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!activeHotelId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("manage_whitelisted_phone", {
        p_hotel_id: activeHotelId,
        p_action: "list",
      });
      if (error || !data) throw new Error(error?.message ?? "Failed to load whitelist.");
      setList(whitelistedPhonesListSchema.parse(data));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load whitelist.");
    } finally {
      setLoading(false);
    }
  }, [activeHotelId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleAdd = async () => {
    if (!activeHotelId) return;
    setErr(null);
    setMsg(null);
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(phoneInput);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Invalid +91 number.");
      return;
    }

    const { data, error } = await supabase.rpc("manage_whitelisted_phone", {
      p_hotel_id: activeHotelId,
      p_action: "add",
      p_phone_e164: phoneE164,
      p_reason: reasonInput.trim() || "Owner added",
    });
    if (error || !data) {
      setErr(error?.message ?? "Failed to whitelist phone.");
      return;
    }
    setList(whitelistedPhonesListSchema.parse(data));
    setPhoneInput("");
    setReasonInput("");
    setMsg(`Whitelisted ${phoneE164}.`);
  };

  const handleRemove = async (id: string, phone: string) => {
    if (!activeHotelId) return;
    setErr(null);
    setMsg(null);
    const { data, error } = await supabase.rpc("manage_whitelisted_phone", {
      p_hotel_id: activeHotelId,
      p_action: "remove",
      p_whitelist_id: id,
    });
    if (error || !data) {
      setErr(error?.message ?? "Failed to remove phone.");
      return;
    }
    setList(whitelistedPhonesListSchema.parse(data));
    setMsg(`Removed ${phone} — QR tripwires re-enabled for this number.`);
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
              title={t("info.whitelistTitle")}
              body={t("info.whitelistBody")}
              variant="dark"
            />
          </View>
          <Text style={styles.eyebrow}>
            {t("whitelist.eyebrow")} · {activeHotel?.hotel_name ?? "HOTEL"}
          </Text>
          <Text style={styles.title}>{t("whitelist.title")}</Text>
        </View>

        <View style={styles.lightSheet}>
          <Text style={styles.sectionLabel}>{t("whitelist.addLabel")}</Text>
          <Text style={styles.helper}>{t("whitelist.helper")}</Text>
          <TextInput
            style={styles.input}
            value={phoneInput}
            onChangeText={setPhoneInput}
            placeholder="10-digit mobile (e.g. 9876543210)"
            placeholderTextColor="#A1A1AA"
            keyboardType="phone-pad"
          />
          <TextInput
            style={styles.input}
            value={reasonInput}
            onChangeText={setReasonInput}
            placeholder="Reason (e.g. Family / Electrician / Test phone)"
            placeholderTextColor="#A1A1AA"
          />
          <Pressable onPress={() => void handleAdd()} style={styles.primaryBtn}>
            <ShieldCheck size={14} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>{t("whitelist.addBtn")}</Text>
          </Pressable>

          {err ? <Text style={styles.errBox}>{err}</Text> : null}
          {msg ? <Text style={styles.msgBox}>{msg}</Text> : null}

          {loading ? (
            <ActivityIndicator color={SARAI_COLORS.inkPrimary} style={{ marginVertical: 20 }} />
          ) : (
            <>
              <Text style={[styles.sectionLabel, { marginTop: 22 }]}>
                {t("whitelist.manualLabel", { count: list?.manual.length ?? 0 })}
              </Text>
              {(list?.manual.length ?? 0) === 0 ? (
                <Text style={styles.muted}>{t("whitelist.noneYet")}</Text>
              ) : (
                list?.manual.map((entry) => (
                  <View key={entry.id} style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.phone}>{entry.phone_e164}</Text>
                      <Text style={styles.reason}>{entry.reason}</Text>
                    </View>
                    <Pressable
                      onPress={() => void handleRemove(entry.id, entry.phone_e164)}
                      style={styles.removeBtn}
                    >
                      <Trash2 size={14} color={SARAI_COLORS.crimsonBg} />
                      <Text style={styles.removeText}>{t("common.remove")}</Text>
                    </Pressable>
                  </View>
                ))
              )}

              <Text style={[styles.sectionLabel, { marginTop: 22 }]}>
                {t("whitelist.staffAutoLabel", { count: list?.staff_auto.length ?? 0 })}
              </Text>
              {list?.staff_auto.map((st) => (
                <View key={st.membership_id} style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.phone}>{st.phone_e164}</Text>
                    <Text style={styles.reason}>
                      {st.display_name} · {st.role.replace("_", " ").toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.autoBadge}>
                    <Text style={styles.autoBadgeText}>{t("whitelist.staffAutoBadge")}</Text>
                  </View>
                </View>
              ))}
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
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 13,
    borderRadius: SARAI_RADIUS.none,
  },
  primaryBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, color: "#FFFFFF", letterSpacing: 0.8 },
  errBox: { borderWidth: 1, borderColor: "#FCA5A5", backgroundColor: "#FEF2F2", color: SARAI_COLORS.crimsonBg, fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11, padding: 10, marginTop: 12 },
  msgBox: { borderWidth: 1, borderColor: "#86EFAC", backgroundColor: "#F0FDF4", color: "#166534", fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11, padding: 10, marginTop: 12 },
  muted: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 12, color: SARAI_COLORS.inkSecondary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 12,
  },
  phone: { fontFamily: "JetBrainsMono_700Bold", fontSize: 13, color: SARAI_COLORS.inkPrimary },
  reason: { fontFamily: "PlusJakartaSans_400Regular", fontSize: 11, color: SARAI_COLORS.inkSecondary, marginTop: 2 },
  removeBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  removeText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: SARAI_COLORS.crimsonBg },
  autoBadge: {
    borderWidth: 1,
    borderColor: "#86EFAC",
    backgroundColor: "#F0FDF4",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  autoBadgeText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#166534" },
});
