import type { Database } from "@sarai/shared";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AppReleaseRow = Database["public"]["Tables"]["app_releases"]["Row"];

export type ReleaseGateStatus =
  | "up_to_date"
  | "optional_update"
  | "mandatory_update";

export interface ReleaseGateResult {
  status: ReleaseGateStatus;
  currentVersionCode: number;
  latestVersionCode: number;
  latestVersionName: string | null;
  apkUrl: string | null;
  sha256Checksum: string | null;
  requiresUnknownSourcesPermission: boolean;
}

export function checkAppReleaseGate(input: {
  currentVersionCode: number;
  latestRelease: Pick<
    AppReleaseRow,
    | "version_code"
    | "version_name"
    | "apk_url"
    | "sha256_checksum"
    | "is_mandatory"
  > | null;
  canRequestPackageInstalls: boolean;
}): ReleaseGateResult {
  const { currentVersionCode, latestRelease, canRequestPackageInstalls } = input;

  if (!latestRelease || latestRelease.version_code <= currentVersionCode) {
    return {
      status: "up_to_date",
      currentVersionCode,
      latestVersionCode: latestRelease?.version_code ?? currentVersionCode,
      latestVersionName: latestRelease?.version_name ?? null,
      apkUrl: null,
      sha256Checksum: null,
      requiresUnknownSourcesPermission: false,
    };
  }

  return {
    status: latestRelease.is_mandatory ? "mandatory_update" : "optional_update",
    currentVersionCode,
    latestVersionCode: latestRelease.version_code,
    latestVersionName: latestRelease.version_name,
    apkUrl: latestRelease.apk_url,
    sha256Checksum: latestRelease.sha256_checksum,
    requiresUnknownSourcesPermission: !canRequestPackageInstalls,
  };
}

export async function fetchLatestAndroidRelease(
  supabase: SupabaseClient<Database>,
): Promise<AppReleaseRow | null> {
  const { data, error } = await supabase
    .from("app_releases")
    .select("*")
    .eq("platform", "android")
    .order("version_code", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data;
}
