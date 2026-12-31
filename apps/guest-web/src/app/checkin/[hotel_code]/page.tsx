import { GuestSelfCheckinShell } from "@/components/GuestSelfCheckinShell";
import type { HotelCheckinQrDto } from "@/lib/checkin-helpers";
import { GuestRpcError, callGuestRpc } from "@/lib/supabase-rpc";

export const dynamic = "force-dynamic";

interface HotelCheckinPageProps {
  params: Promise<{ hotel_code: string }>;
}

export default async function HotelCheckinPage({
  params,
}: HotelCheckinPageProps) {
  const { hotel_code } = await params;
  const cleanCode = decodeURIComponent(hotel_code ?? "").trim();

  if (!cleanCode || !/^h-[0-9a-f]{8}$/.test(cleanCode)) {
    return <InvalidHotelQrFallback />;
  }

  let hotel: HotelCheckinQrDto;
  try {
    hotel = await callGuestRpc<HotelCheckinQrDto>("resolve_hotel_checkin_qr", {
      p_checkin_short_code: cleanCode,
    });
  } catch (err) {
    if (err instanceof GuestRpcError && err.code === "HOTEL_QR_NOT_FOUND") {
      return <InvalidHotelQrFallback />;
    }
    return <UnavailableHotelQrFallback />;
  }

  return <GuestSelfCheckinShell hotel={hotel} />;
}

function InvalidHotelQrFallback() {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm">
        <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
          Invalid Check-in QR
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
          Check-in QR Not Recognized
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B]">
          This hotel self-check-in code could not be found. Please scan the Reception Desk QR stand again or ask staff for help.
        </p>
      </section>
    </main>
  );
}

function UnavailableHotelQrFallback() {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-6 shadow-sm">
        <span className="inline-block px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold mb-3">
          Connection Issue
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-2">
          Unable to Load Check-in
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B] mb-5">
          The connection dropped briefly. Please refresh in a moment or check in at Reception.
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
