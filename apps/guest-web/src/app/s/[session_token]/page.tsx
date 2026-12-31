import { guestQrSessionResolutionSchema } from "@sarai/shared";
import { GuestRoomShell } from "@/components/GuestRoomShell";
import { callGuestRpc } from "@/lib/supabase-rpc";

export const dynamic = "force-dynamic";

interface GuestSessionPageProps {
  params: Promise<{ session_token: string }>;
}

export default async function GuestSessionPage({ params }: GuestSessionPageProps) {
  const { session_token } = await params;
  const cleanToken = decodeURIComponent(session_token ?? "").trim();

  if (!cleanToken || cleanToken.length > 80) {
    return (
      <SessionEndedView
        hotelName={null}
        roomLabel={null}
        receptionPhone={null}
      />
    );
  }

  try {
    const raw = await callGuestRpc<unknown>("resolve_qr_session", {
      p_session_token: cleanToken,
    });
    const resolved = guestQrSessionResolutionSchema.parse(raw);

    if (resolved.session_expired) {
      return (
        <SessionEndedView
          hotelName={resolved.hotel_name}
          roomLabel={resolved.room_label}
          receptionPhone={resolved.reception_phone}
        />
      );
    }

    return <GuestRoomShell initialData={resolved} />;
  } catch {
    return <TemporarilyUnavailableFallback />;
  }
}

function SessionEndedView({
  hotelName,
  roomLabel,
  receptionPhone,
}: {
  hotelName: string | null;
  roomLabel: string | null;
  receptionPhone: string | null;
}) {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section
        data-testid="stale-session-view"
        className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm"
      >
        <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
          {hotelName ? `${hotelName} · Session Ended` : "Session Ended"}
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
          {roomLabel
            ? `Your stay in Room ${roomLabel} has ended`
            : "Your Stay Session Has Ended"}
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B] mb-4">
          This session link expired automatically after checkout or room change, so refreshing this tab will never trigger alerts.
        </p>
        <div className="border border-[#E2E8F0] bg-[#F1F5F9] rounded-xl p-3.5 mb-5">
          <p className="text-[13px] leading-[1.45] text-[#334155]">
            Need to start a new stay? Scan the wall QR sticker inside your room.
          </p>
        </div>
        {receptionPhone ? (
          <a
            href={`tel:${receptionPhone}`}
            className="inline-flex items-center justify-center w-full h-12 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold"
          >
            Call Reception
          </a>
        ) : null}
      </section>
    </main>
  );
}

function TemporarilyUnavailableFallback() {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm">
        <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
          Connection Issue
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
          Unable to Load Room Desk
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B] mb-5">
          The connection dropped briefly. Please refresh this page in a moment or call Reception.
        </p>
        <a
          href=""
          className="inline-flex items-center justify-center w-full h-12 rounded-xl bg-[#007BFF] text-white text-[14px] font-bold"
        >
          Try Again
        </a>
      </section>
    </main>
  );
}
