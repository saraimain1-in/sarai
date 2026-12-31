import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ShieldCheck, Trash2 } from "lucide-react-native";
import {
  normalizeIndianPhoneE164,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  whitelistedPhonesListSchema,
  type WhitelistedPhonesList,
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
} from "../../../components/ui";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

export default function WhitelistSettingsScreen() {
  const router = useRouter();
  const { activeHotelId, activeHotel } = useAppContext();
  const { fonts, lang, t } = useI18n();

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
    setMsg(`Removed ${phone} — alerts re-enabled for this number.`);
  };

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "सुरक्षित फोन नंबर" : "Whitelisted Phones"}
          subtitle={activeHotel?.hotel_name ?? "Sarai Hotel"}
          onBack={() =>
            router.canGoBack() ? router.back() : router.replace("/(owner)/settings")
          }
          right={
            <InfoTipButton
              title={t("info.whitelistTitle")}
              body={t("info.whitelistBody")}
              variant="light"
            />
          }
        />
      }
    >
      <Card>
        <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
          Add a Trusted Phone
        </Text>
        <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
          These numbers won&apos;t trigger vacant-room QR alerts (staff numbers are added automatically).
        </Text>
        <Input
          label="Mobile Number"
          prefix="+91"
          value={phoneInput}
          onChangeText={(v) => setPhoneInput(v.replace(/\D/g, "").slice(0, 10))}
          placeholder="9876543210"
          keyboardType="phone-pad"
        />
        <Input
          label="Reason (Optional)"
          value={reasonInput}
          onChangeText={setReasonInput}
          placeholder="e.g. Family / Electrician / Test phone"
        />
        <Button
          label="Whitelist Phone"
          variant="primary"
          size="md"
          leftIcon={<ShieldCheck size={15} color={SARAI_V2_COLORS.white} />}
          onPress={() => void handleAdd()}
        />
      </Card>

      {err ? <AlertBanner tone="red" title={err} onPress={() => setErr(null)} /> : null}
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}

      {loading ? (
        <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} style={{ marginVertical: 20 }} />
      ) : (
        <>
          <Card>
            <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
              Added by You ({list?.manual.length ?? 0})
            </Text>
            {(list?.manual.length ?? 0) === 0 ? (
              <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
                No extra numbers added yet.
              </Text>
            ) : (
              list?.manual.map((entry, idx) => (
                <View key={entry.id} style={[styles.row, idx > 0 && styles.divider]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.phone, { fontFamily: fonts.bold }]}>
                      {entry.phone_e164}
                    </Text>
                    <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
                      {entry.reason}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => void handleRemove(entry.id, entry.phone_e164)}
                    style={styles.removeBtn}
                  >
                    <Trash2 size={14} color={SARAI_V2_COLORS.red} />
                  </Pressable>
                </View>
              ))
            )}
          </Card>

          <Card>
            <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
              Staff Phones — Auto Safe ({list?.staff_auto.length ?? 0})
            </Text>
            {list?.staff_auto.map((st, idx) => (
              <View key={st.membership_id} style={[styles.row, idx > 0 && styles.divider]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.phone, { fontFamily: fonts.bold }]}>
                    {st.phone_e164}
                  </Text>
                  <Text style={[styles.sub, { fontFamily: fonts.medium }]}>
                    {st.display_name} · {st.role.replace("_", " ")}
                  </Text>
                </View>
                <Pill label="Auto Safe" tone="green" size="sm" />
              </View>
            ))}
          </Card>
        </>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  sub: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  divider: { borderTopWidth: 1, borderTopColor: SARAI_V2_COLORS.borderSubtle },
  phone: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary },
  removeBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.redSoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
