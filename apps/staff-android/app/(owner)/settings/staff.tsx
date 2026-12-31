import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Copy, KeyRound, Share2, Trash2 } from "lucide-react-native";
import {
  normalizeIndianPhoneE164,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
} from "@sarai/shared";
import {
  AlertBanner,
  AppHeader,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
  SegmentedControl,
} from "../../../components/ui";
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
  return String(Math.floor(1000 + Math.random() * 9000));
}

export default function StaffSettingsScreen() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { activeHotelId, activeHotel } = useAppContext();
  const { fonts, lang } = useI18n();

  const handleBack = () => {
    if (from === "home") {
      if (router.canGoBack()) router.back();
      router.navigate("/(owner)/home");
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/(owner)/settings");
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
  const [saving, setSaving] = useState(false);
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
      setErr(e instanceof Error ? e.message : "Enter a valid 10-digit mobile number.");
      return;
    }

    const displayName = name.trim() || role.replace("_", " ");
    const cleanPin = pinDraft.replace(/\D/g, "").slice(0, 4);
    if (role !== "owner" && cleanPin.length !== 4) {
      setErr("Enter a 4-digit daily PIN.");
      return;
    }

    setSaving(true);
    try {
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
          setErr(
            pairRes.error?.message ??
              pinRes.error?.message ??
              "Added staff — tap the key icon below to generate an invite code.",
          );
        } else {
          const code = (pairRes.data as unknown as { pairing_code: string }).pairing_code;
          setIssuedCode({ memberName: displayName, role, code, pin: cleanPin, phone: phoneE164 });
          setPinDraft(generateRandomPin());
          setMsg(`Ready! Share the 6-digit code & PIN with ${displayName}.`);
        }
      } else {
        setMsg(`Added Co-Owner (${phoneE164}). Their phone is auto-whitelisted.`);
      }

      setName("");
      setPhone("");
      await loadMembers();
    } finally {
      setSaving(false);
    }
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
      setErr(pairRes.error?.message ?? "Failed to create invite code");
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
    setMsg("15-min invite code & 4-digit PIN generated.");
  };

  const handleRevoke = async (m: MemberRow) => {
    if (!activeHotelId) return;
    const { error } = await supabase.rpc("manage_hotel_membership", {
      p_hotel_id: activeHotelId,
      p_action: "revoke",
      p_membership_id: m.id,
    });
    setMsg(error ? error.message : `Removed ${m.display_name || m.role}.`);
    await loadMembers();
  };

  const shareOnWhatsApp = () => {
    if (!issuedCode) return;
    const text = `Join ${activeHotel?.hotel_name ?? "our hotel"} on Sarai Desk as ${issuedCode.role.replace("_", " ")}.\n\nInvite Code (valid 15 min): ${issuedCode.code}\nShared Phone PIN: ${issuedCode.pin}\n\nOpen Sarai Desk → Login with your Mobile OTP → Tap "Join Hotel With Invite Code".`;
    const num = issuedCode.phone?.replace(/\D/g, "") ?? "";
    const url = num ? `https://wa.me/${num}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
    void Linking.openURL(url);
  };

  return (
    <ScreenShell
      header={
        <AppHeader
          title={lang === "hi" ? "स्टाफ और इनवाइट कोड" : "Staff & Invite Codes"}
          subtitle={activeHotel?.hotel_name ?? "Sarai Hotel"}
          onBack={handleBack}
        />
      }
    >
      <AlertBanner
        tone="blue"
        title="One simple login for everyone"
        subtitle="Staff log in with their own mobile OTP, then join using the 6-digit invite code (or pair a shared reception/kitchen phone with Code + 4-digit PIN)."
      />

      {err ? <AlertBanner tone="red" title={err} onPress={() => setErr(null)} /> : null}
      {msg ? <AlertBanner tone="green" title={msg} onPress={() => setMsg(null)} /> : null}

      {issuedCode ? (
        <Card tone="green">
          <Text style={[styles.codeEyebrow, { fontFamily: fonts.bold }]}>
            INVITE CODE READY · {issuedCode.memberName.toUpperCase()}
          </Text>
          <View style={styles.issuedRow}>
            <View style={styles.issuedBox}>
              <Text style={[styles.issuedLbl, { fontFamily: fonts.semibold }]}>6-Digit Code</Text>
              <Text style={[styles.issuedVal, { fontFamily: fonts.extrabold }]}>
                {issuedCode.code}
              </Text>
            </View>
            <View style={styles.issuedBox}>
              <Text style={[styles.issuedLbl, { fontFamily: fonts.semibold }]}>4-Digit PIN</Text>
              <Text style={[styles.issuedVal, { fontFamily: fonts.extrabold }]}>
                {issuedCode.pin}
              </Text>
            </View>
          </View>
          <View style={styles.twoCol}>
            <Button
              label="Copy"
              variant="outline"
              size="sm"
              style={{ flex: 1 }}
              leftIcon={<Copy size={14} color={SARAI_V2_COLORS.inkPrimary} />}
              onPress={async () => {
                await Clipboard.setStringAsync(`Code: ${issuedCode.code} | PIN: ${issuedCode.pin}`);
                setMsg("Copied code & PIN.");
              }}
            />
            <Button
              label="Share on WhatsApp"
              variant="green"
              size="sm"
              style={{ flex: 1 }}
              leftIcon={<Share2 size={14} color={SARAI_V2_COLORS.white} />}
              onPress={shareOnWhatsApp}
            />
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
          {lang === "hi" ? "नया स्टाफ जोड़ें" : "Add Staff Member"}
        </Text>
        <SegmentedControl
          options={[
            { value: "kitchen", label: "Kitchen" },
            { value: "front_desk", label: "Front Desk" },
            { value: "owner", label: "Co-Owner" },
          ]}
          value={role}
          onChange={setRole}
        />
        <Input label="Staff Name" value={name} onChangeText={setName} placeholder="e.g. Ankit / Chef Ramesh" />
        <Input
          label="Mobile Number"
          prefix="+91"
          value={phone}
          onChangeText={(v) => setPhone(v.replace(/\D/g, "").slice(0, 10))}
          keyboardType="phone-pad"
          placeholder="9876543210"
        />
        {role !== "owner" ? (
          <Input
            label="4-Digit Shared Phone PIN"
            value={pinDraft}
            onChangeText={(v) => setPinDraft(v.replace(/\D/g, "").slice(0, 4))}
            keyboardType="number-pad"
            hint="Optional for personal phones"
          />
        ) : null}
        <Button
          label={role === "owner" ? "Add Co-Owner" : "Add Staff & Create Code"}
          variant="primary"
          size="md"
          loading={saving}
          onPress={() => void handleInvite()}
        />
      </Card>

      <Card>
        <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
          Team ({members.filter((m) => m.status !== "revoked").length})
        </Text>
        {members.map((m, idx) => (
          <View
            key={m.id}
            style={[styles.memberRow, idx > 0 && styles.memberDivider]}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={styles.memberTop}>
                <Text style={[styles.memberName, { fontFamily: fonts.bold }]} numberOfLines={1}>
                  {m.display_name || m.role.replace("_", " ")}
                </Text>
                <Pill
                  label={m.status}
                  tone={m.status === "active" ? "green" : m.status === "invited" ? "amber" : "red"}
                  size="sm"
                />
              </View>
              <Text style={[styles.memberMeta, { fontFamily: fonts.medium }]}>
                {m.role.replace("_", " ")} · {m.staff_phone_e164 ?? m.invited_phone_e164 ?? "No phone"}
              </Text>
            </View>
            {m.status !== "revoked" && m.role !== "owner" ? (
              <Pressable
                onPress={() => void handleGenerateCodeAndPin(m)}
                style={styles.iconBtn}
                accessibilityLabel="Generate new invite code"
              >
                <KeyRound size={15} color={SARAI_V2_COLORS.brandPrimary} />
              </Pressable>
            ) : null}
            {m.status !== "revoked" ? (
              <Pressable
                onPress={() => void handleRevoke(m)}
                style={[styles.iconBtn, { backgroundColor: SARAI_V2_COLORS.redSoft }]}
                accessibilityLabel="Remove staff member"
              >
                <Trash2 size={15} color={SARAI_V2_COLORS.red} />
              </Pressable>
            ) : null}
          </View>
        ))}
      </Card>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  codeEyebrow: { fontSize: 11, color: SARAI_V2_COLORS.green },
  issuedRow: { flexDirection: "row", gap: 10 },
  issuedBox: {
    flex: 1,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 10,
    alignItems: "center",
    gap: 2,
  },
  issuedLbl: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  issuedVal: { fontSize: 22, letterSpacing: 2, color: SARAI_V2_COLORS.inkPrimary },
  twoCol: { flexDirection: "row", gap: 8 },
  memberRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  memberDivider: { borderTopWidth: 1, borderTopColor: SARAI_V2_COLORS.borderSubtle },
  memberTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  memberName: { fontSize: 13.5, color: SARAI_V2_COLORS.inkPrimary, flexShrink: 1 },
  memberMeta: { fontSize: 11.5, color: SARAI_V2_COLORS.inkSecondary },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
});
