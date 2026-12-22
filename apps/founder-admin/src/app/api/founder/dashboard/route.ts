import { NextResponse } from "next/server";
import {
  assertLocalhostRequest,
  fetchFounderDashboardServer,
  toSafeFounderErrorResponse,
} from "@/lib/founder-supabase";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const blocked = assertLocalhostRequest(req);
  if (blocked) return blocked;

  try {
    const data = await fetchFounderDashboardServer();
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    return toSafeFounderErrorResponse(err, 500);
  }
}
