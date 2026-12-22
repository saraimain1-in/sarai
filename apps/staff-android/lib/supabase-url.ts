const LOCAL_DEV_HOSTS = new Set(["127.0.0.1", "localhost"]);

/**
 * Resolves the Supabase API URL for the active runtime platform.
 *
 * On Android Emulator (`platformOs === "android"`), `127.0.0.1` and `localhost`
 * point to the emulator itself rather than the developer host machine running
 * local Docker Supabase. Map ONLY local HTTP loopback URLs to `10.0.2.2` while
 * preserving ports/paths and leaving HTTPS cloud URLs and explicit LAN IPs
 * (e.g. `192.168.x.x`) untouched.
 */
export function resolveSupabaseUrl(rawUrl: string, platformOs: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  if (
    platformOs === "android" &&
    parsed.protocol === "http:" &&
    LOCAL_DEV_HOSTS.has(parsed.hostname)
  ) {
    parsed.hostname = "10.0.2.2";
    const resolved = parsed.toString();
    // Avoid adding a trailing slash when the original URL had none.
    return !trimmed.endsWith("/") && resolved.endsWith("/")
      ? resolved.slice(0, -1)
      : resolved;
  }

  return trimmed;
}

export function getMobileSupabaseUrl(platformOs: string): string {
  const envUrl =
    process.env.EXPO_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
  return resolveSupabaseUrl(envUrl, platformOs);
}
