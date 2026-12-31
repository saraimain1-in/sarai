export default function GuestLandingPage() {
  return (
    <main className="min-h-screen bg-[#F4F6F9] text-[#0F172A] flex items-center justify-center p-5">
      <section className="w-full max-w-[400px] bg-white border border-[#E2E8F0] rounded-2xl p-7 shadow-sm">
        <div className="w-11 h-11 rounded-xl bg-[#007BFF] text-white flex items-center justify-center font-extrabold text-xl mb-5">
          S
        </div>
        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#007BFF] mb-2">
          Sarai Desk · Guest Intercom
        </p>
        <h1 className="text-[24px] font-extrabold tracking-[-0.02em] leading-[1.2] mb-3">
          Scan the QR sticker inside your room
        </h1>
        <p className="text-[14px] leading-[1.55] text-[#64748B] mb-6">
          Point your phone camera at the wall QR sticker to get room Wi-Fi, browse the live kitchen menu, order food, or call reception. No app download needed.
        </p>
        <div className="border-t border-[#E2E8F0] pt-4 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#64748B]">
            Instant access · No app install
          </span>
          <span className="text-[11px] font-bold text-[#007BFF] bg-[#E0F2FE] px-2.5 py-1 rounded-full">
            /c/&lt;code&gt;
          </span>
        </div>
      </section>
    </main>
  );
}
