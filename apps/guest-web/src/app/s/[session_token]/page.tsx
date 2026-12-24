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
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section
        data-testid="stale-session-view"
        className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7"
      >
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
          {hotelName ? `${hotelName.toUpperCase()} · SESSION ENDED` : "SARAI DESK · SESSION ENDED"}
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          {roomLabel
            ? `Your stay in Room ${roomLabel} has ended`
            : "Your Stay Session Has Ended"}
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
          This session link expired automatically after checkout or room change, so refreshing this tab will never trigger alerts.
        </p>
        <div className="border border-[#222226] bg-[#0A0A0A] p-3.5 mb-5">
          <p className="text-[12px] leading-[1.45] text-[#D4D4D8]">
            Need to start a new stay? Scan the wall QR sticker inside your room.
          </p>
        </div>
        {receptionPhone ? (
          <a
            href={`tel:${receptionPhone}`}
            className="inline-flex items-center justify-center w-full h-12 bg-white text-[#0A0A0A] font-mono-tabular text-[12px] font-bold uppercase tracking-[0.12em]"
          >
            CALL RECEPTION →
          </a>
        ) : null}
      </section>
    </main>
  );
}

function TemporarilyUnavailableFallback() {
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
          SARAI DESK · CONNECTION ISSUE
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          Unable to Load Room Desk
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
          The connection dropped briefly. Please refresh this page in a moment or dial Reception.
        </p>
        <a
          href=""
          className="inline-flex items-center justify-center w-full h-12 bg-white text-[#0A0A0A] font-mono-tabular text-[12px] font-bold uppercase tracking-[0.12em]"
        >
          TRY AGAIN →
        </a>
      </section>
    </main>
  );
}
