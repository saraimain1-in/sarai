import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import {
  ChevronRight,
  KeyRound,
  LogOut,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  SARAI_V2_SPACING,
} from "@sarai/shared";
import { LanguageToggle } from "../components/LanguageToggle";
import {
  AlertBanner,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
} from "../components/ui";
import { useAppContext } from "../lib/app-context";
import { useI18n } from "../lib/i18n";
import type { StaffMembershipSummary } from "../lib/routing";
import { supabase } from "../lib/supabase";

interface PortfolioHotel {
  hotel_id: string;
  membership_id?: string;
  name: string;
  city: string;
  active_season: "off_season" | "peak_season";
  accepting_live_orders: boolean;
  occupied_rooms: number;
  total_rooms: number;
  open_alerts_count: number;
  active_orders_count: number;
  logged_revenue_today: number;
}

export default function PortfolioHubScreen() {
  const router = useRouter();
  const { profile, refreshProfile, selectMembership, signOut } = useAppContext();
  const { t, fonts, lang } = useI18n();

  const [hotels, setHotels] = useState<PortfolioHotel[]>([]);
  const [loading, setLoading] = useState(true);

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const [refreshed, summaryRes] = await Promise.all([
        refreshProfile(),
        supabase.rpc("get_owner_portfolio_summary"),
      ]);
      const parsed = summaryRes.data as unknown as { hotels?: PortfolioHotel[] } | null;
      const summaryHotels = parsed?.hotels ?? [];
      const ownerMemMap = new Map(
        (refreshed?.owner_memberships ?? []).map((m) => [m.hotel_id, m.membership_id]),
      );
      setHotels(
        summaryHotels.map((h) => ({
          ...h,
          membership_id: ownerMemMap.get(h.hotel_id) ?? h.membership_id,
        })),
      );
    } finally {
      setLoading(false);
    }
  }, [refreshProfile]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  useFocusEffect(
    useCallback(() => {
      void loadPortfolio();
    }, [loadPortfolio]),
  );

  const handleOpenOwnerHotel = (hotel: PortfolioHotel) => {
    const fallbackMem = profile?.owner_memberships.find(
      (m) => m.hotel_id === hotel.hotel_id,
    )?.membership_id;
    const membershipId = hotel.membership_id ?? fallbackMem;
    if (!membershipId) return;
    selectMembership({
      membership_id: membershipId,
      hotel_id: hotel.hotel_id,
      role: "owner",
    });
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(owner)/home");
  };

  const handleOpenStaffHotel = (mem: StaffMembershipSummary) => {
    selectMembership({
      membership_id: mem.membership_id,
      hotel_id: mem.hotel_id,
      role: mem.role,
    });
    if (router.canDismiss()) router.dismissAll();
    router.replace(mem.role === "kitchen" ? "/(kitchen)/kds" : "/(desk)/home");
  };

  const handleJoinHotel = async () => {
    const clean = joinCode.replace(/[^0-9]/g, "");
    if (clean.length !== 6) {
      setJoinError(
        lang === "hi"
          ? "होटल ओनर का दिया 6 अंकों का कोड डालें।"
          : "Enter the 6-digit code shared by the hotel owner.",
      );
      return;
    }
    setJoinBusy(true);
    setJoinError(null);
    setJoinSuccess(null);
    try {
      const { data, error } = await supabase.rpc("join_hotel_with_code", {
        p_pairing_code: clean,
      });
      if (error || !data) {
        throw new Error(error?.message ?? "Invalid or expired 6-digit code.");
      }
      const res = data as unknown as { hotel_name: string; role: string };
      setJoinCode("");
      setJoinSuccess(
        lang === "hi"
          ? `${res.hotel_name} से जुड़ गए (${res.role.replace("_", " ")})।`
          : `Joined ${res.hotel_name} as ${res.role.replace("_", " ")}.`,
      );
      setJoinOpen(false);
      await loadPortfolio();
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : "Could not join hotel. Check the code.",
      );
    } finally {
      setJoinBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    if (router.canDismiss()) router.dismissAll();
    router.replace("/(auth)/welcome");
  };

  const staffMemberships = profile?.staff_memberships ?? [];
  const totalCount = hotels.length + staffMemberships.length;
  const missingRecoveryEmail = !profile?.recovery_email;

  return (
    <ScreenShell
      header={
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={[styles.title, { fontFamily: fonts.extrabold }]}>
              {lang === "hi" ? "मेरे होटल" : "My Hotels"}
            </Text>
            <Text style={[styles.subtitle, { fontFamily: fonts.medium }]} numberOfLines={1}>
              {profile?.full_name || (lang === "hi" ? "सराय यूज़र" : "Sarai User")}
              {profile?.phone_e164 ? ` · ${profile.phone_e164}` : ""}
            </Text>
          </View>
          <View style={styles.headerRight}>
            <Pill
              label={
                totalCount === 1
                  ? (lang === "hi" ? "1 होटल" : "1 Hotel")
                  : (lang === "hi" ? `${totalCount} होटल` : `${totalCount} Hotels`)
              }
              tone="brand"
            />
            <LanguageToggle variant="light" />
          </View>
        </View>
      }
      footer={
        <Button
          label={lang === "hi" ? "लॉग आउट" : "Sign Out"}
          variant="outline"
          size="md"
          leftIcon={<LogOut size={16} color={SARAI_V2_COLORS.inkPrimary} />}
          onPress={() => void handleSignOut()}
        />
      }
    >
      {joinSuccess ? (
        <AlertBanner tone="green" title={joinSuccess} />
      ) : null}

      {loading && totalCount === 0 ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
        </View>
      ) : null}

      {hotels.map((hotel) => {
        const vacant = Math.max(0, hotel.total_rooms - hotel.occupied_rooms);
        return (
          <Card key={hotel.hotel_id} tone="brand">
            <View style={styles.cardTop}>
              <View style={styles.cardTitles}>
                <Text style={[styles.hotelName, { fontFamily: fonts.extrabold }]} numberOfLines={2}>
                  {hotel.name}
                </Text>
                <Text style={[styles.hotelMeta, { fontFamily: fonts.medium }]} numberOfLines={1}>
                  {hotel.city} · {hotel.total_rooms} {lang === "hi" ? "कमरे" : "Rooms"}
                </Text>
              </View>
              <Pill label={lang === "hi" ? "ओनर" : "Owner"} tone="brand" />
            </View>

            <View style={styles.statRow}>
              <View style={[styles.statTile, { backgroundColor: SARAI_V2_COLORS.blueSoft }]}>
                <Text style={[styles.statNum, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.blue }]}>
                  {hotel.occupied_rooms}
                </Text>
                <Text style={[styles.statLbl, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.blue }]}>
                  {lang === "hi" ? "भरे" : "Occupied"}
                </Text>
              </View>
              <View style={[styles.statTile, { backgroundColor: SARAI_V2_COLORS.greenSoft }]}>
                <Text style={[styles.statNum, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.green }]}>
                  {vacant}
                </Text>
                <Text style={[styles.statLbl, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.green }]}>
                  {lang === "hi" ? "खाली" : "Vacant"}
                </Text>
              </View>
              <View style={[styles.statTile, { backgroundColor: SARAI_V2_COLORS.amberSoft }]}>
                <Text style={[styles.statNum, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.amber }]}>
                  {hotel.active_orders_count}
                </Text>
                <Text style={[styles.statLbl, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.amber }]}>
                  {lang === "hi" ? "ऑर्डर" : "Orders"}
                </Text>
              </View>
            </View>

            <Button
              label={lang === "hi" ? "होटल खोलें →" : "Open Hotel →"}
              variant="primary"
              size="md"
              onPress={() => handleOpenOwnerHotel(hotel)}
            />
          </Card>
        );
      })}

      {staffMemberships.map((mem) => (
        <Card key={mem.membership_id}>
          <View style={styles.cardTop}>
            <View style={styles.cardTitles}>
              <Text style={[styles.hotelName, { fontFamily: fonts.extrabold }]} numberOfLines={2}>
                {mem.hotel_name}
              </Text>
              <Text style={[styles.hotelMeta, { fontFamily: fonts.medium }]} numberOfLines={1}>
                {mem.display_name || (mem.role === "kitchen" ? "Kitchen" : "Front Desk")}
                {mem.total_rooms ? ` · ${mem.total_rooms} ${lang === "hi" ? "कमरे" : "Rooms"}` : ""}
              </Text>
            </View>
            <Pill
              label={
                mem.role === "kitchen"
                  ? (lang === "hi" ? "किचन" : "Kitchen")
                  : (lang === "hi" ? "फ्रंट डेस्क" : "Front Desk")
              }
              tone={mem.role === "kitchen" ? "amber" : "blue"}
            />
          </View>

          <View style={styles.statRow}>
            <View style={[styles.statTile, { backgroundColor: SARAI_V2_COLORS.blueSoft }]}>
              <Text style={[styles.statNum, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.blue }]}>
                {mem.occupied_rooms ?? 0}
              </Text>
              <Text style={[styles.statLbl, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.blue }]}>
                {lang === "hi" ? "भरे" : "Occupied"}
              </Text>
            </View>
            <View style={[styles.statTile, { backgroundColor: SARAI_V2_COLORS.amberSoft }]}>
              <Text style={[styles.statNum, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.amber }]}>
                {mem.active_orders_count ?? 0}
              </Text>
              <Text style={[styles.statLbl, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.amber }]}>
                {lang === "hi" ? "ऑर्डर" : "Orders"}
              </Text>
            </View>
          </View>

          <Button
            label={lang === "hi" ? "होटल खोलें →" : "Open Hotel →"}
            variant="soft"
            size="md"
            onPress={() => handleOpenStaffHotel(mem)}
          />
        </Card>
      ))}

      {!loading && totalCount === 0 ? (
        <Card>
          <Text style={[styles.emptyText, { fontFamily: fonts.medium }]}>
            {t("hub.noHotelsYet")}
          </Text>
        </Card>
      ) : null}

      <Text style={[styles.sectionEyebrow, { fontFamily: fonts.bold }]}>
        {lang === "hi" ? "नया होटल जोड़ें या जुड़ें" : "ADD OR JOIN A HOTEL"}
      </Text>

      <Card
        onPress={() => router.push("/(onboarding)/create-hotel")}
        accessibilityLabel="Add New Hotel"
      >
        <View style={styles.actionRow}>
          <View style={[styles.iconTile, { backgroundColor: SARAI_V2_COLORS.brandPrimarySoft }]}>
            <Plus size={20} color={SARAI_V2_COLORS.brandPrimary} strokeWidth={2.5} />
          </View>
          <View style={styles.actionText}>
            <Text style={[styles.actionTitle, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "नया होटल जोड़ें" : "Add New Hotel"}
            </Text>
            <Text style={[styles.actionSub, { fontFamily: fonts.regular }]}>
              {lang === "hi" ? "कमरे, रेट और QR कोड सेट करें" : "Set up rooms, rates & QR codes"}
            </Text>
          </View>
          <ChevronRight size={18} color={SARAI_V2_COLORS.inkMuted} />
        </View>
      </Card>

      <Card
        onPress={() => {
          setJoinError(null);
          setJoinOpen(true);
        }}
        accessibilityLabel="Join Hotel With Invite Code"
      >
        <View style={styles.actionRow}>
          <View style={[styles.iconTile, { backgroundColor: SARAI_V2_COLORS.blueSoft }]}>
            <Users size={20} color={SARAI_V2_COLORS.blue} strokeWidth={2.2} />
          </View>
          <View style={styles.actionText}>
            <Text style={[styles.actionTitle, { fontFamily: fonts.bold }]}>
              {lang === "hi" ? "इनवाइट कोड से होटल जुड़ें" : "Join Hotel With Invite Code"}
            </Text>
            <Text style={[styles.actionSub, { fontFamily: fonts.regular }]}>
              {lang === "hi" ? "को-ओनर, फ्रंट डेस्क या किचन स्टाफ के लिए" : "For co-owners, front desk or kitchen staff"}
            </Text>
          </View>
          <ChevronRight size={18} color={SARAI_V2_COLORS.inkMuted} />
        </View>
      </Card>

      {missingRecoveryEmail ? (
        <AlertBanner
          tone="amber"
          leftIcon={<ShieldCheck size={18} color={SARAI_V2_COLORS.amber} />}
          title={lang === "hi" ? "बैकअप ईमेल जोड़ें" : "Add Backup Email"}
          subtitle={
            lang === "hi"
              ? "फ़ोन या SIM खोने पर अकाउंट वापस पाने के लिए।"
              : "Protect your account if you lose your phone or SIM."
          }
          actionLabel={lang === "hi" ? "जोड़ें" : "Add"}
          onAction={() => router.push("/(auth)/recovery-setup")}
        />
      ) : null}

      <BottomSheet
        visible={joinOpen}
        onClose={() => setJoinOpen(false)}
        title={lang === "hi" ? "कोड से होटल जुड़ें" : "Join Hotel With Code"}
        subtitle={
          lang === "hi"
            ? "होटल ओनर से मिला 6 अंकों का कोड डालें"
            : "Enter the 6-digit code from the hotel owner"
        }
        footer={
          <Button
            label={lang === "hi" ? "होटल जुड़ें" : "Join Hotel"}
            variant="primary"
            size="lg"
            loading={joinBusy}
            leftIcon={<KeyRound size={17} color={SARAI_V2_COLORS.white} />}
            onPress={() => void handleJoinHotel()}
          />
        }
      >
        <Input
          label={lang === "hi" ? "6 अंकों का कोड" : "6-Digit Invite Code"}
          value={joinCode}
          onChangeText={(txt) => setJoinCode(txt.replace(/\D/g, "").slice(0, 6))}
          placeholder="4 8 2 9 1 5"
          keyboardType="number-pad"
          maxLength={6}
          autoFocus
          error={joinError}
          style={{
            fontFamily: fonts.extrabold,
            fontSize: 22,
            letterSpacing: 8,
            textAlign: "center",
          }}
        />
      </BottomSheet>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SARAI_V2_SPACING.lg,
    paddingTop: SARAI_V2_SPACING.md,
    paddingBottom: SARAI_V2_SPACING.md,
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 22,
    color: SARAI_V2_COLORS.inkPrimary,
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 1,
  },
  loadingWrap: {
    paddingVertical: 32,
    alignItems: "center",
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  cardTitles: {
    flex: 1,
    minWidth: 0,
  },
  hotelName: {
    fontSize: 17,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  hotelMeta: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 1,
  },
  statRow: {
    flexDirection: "row",
    gap: 8,
  },
  statTile: {
    flex: 1,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 9,
    alignItems: "center",
    gap: 1,
  },
  statNum: {
    fontSize: 17,
    fontVariant: ["tabular-nums"],
  },
  statLbl: {
    fontSize: 10,
  },
  emptyText: {
    fontSize: 13,
    color: SARAI_V2_COLORS.inkSecondary,
    textAlign: "center",
  },
  sectionEyebrow: {
    fontSize: 11,
    letterSpacing: 0.6,
    color: SARAI_V2_COLORS.inkMuted,
    marginTop: 6,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconTile: {
    width: 42,
    height: 42,
    borderRadius: SARAI_V2_RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
  },
  actionText: {
    flex: 1,
    gap: 2,
  },
  actionTitle: {
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  actionSub: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
});
