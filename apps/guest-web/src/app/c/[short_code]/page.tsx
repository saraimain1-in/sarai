import { mintQrSessionResponseSchema } from "@sarai/shared";
import { redirect } from "next/navigation";
import { GuestRpcError, callGuestRpc } from "@/lib/supabase-rpc";

export const dynamic = "force-dynamic";

interface GuestRoomPageProps {
  params: Promise<{ short_code: string }>;
}

export default async function GuestRoomPage({ params }: GuestRoomPageProps) {
  const { short_code } = await params;
  const cleanCode = decodeURIComponent(short_code ?? "").trim();

  if (!cleanCode || cleanCode.length > 64) {
    return <InvalidQrFallback />;
  }

  let sessionToken: string;
  try {
    const raw = await callGuestRpc<unknown>("mint_qr_room_session", {
      p_short_code: cleanCode,
    });
    const minted = mintQrSessionResponseSchema.parse(raw);
    sessionToken = minted.session_token;
  } catch (err) {
    if (err instanceof GuestRpcError && err.code === "QR_NOT_FOUND") {
      return <InvalidQrFallback />;
    }
    return <TemporarilyUnavailableFallback />;
  }

  redirect(`/s/${encodeURIComponent(sessionToken)}`);
}

function InvalidQrFallback() {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm">
        <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
          Invalid QR
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
          QR Sticker Not Recognized
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B] mb-5">
          This room code could not be found or is no longer active. Please scan the wall QR sticker again or ask Reception for help.
        </p>
        <div className="border-t border-[#E2E8F0] pt-3.5">
          <span className="text-[12px] font-medium text-[#64748B]">
            Check the sticker or contact Front Desk
          </span>
        </div>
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
