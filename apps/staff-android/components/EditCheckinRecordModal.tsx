import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FileText, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  normalizeIndianPhoneE164,
  type AdditionalGuest,
  type Json,
  type KycIdType,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { isPdfKycAsset, prepareKycUploadPayload, toExactArrayBuffer } from "../lib/kyc-upload";
import type { SigStroke } from "../lib/signature-png";
import { supabase } from "../lib/supabase";
import { PhotoSourceModal, type PickedPhotoAsset } from "./PhotoSourceModal";
import {
  StaffSignaturePad,
  type StaffSignaturePadHandle,
} from "./StaffSignaturePad";

const ID_OPTIONS: Array<{ value: KycIdType; label: string }> = [
  { value: "aadhaar", label: "Aadhaar" },
  { value: "passport", label: "Passport" },
  { value: "driving_licence", label: "DL" },
  { value: "voter_id", label: "Voter ID" },
  { value: "govt_id", label: "Govt ID" },
];

export interface EditCheckinRecordInitial {
  stay_id: string;
  room_label: string;
  guest_name: string;
  guest_phone_e164: string;
  father_name: string | null;
  nationality: string | null;
  guest_address: string | null;
  coming_from: string | null;
  going_to: string | null;
  vehicle_number: string | null;
  id_type: KycIdType | null;
  id_front_path: string | null;
  id_back_path: string | null;
  signature_path: string | null;
  men_count: number;
  women_count: number;
  boys_count: number;
  girls_count: number;
  staff_note: string | null;
  additional_guests: AdditionalGuest[];
}

interface CoGuestEditItem {
  localId: string;
  full_name: string;
  id_type: KycIdType;
  id_front_path: string | null;
  id_back_path: string | null;
  signature_path: string | null;
  frontPreview: string | null;
  backPreview: string | null;
  sigStrokes: SigStroke[];
  sigDirty: boolean;
}

