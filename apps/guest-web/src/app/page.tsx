export default function GuestLandingPage() {
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
      <section className="w-full max-w-[400px] bg-[#121214] border border-[#222226] p-7">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#A1A1AA] mb-3">
          SARAI DESK · GUEST INTERCOM
        </p>
        <h1 className="text-[26px] font-extrabold tracking-[-0.025em] leading-[1.15] mb-3">
          Scan the QR sticker inside your room
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#A1A1AA] mb-6">
          Point your phone camera at the wall QR sticker to unlock room Wi-Fi, browse the live kitchen menu, order room service, or call reception. No app install required.
        </p>
        <div className="border-t border-[#222226] pt-4 flex items-center justify-between">
          <span className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            ZERO INSTALL · INSTANT ACCESS
          </span>
          <span className="font-mono-tabular text-[10px] font-bold text-white">
            /c/&lt;code&gt;
          </span>
        </div>
      </section>
    </main>
  );
}
