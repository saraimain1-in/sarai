import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  type PendingSelfCheckinDetail,
} from "@sarai/shared";
import { supabase } from "../lib/supabase";
import { useI18n } from "../lib/i18n";

const PAYMENT_MODES = ["unpaid", "upi", "cash", "ota_prepaid"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

export interface PendingSelfCheckinCardProps {
  hotelId: string;
  roomLabel: string;
  request: PendingSelfCheckinDetail;
  defaultTariff: number;
  floorRate: number;
  onProcessed: () => Promise<void> | void;
}

const ID_LABELS: Record<PendingSelfCheckinDetail["id_type"], string> = {
  aadhaar: "Aadhaar",
  passport: "Passport",
  driving_licence: "Driving Licence",
  voter_id: "Voter ID",
  govt_id: "Govt ID",
};

export function PendingSelfCheckinCard({
  hotelId,
  roomLabel,
  request,
  defaultTariff,
  floorRate,
  onProcessed,
}: PendingSelfCheckinCardProps) {
  const [tariff, setTariff] = useState(String(defaultTariff || floorRate || 2000));
  const [advancePaid, setAdvancePaid] = useState("0");
  const [advanceMode, setAdvanceMode] = useState<PaymentMode>("unpaid");
  const demoSum =
    (request.men_count ?? 0) +
    (request.women_count ?? 0) +
    (request.boys_count ?? 0) +
    (request.girls_count ?? 0);
  const [guestCount, setGuestCount] = useState(demoSum > 0 ? demoSum : 2);
  const [rejectReason, setRejectReason] = useState("");
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [backUrl, setBackUrl] = useState<string | null>(null);
  const [sigUrl, setSigUrl] = useState<string | null>(null);
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const { t } = useI18n();

  useEffect(() => {
    setTariff(String(defaultTariff || floorRate || 2000));
    const total =
      (request.men_count ?? 0) +
      (request.women_count ?? 0) +
      (request.boys_count ?? 0) +
      (request.girls_count ?? 0);
    if (total > 0) setGuestCount(total);
  }, [
    defaultTariff,
    floorRate,
    request.boys_count,
    request.girls_count,
    request.id,
    request.men_count,
    request.women_count,
  ]);

  useEffect(() => {
    let active = true;
    const loadSigned = async () => {
      const [f, b, s] = await Promise.all([
        supabase.storage.from("guest-kyc").createSignedUrl(request.id_front_path, 300),
        request.id_back_path
          ? supabase.storage.from("guest-kyc").createSignedUrl(request.id_back_path, 300)
          : Promise.resolve({ data: null }),
        supabase.storage.from("guest-kyc").createSignedUrl(request.signature_path, 300),
      ]);
      if (!active) return;
      setFrontUrl(f.data?.signedUrl ?? null);
      setBackUrl(b.data?.signedUrl ?? null);
      setSigUrl(s.data?.signedUrl ?? null);
    };
    void loadSigned();
    return () => {
      active = false;
    };
  }, [request.id_back_path, request.id_front_path, request.signature_path]);

  const parsedTariff = Number.parseFloat(tariff) || 0;
  const isBelowFloor = floorRate > 0 && parsedTariff > 0 && parsedTariff < floorRate;

  const handleApprove = async () => {
    setError(null);
    if (parsedTariff < 0) {
      setError("Enter a valid nightly tariff.");
      return;
    }
    const advNum = Math.max(0, Number.parseFloat(advancePaid) || 0);
    const mode: PaymentMode = advNum > 0 && advanceMode === "unpaid" ? "cash" : advanceMode;

    setSubmitting(true);
    try {
      const { error: rpcErr } = await supabase.rpc("approve_self_checkin_request", {
        p_hotel_id: hotelId,
        p_request_id: request.id,
        p_nightly_tariff: parsedTariff,
        p_advance_paid: advNum,
        p_advance_payment_mode: mode,
        p_guest_count: guestCount,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onProcessed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not approve check-in.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const { error: rpcErr } = await supabase.rpc("reject_self_checkin_request", {
        p_hotel_id: hotelId,
        p_request_id: request.id,
        p_reason: rejectReason.trim() || undefined,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onProcessed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reject request.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.banner}>
        <Text style={styles.bannerEyebrow}>
          {t("drawer.pendingTitle")} · {request.checkin_mode === "booking" ? t("drawer.viaBooking") : t("drawer.walkIn")}
        </Text>
        <Text style={styles.bannerTitle}>
          {t("drawer.approveGuestTitle", { name: request.guest_name, room: roomLabel })}
        </Text>
      </View>

      <View style={styles.body}>
        <View style={styles.kvGrid}>
          <Kv label={t("records.father")} value={request.father_name} />
          <Kv label="PHONE" value={request.guest_phone_e164} mono />
          <Kv label={t("records.nationality")} value={request.nationality} />
          <Kv
            label={t("records.guests")}
            value={
              demoSum > 0
                ? `${demoSum} (${request.men_count}M · ${request.women_count}W · ${request.boys_count}B · ${request.girls_count}G)`
                : String(guestCount)
            }
            mono
          />
          <Kv label={t("records.idType")} value={ID_LABELS[request.id_type]} />
          <Kv label={t("records.comingFrom")} value={request.coming_from} />
          <Kv label={t("records.goingTo")} value={request.going_to} />
          <Kv
            label={t("records.vehicle")}
            value={request.no_vehicle ? t("records.noVehicle") : (request.vehicle_number ?? "—")}
            mono
          />
          <Kv
            label={t("records.checkout")}
            value={new Date(request.checkout_datetime).toLocaleString("en-IN", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            mono
          />
        </View>
        <View style={{ marginBottom: 10 }}>
          <Text style={styles.k}>{t("records.homeAddress")}</Text>
          <Text style={styles.v}>{request.guest_address}</Text>
        </View>

        <Text style={styles.k}>{t("drawer.mediaHint")}</Text>
        <View style={styles.mediaRow}>
          <MediaThumb label={t("records.idFront")} uri={frontUrl} onPress={() => frontUrl && setZoomUri(frontUrl)} />
          {request.id_back_path ? (
            <MediaThumb label={t("records.idBack")} uri={backUrl} onPress={() => backUrl && setZoomUri(backUrl)} />
          ) : null}
          <MediaThumb label={t("records.signature")} uri={sigUrl} onPress={() => sigUrl && setZoomUri(sigUrl)} />
        </View>

        <View style={styles.divider} />

        <View style={styles.inputRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.k}>{t("drawer.tariff")}</Text>
            <TextInput
              value={tariff}
              onChangeText={setTariff}
              keyboardType="numeric"
              style={styles.input}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.k}>{t("drawer.advance")}</Text>
            <TextInput
              value={advancePaid}
              onChangeText={setAdvancePaid}
              keyboardType="numeric"
              style={styles.input}
            />
          </View>
        </View>

        {isBelowFloor ? (
          <Text style={styles.floorWarn}>
            {t("drawer.floorWarn", { floor: floorRate })}
          </Text>
        ) : null}

        <View style={styles.modeRow}>
          {PAYMENT_MODES.map((m) => (
            <Pressable
              key={m}
              onPress={() => setAdvanceMode(m)}
              style={[styles.modePill, advanceMode === m && styles.modePillActive]}
            >
              <Text style={[styles.modeText, advanceMode === m && styles.modeTextActive]}>
                {m.replace("_", " ").toUpperCase()}
              </Text>
            </Pressable>
          ))}
        </View>

        {demoSum > 0 ? (
          <View style={styles.guestRow}>
            <Text style={styles.k}>{t("drawer.guests")}</Text>
            <Text style={styles.vMono}>
              {demoSum} ({request.men_count}M · {request.women_count}W · {request.boys_count}B · {request.girls_count}G)
            </Text>
          </View>
        ) : (
          <View style={styles.guestRow}>
            <Text style={styles.k}>{t("drawer.guests")}</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {[1, 2, 3, 4].map((n) => (
                <Pressable
                  key={n}
                  onPress={() => setGuestCount(n)}
                  style={[styles.countPill, guestCount === n && styles.modePillActive]}
                >
                  <Text style={[styles.modeText, guestCount === n && styles.modeTextActive]}>
                    {n}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {error ? <Text style={styles.err}>{error}</Text> : null}

        {showRejectBox ? (
          <View style={{ marginBottom: 10 }}>
            <TextInput
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder={t("drawer.rejectPlaceholder")}
              style={[styles.input, { marginBottom: 8 }]}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                disabled={submitting}
                onPress={() => void handleReject()}
                style={styles.rejectConfirmBtn}
              >
                <Text style={styles.rejectConfirmText}>{t("drawer.confirmReject")}</Text>
              </Pressable>
              <Pressable
                onPress={() => setShowRejectBox(false)}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelText}>{t("common.cancel")}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              disabled={submitting}
              onPress={() => void handleApprove()}
              style={[styles.approveBtn, submitting && { opacity: 0.6 }]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.approveText}>{t("drawer.approveCheckin")}</Text>
              )}
            </Pressable>
            <Pressable
              disabled={submitting}
              onPress={() => setShowRejectBox(true)}
              style={styles.rejectBtn}
            >
              <Text style={styles.rejectText}>{t("drawer.reject")}</Text>
            </Pressable>
          </View>
        )}
      </View>

      <Modal visible={Boolean(zoomUri)} transparent animationType="fade" onRequestClose={() => setZoomUri(null)}>
        <View style={styles.zoomBackdrop}>
          <Pressable onPress={() => setZoomUri(null)} style={styles.zoomClose}>
            <X size={20} color="#FFFFFF" />
          </Pressable>
          {zoomUri ? (
            <Image source={{ uri: zoomUri }} style={styles.zoomImg} resizeMode="contain" />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

function Kv({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.kvItem}>
      <Text style={styles.k}>{label}</Text>
      <Text style={[styles.v, mono && styles.vMono]}>{value}</Text>
    </View>
  );
}

function MediaThumb({
  label,
  uri,
  onPress,
}: {
  label: string;
  uri: string | null;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.thumb}>
      {uri ? (
        <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" />
      ) : (
        <View style={styles.thumbPlaceholder}>
          <ActivityIndicator size="small" color={SARAI_COLORS.inkSecondary} />
        </View>
      )}
      <Text style={styles.thumbLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 2,
    borderColor: SARAI_COLORS.amberAccent,
    backgroundColor: "#FFFBEB",
    marginBottom: 16,
    borderRadius: SARAI_RADIUS.none,
  },
  banner: {
    backgroundColor: SARAI_COLORS.canvasDark,
    padding: 12,
  },
  bannerEyebrow: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1.4,
    color: SARAI_COLORS.amberAccent,
    marginBottom: 2,
  },
  bannerTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 15,
    color: "#FFFFFF",
  },
  body: { padding: 12 },
  kvGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  kvItem: { width: "47%" },
  k: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8.5,
    letterSpacing: 1,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 2,
  },
  v: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.inkPrimary,
  },
  vMono: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 11 },
  mediaRow: { flexDirection: "row", gap: 8, marginTop: 4, marginBottom: 10 },
  thumb: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
  },
  thumbImg: { width: "100%", height: 64, backgroundColor: "#F4F4F5" },
  thumbPlaceholder: {
    width: "100%",
    height: 64,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  thumbLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 8,
    textAlign: "center",
    paddingVertical: 3,
    color: SARAI_COLORS.inkPrimary,
  },
  divider: { height: 1, backgroundColor: "#FDE68A", marginVertical: 10 },
  inputRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 13,
    color: SARAI_COLORS.inkPrimary,
  },
  floorWarn: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 8,
  },
  modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  modePill: {
    borderWidth: 1,
    borderColor: "#D4D4D8",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  modePillActive: {
    backgroundColor: SARAI_COLORS.canvasDark,
    borderColor: SARAI_COLORS.canvasDark,
  },
  modeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.inkSecondary,
  },
  modeTextActive: { color: "#FFFFFF" },
  guestRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  countPill: {
    borderWidth: 1,
    borderColor: "#D4D4D8",
    backgroundColor: "#FFFFFF",
    width: 30,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  err: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 8,
  },
  approveBtn: {
    flex: 2,
    backgroundColor: SARAI_COLORS.emeraldAccent,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  approveText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
  },
  rejectBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.crimsonAccent,
    backgroundColor: "#FFFFFF",
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  rejectText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    color: SARAI_COLORS.crimsonAccent,
  },
  rejectConfirmBtn: {
    flex: 1,
    backgroundColor: SARAI_COLORS.crimsonAccent,
    paddingVertical: 11,
    alignItems: "center",
  },
  rejectConfirmText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: "#FFFFFF",
  },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#FFFFFF",
    paddingVertical: 11,
    alignItems: "center",
  },
  cancelText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    color: SARAI_COLORS.inkPrimary,
  },
  zoomBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  zoomClose: {
    position: "absolute",
    top: 40,
    right: 20,
    borderWidth: 1,
    borderColor: "#FFFFFF",
    padding: 8,
    zIndex: 10,
  },
  zoomImg: { width: "100%", height: "75%" },
});
