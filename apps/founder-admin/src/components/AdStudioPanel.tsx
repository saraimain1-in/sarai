"use client";

import { useState, type FormEvent } from "react";
import type {
  AdPlacement,
  AdProviderMode,
  FounderAdStudioMetrics,
  FounderCampaignRow,
} from "@sarai/shared";
import {
  buildVendorWhatsAppUrl,
  formatCtr,
  formatPlacementLabel,
} from "@/lib/founder-helpers";

interface CampaignFormState {
  campaign_id: string | null;
  corridor_zone: string;
  placement: AdPlacement;
  provider_mode: AdProviderMode;
  headline: string;
  body: string;
  cta_label: string;
  cta_url: string;
  vendor_whatsapp: string;
  vendor_message: string;
  starts_at: string | null;
  ends_at_date: string;
  is_active: boolean;
}

const EMPTY_FORM: CampaignFormState = {
  campaign_id: null,
  corridor_zone: "dhanaulti",
  placement: "below_rooms",
  provider_mode: "direct",
  headline: "",
  body: "",
  cta_label: "WhatsApp Partner",
  cta_url: "",
  vendor_whatsapp: "",
  vendor_message: "Hi, I saw your offer on Sarai Desk. Please share rates.",
  starts_at: null,
  ends_at_date: "",
  is_active: true,
};