export interface EditCheckinRecordModalProps {
  visible: boolean;
  hotelId: string | null;
  record: EditCheckinRecordInitial | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function EditCheckinRecordModal({
  visible,
  hotelId,
  record,
  onClose,
  onSaved,
}: EditCheckinRecordModalProps) {
  const { t } = useI18n();

  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [nationality, setNationality] = useState("Indian");
  const [guestAddress, setGuestAddress] = useState("");
  const [comingFrom, setComingFrom] = useState("");
  const [goingTo, setGoingTo] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [idType, setIdType] = useState<KycIdType>("aadhaar");
  const [idFrontPath, setIdFrontPath] = useState<string | null>(null);
  const [idBackPath, setIdBackPath] = useState<string | null>(null);
  const [sigPath, setSigPath] = useState<string | null>(null);
  const [frontPreview, setFrontPreview] = useState<string | null>(null);
  const [backPreview, setBackPreview] = useState<string | null>(null);
  const [menCount, setMenCount] = useState(1);
  const [womenCount, setWomenCount] = useState(0);
  const [boysCount, setBoysCount] = useState(0);
  const [girlsCount, setGirlsCount] = useState(0);
  const [staffNote, setStaffNote] = useState("");
  const [primarySigStrokes, setPrimarySigStrokes] = useState<SigStroke[]>([]);
  const [primarySigDirty, setPrimarySigDirty] = useState(false);
  const primarySigRef = useRef<StaffSignaturePadHandle | null>(null);

  const [coGuests, setCoGuests] = useState<CoGuestEditItem[]>([]);
  const coSigRefs = useRef<Record<string, StaffSignaturePadHandle | null>>({});
  const coCounter = useRef(0);

  const [photoTarget, setPhotoTarget] = useState<{
    scope: "primary" | "co";
    coLocalId?: string;
    side: "front" | "back";
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !record) return;
    setGuestName(record.guest_name);
    setGuestPhone(record.guest_phone_e164.replace(/^\+91/, ""));
    setFatherName(record.father_name ?? "");
    setNationality(record.nationality ?? "Indian");
    setGuestAddress(record.guest_address ?? "");
    setComingFrom(record.coming_from ?? "");
    setGoingTo(record.going_to ?? "");
    setVehicleNumber(record.vehicle_number ?? "");
    setIdType(record.id_type ?? "aadhaar");
    setIdFrontPath(record.id_front_path);
    setIdBackPath(record.id_back_path);
    setSigPath(record.signature_path);
    setFrontPreview(null);
    setBackPreview(null);
    setPrimarySigStrokes([]);
    setPrimarySigDirty(false);
    setMenCount(record.men_count ?? 0);
    setWomenCount(record.women_count ?? 0);
    setBoysCount(record.boys_count ?? 0);
    setGirlsCount(record.girls_count ?? 0);
    setStaffNote(record.staff_note ?? "");
    setError(null);
    setCoGuests(
      (record.additional_guests ?? []).map((g, idx) => ({
        localId: `g${idx + 1}`,
        full_name: g.full_name,
        id_type: g.id_type,
        id_front_path: g.id_front_path ?? null,
        id_back_path: g.id_back_path ?? null,
        signature_path: g.signature_path ?? null,
        frontPreview: null,
        backPreview: null,
        sigStrokes: [],
        sigDirty: false,
      })),
    );
    coCounter.current = (record.additional_guests ?? []).length;
  }, [record, visible]);

  const handleUploadPhoto = async (picked: PickedPhotoAsset) => {
    if (!hotelId || !record || !photoTarget) return;
    setUploading(true);
    setError(null);
    try {
      const prepared = await prepareKycUploadPayload(picked);
      const ts = Date.now().toString(36);
      const slot = photoTarget.scope === "co" ? `${photoTarget.coLocalId}` : "ed";
      const objectPath = `${hotelId}/${record.stay_id}/id-${photoTarget.side}-${slot}${ts}.${prepared.ext}`;
      const { error: upErr } = await supabase.storage
        .from("guest-kyc")
        .upload(objectPath, prepared.body, { contentType: prepared.mime, upsert: true });
      if (upErr) throw new Error(upErr.message);

      if (photoTarget.scope === "primary") {
        if (photoTarget.side === "front") {
          setIdFrontPath(objectPath);
          setFrontPreview(prepared.previewUri);
        } else {
          setIdBackPath(objectPath);
          setBackPreview(prepared.previewUri);
        }
      } else if (photoTarget.coLocalId) {
        setCoGuests((prev) =>
          prev.map((g) =>
            g.localId !== photoTarget.coLocalId
              ? g
              : photoTarget.side === "front"
                ? { ...g, id_front_path: objectPath, frontPreview: prepared.previewUri }
                : { ...g, id_back_path: objectPath, backPreview: prepared.previewUri },
          ),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload ID file.");
    } finally {
      setUploading(false);
    }
  };

  const handleAddCoGuest = () => {
    if (coGuests.length >= 10) return;
    coCounter.current += 1;
    setCoGuests((prev) => [
      ...prev,
      {
        localId: `g${coCounter.current}`,
        full_name: "",
        id_type: "aadhaar",
        id_front_path: null,
        id_back_path: null,
        signature_path: null,
        frontPreview: null,
        backPreview: null,
        sigStrokes: [],
        sigDirty: false,
      },
    ]);
  };

  const handleSave = async () => {
    if (!hotelId || !record) return;
    setError(null);
    if (!guestName.trim()) {
      setError(t("drawer.errName"));
      return;
    }
    let phoneE164: string;
    try {
      phoneE164 = normalizeIndianPhoneE164(guestPhone);
    } catch {
      setError(t("drawer.errPhone"));
      return;
    }
    for (let i = 0; i < coGuests.length; i += 1) {
      const cg = coGuests[i];
      if (!cg || !cg.full_name.trim()) {
        setError(`Enter full name for Guest #${i + 2}.`);
        return;
      }
    }

    setSaving(true);
    try {
      let nextSigPath = sigPath;
      if (primarySigDirty && primarySigStrokes.length > 0) {
        const exported = await primarySigRef.current?.exportSignature();
        if (exported) {
          const ts = Date.now().toString(36);
          const p = `${hotelId}/${record.stay_id}/signature-ed${ts}.png`;
          const { error: upErr } = await supabase.storage
            .from("guest-kyc")
            .upload(p, toExactArrayBuffer(exported.bytes), {
              contentType: "image/png",
              upsert: true,
            });
          if (upErr) throw new Error(upErr.message);
          nextSigPath = p;
        }
      }

      const coPayload: Array<{
        full_name: string;
        id_type: KycIdType;
        id_front_path: string | null;
        id_back_path: string | null;
        signature_path: string | null;
      }> = [];

      for (const g of coGuests) {
        let gSigPath = g.signature_path;
        if (g.sigDirty && g.sigStrokes.length > 0) {
          const exported = await coSigRefs.current[g.localId]?.exportSignature();
          if (exported) {
            const ts = Date.now().toString(36);
            const p = `${hotelId}/${record.stay_id}/signature-${g.localId}${ts}.png`;
            const { error: upErr } = await supabase.storage
              .from("guest-kyc")
              .upload(p, toExactArrayBuffer(exported.bytes), {
                contentType: "image/png",
                upsert: true,
              });
            if (upErr) throw new Error(upErr.message);
            gSigPath = p;
          }
        }
        coPayload.push({
          full_name: g.full_name.trim(),
          id_type: g.id_type,
          id_front_path: g.id_front_path,
          id_back_path: g.id_back_path,
          signature_path: gSigPath,
        });
      }

      const patch = {
        guest_name: guestName.trim(),
        guest_phone_e164: phoneE164,
        father_name: fatherName.trim() || null,
        nationality: nationality.trim() || null,
        guest_address: guestAddress.trim() || null,
        coming_from: comingFrom.trim() || null,
        going_to: goingTo.trim() || null,
        vehicle_number: vehicleNumber.trim().toUpperCase() || null,
        id_type: idType,
        id_front_path: idFrontPath,
        id_back_path: idBackPath,
        signature_path: nextSigPath,
        men_count: menCount,
        women_count: womenCount,
        boys_count: boysCount,
        girls_count: girlsCount,
        staff_note: staffNote.trim() || null,
      };

      const { error: rpcErr } = await supabase.rpc("update_stay_register_record", {
        p_hotel_id: hotelId,
        p_stay_id: record.stay_id,
        p_patch: patch as unknown as Json,
        p_additional_guests: coPayload as unknown as Json,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save check-in changes.");
    } finally {
      setSaving(false);
    }
  };

  if (!record) return null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>{t("m6.editModalEyebrow")}</Text>
            <Text style={styles.title}>
              {t("m6.editModalTitle", { room: record.room_label })}
            </Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <X size={18} color={SARAI_V2_COLORS.inkPrimary} />
          </Pressable>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
          <Text style={styles.subNote}>{t("m6.editModalSub")}</Text>

          <Field label={t("drawer.guestName")}>
            <TextInput value={guestName} onChangeText={setGuestName} style={styles.input} />
          </Field>

          <Field label={t("drawer.phone")}>
            <TextInput
              value={guestPhone}
              onChangeText={setGuestPhone}
              keyboardType="phone-pad"
              maxLength={14}
              style={[styles.input, styles.mono]}
            />
          </Field>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Field label={t("records.father")}>
                <TextInput value={fatherName} onChangeText={setFatherName} style={styles.input} />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label={t("records.nationality")}>
                <TextInput value={nationality} onChangeText={setNationality} style={styles.input} />
              </Field>
            </View>
          </View>

          <Field label={t("records.homeAddress")}>
            <TextInput
              value={guestAddress}
              onChangeText={setGuestAddress}
              multiline
              style={[styles.input, { minHeight: 54 }]}
            />
          </Field>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Field label={t("records.comingFrom")}>
                <TextInput value={comingFrom} onChangeText={setComingFrom} style={styles.input} />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label={t("records.goingTo")}>
                <TextInput value={goingTo} onChangeText={setGoingTo} style={styles.input} />
              </Field>
            </View>
          </View>

          <Field label={t("records.vehicle")}>
            <TextInput
              value={vehicleNumber}
              onChangeText={setVehicleNumber}
              autoCapitalize="characters"
              placeholder="UK07AB1234"
              style={[styles.input, styles.mono]}
            />
          </Field>

          <Text style={styles.k}>{t("drawer.guestCountTitle")}</Text>
          <View style={styles.demoRow}>
            <Stepper label={t("drawer.men")} value={menCount} onChange={setMenCount} />
            <Stepper label={t("drawer.women")} value={womenCount} onChange={setWomenCount} />
            <Stepper label={t("drawer.boys")} value={boysCount} onChange={setBoysCount} />
            <Stepper label={t("drawer.girls")} value={girlsCount} onChange={setGirlsCount} />
          </View>

          <Text style={styles.k}>{t("records.idType")}</Text>
          <View style={styles.pillRow}>
            {ID_OPTIONS.map((opt) => (
              <Pressable
                key={opt.value}
                onPress={() => setIdType(opt.value)}
                style={[styles.pill, idType === opt.value && styles.pillActive]}
              >
                <Text style={[styles.pillText, idType === opt.value && styles.pillTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.row}>
            <Pressable
              disabled={uploading}
              onPress={() => setPhotoTarget({ scope: "primary", side: "front" })}
              style={styles.uploadBox}
            >
              {frontPreview ? (
                isPdfKycAsset(idFrontPath || frontPreview) ? (
                  <Pressable
                    onPress={() => void Linking.openURL(frontPreview)}
                    style={[styles.previewImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", flexDirection: "row", gap: 6 }]}
                  >
                    <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                    <Text style={{ fontFamily: "PlusJakartaSans_700Bold", fontSize: 12, color: SARAI_V2_COLORS.brandPrimary }}>
                      PDF Document
                    </Text>
                  </Pressable>
                ) : (
                  <Image source={{ uri: frontPreview }} style={styles.previewImg} />
                )
              ) : null}
              <Text style={styles.uploadLabel}>
                {idFrontPath ? `✓ ${t("records.idFront")}` : t("records.idFront")}
              </Text>
            </Pressable>
            <Pressable
              disabled={uploading}
              onPress={() => setPhotoTarget({ scope: "primary", side: "back" })}
              style={styles.uploadBox}
            >
              {backPreview ? (
                isPdfKycAsset(idBackPath || backPreview) ? (
                  <Pressable
                    onPress={() => void Linking.openURL(backPreview)}
                    style={[styles.previewImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", flexDirection: "row", gap: 6 }]}
                  >
                    <FileText size={16} color={SARAI_V2_COLORS.brandPrimary} />
                    <Text style={{ fontFamily: "PlusJakartaSans_700Bold", fontSize: 12, color: SARAI_V2_COLORS.brandPrimary }}>
                      PDF Document
                    </Text>
                  </Pressable>
                ) : (
                  <Image source={{ uri: backPreview }} style={styles.previewImg} />
                )
              ) : null}
              <Text style={styles.uploadLabel}>
                {idBackPath ? `✓ ${t("records.idBack")}` : t("records.idBack")}
              </Text>
            </Pressable>
          </View>

          <Text style={[styles.k, { marginTop: 10 }]}>
            {t("records.signature")} ({sigPath ? "✓ attached — redraw to replace" : "optional"})
          </Text>
          <StaffSignaturePad
            ref={primarySigRef}
            strokes={primarySigStrokes}
            onChangeStrokes={(next) => {
              setPrimarySigStrokes(next);
              setPrimarySigDirty(next.length > 0);
            }}
            label={t("drawer.signatureLabel")}
            clearLabel={t("drawer.signatureClear")}
            hint={t("drawer.signatureHint")}
          />

          <View style={styles.divider} />

          <Text style={styles.k}>
            {t("m6.staffNoteLabel")} · {t("m6.staffNotePrivate")}
          </Text>
          <TextInput
            value={staffNote}
            onChangeText={setStaffNote}
            multiline
            placeholder={t("m6.staffNotePlaceholder")}
            placeholderTextColor="#A1A1AA"
            style={[styles.input, { minHeight: 58, marginBottom: 14 }]}
          />

          <View style={styles.divider} />

          <Text style={styles.sectionTitle}>
            {t("m6.coGuestsTitle", { count: coGuests.length })}
          </Text>
          <Text style={styles.hintText}>{t("m6.coGuestHint")}</Text>

          {coGuests.map((g, idx) => (
            <View key={g.localId} style={styles.coCard}>
              <View style={styles.coHeader}>
                <Text style={styles.coTitle}>
                  {t("m6.guestNum", { num: idx + 2 })}
                </Text>
                <Pressable
                  onPress={() =>
                    setCoGuests((prev) => prev.filter((item) => item.localId !== g.localId))
                  }
                >
                  <Text style={styles.removeText}>{t("m6.removeGuest")}</Text>
                </Pressable>
              </View>

              <Field label={t("m6.coGuestName")}>
                <TextInput
                  value={g.full_name}
                  onChangeText={(txt) =>
                    setCoGuests((prev) =>
                      prev.map((item) =>
                        item.localId === g.localId ? { ...item, full_name: txt } : item,
                      ),
                    )
                  }
                  style={styles.input}
                />
              </Field>

              <View style={styles.pillRow}>
                {ID_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.value}
                    onPress={() =>
                      setCoGuests((prev) =>
                        prev.map((item) =>
                          item.localId === g.localId ? { ...item, id_type: opt.value } : item,
                        ),
                      )
                    }
                    style={[styles.pill, g.id_type === opt.value && styles.pillActive]}
                  >
                    <Text style={[styles.pillText, g.id_type === opt.value && styles.pillTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.row}>
                <Pressable
                  disabled={uploading}
                  onPress={() =>
                    setPhotoTarget({ scope: "co", coLocalId: g.localId, side: "front" })
                  }
                  style={styles.uploadBox}
                >
                  {g.frontPreview ? (
                    isPdfKycAsset(g.id_front_path || g.frontPreview) ? (
                      <View style={[styles.previewImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", flexDirection: "row", gap: 4 }]}>
                        <FileText size={14} color={SARAI_V2_COLORS.brandPrimary} />
                        <Text style={{ fontFamily: "PlusJakartaSans_700Bold", fontSize: 11, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                      </View>
                    ) : (
                      <Image source={{ uri: g.frontPreview }} style={styles.previewImg} />
                    )
                  ) : null}
                  <Text style={styles.uploadLabel}>
                    {g.id_front_path ? `✓ ${t("records.idFront")}` : t("records.idFront")}
                  </Text>
                </Pressable>
                <Pressable
                  disabled={uploading}
                  onPress={() =>
                    setPhotoTarget({ scope: "co", coLocalId: g.localId, side: "back" })
                  }
                  style={styles.uploadBox}
                >
                  {g.backPreview ? (
                    isPdfKycAsset(g.id_back_path || g.backPreview) ? (
                      <View style={[styles.previewImg, { alignItems: "center", justifyContent: "center", backgroundColor: "#EFF6FF", flexDirection: "row", gap: 4 }]}>
                        <FileText size={14} color={SARAI_V2_COLORS.brandPrimary} />
                        <Text style={{ fontFamily: "PlusJakartaSans_700Bold", fontSize: 11, color: SARAI_V2_COLORS.brandPrimary }}>PDF</Text>
                      </View>
                    ) : (
                      <Image source={{ uri: g.backPreview }} style={styles.previewImg} />
                    )
                  ) : null}
                  <Text style={styles.uploadLabel}>
                    {g.id_back_path ? `✓ ${t("records.idBack")}` : t("records.idBack")}
                  </Text>
                </Pressable>
              </View>

              <Text style={[styles.k, { marginTop: 8 }]}>
                {t("records.signature")} ({g.signature_path ? "✓ attached — redraw to replace" : "optional"})
              </Text>
              <StaffSignaturePad
                ref={(el) => {
                  coSigRefs.current[g.localId] = el;
                }}
                strokes={g.sigStrokes}
                onChangeStrokes={(next) =>
                  setCoGuests((prev) =>
                    prev.map((item) =>
                      item.localId === g.localId
                        ? { ...item, sigStrokes: next, sigDirty: next.length > 0 }
                        : item,
                    ),
                  )
                }
                label={t("drawer.signatureLabel")}
                clearLabel={t("drawer.signatureClear")}
                hint={t("drawer.signatureHint")}
              />
            </View>
          ))}

          <Pressable onPress={handleAddCoGuest} style={styles.addGuestBtn}>
            <Text style={styles.addGuestText}>{t("m6.addGuestBtn")}</Text>
          </Pressable>

          {error ? <Text style={styles.err}>{error}</Text> : null}

          <Pressable
            disabled={saving || uploading}
            onPress={() => void handleSave()}
            style={[styles.saveBtn, (saving || uploading) && { opacity: 0.6 }]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveText}>{t("m6.saveRecordBtn")}</Text>
            )}
          </Pressable>
        </ScrollView>

        <PhotoSourceModal
          visible={photoTarget !== null}
          title={
            photoTarget?.side === "back"
              ? t("photo.titleBack")
              : t("photo.titleFront")
          }
          onPickAsset={(asset) => void handleUploadPhoto(asset)}
          onError={(msg) => setError(msg)}
          onClose={() => setPhotoTarget(null)}
        />
      </SafeAreaView>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={styles.k}>{label}</Text>
      {children}
    </View>
  );
}

function Stepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperRow}>
        <Pressable
          onPress={() => onChange(Math.max(0, value - 1))}
          style={styles.stepperBtn}
        >
          <Text style={styles.stepperBtnText}>−</Text>
        </Pressable>
        <Text style={styles.stepperVal}>{value}</Text>
        <Pressable
          onPress={() => onChange(Math.min(20, value + 1))}
          style={styles.stepperBtn}
        >
          <Text style={styles.stepperBtnText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
  },
  eyebrow: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 10,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 18,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, backgroundColor: SARAI_V2_COLORS.canvas },
  subNote: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: SARAI_V2_COLORS.amber,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.md,
    borderWidth: 1,
    borderColor: "#FDE68A",
    padding: 10,
    marginBottom: 14,
  },
  k: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 10.5,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  mono: { fontFamily: "PlusJakartaSans_600SemiBold" },
  row: { flexDirection: "row", gap: 8 },
  demoRow: { flexDirection: "row", gap: 6, marginBottom: 12 },
  stepper: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 6,
    alignItems: "center",
  },
  stepperLabel: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 10,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 4,
  },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepperBtn: {
    width: 24,
    height: 24,
    borderRadius: SARAI_V2_RADIUS.sm,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnText: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  stepperVal: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  pill: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: SARAI_V2_COLORS.surface,
  },
  pillActive: {
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
  },
  pillText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  pillTextActive: { color: "#FFFFFF" },
  uploadBox: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.surface,
    padding: 8,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 46,
  },
  previewImg: { width: "100%", height: 54, borderRadius: SARAI_V2_RADIUS.sm, marginBottom: 4 },
  uploadLabel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 10.5,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  divider: { height: 1, backgroundColor: SARAI_V2_COLORS.borderSubtle, marginVertical: 14 },
  sectionTitle: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 2,
  },
  hintText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 10,
  },
  coCard: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: SARAI_V2_COLORS.subtle,
    padding: 12,
    marginBottom: 10,
  },
  coHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: "#E4E4E7",
    paddingBottom: 6,
    marginBottom: 10,
  },
  coTitle: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1.1,
    color: SARAI_COLORS.inkPrimary,
  },
  removeText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    color: SARAI_COLORS.crimsonAccent,
  },
  addGuestBtn: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.brandPrimary,
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 11,
    alignItems: "center",
    marginBottom: 14,
  },
  addGuestText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10,
    letterSpacing: 1,
    color: SARAI_COLORS.inkPrimary,
  },
  err: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_COLORS.crimsonAccent,
    marginBottom: 10,
  },
  saveBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  saveText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.2,
    color: "#FFFFFF",
  },
});
