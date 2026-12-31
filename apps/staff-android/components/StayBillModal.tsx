import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { MessageCircle, Minus, Plus, Printer, Trash2, UtensilsCrossed } from "lucide-react-native";
import {
  evaluateShortCollectionRule,
  kitchenMenuBoardPayloadSchema,
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  stayBillSchema,
  type StayBill,
  type StayBillExtraCharge,
  type StayBillPaymentStatus,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { supabase } from "../lib/supabase";
import {
  AppHeader,
  BottomSheet,
  Button,
  Card,
  Input,
  Pill,
  ScreenShell,
} from "./ui";

export interface StayBillModalProps {
  visible: boolean;
  hotelId: string | null;
  stayId: string | null;
  onClose: () => void;
  onSaved?: () => Promise<void> | void;
}

function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export function StayBillModal({
  visible,
  hotelId,
  stayId,
  onClose,
  onSaved,
}: StayBillModalProps) {
  const { fonts, lang } = useI18n();
  const [bill, setBill] = useState<StayBill | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [gstEnabled, setGstEnabled] = useState(false);
  const [gstinDraft, setGstinDraft] = useState("");
  const [gstSheetOpen, setGstSheetOpen] = useState(false);

  const [editSheetOpen, setEditSheetOpen] = useState(false);
  const [extras, setExtras] = useState<StayBillExtraCharge[]>([]);
  const [newExtraLabel, setNewExtraLabel] = useState("");
  const [newExtraAmount, setNewExtraAmount] = useState("");
  const [newExtraQty, setNewExtraQty] = useState(1);
  const [menuPickerOpen, setMenuPickerOpen] = useState(false);
  const [menuSearch, setMenuSearch] = useState("");
  const [menuOptions, setMenuOptions] = useState<
    Array<{ id: string; name: string; price: number }>
  >([]);
  const [discountAmount, setDiscountAmount] = useState("0");
  const [discountReason, setDiscountReason] = useState("");

  const [removingItemKey, setRemovingItemKey] = useState<string | null>(null);
  const [removeQty, setRemoveQty] = useState(1);
  const [removeReason, setRemoveReason] = useState("");
  const [removingBusy, setRemovingBusy] = useState(false);
  const [editSheetError, setEditSheetError] = useState<string | null>(null);

  const [paymentStatus, setPaymentStatus] = useState<StayBillPaymentStatus>("pending");
  const [paidAmount, setPaidAmount] = useState("0");

  const loadBill = useCallback(async () => {
    if (!hotelId || !stayId) return;
    setLoading(true);
    setError(null);
    setToast(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc("get_or_build_stay_bill", {
        p_hotel_id: hotelId,
        p_stay_id: stayId,
      });
      if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Could not load bill");
      const parsed = stayBillSchema.parse(data);
      setBill(parsed);
      setGstEnabled(parsed.gst_enabled);
      setGstinDraft(parsed.hotel_gstin ?? "");
      setExtras(parsed.extra_charges);
      setDiscountAmount(String(parsed.discount_amount || 0));
      setDiscountReason(parsed.discount_reason ?? "");
      setPaymentStatus(parsed.payment_status);
      setPaidAmount(
        String(parsed.paid_amount > 0 ? parsed.paid_amount : parsed.balance_due),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stay bill");
    } finally {
      setLoading(false);
    }
  }, [hotelId, stayId]);

  useEffect(() => {
    if (visible) {
      void loadBill();
    }
  }, [visible, loadBill]);

  useEffect(() => {
    if (!editSheetOpen || !hotelId || menuOptions.length > 0) return;
    let active = true;
    void supabase
      .rpc("get_kitchen_menu_board", { p_hotel_id: hotelId })
      .then(({ data }) => {
        if (!active || !data) return;
        const parsed = kitchenMenuBoardPayloadSchema.safeParse(data);
        if (!parsed.success) return;
        setMenuOptions(
          parsed.data.items.map((it) => ({
            id: it.id,
            name: it.name,
            price: it.price,
          })),
        );
      });
    return () => {
      active = false;
    };
  }, [editSheetOpen, hotelId, menuOptions.length]);

  const filteredMenuOptions = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    if (!q) return menuOptions.slice(0, 16);
    return menuOptions
      .filter((it) => it.name.toLowerCase().includes(q))
      .slice(0, 16);
  }, [menuOptions, menuSearch]);

  const totals = useMemo(() => {
    if (!bill) {
      return {
        extraTotal: 0,
        discountNum: 0,
        gstAmount: 0,
        grandTotal: 0,
        balanceDue: 0,
      };
    }
    const extraTotal = extras.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
    const discountNum = Math.max(0, Number.parseFloat(discountAmount) || 0);
    const taxableRoom = Math.max(0, bill.room_subtotal - discountNum);
    const taxableFood = bill.food_subtotal + extraTotal;
    const gstAmount = gstEnabled
      ? Math.round(
          (taxableRoom * (bill.room_gst_pct / 100) +
            taxableFood * (bill.food_gst_pct / 100)) *
            100,
        ) / 100
      : 0;
    const grandTotal = Math.max(
      0,
      bill.room_subtotal + bill.food_subtotal + extraTotal - discountNum + gstAmount,
    );
    const balanceDue = Math.max(0, grandTotal - bill.advance_paid);
    return { extraTotal, discountNum, gstAmount, grandTotal, balanceDue };
  }, [bill, discountAmount, extras, gstEnabled]);

  const shortEval = useMemo(() => {
    if (paymentStatus !== "paid_upi" && paymentStatus !== "paid_cash") return null;
    const paidNum = Math.max(0, Number.parseFloat(paidAmount) || 0);
    return evaluateShortCollectionRule(totals.balanceDue, paidNum);
  }, [paidAmount, paymentStatus, totals.balanceDue]);

  const persistBill = async (override?: {
    gstEnabled?: boolean;
    gstin?: string;
    paymentStatus?: StayBillPaymentStatus;
    paidAmount?: number;
    extras?: StayBillExtraCharge[];
    discountAmount?: number;
    discountReason?: string;
  }) => {
    if (!hotelId || !stayId || !bill) return;
    setSaving(true);
    setError(null);
    setToast(null);
    try {
      const nextGst = override?.gstEnabled ?? gstEnabled;
      const nextGstin = (override?.gstin ?? gstinDraft).trim() || null;
      const nextStatus = override?.paymentStatus ?? paymentStatus;
      const nextPaid = override?.paidAmount ?? Math.max(0, Number.parseFloat(paidAmount) || 0);
      const nextExtras = override?.extras ?? extras;
      const nextDiscount = override?.discountAmount ?? (Math.max(0, Number.parseFloat(discountAmount) || 0));
      const nextReason = (override?.discountReason ?? discountReason).trim() || null;

      const { data, error: rpcErr } = await supabase.rpc("save_stay_bill", {
        p_hotel_id: hotelId,
        p_stay_id: stayId,
        p_gst_enabled: nextGst,
        p_gstin: nextGst ? (nextGstin ?? undefined) : undefined,
        p_extra_charges: nextExtras,
        p_discount_amount: nextDiscount,
        p_discount_reason: nextReason ?? undefined,
        p_payment_status: nextStatus,
        p_paid_amount: nextStatus === "pending" ? 0 : nextPaid,
      });
      if (rpcErr || !data) throw new Error(rpcErr?.message ?? "Could not save bill");
      const parsed = stayBillSchema.parse(data);
      setBill(parsed);
      setGstEnabled(parsed.gst_enabled);
      setGstinDraft(parsed.hotel_gstin ?? "");
      setPaymentStatus(parsed.payment_status);
      setPaidAmount(String(parsed.paid_amount > 0 ? parsed.paid_amount : parsed.balance_due));
      setToast(lang === "hi" ? "बिल सेव हो गया।" : "Bill saved.");
      await onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save bill");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleGst = () => {
    if (gstEnabled) {
      setGstEnabled(false);
      void persistBill({ gstEnabled: false });
      return;
    }
    if (!bill?.hotel_gstin && !gstinDraft.trim()) {
      setGstSheetOpen(true);
      return;
    }
    setGstEnabled(true);
    void persistBill({ gstEnabled: true });
  };

  const buildPendingExtraCharge = ():
    | { ok: true; charge: StayBillExtraCharge }
    | { ok: false; error: string } => {
    const cleanLabel = newExtraLabel.trim();
    const unitPrice = Number.parseFloat(newExtraAmount);
    if (!cleanLabel) {
      return {
        ok: false,
        error:
          lang === "hi"
            ? "आइटम या चार्ज का नाम लिखें।"
            : "Please enter an item or charge name.",
      };
    }
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return {
        ok: false,
        error:
          lang === "hi"
            ? "सही कीमत (₹0 से ज़्यादा) डालें।"
            : "Please enter a valid price greater than ₹0.",
      };
    }
    const qty = Math.max(1, Math.min(50, newExtraQty));
    const lineTotal = Math.round(unitPrice * qty * 100) / 100;
    return {
      ok: true,
      charge: {
        id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        label: qty > 1 ? `${qty}× ${cleanLabel}` : cleanLabel,
        amount: lineTotal,
      },
    };
  };

  const handleAddExtra = () => {
    const res = buildPendingExtraCharge();
    if (!res.ok) {
      setEditSheetError(res.error);
      return;
    }
    setExtras((prev) => [...prev, res.charge]);
    setNewExtraLabel("");
    setNewExtraAmount("");
    setNewExtraQty(1);
    setMenuPickerOpen(false);
    setMenuSearch("");
    setEditSheetError(null);
  };

  const handleApplyEditSheet = () => {
    let nextExtras = extras;
    const hasDraftLabel = newExtraLabel.trim().length > 0;
    const hasDraftAmt = newExtraAmount.trim().length > 0;
    if (hasDraftLabel || hasDraftAmt) {
      const res = buildPendingExtraCharge();
      if (!res.ok) {
        setEditSheetError(res.error);
        return;
      }
      nextExtras = [...extras, res.charge];
      setExtras(nextExtras);
      setNewExtraLabel("");
      setNewExtraAmount("");
      setNewExtraQty(1);
      setMenuPickerOpen(false);
      setMenuSearch("");
    }
    setRemovingItemKey(null);
    setEditSheetError(null);
    setEditSheetOpen(false);
    void persistBill({ extras: nextExtras });
  };

  const defaultRemoveReason =
    lang === "hi" ? "गेस्ट ने वापस किया" : "Returned by guest";

  const handleOpenRemoveFoodItem = (
    itemKey: string,
    maxQty: number,
  ) => {
    if (removingItemKey === itemKey) {
      setRemovingItemKey(null);
      setEditSheetError(null);
      return;
    }
    setRemovingItemKey(itemKey);
    setRemoveQty(maxQty > 1 ? 1 : maxQty);
    setRemoveReason(defaultRemoveReason);
    setEditSheetError(null);
  };

  const handleConfirmRemoveFoodItem = async (
    item: StayBill["food_items"][number],
  ) => {
    if (!hotelId || !stayId || !bill || !item.order_id) return;
    const cleanReason = removeReason.trim();
    if (!cleanReason) {
      setEditSheetError(
        lang === "hi"
          ? "आइटम हटाने का कारण लिखें।"
          : "Please enter a reason to remove this item.",
      );
      return;
    }
    const qtyToRemove = Math.max(1, Math.min(item.quantity, removeQty));
    setRemovingBusy(true);
    setEditSheetError(null);
    setError(null);
    try {
      const { error: adjErr } = await supabase.rpc("adjust_order_items", {
        p_hotel_id: hotelId,
        p_order_id: item.order_id,
        p_remove_item_ref: item.name,
        p_remove_quantity: qtyToRemove,
        p_reason: cleanReason,
        p_mark_menu_item_oos: false,
      });
      if (adjErr) throw new Error(adjErr.message);

      if (bill.bill_id) {
        const nextPaid =
          paymentStatus === "pending"
            ? 0
            : Math.max(0, Number.parseFloat(paidAmount) || 0);
        const { data: savedData, error: saveErr } = await supabase.rpc(
          "save_stay_bill",
          {
            p_hotel_id: hotelId,
            p_stay_id: stayId,
            p_gst_enabled: gstEnabled,
            p_gstin: gstEnabled ? (gstinDraft.trim() || undefined) : undefined,
            p_extra_charges: extras,
            p_discount_amount: Math.max(0, Number.parseFloat(discountAmount) || 0),
            p_discount_reason: discountReason.trim() || undefined,
            p_payment_status: paymentStatus,
            p_paid_amount: nextPaid,
          },
        );
        if (saveErr || !savedData) {
          throw new Error(saveErr?.message ?? "Could not refresh saved bill");
        }
        const parsed = stayBillSchema.parse(savedData);
        setBill(parsed);
        if (paymentStatus === "pending") {
          setPaidAmount(String(parsed.balance_due));
        }
      } else {
        const { data: freshData, error: freshErr } = await supabase.rpc(
          "get_or_build_stay_bill",
          {
            p_hotel_id: hotelId,
            p_stay_id: stayId,
          },
        );
        if (freshErr || !freshData) {
          throw new Error(freshErr?.message ?? "Could not refresh bill");
        }
        const parsed = stayBillSchema.parse(freshData);
        setBill(parsed);
        if (paymentStatus === "pending") {
          setPaidAmount(String(parsed.balance_due));
        }
      }

      setRemovingItemKey(null);
      setRemoveReason(defaultRemoveReason);
      setToast(
        lang === "hi"
          ? `${qtyToRemove}× ${item.name} बिल से हटाया गया।`
          : `Removed ${qtyToRemove}× ${item.name} from bill.`,
      );
      await onSaved?.();
    } catch (err) {
      setEditSheetError(
        err instanceof Error ? err.message : "Could not remove item from bill",
      );
    } finally {
      setRemovingBusy(false);
    }
  };

  const buildShareText = () => {
    if (!bill) return "";
    const lines = [
      `*${bill.hotel_name}*${bill.hotel_city ? ` (${bill.hotel_city})` : ""}`,
      bill.bill_number ? `Bill #${bill.bill_number}` : "Stay Bill",
      gstEnabled && gstinDraft ? `GSTIN: ${gstinDraft}` : "",
      `Guest: ${bill.guest_name} · Room ${bill.room_label} (${bill.nights}N)`,
      "",
      `Room Charges: ${inr(bill.room_subtotal)}`,
      ...bill.food_items.map((f) => `${f.quantity}× ${f.name}: ${inr(f.line_total)}`),
      ...extras.map((e) => `${e.label}: ${inr(e.amount)}`),
      totals.discountNum > 0 ? `Discount: -${inr(totals.discountNum)}` : "",
      gstEnabled ? `GST: ${inr(totals.gstAmount)}` : "",
      `Total: ${inr(totals.grandTotal)}`,
      `Advance Paid: -${inr(bill.advance_paid)}`,
      `*Balance Due: ${inr(totals.balanceDue)}*`,
      paymentStatus !== "pending" ? `Paid: ${inr(Number(paidAmount) || 0)} (${paymentStatus.replace("paid_", "").toUpperCase()})` : "",
    ].filter(Boolean);
    return lines.join("\n");
  };

  const handleShareWhatsApp = async () => {
    if (!bill) return;
    const digits = bill.guest_phone_e164.replace(/\D/g, "");
    const url = `https://wa.me/${digits}?text=${encodeURIComponent(buildShareText())}`;
    await Linking.openURL(url);
  };

  const handlePrintPdf = async () => {
    if (!bill) return;
    const html = `
      <html><body style="font-family:sans-serif;padding:24px;color:#0F172A">
        <h2 style="margin:0">${bill.hotel_name}</h2>
        <p style="margin:4px 0;color:#475569">${bill.hotel_city ?? ""} ${bill.hotel_phone ? "· " + bill.hotel_phone : ""}</p>
        ${gstEnabled && gstinDraft ? `<p style="margin:2px 0;font-size:12px"><b>GSTIN:</b> ${gstinDraft}</p>` : ""}
        <hr style="border:none;border-top:1px solid #E2E8F0;margin:14px 0"/>
        <p style="margin:2px 0"><b>Bill:</b> ${bill.bill_number ?? "DRAFT"} &nbsp;|&nbsp; <b>Room:</b> ${bill.room_label} (${bill.nights} Nights)</p>
        <p style="margin:2px 0"><b>Guest:</b> ${bill.guest_name} (${bill.guest_phone_e164})</p>
        <table style="width:100%;border-collapse:collapse;margin-top:14px">
          <tr><td style="padding:6px 0">Room Charges (${bill.nights}N × ${inr(bill.nightly_tariff)})</td><td style="text-align:right"><b>${inr(bill.room_subtotal)}</b></td></tr>
          ${bill.food_items.map((f) => `<tr><td style="padding:4px 0">${f.quantity} × ${f.name}</td><td style="text-align:right">${inr(f.line_total)}</td></tr>`).join("")}
          ${extras.map((e) => `<tr><td style="padding:4px 0">${e.label}</td><td style="text-align:right">${inr(e.amount)}</td></tr>`).join("")}
          ${totals.discountNum > 0 ? `<tr><td style="padding:4px 0">Discount</td><td style="text-align:right;color:#16A34A">− ${inr(totals.discountNum)}</td></tr>` : ""}
          ${gstEnabled ? `<tr><td style="padding:4px 0">GST</td><td style="text-align:right">${inr(totals.gstAmount)}</td></tr>` : ""}
          <tr style="border-top:1px solid #E2E8F0"><td style="padding:8px 0"><b>Total</b></td><td style="text-align:right"><b>${inr(totals.grandTotal)}</b></td></tr>
          <tr><td style="padding:4px 0">Advance Paid</td><td style="text-align:right;color:#16A34A">− ${inr(bill.advance_paid)}</td></tr>
          <tr style="background:#E0F2FE"><td style="padding:10px"><b>Balance Due</b></td><td style="padding:10px;text-align:right"><b>${inr(totals.balanceDue)}</b></td></tr>
        </table>
      </body></html>
    `;
    try {
      if (Platform.OS === "web") {
        await Print.printAsync({ html });
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: "application/pdf" });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not print bill");
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScreenShell
        keyboardAvoiding
        header={
          <AppHeader
            title={lang === "hi" ? "पूरा बिल" : "Stay Bill"}
            subtitle={bill?.bill_number ? `Invoice #${bill.bill_number}` : (lang === "hi" ? "ड्राफ़्ट बिल" : "Draft invoice")}
            onBack={onClose}
            right={
              <Pill
                label={gstEnabled ? "GST ON" : (lang === "hi" ? "बिना GST" : "No GST")}
                tone={gstEnabled ? "green" : "neutral"}
              />
            }
          />
        }
        footer={
          bill ? (
            <View style={styles.footerRow}>
              <Button
                label={lang === "hi" ? "WA पर भेजें" : "Share on WA"}
                variant="green"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={<MessageCircle size={16} color={SARAI_V2_COLORS.white} />}
                onPress={() => void handleShareWhatsApp()}
              />
              <Button
                label={lang === "hi" ? "प्रिंट / PDF" : "Print / PDF"}
                variant="primary"
                size="md"
                style={{ flex: 1 }}
                fullWidth={false}
                leftIcon={<Printer size={16} color={SARAI_V2_COLORS.white} />}
                onPress={() => void handlePrintPdf()}
              />
            </View>
          ) : undefined
        }
      >
        {loading ? (
          <View style={styles.loader}>
            <ActivityIndicator color={SARAI_V2_COLORS.brandPrimary} />
          </View>
        ) : null}

        {error ? (
          <Text style={[styles.errBanner, { fontFamily: fonts.semibold }]}>{error}</Text>
        ) : null}
        {toast ? (
          <Text style={[styles.okBanner, { fontFamily: fonts.semibold }]}>{toast}</Text>
        ) : null}

        {bill ? (
          <>
            <Card>
              <View style={styles.invHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.hotelName, { fontFamily: fonts.extrabold }]}>
                    {bill.hotel_name}
                  </Text>
                  <Text style={[styles.muted, { fontFamily: fonts.regular }]}>
                    {bill.hotel_city ?? ""}{bill.hotel_phone ? ` · ${bill.hotel_phone}` : ""}
                  </Text>
                  {gstEnabled && gstinDraft ? (
                    <Text style={[styles.muted, { fontFamily: fonts.bold }]}>
                      GSTIN: {gstinDraft}
                    </Text>
                  ) : null}
                </View>
                <Pill label={`RM ${bill.room_label} · ${bill.nights}N`} tone="blue" />
              </View>

              <View style={styles.divider} />

              <View>
                <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
                  {lang === "hi" ? "गेस्ट" : "BILLED TO"}
                </Text>
                <Text style={[styles.guestName, { fontFamily: fonts.extrabold }]}>
                  {bill.guest_name}
                </Text>
                <Text style={[styles.muted, { fontFamily: fonts.regular }]}>
                  {bill.guest_phone_e164} · {bill.guest_count} {lang === "hi" ? "गेस्ट" : "Guests"}
                </Text>
              </View>

              <View style={styles.divider} />

              <Text style={[styles.eyebrow, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.brandPrimary }]}>
                {lang === "hi" ? "कमरे का किराया" : "ROOM CHARGES"}
              </Text>
              <View style={styles.lineRow}>
                <Text style={[styles.lineText, { fontFamily: fonts.semibold }]}>
                  Room {bill.room_label} · {bill.nights}N × {inr(bill.nightly_tariff)}
                </Text>
                <Text style={[styles.lineAmt, { fontFamily: fonts.extrabold }]}>
                  {inr(bill.room_subtotal)}
                </Text>
              </View>

              {bill.food_items.length > 0 ? (
                <>
                  <View style={styles.divider} />
                  <Text style={[styles.eyebrow, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.brandPrimary }]}>
                    {lang === "hi" ? "किचन और रूम सर्विस" : "KITCHEN & ROOM SERVICE"}
                  </Text>
                  {bill.food_items.map((f, idx) => (
                    <View key={`${f.order_id ?? idx}-${idx}`} style={styles.lineRow}>
                      <Text style={[styles.lineText, { fontFamily: fonts.regular }]}>
                        {f.quantity} × {f.name}
                      </Text>
                      <Text style={[styles.lineAmt, { fontFamily: fonts.bold }]}>
                        {inr(f.line_total)}
                      </Text>
                    </View>
                  ))}
                  <View style={styles.lineRow}>
                    <Text style={[styles.mutedBold, { fontFamily: fonts.bold }]}>
                      {lang === "hi" ? "खाने का कुल" : "Food Subtotal"}
                    </Text>
                    <Text style={[styles.mutedBold, { fontFamily: fonts.bold }]}>
                      {inr(bill.food_subtotal)}
                    </Text>
                  </View>
                </>
              ) : null}

              {extras.length > 0 ? (
                <>
                  <View style={styles.divider} />
                  <Text style={[styles.eyebrow, { fontFamily: fonts.extrabold, color: SARAI_V2_COLORS.brandPrimary }]}>
                    {lang === "hi" ? "जोड़े गए आइटम और चार्ज" : "ADDED ITEMS & CHARGES"}
                  </Text>
                  {extras.map((e, idx) => (
                    <View key={e.id ?? idx} style={styles.lineRow}>
                      <Text style={[styles.lineText, { fontFamily: fonts.regular }]}>{e.label}</Text>
                      <Text style={[styles.lineAmt, { fontFamily: fonts.bold }]}>{inr(e.amount)}</Text>
                    </View>
                  ))}
                </>
              ) : null}

              {totals.discountNum > 0 ? (
                <View style={styles.lineRow}>
                  <Text style={[styles.lineText, { fontFamily: fonts.semibold, color: SARAI_V2_COLORS.green }]}>
                    {lang === "hi" ? "छूट" : "Discount"}{discountReason ? ` (${discountReason})` : ""}
                  </Text>
                  <Text style={[styles.lineAmt, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.green }]}>
                    − {inr(totals.discountNum)}
                  </Text>
                </View>
              ) : null}

              {gstEnabled ? (
                <View style={styles.lineRow}>
                  <Text style={[styles.lineText, { fontFamily: fonts.semibold }]}>GST</Text>
                  <Text style={[styles.lineAmt, { fontFamily: fonts.bold }]}>{inr(totals.gstAmount)}</Text>
                </View>
              ) : null}

              <View style={styles.divider} />

              <View style={styles.lineRow}>
                <Text style={[styles.lineText, { fontFamily: fonts.semibold, color: SARAI_V2_COLORS.inkSecondary }]}>
                  {lang === "hi" ? "कुल बिल" : "Total Stay & Food"}
                </Text>
                <Text style={[styles.lineAmt, { fontFamily: fonts.bold }]}>{inr(totals.grandTotal)}</Text>
              </View>
              <View style={styles.lineRow}>
                <Text style={[styles.lineText, { fontFamily: fonts.semibold, color: SARAI_V2_COLORS.green }]}>
                  {lang === "hi" ? "एडवांस जमा" : "Advance Paid"}
                </Text>
                <Text style={[styles.lineAmt, { fontFamily: fonts.bold, color: SARAI_V2_COLORS.green }]}>
                  − {inr(bill.advance_paid)}
                </Text>
              </View>

              <View style={styles.dueBox}>
                <Text style={[styles.dueLabel, { fontFamily: fonts.extrabold }]}>
                  {lang === "hi" ? "बाकी राशि" : "Balance Due"}
                </Text>
                <Text style={[styles.dueValue, { fontFamily: fonts.extrabold }]}>
                  {inr(totals.balanceDue)}
                </Text>
              </View>

              <View style={styles.actionPair}>
                <Button
                  label={gstEnabled ? (lang === "hi" ? "GST हटाएं" : "Remove GST") : (lang === "hi" ? "GST जोड़ें" : "Add GST")}
                  variant="soft"
                  size="sm"
                  style={{ flex: 1 }}
                  fullWidth={false}
                  onPress={handleToggleGst}
                />
                <Button
                  label={lang === "hi" ? "बिल एडिट करें" : "Edit Bill"}
                  variant="primary"
                  size="sm"
                  style={{ flex: 1 }}
                  fullWidth={false}
                  onPress={() => {
                    setRemovingItemKey(null);
                    setEditSheetError(null);
                    setEditSheetOpen(true);
                  }}
                />
              </View>
            </Card>

            <Card>
              <Text style={[styles.cardTitle, { fontFamily: fonts.extrabold }]}>
                {lang === "hi" ? "पेमेंट स्थिति" : "Mark Balance Paid"}
              </Text>
              <View style={styles.pillRow}>
                {(
                  [
                    { value: "paid_upi", label: lang === "hi" ? "UPI मिला" : "UPI Paid", tone: "green" },
                    { value: "paid_cash", label: lang === "hi" ? "कैश मिला" : "Cash Paid", tone: "green" },
                    { value: "pending", label: lang === "hi" ? "बाकी है" : "Pending", tone: "neutral" },
                  ] as const
                ).map((opt) => {
                  const active = paymentStatus === opt.value;
                  return (
                    <Pill
                      key={opt.value}
                      label={active ? `${opt.label} ✓` : opt.label}
                      tone={active ? opt.tone : "neutral"}
                      size="md"
                      onPress={() => setPaymentStatus(opt.value)}
                    />
                  );
                })}
              </View>

              {paymentStatus !== "pending" ? (
                <>
                  <Input
                    label={lang === "hi" ? "मिली हुई राशि (₹)" : "Paid amount (₹)"}
                    value={paidAmount}
                    onChangeText={(txt) => setPaidAmount(txt.replace(/[^\d.]/g, ""))}
                    keyboardType="decimal-pad"
                    style={{ fontFamily: fonts.extrabold, fontSize: 18, color: SARAI_V2_COLORS.brandPrimary }}
                  />
                  {shortEval && shortEval.gap > 0 ? (
                    <Text style={[styles.shortNote, { fontFamily: fonts.medium }]}>
                      {lang === "hi"
                        ? `बाकी राशि से ${inr(shortEval.gap)} (${shortEval.pct}%) कम।`
                        : `${inr(shortEval.gap)} (${shortEval.pct}%) less than Balance Due.`}
                    </Text>
                  ) : null}
                </>
              ) : null}

              <Button
                label={lang === "hi" ? "बिल सेव करें" : "Save Bill"}
                variant="primary"
                size="md"
                loading={saving}
                onPress={() => void persistBill()}
              />
            </Card>
          </>
        ) : null}

        {/* GSTIN Prompt Sheet */}
        <BottomSheet
          visible={gstSheetOpen}
          onClose={() => setGstSheetOpen(false)}
          title={lang === "hi" ? "होटल GSTIN डालें" : "Add Hotel GSTIN"}
          subtitle={lang === "hi" ? "यह एक बार सेव होकर आगे हर GST बिल पर दिखेगा" : "Saved once for all future GST bills"}
          footer={
            <Button
              label={lang === "hi" ? "GST चालू करें" : "Save & Enable GST"}
              variant="primary"
              size="lg"
              onPress={() => {
                setGstSheetOpen(false);
                setGstEnabled(true);
                void persistBill({ gstEnabled: true, gstin: gstinDraft });
              }}
            />
          }
        >
          <Input
            label="GSTIN"
            value={gstinDraft}
            onChangeText={(t) => setGstinDraft(t.toUpperCase())}
            placeholder="05ABCDE1234F1Z5"
            autoCapitalize="characters"
            maxLength={15}
            autoFocus
          />
        </BottomSheet>

        {/* Edit Bill Sheet (Remove Order Items + Extra Charges + Discount) */}
        <BottomSheet
          visible={editSheetOpen}
          onClose={() => {
            setRemovingItemKey(null);
            setMenuPickerOpen(false);
            setEditSheetError(null);
            setEditSheetOpen(false);
          }}
          title={lang === "hi" ? "बिल एडिट करें" : "Edit Bill"}
          subtitle={
            lang === "hi"
              ? "आइटम हटाएं, कुछ भी जोड़ें या छूट दें"
              : "Remove items, add anything or apply discount"
          }
          footer={
            <Button
              label={lang === "hi" ? "बदलाव सेव करें" : "Apply Changes"}
              variant="primary"
              size="lg"
              disabled={removingBusy}
              onPress={handleApplyEditSheet}
            />
          }
        >
          {editSheetError ? (
            <Text style={[styles.errBanner, { fontFamily: fonts.semibold }]}>
              {editSheetError}
            </Text>
          ) : null}

          {bill && bill.food_items.length > 0 ? (
            <View style={styles.sectionBlock}>
              <View>
                <Text style={[styles.cardTitle, { fontFamily: fonts.bold }]}>
                  {lang === "hi" ? "ऑर्डर के आइटम" : "Order Items on Bill"}
                </Text>
                <Text style={[styles.muted, { fontFamily: fonts.regular }]}>
                  {lang === "hi"
                    ? "गलती से जुड़े या वापस हुए आइटम हटाएं — यह लॉग में दर्ज होगा"
                    : "Remove mistaken or returned items — recorded in activity log"}
                </Text>
              </View>

              {bill.food_items.map((f, idx) => {
                const itemKey = `${f.order_id ?? "row"}:${idx}`;
                const isRemoving = removingItemKey === itemKey;
                const quickReasons =
                  lang === "hi"
                    ? [
                        "गेस्ट ने वापस किया",
                        "गलती से ऑर्डर हुआ",
                        "डिलीवर नहीं हुआ",
                        "गलत आइटम",
                      ]
                    : [
                        "Returned by guest",
                        "Ordered by mistake",
                        "Not delivered",
                        "Wrong item",
                      ];

                return (
                  <View key={itemKey} style={styles.billItemEditCard}>
                    <View style={styles.billItemEditRow}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[styles.lineText, { fontFamily: fonts.semibold }]}
                          numberOfLines={2}
                        >
                          {f.quantity} × {f.name}
                        </Text>
                        <Text style={[styles.muted, { fontFamily: fonts.medium }]}>
                          {inr(f.line_total)}
                        </Text>
                      </View>
                      {f.order_id ? (
                        <Pressable
                          onPress={() => handleOpenRemoveFoodItem(itemKey, f.quantity)}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${f.name}`}
                          style={[
                            styles.removeIconBtn,
                            isRemoving && styles.removeIconBtnActive,
                          ]}
                        >
                          <Trash2 size={16} color={SARAI_V2_COLORS.red} />
                        </Pressable>
                      ) : null}
                    </View>

                    {isRemoving ? (
                      <View style={styles.removePanel}>
                        {f.quantity > 1 ? (
                          <View style={styles.qtyRow}>
                            <Text style={[styles.qtyLabel, { fontFamily: fonts.semibold }]}>
                              {lang === "hi" ? "कितने हटाएं?" : "Qty to remove:"}
                            </Text>
                            <View style={styles.qtyStepper}>
                              <Pressable
                                onPress={() =>
                                  setRemoveQty((q) => Math.max(1, q - 1))
                                }
                                style={styles.qtyStepBtn}
                                hitSlop={6}
                              >
                                <Minus size={14} color={SARAI_V2_COLORS.inkPrimary} />
                              </Pressable>
                              <Text
                                style={[
                                  styles.qtyVal,
                                  { fontFamily: fonts.extrabold },
                                ]}
                              >
                                {removeQty}
                              </Text>
                              <Pressable
                                onPress={() =>
                                  setRemoveQty((q) =>
                                    Math.min(f.quantity, q + 1),
                                  )
                                }
                                style={styles.qtyStepBtn}
                                hitSlop={6}
                              >
                                <Plus size={14} color={SARAI_V2_COLORS.brandPrimary} />
                              </Pressable>
                            </View>
                            <Pill
                              label={
                                lang === "hi"
                                  ? `सभी (${f.quantity})`
                                  : `All (${f.quantity})`
                              }
                              tone={removeQty === f.quantity ? "red" : "neutral"}
                              size="sm"
                              onPress={() => setRemoveQty(f.quantity)}
                            />
                          </View>
                        ) : null}

                        <View style={styles.pillRow}>
                          {quickReasons.map((r) => (
                            <Pill
                              key={r}
                              label={r}
                              tone={removeReason === r ? "brand" : "neutral"}
                              size="sm"
                              onPress={() => {
                                setRemoveReason(r);
                                setEditSheetError(null);
                              }}
                            />
                          ))}
                        </View>

                        <Input
                          label={lang === "hi" ? "कारण *" : "Reason *"}
                          value={removeReason}
                          onChangeText={(txt) => {
                            setRemoveReason(txt);
                            setEditSheetError(null);
                          }}
                          placeholder={
                            lang === "hi"
                              ? "आइटम हटाने का कारण लिखें"
                              : "Reason for removing item"
                          }
                        />

                        <View style={styles.actionPair}>
                          <Button
                            label={lang === "hi" ? "रद्द करें" : "Cancel"}
                            variant="outline"
                            size="sm"
                            fullWidth={false}
                            style={{ flex: 1 }}
                            disabled={removingBusy}
                            onPress={() => {
                              setRemovingItemKey(null);
                              setEditSheetError(null);
                            }}
                          />
                          <Button
                            label={
                              lang === "hi"
                                ? "बिल से हटाएं"
                                : "Remove from Bill"
                            }
                            variant="danger"
                            size="sm"
                            fullWidth={false}
                            style={{ flex: 1.4 }}
                            loading={removingBusy}
                            onPress={() => void handleConfirmRemoveFoodItem(f)}
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}

              <View style={styles.divider} />
            </View>
          ) : null}

          <View style={styles.sectionBlock}>
            <View style={styles.addHeaderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { fontFamily: fonts.bold }]}>
                  {lang === "hi" ? "बिल में कुछ भी जोड़ें" : "Add Anything to Bill"}
                </Text>
                <Text style={[styles.muted, { fontFamily: fonts.regular }]}>
                  {lang === "hi"
                    ? "रूम हीटर, एक्स्ट्रा बेड, बोनफ़ायर, मेन्यू आइटम या कोई भी चार्ज"
                    : "Custom charge, room heater, extra bed, menu item, bonfire, etc."}
                </Text>
              </View>
              {menuOptions.length > 0 ? (
                <Pill
                  label={
                    menuPickerOpen
                      ? lang === "hi"
                        ? "मेन्यू बंद"
                        : "Hide Menu"
                      : lang === "hi"
                        ? "मेन्यू से चुनें"
                        : "Pick from Menu"
                  }
                  tone={menuPickerOpen ? "brand" : "blue"}
                  size="sm"
                  leftIcon={
                    <UtensilsCrossed
                      size={12}
                      color={SARAI_V2_COLORS.brandPrimary}
                    />
                  }
                  onPress={() => setMenuPickerOpen((p) => !p)}
                />
              ) : null}
            </View>

            {menuPickerOpen ? (
              <View style={styles.menuPickerBox}>
                <Input
                  value={menuSearch}
                  onChangeText={setMenuSearch}
                  placeholder={
                    lang === "hi" ? "मेन्यू में खोजें..." : "Search menu items..."
                  }
                />
                <View style={styles.pillRow}>
                  {filteredMenuOptions.length === 0 ? (
                    <Text style={[styles.muted, { fontFamily: fonts.medium }]}>
                      {lang === "hi"
                        ? "कोई आइटम नहीं मिला"
                        : "No matching menu items"}
                    </Text>
                  ) : (
                    filteredMenuOptions.map((item) => (
                      <Pill
                        key={item.id}
                        label={`${item.name} · ${inr(item.price)}`}
                        tone="neutral"
                        size="sm"
                        onPress={() => {
                          setNewExtraLabel(item.name);
                          setNewExtraAmount(String(item.price));
                          setNewExtraQty(1);
                          setMenuPickerOpen(false);
                          setMenuSearch("");
                          setEditSheetError(null);
                        }}
                      />
                    ))
                  )}
                </View>
              </View>
            ) : null}

            <View style={styles.pillRow}>
              {(lang === "hi"
                ? [
                    "रूम हीटर",
                    "एक्स्ट्रा बेड",
                    "बोनफ़ायर",
                    "पानी की बोतल",
                    "लॉन्ड्री",
                    "लेट चेकआउट",
                    "नुकसान / दाग",
                  ]
                : [
                    "Room Heater",
                    "Extra Bed",
                    "Bonfire",
                    "Water Bottle",
                    "Laundry",
                    "Late Checkout",
                    "Damage / Stain",
                  ]
              ).map((preset) => (
                <Pill
                  key={preset}
                  label={preset}
                  tone={newExtraLabel.trim() === preset ? "brand" : "neutral"}
                  size="sm"
                  onPress={() => {
                    setNewExtraLabel(preset);
                    setEditSheetError(null);
                  }}
                />
              ))}
            </View>

            <Input
              label={lang === "hi" ? "आइटम / चार्ज का नाम *" : "Item / Charge Name *"}
              value={newExtraLabel}
              onChangeText={(txt) => {
                setNewExtraLabel(txt);
                setEditSheetError(null);
              }}
              placeholder={
                lang === "hi"
                  ? "जैसे: रूम हीटर या चाय"
                  : "e.g. Room Heater or Masala Tea"
              }
            />

            <Input
              label={lang === "hi" ? "कीमत / पीस (₹) *" : "Price / Unit (₹) *"}
              value={newExtraAmount}
              onChangeText={(t) => {
                setNewExtraAmount(t.replace(/[^\d.]/g, ""));
                setEditSheetError(null);
              }}
              placeholder="200"
              keyboardType="decimal-pad"
            />

            <View style={styles.qtyRow}>
              <Text style={[styles.qtyLabel, { fontFamily: fonts.semibold }]}>
                {lang === "hi" ? "मात्रा (Qty)" : "Quantity"}
              </Text>
              <View style={styles.qtyStepper}>
                <Pressable
                  onPress={() => setNewExtraQty((q) => Math.max(1, q - 1))}
                  style={styles.qtyStepBtn}
                  hitSlop={6}
                >
                  <Minus size={14} color={SARAI_V2_COLORS.inkPrimary} />
                </Pressable>
                <Text style={[styles.qtyVal, { fontFamily: fonts.extrabold }]}>
                  {newExtraQty}
                </Text>
                <Pressable
                  onPress={() => setNewExtraQty((q) => Math.min(50, q + 1))}
                  style={styles.qtyStepBtn}
                  hitSlop={6}
                >
                  <Plus size={14} color={SARAI_V2_COLORS.brandPrimary} />
                </Pressable>
              </View>
              {newExtraQty > 1 && (Number.parseFloat(newExtraAmount) || 0) > 0 ? (
                <Text style={[styles.qtyPreview, { fontFamily: fonts.bold }]}>
                  Total: {inr(newExtraQty * (Number.parseFloat(newExtraAmount) || 0))}
                </Text>
              ) : null}
            </View>

            <Button
              label={lang === "hi" ? "बिल में जोड़ें" : "Add to Bill"}
              variant="soft"
              size="md"
              leftIcon={<Plus size={16} color={SARAI_V2_COLORS.brandPrimary} strokeWidth={2.5} />}
              onPress={handleAddExtra}
            />

            {extras.length > 0 ? (
              <View style={{ gap: 6, marginTop: 4 }}>
                <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
                  {lang === "hi" ? "जोड़े गए आइटम" : "ADDED TO BILL"}
                </Text>
                {extras.map((e, idx) => (
                  <View key={e.id ?? idx} style={styles.extraItem}>
                    <Text style={[styles.lineText, { fontFamily: fonts.semibold }]}>
                      {e.label} · {inr(e.amount)}
                    </Text>
                    <Pressable
                      onPress={() => setExtras((prev) => prev.filter((_, i) => i !== idx))}
                      hitSlop={8}
                    >
                      <Trash2 size={16} color={SARAI_V2_COLORS.red} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}

            <View style={styles.divider} />
          </View>
          <Input
            label={lang === "hi" ? "छूट / डिस्काउंट (₹)" : "Discount (₹)"}
            value={discountAmount}
            onChangeText={(t) => setDiscountAmount(t.replace(/[^\d.]/g, ""))}
            keyboardType="decimal-pad"
          />
          <Input
            label={lang === "hi" ? "छूट का कारण" : "Discount Reason"}
            value={discountReason}
            onChangeText={setDiscountReason}
            placeholder={lang === "hi" ? "वैकल्पिक" : "Optional"}
          />
        </BottomSheet>
      </ScreenShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loader: { paddingVertical: 40, alignItems: "center" },
  errBanner: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    color: SARAI_V2_COLORS.red,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    fontSize: 12,
  },
  okBanner: {
    backgroundColor: SARAI_V2_COLORS.greenSoft,
    color: SARAI_V2_COLORS.green,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    fontSize: 12,
  },
  invHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  hotelName: { fontSize: 16, color: SARAI_V2_COLORS.inkPrimary },
  guestName: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary, marginTop: 2 },
  muted: { fontSize: 11, color: SARAI_V2_COLORS.inkSecondary },
  mutedBold: { fontSize: 12, color: SARAI_V2_COLORS.inkSecondary },
  eyebrow: { fontSize: 10, letterSpacing: 0.5, color: SARAI_V2_COLORS.inkMuted },
  divider: { height: 1, backgroundColor: SARAI_V2_COLORS.borderSubtle, marginVertical: 2 },
  lineRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  lineText: { flex: 1, fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  lineAmt: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary, fontVariant: ["tabular-nums"] },
  dueBox: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    borderRadius: SARAI_V2_RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  dueLabel: { fontSize: 14, color: SARAI_V2_COLORS.brandPrimary },
  dueValue: { fontSize: 21, color: SARAI_V2_COLORS.brandPrimary, fontVariant: ["tabular-nums"] },
  actionPair: { flexDirection: "row", gap: 10 },
  cardTitle: { fontSize: 14, color: SARAI_V2_COLORS.inkPrimary },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  shortNote: {
    fontSize: 11,
    color: SARAI_V2_COLORS.amber,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    borderRadius: SARAI_V2_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  footerRow: { flexDirection: "row", gap: 10 },
  extraAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  addExtraBtn: {
    width: 44,
    height: 44,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  extraItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderRadius: SARAI_V2_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  sectionBlock: {
    gap: 8,
  },
  billItemEditCard: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 8,
  },
  billItemEditRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  removeIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  removeIconBtnActive: {
    backgroundColor: SARAI_V2_COLORS.redSoft,
    borderColor: SARAI_V2_COLORS.red,
  },
  removePanel: {
    borderTopWidth: 1,
    borderTopColor: SARAI_V2_COLORS.borderSubtle,
    paddingTop: 10,
    gap: 8,
  },
  qtyRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  qtyLabel: {
    fontSize: 12,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  qtyStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: 10,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  qtyStepBtn: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyVal: {
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
    minWidth: 18,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  addHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  menuPickerBox: {
    backgroundColor: SARAI_V2_COLORS.subtle,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.md,
    padding: 10,
    gap: 8,
  },
  qtyPreview: {
    fontSize: 12.5,
    color: SARAI_V2_COLORS.brandPrimary,
    marginLeft: "auto",
  },
});
