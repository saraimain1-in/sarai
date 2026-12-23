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
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
          SARAI DESK · INVALID CHECK-IN QR
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          Check-in QR Not Recognized
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA]">
          This hotel self-check-in code could not be found. Please scan the Reception Desk QR stand again or ask staff for help.
        </p>
      </section>
    </main>
  );
}

function UnavailableHotelQrFallback() {
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
          SARAI DESK · CONNECTION ISSUE
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          Unable to Load Check-in
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
          The connection dropped briefly. Please refresh in a moment or check in at Reception.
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