export function AdStudioPanel({
  data,
  onMutated,
}: {
  data: FounderAdStudioMetrics;
  onMutated: () => Promise<void>;
}) {
  const [form, setForm] = useState<CampaignFormState>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const applyWhatsAppBuilder = () => {
    setError(null);
    try {
      const url = buildVendorWhatsAppUrl(form.vendor_whatsapp, form.vendor_message);
      setForm((prev) => ({ ...prev, cta_url: url }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter a valid Indian mobile number.");
    }
  };

  const openEdit = (row: FounderCampaignRow) => {
    setError(null);
    setForm({
      campaign_id: row.id,
      corridor_zone: row.corridor_zone,
      placement: row.placement,
      provider_mode: row.provider_mode,
      headline: row.headline,
      body: row.body,
      cta_label: row.cta_label,
      cta_url: row.cta_url,
      vendor_whatsapp: row.vendor_whatsapp ?? "",
      vendor_message: "Hi, I saw your offer on Sarai Desk. Please share rates.",
      starts_at: row.starts_at,
      ends_at_date: row.ends_at ? row.ends_at.slice(0, 10) : "",
      is_active: row.is_active,
    });
    setFormOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const endpoint = form.campaign_id
        ? `/api/founder/campaigns/${form.campaign_id}`
        : "/api/founder/campaigns";
      const method = form.campaign_id ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          corridor_zone: form.corridor_zone,
          placement: form.placement,
          provider_mode: form.provider_mode,
          headline: form.headline,
          body: form.body,
          cta_label: form.cta_label,
          cta_url: form.cta_url,
          vendor_whatsapp: form.vendor_whatsapp.trim() || null,
          starts_at: form.starts_at ?? undefined,
          ends_at: form.ends_at_date
            ? `${form.ends_at_date}T23:59:59.000Z`
            : null,
          is_active: form.is_active,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(json.error?.message ?? "Failed to save campaign.");
      }

      setForm(EMPTY_FORM);
      setFormOpen(false);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save campaign.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (row: FounderCampaignRow) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/founder/campaigns/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !row.is_active }),
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message?: string } };
        throw new Error(json.error?.message ?? "Could not toggle campaign.");
      }
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Toggle failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (row: FounderCampaignRow) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/founder/campaigns/${row.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message?: string } };
        throw new Error(json.error?.message ?? "Could not delete campaign.");
      }
      setConfirmDeleteId(null);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#EBEBEB] pb-4">
        <div>
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#71717A]">
            DIRECT HYPER-LOCAL SPONSORSHIP SERVER
          </p>
          <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-[#0D0D0D]">
            Ad Studio &amp; Placement Control
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            if (formOpen && form.campaign_id) {
              setForm(EMPTY_FORM);
            } else {
              setForm(EMPTY_FORM);
              setFormOpen((v) => !v);
            }
          }}
          className="h-10 px-5 bg-[#0A0A0A] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] hover:bg-[#27272A]"
        >
          {formOpen ? "CLOSE FORM" : "+ NEW CAMPAIGN"}
        </button>
      </div>

      {/* Ad Studio Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            TOTAL CAMPAIGNS
          </p>
          <p className="font-mono-tabular text-[24px] font-bold text-[#0D0D0D] mt-1">
            {data.summary.total_campaigns}
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            LIVE IMPRESSIONS
          </p>
          <p className="font-mono-tabular text-[24px] font-bold text-[#0D0D0D] mt-1">
            {data.summary.total_impressions.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            TOTAL CLICKS
          </p>
          <p className="font-mono-tabular text-[24px] font-bold text-[#0D0D0D] mt-1">
            {data.summary.total_clicks.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="border border-[#0D0D0D] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            BLENDED CTR
          </p>
          <p className="font-mono-tabular text-[24px] font-bold text-[#0D0D0D] mt-1">
            {formatCtr(data.summary.total_impressions, data.summary.total_clicks)}
          </p>
        </div>
      </div>

      {error ? (
        <div className="border border-[#991B1B] bg-[#FEF2F2] text-[#991B1B] px-4 py-3 text-[13px] font-semibold">
          {error}
        </div>
      ) : null}

      {formOpen ? (
        <form
          onSubmit={handleSubmit}
          className="border border-[#0D0D0D] bg-[#FAFAFA] p-5 space-y-4"
        >
          <p className="font-mono-tabular text-[11px] font-bold uppercase tracking-[0.14em] text-[#0D0D0D]">
            {form.campaign_id ? "EDIT CAMPAIGN" : "CREATE SPONSOR CAMPAIGN"}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                CORRIDOR ZONE
              </span>
              <input
                list="sarai-corridors"
                value={form.corridor_zone}
                onChange={(e) => setForm((p) => ({ ...p, corridor_zone: e.target.value }))}
                placeholder="all, dhanaulti, kanatal..."
                required
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
              />
              <datalist id="sarai-corridors">
                {data.known_corridors.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </label>

            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                PLACEMENT
              </span>
              <select
                value={form.placement}
                onChange={(e) =>
                  setForm((p) => ({ ...p, placement: e.target.value as AdPlacement }))
                }
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
              >
                <option value="below_rooms">Owner Home · below_rooms</option>
                <option value="below_queue">Owner Home · below_queue (yields to alerts)</option>
                <option value="guest_post_order">Guest QR · guest_post_order</option>
                <option value="disabled">disabled (0px collapse)</option>
              </select>
            </label>

            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                PROVIDER MODE
              </span>
              <select
                value={form.provider_mode}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    provider_mode: e.target.value as AdProviderMode,
                  }))
                }
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
              >
                <option value="direct">direct (paid local partner)</option>
                <option value="house">house (Sarai announcement)</option>
                <option value="admob_native">admob_native (reserved slot)</option>
                <option value="off">off (forces 0px collapse)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                HEADLINE
              </span>
              <input
                value={form.headline}
                onChange={(e) => setForm((p) => ({ ...p, headline: e.target.value }))}
                placeholder="Commercial Linen & Blanket Service"
                maxLength={80}
                required
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
              />
            </label>

            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                CTA LABEL
              </span>
              <input
                value={form.cta_label}
                onChange={(e) => setForm((p) => ({ ...p, cta_label: e.target.value }))}
                placeholder="Book Taxi on WhatsApp"
                maxLength={40}
                required
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
              />
            </label>
          </div>

          <label className="block">
            <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
              BODY COPY
            </span>
            <textarea
              value={form.body}
              onChange={(e) => setForm((p) => ({ ...p, body: e.target.value }))}
              rows={2}
              maxLength={220}
              required
              placeholder="Same-day pickup across Buranskhanda, Dhanaulti & Kanatal."
              className="mt-1 w-full px-3 py-2 border border-[#0D0D0D] bg-white text-[13px] text-[#0D0D0D]"
            />
          </label>

          {/* Pre-filled WhatsApp Vendor CTA Builder */}
          <div className="border border-[#D4D4D8] bg-white p-3.5 space-y-3">
            <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#0D0D0D]">
              WHATSAPP VENDOR CTA BUILDER (OPTIONAL)
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                value={form.vendor_whatsapp}
                onChange={(e) =>
                  setForm((p) => ({ ...p, vendor_whatsapp: e.target.value }))
                }
                placeholder="+91 9876543210"
                className="h-9 px-3 border border-[#A1A1AA] text-[12px] text-[#0D0D0D] font-mono-tabular"
              />
              <input
                value={form.vendor_message}
                onChange={(e) =>
                  setForm((p) => ({ ...p, vendor_message: e.target.value }))
                }
                placeholder="Pre-filled WhatsApp message"
                className="h-9 px-3 border border-[#A1A1AA] text-[12px] text-[#0D0D0D]"
              />
              <button
                type="button"
                onClick={applyWhatsAppBuilder}
                className="h-9 px-3 border border-[#0D0D0D] bg-[#F4F4F5] font-mono-tabular text-[10px] font-bold uppercase tracking-[0.1em] text-[#0D0D0D] hover:bg-[#0D0D0D] hover:text-white"
              >
                BUILD WA.ME LINK →
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                DESTINATION CTA URL (HTTP/HTTPS)
              </span>
              <input
                value={form.cta_url}
                onChange={(e) => setForm((p) => ({ ...p, cta_url: e.target.value }))}
                placeholder="https://wa.me/919876543210?text=..."
                required
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[12px] text-[#0D0D0D] font-mono-tabular"
              />
            </label>

            <label className="block">
              <span className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#52525B]">
                END DATE (OPTIONAL · LEAVE BLANK FOR OPEN-ENDED)
              </span>
              <input
                type="date"
                value={form.ends_at_date}
                onChange={(e) => setForm((p) => ({ ...p, ends_at_date: e.target.value }))}
                className="mt-1 w-full h-10 px-3 border border-[#0D0D0D] bg-white text-[12px] text-[#0D0D0D] font-mono-tabular"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#0D0D0D]">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
                className="w-4 h-4 accent-[#0A0A0A]"
              />
              Active immediately (uncheck to keep paused at 0px)
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setFormOpen(false);
                }}
                className="h-10 px-4 border border-[#0D0D0D] bg-white text-[#0D0D0D] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.1em]"
              >
                CANCEL
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 bg-[#0A0A0A] text-white font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em] disabled:opacity-60"
              >
                {busy ? "SAVING..." : form.campaign_id ? "SAVE CHANGES" : "PUBLISH CAMPAIGN"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Campaigns List */}
      <div className="overflow-x-auto border border-[#EBEBEB]">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#0D0D0D] bg-[#FAFAFA] font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
              <th className="p-3">Campaign</th>
              <th className="p-3">Corridor</th>
              <th className="p-3">Placement / Mode</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Imp.</th>
              <th className="p-3 text-right">Clicks</th>
              <th className="p-3 text-right">CTR</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data.campaigns.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-[13px] text-[#71717A]">
                  No sponsor campaigns yet. All app &amp; guest slots are currently collapsed at 0px.
                </td>
              </tr>
            ) : (
              data.campaigns.map((row) => {
                const collapses =
                  !row.is_active ||
                  row.provider_mode === "off" ||
                  row.placement === "disabled";
                const isExpanded = expandedId === row.id;

                return (
                  <tr
                    key={row.id}
                    className="border-b border-[#EBEBEB] align-top hover:bg-[#FAFAFA]"
                  >
                    <td className="p-3 min-w-[230px]">
                      <p className="font-bold text-[14px] text-[#0D0D0D]">{row.headline}</p>
                      <p className="text-[12px] text-[#52525B] mt-0.5 line-clamp-2">
                        {row.body}
                      </p>
                      <a
                        href={row.cta_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block mt-1 font-mono-tabular text-[10px] text-[#0D0D0D] underline"
                      >
                        {row.cta_label} →
                      </a>
                      {row.hotel_breakdown.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : row.id)}
                          className="ml-3 font-mono-tabular text-[10px] uppercase text-[#52525B] underline"
                        >
                          {isExpanded
                            ? "HIDE HOTELS"
                            : `PER-HOTEL (${row.hotel_breakdown.length})`}
                        </button>
                      ) : null}
                      {isExpanded ? (
                        <div className="mt-2 border border-[#E4E4E7] bg-white p-2">
                          {row.hotel_breakdown.map((hb) => (
                            <div
                              key={hb.hotel_id}
                              className="flex justify-between gap-3 py-1 border-b last:border-b-0 border-[#F4F4F5] font-mono-tabular text-[11px]"
                            >
                              <span className="text-[#0D0D0D] font-semibold">
                                {hb.hotel_name} ({hb.corridor_zone})
                              </span>
                              <span className="text-[#52525B]">
                                {hb.impressions} imp · {hb.clicks} clk ·{" "}
                                {formatCtr(hb.impressions, hb.clicks)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td className="p-3 font-mono-tabular text-[11px] uppercase text-[#0D0D0D]">
                      {row.corridor_zone}
                    </td>
                    <td className="p-3">
                      <p className="font-mono-tabular text-[10px] font-bold text-[#0D0D0D]">
                        {formatPlacementLabel(row.placement)}
                      </p>
                      <p className="font-mono-tabular text-[10px] uppercase text-[#71717A] mt-0.5">
                        MODE: {row.provider_mode}
                      </p>
                    </td>
                    <td className="p-3">
                      {collapses ? (
                        <span className="inline-block px-2 py-1 border border-[#D4D4D8] bg-[#F4F4F5] font-mono-tabular text-[10px] font-bold uppercase text-[#52525B]">
                          {!row.is_active ? "PAUSED" : "OFF"} · 0PX
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-1 bg-[#15803D] font-mono-tabular text-[10px] font-bold uppercase text-white">
                          ACTIVE
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {row.impressions}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {row.clicks}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {formatCtr(row.impressions, row.clicks)}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggle(row)}
                        className="h-8 px-2.5 border border-[#0D0D0D] bg-white font-mono-tabular text-[10px] font-bold uppercase text-[#0D0D0D] hover:bg-[#0D0D0D] hover:text-white"
                      >
                        {row.is_active ? "PAUSE" : "RESUME"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEdit(row)}
                        className="h-8 px-2.5 border border-[#D4D4D8] bg-white font-mono-tabular text-[10px] font-bold uppercase text-[#0D0D0D]"
                      >
                        EDIT
                      </button>
                      {confirmDeleteId === row.id ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDelete(row)}
                            className="h-8 px-2.5 border border-[#991B1B] bg-[#991B1B] font-mono-tabular text-[10px] font-bold uppercase text-white hover:bg-[#7F1D1D]"
                          >
                            CONFIRM?
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-8 px-2.5 border border-[#D4D4D8] bg-white font-mono-tabular text-[10px] font-bold uppercase text-[#52525B]"
                          >
                            CANCEL
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(row.id)}
                          className="h-8 px-2.5 border border-[#991B1B] bg-white font-mono-tabular text-[10px] font-bold uppercase text-[#991B1B] hover:bg-[#991B1B] hover:text-white"
                        >
                          DEL
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
