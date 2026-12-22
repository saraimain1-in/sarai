import { guestQrReadonlyPayloadSchema } from "@sarai/shared";
import { GuestRoomShell } from "@/components/GuestRoomShell";
import type { GuestQrReadonlyDto } from "@/lib/guest-session";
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

  let payload: GuestQrReadonlyDto;
  try {
    const raw = await callGuestRpc<unknown>("resolve_qr_readonly", {
      p_short_code: cleanCode,
    });
    payload = guestQrReadonlyPayloadSchema.parse(raw);
  } catch (err) {
    if (err instanceof GuestRpcError && err.code === "QR_NOT_FOUND") {
      return <InvalidQrFallback />;
    }
    return <TemporarilyUnavailableFallback />;
  }

  return <GuestRoomShell initialData={payload} />;
}

function InvalidQrFallback() {
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#D97706] mb-3">
          SARAI DESK · INVALID QR
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          QR Sticker Not Recognized
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-5">
          This room code could not be found or is no longer active. Please scan the wall QR sticker again or contact Reception for help.
        </p>
        <div className="border-t border-[#222226] pt-4">
          <span className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            CHECK STICKER · OR ASK FRONT DESK
          </span>
        </div>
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
