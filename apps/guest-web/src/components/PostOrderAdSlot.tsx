"use client";

import { useEffect, useRef } from "react";
import type { GuestPostOrderSponsorDto } from "@/lib/guest-session";

function sendSponsorEvent(campaignId: string, qrToken: string, clicked: boolean) {
  try {
    void fetch("/api/qr/sponsor-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaign_id: campaignId,
        qr_token: qrToken,
        clicked,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-blocking analytics call; never disrupt guest order tracker.
  }
}

export function PostOrderAdSlot({
  sponsor,
  qrToken,
}: {
  sponsor: GuestPostOrderSponsorDto | null;
  qrToken?: string;
}) {
  const trackedCampaignRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sponsor || !qrToken) return;
    if (trackedCampaignRef.current === sponsor.campaign_id) return;
    trackedCampaignRef.current = sponsor.campaign_id;
    sendSponsorEvent(sponsor.campaign_id, qrToken, false);
  }, [sponsor, qrToken]);

  if (!sponsor) return null;

  return (
    <aside
      data-testid="post-order-ad-slot"
      className="mt-4 bg-[#F0F9FF] border border-[#BAE6FD] rounded-2xl p-4 text-[#0F172A] text-left"
    >
      <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#007BFF] mb-1">
        Sponsored · Local Partner
      </p>
      <h3 className="text-[15px] font-bold tracking-[-0.015em] leading-[1.25] mb-1">
        {sponsor.headline}
      </h3>
      <p className="text-[12px] leading-[1.45] text-[#475569] mb-3">
        {sponsor.body}
      </p>
      <a
        href={sponsor.cta_url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          if (qrToken) {
            sendSponsorEvent(sponsor.campaign_id, qrToken, true);
          }
        }}
        className="inline-flex items-center justify-between w-full h-10 px-3.5 rounded-xl bg-[#007BFF] text-white text-[12px] font-bold"
      >
        <span>{sponsor.cta_label}</span>
        <span>→</span>
      </a>
    </aside>
  );
}
