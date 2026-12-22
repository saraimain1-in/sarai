import type { GuestPostOrderSponsorDto } from "@/lib/guest-session";

export function PostOrderAdSlot({
  sponsor,
}: {
  sponsor: GuestPostOrderSponsorDto | null;
}) {
  if (!sponsor) return null;

  return (
    <aside
      data-testid="post-order-ad-slot"
      className="mt-4 bg-[#121214] border border-[#222226] p-4 text-white"
    >
      <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA] mb-1.5">
        SPONSORED · CORRIDOR PARTNER
      </p>
      <h3 className="text-[15px] font-bold tracking-[-0.015em] leading-[1.25] mb-1">
        {sponsor.headline}
      </h3>
      <p className="text-[12px] leading-[1.45] text-[#D4D4D8] mb-3">
        {sponsor.body}
      </p>
      <a
        href={sponsor.cta_url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center justify-between w-full h-10 px-3 bg-white text-[#0A0A0A] font-mono-tabular text-[11px] font-bold uppercase tracking-[0.12em]"
      >
        <span>{sponsor.cta_label}</span>
        <span>→</span>
      </a>
    </aside>
  );
}
