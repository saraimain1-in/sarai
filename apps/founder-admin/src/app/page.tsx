import { FounderControlPlane } from "@/components/FounderControlPlane";
import {
  fetchFounderDashboardServer,
  isFounderSupabaseConfigured,
} from "@/lib/founder-supabase";

export const dynamic = "force-dynamic";

export default async function FounderAdminPage() {
  if (!isFounderSupabaseConfigured()) {
    return (
      <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
        <div className="w-full max-w-[560px] bg-[#121214] border border-[#222226] p-8 space-y-4">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#FCD34D]">
            LOCAL SETUP REQUIRED · 127.0.0.1:3001
          </p>
          <h1 className="text-[24px] font-extrabold tracking-[-0.025em]">
            Founder Admin Credentials Missing
          </h1>
          <p className="text-[14px] text-[#D4D4D8] leading-[1.5]">
            This local-only control plane requires server-side Supabase service-role credentials
            (never prefixed with <span className="font-mono-tabular">NEXT_PUBLIC_</span>).
          </p>
          <pre className="bg-[#0A0A0A] border border-[#27272A] p-4 font-mono-tabular text-[12px] text-[#4ADE80] overflow-x-auto">
{`# apps/founder-admin/.env.local
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SERVICE_ROLE_KEY=<from supabase status>`}
          </pre>
          <p className="text-[12px] text-[#A1A1AA]">
            Copy <span className="font-mono-tabular">apps/founder-admin/.env.example</span> to{" "}
            <span className="font-mono-tabular">.env.local</span>, add the key, and restart{" "}
            <span className="font-mono-tabular">pnpm --filter @sarai/founder-admin dev</span>.
          </p>
        </div>
      </main>
    );
  }

  let initialData;
  try {
    initialData = await fetchFounderDashboardServer();
  } catch (err) {
    return (
      <main className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center p-6">
        <div className="w-full max-w-[560px] bg-[#121214] border border-[#991B1B] p-8 space-y-3">
          <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#F87171]">
            LOCAL SUPABASE CONNECTION ERROR
          </p>
          <h1 className="text-[22px] font-extrabold">Unable to Load Control Plane</h1>
          <p className="text-[13px] text-[#D4D4D8]">
            {err instanceof Error ? err.message : "Verify local Docker Supabase is running."}
          </p>
        </div>
      </main>
    );
  }

  return <FounderControlPlane initialData={initialData} />;
}
