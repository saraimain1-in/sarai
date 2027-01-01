import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { FileText, X } from "lucide-react-native";
import { isPdfKycAsset } from "../lib/kyc-upload";
import {
  SARAI_V2_COLORS,
  SARAI_V2_FONTS,
  SARAI_V2_RADIUS,
  type AvailableRoomOption,
  type Json,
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
  activeSeason?: "off_season" | "peak_season";
  availableRooms?: AvailableRoomOption[];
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
  activeSeason = "off_season",
  availableRooms = [],
  onProcessed,
}: PendingSelfCheckinCardProps) {
  const [allocations, setAllocations] = useState<
    Array<{ room_id: string; room_label: string; tariff: string; floor: number }>
  >([
    {
      room_id: request.room_id,
      room_label: roomLabel,
      tariff: String(defaultTariff || floorRate || 2000),
      floor: floorRate,
    },
  ]);
  const [showRoomPickerIdx, setShowRoomPickerIdx] = useState<number | "add" | null>(null);
  const [staffNote, setStaffNote] = useState("");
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
  const [coMediaUrls, setCoMediaUrls] = useState<
    Record<number, { front?: string | null; back?: string | null; sig?: string | null }>
  >({});
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const { t } = useI18n();

  useEffect(() => {
    setAllocations([
      {
        room_id: request.room_id,
        room_label: roomLabel,
        tariff: String(defaultTariff || floorRate || 2000),
        floor: floorRate,
      },
    ]);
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
    request.room_id,
    request.women_count,
    roomLabel,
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
      const coGuests = request.additional_guests ?? [];
      const coMap: Record<number, { front?: string | null; back?: string | null; sig?: string | null }> = {};
      await Promise.all(
        coGuests.map(async (g, idx) => {
          const [cf, cb, cs] = await Promise.all([
            g.id_front_path
              ? supabase.storage.from("guest-kyc").createSignedUrl(g.id_front_path, 300)
              : Promise.resolve({ data: null }),
            g.id_back_path
              ? supabase.storage.from("guest-kyc").createSignedUrl(g.id_back_path, 300)
              : Promise.resolve({ data: null }),
            g.signature_path
              ? supabase.storage.from("guest-kyc").createSignedUrl(g.signature_path, 300)
              : Promise.resolve({ data: null }),
          ]);
          coMap[idx] = {
            front: cf.data?.signedUrl ?? null,
            back: cb.data?.signedUrl ?? null,
            sig: cs.data?.signedUrl ?? null,
          };
        }),
      );
      if (!active) return;
      setFrontUrl(f.data?.signedUrl ?? null);
      setBackUrl(b.data?.signedUrl ?? null);
      setSigUrl(s.data?.signedUrl ?? null);
      setCoMediaUrls(coMap);
    };
    void loadSigned();
    return () => {
      active = false;
    };
  }, [request.additional_guests, request.id_back_path, request.id_front_path, request.signature_path]);

  const parsedPrimaryTariff = Number.parseFloat(allocations[0]?.tariff ?? "0") || 0;
  const pickableRooms = availableRooms.filter(
    (r) => !allocations.some((a) => a.room_id === r.id),
  );
  const getRoomFloor = (r: AvailableRoomOption) =>
    activeSeason === "peak_season" ? r.floor_rate_peak_season : r.floor_rate_off_season;

  const handleApprove = async () => {
    setError(null);
    for (const a of allocations) {
      const val = Number.parseFloat(a.tariff);
      if (!Number.isFinite(val) || val < 0) {
        setError(`Enter a valid nightly tariff for Room ${a.room_label}.`);
        return;
      }
    }
    const advNum = Math.max(0, Number.parseFloat(advancePaid) || 0);
    const mode: PaymentMode = advNum > 0 && advanceMode === "unpaid" ? "cash" : advanceMode;

    setSubmitting(true);
    try {
      const roomAllocs = allocations.map((a) => ({
        room_id: a.room_id,
        nightly_tariff: Number.parseFloat(a.tariff) || 0,
      }));
      const { error: rpcErr } = await supabase.rpc("approve_self_checkin_request", {
        p_hotel_id: hotelId,
        p_request_id: request.id,
        p_nightly_tariff: parsedPrimaryTariff,
        p_advance_paid: advNum,
        p_advance_payment_mode: mode,
        p_guest_count: guestCount,
        p_room_allocations: roomAllocs as unknown as Json,
        p_staff_note: staffNote.trim() || undefined,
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

        {(request.additional_guests ?? []).length > 0 ? (
          <View style={{ marginBottom: 10 }}>
            <Text style={styles.k}>
              {t("m6.coGuestsTitle", { count: request.additional_guests.length })}
            </Text>
            {request.additional_guests.map((cg, idx) => {
              const cm = coMediaUrls[idx];
              return (
                <View key={`${cg.full_name}-${idx}`} style={styles.coGuestCard}>
                  <Text style={styles.v}>
                    #{idx + 2} · {cg.full_name} ({ID_LABELS[cg.id_type]})
                  </Text>
                  <View style={[styles.mediaRow, { marginBottom: 0 }]}>
                    {cg.id_front_path ? (
                      <MediaThumb
                        label={t("records.idFront")}
                        uri={cm?.front ?? null}
                        onPress={() => cm?.front && setZoomUri(cm.front)}
                      />
                    ) : null}
                    {cg.id_back_path ? (
                      <MediaThumb
                        label={t("records.idBack")}
                        uri={cm?.back ?? null}
                        onPress={() => cm?.back && setZoomUri(cm.back)}
                      />
                    ) : null}
                    {cg.signature_path ? (
                      <MediaThumb
                        label={t("records.signature")}
                        uri={cm?.sig ?? null}
                        onPress={() => cm?.sig && setZoomUri(cm.sig)}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        <View style={styles.divider} />

        <Text style={styles.k}>{t("m6.roomsSection")}</Text>
        {allocations.map((alloc, idx) => {
          return (
            <View key={`${alloc.room_id}-${idx}`} style={styles.allocCard}>
              <View style={styles.allocTop}>
                <Text style={styles.vMono}>
                  {idx === 0 ? `${t("m6.primaryRoom")}: ` : ""}RM {alloc.room_label}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {availableRooms.length > 0 ? (
                    <Pressable onPress={() => setShowRoomPickerIdx(idx)}>
                      <Text style={styles.linkText}>{t("m6.changeRoom")}</Text>
                    </Pressable>
                  ) : null}
                  {idx > 0 ? (
                    <Pressable
                      onPress={() =>
                        setAllocations((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Text style={[styles.linkText, { color: SARAI_V2_COLORS.red }]}>
                        {t("m6.removeRoom")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
              <Text style={styles.k}>
                {t("m6.roomTariffLabel", { room: alloc.room_label })}
              </Text>
              <TextInput
                value={alloc.tariff}
                onChangeText={(txt) =>
                  setAllocations((prev) =>
                    prev.map((a, i) => (i === idx ? { ...a, tariff: txt } : a)),
                  )
                }
                keyboardType="numeric"
                style={styles.input}
              />
            </View>
          );
        })}

        {pickableRooms.length > 0 ? (
          <Pressable
            onPress={() => setShowRoomPickerIdx("add")}
            style={styles.addRoomBtn}
          >
            <Text style={styles.addRoomText}>{t("m6.addAnotherRoom")}</Text>
          </Pressable>
        ) : null}

        {showRoomPickerIdx !== null ? (
          <View style={styles.pickerBox}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 6 }}>
              <Text style={styles.k}>
                {showRoomPickerIdx === "add" ? t("m6.addAnotherRoom") : t("m6.changeRoom")}
              </Text>
              <Pressable onPress={() => setShowRoomPickerIdx(null)}>
                <Text style={styles.linkText}>{t("common.close")}</Text>
              </Pressable>
            </View>
            <View style={styles.modeRow}>
              {(showRoomPickerIdx === "add"
                ? pickableRooms
                : availableRooms.filter(
                    (r) =>
                      r.id === allocations[showRoomPickerIdx]?.room_id ||
                      !allocations.some((a) => a.room_id === r.id),
                  )
              ).map((r) => {
                const fl = getRoomFloor(r);
                return (
                  <Pressable
                    key={r.id}
                    onPress={() => {
                      if (showRoomPickerIdx === "add") {
                        setAllocations((prev) => [
                          ...prev,
                          {
                            room_id: r.id,
                            room_label: r.label,
                            tariff: String(fl || defaultTariff || 2000),
                            floor: fl,
                          },
                        ]);
                      } else {
                        setAllocations((prev) =>
                          prev.map((a, i) =>
                            i === showRoomPickerIdx
                              ? {
                                  room_id: r.id,
                                  room_label: r.label,
                                  tariff: String(fl || Number.parseFloat(a.tariff) || 2000),
                                  floor: fl,
                                }
                              : a,
                          ),
                        );
                      }
                      setShowRoomPickerIdx(null);
                    }}
                    style={styles.modePill}
                  >
                    <Text style={styles.modeText}>RM {r.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        <View style={{ marginBottom: 8 }}>
          <Text style={styles.k}>
            {allocations.length > 1 ? t("m6.combinedAdvance") : t("drawer.advance")}
          </Text>
          <TextInput
            value={advancePaid}
            onChangeText={setAdvancePaid}
            keyboardType="numeric"
            style={styles.input}
          />
          {allocations.length > 1 ? (
            <Text style={styles.hintTiny}>{t("m6.combinedAdvanceHint")}</Text>
          ) : null}
        </View>

        <View style={{ marginBottom: 10 }}>
          <Text style={styles.k}>
            {t("m6.staffNoteLabel")} · {t("m6.staffNotePrivate")}
          </Text>
          <TextInput
            value={staffNote}
            onChangeText={setStaffNote}
            multiline
            placeholder={t("m6.staffNotePlaceholder")}
            placeholderTextColor="#A1A1AA"
            style={[styles.input, { minHeight: 46 }]}
          />
        </View>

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
  const isPdf = isPdfKycAsset(uri);
  return (
    <Pressable
      onPress={() => {
        if (isPdf && uri) {
          void Linking.openURL(uri);
          return;
        }
        onPress();
      }}
      style={styles.thumb}
    >
      {uri ? (
        isPdf ? (
          <View style={[styles.thumbPlaceholder, { backgroundColor: "#EFF6FF", gap: 3 }]}>
            <FileText size={20} color={SARAI_V2_COLORS.brandPrimary} />
            <Text style={{ fontSize: 10, fontFamily: SARAI_V2_FONTS.bold, color: SARAI_V2_COLORS.brandPrimary }}>
              PDF
            </Text>
          </View>
        ) : (
          <Image source={{ uri }} style={styles.thumbImg} resizeMode="cover" />
        )
      ) : (
        <View style={styles.thumbPlaceholder}>
          <ActivityIndicator size="small" color={SARAI_V2_COLORS.inkSecondary} />
        </View>
      )}
      <Text style={styles.thumbLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.blue,
    borderRadius: SARAI_V2_RADIUS.card,
    backgroundColor: SARAI_V2_COLORS.surface,
    marginBottom: 14,
    overflow: "hidden",
  },
  banner: {
    backgroundColor: SARAI_V2_COLORS.blueSoft,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.blue,
  },
  bannerEyebrow: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_V2_COLORS.blue,
    marginBottom: 2,
  },
  bannerTitle: {
    fontFamily: SARAI_V2_FONTS.extrabold,
    fontSize: 16,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  body: { padding: 14 },
  kvGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  kvItem: { width: "47%" },
  k: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    letterSpacing: 0.4,
    color: SARAI_V2_COLORS.inkMuted,
    marginBottom: 2,
  },
  v: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  vMono: { fontFamily: SARAI_V2_FONTS.bold, fontSize: 12, color: SARAI_V2_COLORS.inkPrimary },
  mediaRow: { flexDirection: "row", gap: 8, marginTop: 4, marginBottom: 10 },
  thumb: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.green,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    overflow: "hidden",
  },
  thumbImg: { width: "100%", height: 68, backgroundColor: SARAI_V2_COLORS.subtle },
  thumbPlaceholder: {
    width: "100%",
    height: 68,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.subtle,
  },
  thumbLabel: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 10,
    textAlign: "center",
    paddingVertical: 4,
    color: SARAI_V2_COLORS.green,
  },
  divider: { height: 1, backgroundColor: SARAI_V2_COLORS.borderSubtle, marginVertical: 10 },
  inputRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  coGuestCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    padding: 10,
    marginTop: 6,
  },
  allocCard: {
    borderWidth: 1.5,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 10,
    marginBottom: 8,
  },
  allocTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  linkText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  addRoomBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    paddingVertical: 9,
    alignItems: "center",
    marginBottom: 10,
  },
  addRoomText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  pickerBox: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    padding: 10,
    marginBottom: 10,
  },
  hintTiny: {
    fontFamily: SARAI_V2_FONTS.regular,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 3,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  floorWarn: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 11,
    color: SARAI_V2_COLORS.amber,
    marginBottom: 8,
  },
  modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  modePill: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.pill,
    backgroundColor: SARAI_V2_COLORS.subtle,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  modePillActive: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderColor: SARAI_V2_COLORS.brandPrimary,
  },
  modeText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  modeTextActive: { color: SARAI_V2_COLORS.white },
  guestRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  countPill: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.sm,
    backgroundColor: SARAI_V2_COLORS.subtle,
    width: 32,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  err: {
    fontFamily: SARAI_V2_FONTS.semibold,
    fontSize: 12,
    color: SARAI_V2_COLORS.red,
    marginBottom: 8,
  },
  approveBtn: {
    flex: 2,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.green,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  approveText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.white,
  },
  rejectBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.red,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.redSoft,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  rejectText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 13,
    color: SARAI_V2_COLORS.red,
  },
  rejectConfirmBtn: {
    flex: 1,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.red,
    paddingVertical: 12,
    alignItems: "center",
  },
  rejectConfirmText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.white,
  },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingVertical: 12,
    alignItems: "center",
  },
  cancelText: {
    fontFamily: SARAI_V2_FONTS.bold,
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  zoomBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  zoomClose: {
    position: "absolute",
    top: 40,
    right: 20,
    borderRadius: SARAI_V2_RADIUS.pill,
    backgroundColor: "rgba(255,255,255,0.18)",
    padding: 10,
    zIndex: 10,
  },
  zoomImg: { width: "100%", height: "75%" },
});
