import { useCallback, useEffect, useState } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, Copy, KeyRound, Share2, Trash2 } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  normalizeIndianPhoneE164,
} from "@sarai/shared";
import { useAppContext } from "../../../lib/app-context";
import { useI18n } from "../../../lib/i18n";
import { supabase } from "../../../lib/supabase";

interface MemberRow {
  id: string;
  role: "owner" | "front_desk" | "kitchen";
  status: "invited" | "active" | "revoked";
  display_name: string;
  staff_phone_e164: string | null;
  invited_phone_e164: string | null;
}

function generateRandomPin(): string {
  const n = Math.floor(1000 + Math.random() * 9000);
  return String(n);
}

export default function StaffSettingsScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId, activeHotel } = useAppContext();
  const { t } = useI18n();

  const handleBack = () => {
    if (from === "home") {
      if (router.canGoBack()) {
        router.back();
      }
      router.navigate("/(owner)/home");
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(owner)/settings");
    }
  };

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"front_desk" | "kitchen" | "owner">("kitchen");
  const [issuedCode, setIssuedCode] = useState<{
    memberName: string;
    role: string;
    code: string;
    pin: string;
    phone: string | null;
  } | null>(null);
  const [pinDraft, setPinDraft] = useState<string>(() => generateRandomPin());
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    if (!activeHotelId) return;
    const { data } = await supabase
      .from("hotel_memberships")
      .select("id, role, status, display_name, staff_phone_e164, invited_phone_e164")
      .eq("hotel_id", activeHotelId)
      .order("created_at", { ascending: true });
    setMembers((data ?? []) as MemberRow[]);
  }, [activeHotelId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const handleInvite = async () => {
    if (!activeHotelId) return;
    setErr(null);
    setMsg(null);
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(phone);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Invalid +91 mobile number");
      return;
    }

    const displayName = name.trim() || role.replace("_", " ");
    const cleanPin = pinDraft.replace(/\D/g, "").slice(0, 4);
    if (role !== "owner" && cleanPin.length !== 4) {
      setErr("Enter a 4-digit daily PIN.");
      return;
    }

    const { data: inviteData, error } = await supabase.rpc("manage_hotel_membership", {
      p_hotel_id: activeHotelId,
      p_action: "invite",
      p_role: role,
      p_phone_e164: phoneE164,
      p_display_name: displayName,
    });
    if (error) {
      setErr(error.message);
      return;
    }

    const membershipId = (inviteData as unknown as { membership_id?: string })?.membership_id;
    // 1-step Kitchen & Front Desk setup: auto-generate 15-min pairing code + daily PIN immediately!
    if (role !== "owner" && membershipId) {
      const [pairRes, pinRes] = await Promise.all([
        supabase.rpc("create_device_pairing_code", {
          p_hotel_id: activeHotelId,
          p_membership_id: membershipId,
        }),
        supabase.rpc("set_staff_daily_pin", {
          p_hotel_id: activeHotelId,
          p_membership_id: membershipId,
          p_pin: cleanPin,
        }),
      ]);
      if (pairRes.error || pinRes.error || !pairRes.data) {
        setErr(pairRes.error?.message ?? pinRes.error?.message ?? "Added staff, tap key icon to generate pairing code.");
      } else {
        const code = (pairRes.data as unknown as { pairing_code: string }).pairing_code;
        setIssuedCode({
          memberName: displayName,
          role,
          code,
          pin: cleanPin,
          phone: phoneE164,
        });
        setPinDraft(generateRandomPin());
        setMsg(`Ready! Share the code & PIN below with ${displayName}.`);
      }
    } else {
      setMsg(`Added ${role.replace("_", " ")} (${phoneE164}). Phone auto-whitelisted.`);
    }

    setName("");
    setPhone("");
    await loadMembers();
  };

  const handleGenerateCodeAndPin = async (m: MemberRow) => {
    if (!activeHotelId) return;
    setErr(null);
    setMsg(null);

    const cleanPin = pinDraft.replace(/\D/g, "").slice(0, 4);
    if (cleanPin.length !== 4) {
      setErr("Enter a 4-digit daily PIN before generating.");
      return;
    }

    const pairRes = await supabase.rpc("create_device_pairing_code", {
      p_hotel_id: activeHotelId,
      p_membership_id: m.id,
    });
    if (pairRes.error || !pairRes.data) {
      setErr(pairRes.error?.message ?? "Failed to create pairing code");
      return;
    }

    const pinRes = await supabase.rpc("set_staff_daily_pin", {
      p_hotel_id: activeHotelId,
      p_membership_id: m.id,
      p_pin: cleanPin,
    });
    if (pinRes.error) {
      setErr(pinRes.error.message);
      return;
    }

    const code = (pairRes.data as unknown as { pairing_code: string }).pairing_code;
    setIssuedCode({
      memberName: m.display_name || m.role,
      role: m.role,
      code,
      pin: cleanPin,
      phone: m.staff_phone_e164 ?? m.invited_phone_e164,
    });
    setPinDraft(generateRandomPin());
    setMsg("15-min pairing code & 4-digit PIN generated.");
  };

  const handleRevoke = async (m: MemberRow) => {
    if (!activeHotelId) return;
    const { error } = await supabase.rpc("manage_hotel_membership", {
      p_hotel_id: activeHotelId,
      p_action: "revoke",
      p_membership_id: m.id,
    });
    setMsg(error ? error.message : `Revoked ${m.display_name || m.role}.`);
    await loadMembers();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <View style={styles.darkStage}>
        <Pressable onPress={handleBack} style={styles.backBtn}>
          <ArrowLeft size={18} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.eyebrow}>{t("staff.eyebrow")}</Text>
        <Text style={styles.title}>{t("staff.title")}</Text>
      </View>

      <ScrollView style={styles.lightSheet} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        {/* INVITE FORM */}
        <View style={styles.box}>
          <Text style={styles.boxEyebrow}>{t("staff.inviteTitle")}</Text>
          <View style={styles.roleRow}>
            {(["front_desk", "kitchen", "owner"] as const).map((r) => (
              <Pressable
                key={r}
                onPress={() => setRole(r)}
                style={[styles.rolePill, role === r && styles.rolePillActive]}
              >
                <Text
                  style={[
                    styles.rolePillText,
                    role === r && styles.rolePillTextActive,
                  ]}
                >
                  {r.replace("_", " ").toUpperCase()}
                </Text>
              </Pressable>
            ))}
          </View>

          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Name (e.g. Ravi Reception)"
            placeholderTextColor="#A1A1AA"
          />
          <TextInput
            style={styles.inputMono}
            value={phone}
            onChangeText={setPhone}
            placeholder="+91 98XXXXXXXX"
            placeholderTextColor="#A1A1AA"
            keyboardType="phone-pad"
          />
          <Pressable onPress={() => void handleInvite()} style={styles.primaryBtn}>
            <Text style={styles.primaryBtnText}>
              {role === "owner" ? t("staff.addMemberBtn") : "ADD & GET PAIRING CODE →"}
            </Text>
          </Pressable>
        </View>

        {/* ISSUED CODE BANNER */}
        {issuedCode ? (
          <View style={styles.issuedBox}>
            <Text style={styles.issuedEyebrow}>
              PAIRING CREDENTIALS · {issuedCode.memberName.toUpperCase()} ({issuedCode.role.replace("_", " ").toUpperCase()} · 15 MIN)
            </Text>
            <Text style={styles.issuedCode}>
              CODE: {issuedCode.code}  ·  PIN: {issuedCode.pin}
            </Text>
            <Text style={{ fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: "#52525B", marginTop: 6 }}>
              1. Open Sarai Desk on their phone → tap Pair Staff Device.{"\n"}
              2. Enter Code {issuedCode.code}, then set daily PIN {issuedCode.pin}.
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(
                    `Sarai Desk (${activeHotel?.hotel_name ?? "Hotel"}) — Code: ${issuedCode.code}, Daily PIN: ${issuedCode.pin} (valid 15 min)`,
                  );
                  setMsg("Copied pairing message.");
                }}
                style={styles.issuedBtn}
              >
                <Copy size={12} color="#0D0D0D" />
                <Text style={styles.issuedBtnText}>COPY</Text>
              </Pressable>
              {issuedCode.phone ? (
                <Pressable
                  onPress={() => {
                    const digits = issuedCode.phone!.replace(/\D/g, "");
                    const text = encodeURIComponent(
                      `Sarai Desk (${activeHotel?.hotel_name ?? "Hotel"}) pairing code: ${issuedCode.code} (valid 15 min). Your 4-digit daily PIN: ${issuedCode.pin}`,
                    );
                    void Linking.openURL(`https://wa.me/${digits}?text=${text}`);
                  }}
                  style={styles.issuedBtn}
                >
                  <Share2 size={12} color="#0D0D0D" />
                  <Text style={styles.issuedBtnText}>WHATSAPP</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <Text style={styles.boxEyebrow}>{t("staff.defaultPinLabel")}</Text>
          <TextInput
            style={styles.pinSmallInput}
            value={pinDraft}
            onChangeText={(t) => setPinDraft(t.replace(/\D/g, "").slice(0, 4))}
            keyboardType="number-pad"
            maxLength={4}
          />
        </View>

        {err ? <Text style={styles.errText}>{err}</Text> : null}
        {msg ? <Text style={styles.okText}>{msg}</Text> : null}

        {members.map((m) => (
          <View key={m.id} style={styles.memberCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.memberName}>
                {m.display_name || m.role.replace("_", " ")}
              </Text>
              <Text style={styles.memberMeta}>
                {m.role.replace("_", " ").toUpperCase()} · {m.status.toUpperCase()} ·{" "}
                {m.staff_phone_e164 ?? m.invited_phone_e164 ?? "—"}
              </Text>
            </View>
            {m.status !== "revoked" && m.role !== "owner" ? (
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Pressable
                  onPress={() => void handleGenerateCodeAndPin(m)}
                  style={styles.iconAction}
                >
                  <KeyRound size={14} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  onPress={() => void handleRevoke(m)}
                  style={styles.revokeAction}
                >
                  <Trash2 size={14} color={SARAI_COLORS.crimsonBg} />
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: SARAI_COLORS.canvasDark },
  darkStage: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20 },
  backBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderColor: SARAI_COLORS.hairlineDark,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkMutedOnDark,
    marginBottom: 4,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 24,
    letterSpacing: -0.6,
    color: "#FFFFFF",
  },
  lightSheet: { flex: 1, backgroundColor: "#FFFFFF" },
  box: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    padding: 14,
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  boxEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.3,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 8,
  },
  roleRow: { flexDirection: "row", gap: 6, marginBottom: 10 },
  rolePill: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingVertical: 7,
    alignItems: "center",
  },
  rolePillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  rolePillText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkPrimary,
  },
  rolePillTextActive: { color: "#FFFFFF" },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 8,
  },
  inputMono: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.dividerLight,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 10,
    fontVariant: ["tabular-nums"],
  },
  primaryBtn: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  issuedBox: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 14,
    marginBottom: 14,
  },
  issuedEyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    letterSpacing: 1.3,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 6,
  },
  issuedCode: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 16,
    color: "#FFFFFF",
    fontVariant: ["tabular-nums"],
  },
  issuedBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  issuedBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  pinSmallInput: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    width: 68,
    textAlign: "center",
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  errText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonBg,
    marginBottom: 8,
  },
  okText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#166534",
    marginBottom: 8,
  },
  memberCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_COLORS.dividerLight,
    paddingVertical: 12,
  },
  memberName: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
    color: SARAI_COLORS.inkPrimary,
  },
  memberMeta: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  iconAction: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 9,
  },
  revokeAction: {
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FEF2F2",
    padding: 9,
  },
});
