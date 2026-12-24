// Supabase Edge Function: places-search
// Hybrid hotel place autocomplete:
// 1. Primary: Google Places API (New) Text Search (when GOOGLE_MAPS_API_KEY is set).
// 2. Fallback: OpenStreetMap Photon API (free, zero API key, India bounding box).
// 3. Final graceful fallback: returns { provider: "manual", results: [] } so onboarding never blocks.

import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import { z } from "npm:zod@4.6.7";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const requestSchema = z.strictObject({
  query: z.string().trim().min(2).max(600),
  city_bias: z.string().trim().max(60).optional(),
  session_token: z.string().trim().max(120).optional(),
});

const ALLOWED_GOOGLE_MAPS_HOSTS = new Set([
  "maps.app.goo.gl",
  "goo.gl",
  "maps.google.com",
  "google.com",
  "www.google.com",
  "google.co.in",
  "www.google.co.in",
]);

interface PlaceCandidate {
  place_id: string;
  provider: "google" | "osm";
  name: string;
  formatted_address: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function extractGoogleComponent(
  components: Array<{ longText?: string; types?: string[] }> | undefined,
  targetTypes: string[],
): string {
  if (!Array.isArray(components)) return "";
  for (const t of targetTypes) {
    const found = components.find((c) => Array.isArray(c.types) && c.types.includes(t));
    if (found?.longText) return found.longText.trim();
  }
  return "";
}

async function searchGooglePlaces(
  apiKey: string,
  textQuery: string,
): Promise<PlaceCandidate[] | null> {
  const payload = {
    textQuery,
    regionCode: "IN",
    languageCode: "en",
    maxResultCount: 6,
  };

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.addressComponents",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      location?: { latitude?: number; longitude?: number };
      addressComponents?: Array<{ longText?: string; types?: string[] }>;
    }>;
  };

  const rows = json.places ?? [];
  return rows
    .filter(
      (p) =>
        Boolean(p.id) &&
        typeof p.location?.latitude === "number" &&
        typeof p.location?.longitude === "number",
    )
    .map((p) => {
      const city = extractGoogleComponent(p.addressComponents, [
        "locality",
        "administrative_area_level_3",
        "administrative_area_level_2",
      ]);
      const state =
        extractGoogleComponent(p.addressComponents, ["administrative_area_level_1"]) ||
        "Uttarakhand";
      return {
        place_id: `google:${p.id}`,
        provider: "google" as const,
        name: p.displayName?.text?.trim() || "Unnamed Property",
        formatted_address: p.formattedAddress?.trim() || "",
        city,
        state,
        latitude: Number(p.location!.latitude),
        longitude: Number(p.location!.longitude),
      };
    });
}

function isAllowedGoogleHost(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    ALLOWED_GOOGLE_MAPS_HOSTS.has(url.hostname.toLowerCase())
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function parseCoordsFromText(text: string): { lat: number; lng: number } | null {
  const pinMatch = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  const atMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const qMatch = text.match(/[?&](?:q|ll|center)=(-?\d+\.\d+)(?:%2C|,)(-?\d+\.\d+)/);
  const match = pinMatch ?? atMatch ?? qMatch;
  if (!match) return null;
  const lat = Number.parseFloat(match[1]);
  const lng = Number.parseFloat(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function extractNameFromMapsUrlOrHtml(finalUrl: string, htmlSnippet: string): string {
  const placeMatch = finalUrl.match(/\/maps\/place\/([^/?#]+)/);
  if (placeMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(placeMatch[1].replaceAll("+", " ")).trim();
      if (decoded.length > 0 && !/^-?\d+\.\d+,-?\d+\.\d+$/.test(decoded)) {
        return decoded;
      }
    } catch {
      // fall through to og:title
    }
  }
  const ogMatch = htmlSnippet.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
  ) ?? htmlSnippet.match(
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i,
  );
  if (ogMatch?.[1]) {
    const cleaned = decodeHtmlEntities(ogMatch[1])
      .replace(/\s*[·\-–|]\s*Google Maps.*$/i, "")
      .trim();
    if (cleaned.length > 0) return cleaned;
  }
  return "";
}

async function resolveGoogleMapsLink(rawInput: string): Promise<PlaceCandidate | null> {
  const urlMatch = rawInput.match(/https?:\/\/\S+/i);
  if (!urlMatch) return null;

  let currentUrl: URL;
  try {
    currentUrl = new URL(urlMatch[0]);
  } catch {
    return null;
  }
  if (!isAllowedGoogleHost(currentUrl)) return null;

  let finalUrl = currentUrl.toString();
  let htmlSnippet = "";

  try {
    // Bounded manual redirect loop so every hop stays on an allowlisted Google host.
    let res: Response | null = null;
    for (let hop = 0; hop < 5; hop++) {
      res = await fetch(currentUrl.toString(), {
        redirect: "manual",
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        const nextUrl = new URL(loc, currentUrl);
        if (!isAllowedGoogleHost(nextUrl)) return null;
        currentUrl = nextUrl;
        finalUrl = currentUrl.toString();
        continue;
      }
      finalUrl = res.url || currentUrl.toString();
      break;
    }

    let coords = parseCoordsFromText(finalUrl);
    let placeName = extractNameFromMapsUrlOrHtml(finalUrl, "");

    if (res && (!coords || !placeName)) {
      const text = await res.text();
      htmlSnippet = text.slice(0, 64_000);
      if (!coords) coords = parseCoordsFromText(htmlSnippet);
      if (!placeName) placeName = extractNameFromMapsUrlOrHtml(finalUrl, htmlSnippet);
    }

    if (!coords) return null;

    const ftidSource = `${finalUrl} ${htmlSnippet}`;
    const ftidMatch = ftidSource.match(/(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)/);
    const placeId = ftidMatch
      ? `google:ftid:${ftidMatch[1].toLowerCase()}`
      : `google:pin:${coords.lat.toFixed(5)}_${coords.lng.toFixed(5)}`;

    return {
      place_id: placeId,
      provider: "google",
      name: placeName || "Pinned Google Maps Location",
      formatted_address: "",
      city: "",
      state: "Uttarakhand",
      latitude: coords.lat,
      longitude: coords.lng,
    };
  } catch {
    const coords = parseCoordsFromText(finalUrl);
    if (!coords) return null;
    const placeName = extractNameFromMapsUrlOrHtml(finalUrl, "");
    return {
      place_id: `google:pin:${coords.lat.toFixed(5)}_${coords.lng.toFixed(5)}`,
      provider: "google",
      name: placeName || "Pinned Google Maps Location",
      formatted_address: "",
      city: "",
      state: "Uttarakhand",
      latitude: coords.lat,
      longitude: coords.lng,
    };
  }
}

async function searchOsmPhoton(textQuery: string): Promise<PlaceCandidate[] | null> {
  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", textQuery);
    url.searchParams.set("limit", "10");
    url.searchParams.set("bbox", "68.1,6.5,97.4,35.7");
    url.searchParams.set("lang", "en");

    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "SaraiDesk/1.0" },
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          osm_type?: string;
          osm_id?: number;
          name?: string;
          street?: string;
          district?: string;
          city?: string;
          county?: string;
          state?: string;
          country?: string;
          countrycode?: string;
        };
      }>;
    };

    const features = json.features ?? [];
    return features
      .filter(
        (f) =>
          Boolean(f.properties?.name) &&
          Array.isArray(f.geometry?.coordinates) &&
          f.geometry.coordinates.length === 2 &&
          (f.properties?.countrycode?.toUpperCase() === "IN" ||
            f.properties?.country?.toLowerCase() === "india"),
      )
      .slice(0, 6)
      .map((f) => {
        const p = f.properties!;
        const [lon, lat] = f.geometry!.coordinates!;
        const city = (p.city || p.district || p.county || "").trim();
        const state = (p.state || "Uttarakhand").trim();
        const addrParts = [p.street, p.district, p.city, p.state, p.country]
          .map((x) => (typeof x === "string" ? x.trim() : ""))
          .filter(Boolean);
        return {
          place_id: `osm:${p.osm_type || "N"}/${p.osm_id || `${lat.toFixed(4)}_${lon.toFixed(4)}`}`,
          provider: "osm" as const,
          name: p.name!.trim(),
          formatted_address: Array.from(new Set(addrParts)).join(", "),
          city,
          state,
          latitude: Number(lat),
          longitude: Number(lon),
        };
      });
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } }, 405);
  }

  // Require authenticated Supabase user JWT
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Login required." } }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonResponse({ provider: "manual", results: [], fallback_reason: "SERVER_UNCONFIGURED" });
  }

  const authClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authErr } = await authClient.auth.getUser();
  if (authErr || !userData.user) {
    return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Invalid session." } }, 401);
  }

  let body: z.infer<typeof requestSchema>;
  try {
    body = requestSchema.parse(await req.json());
  } catch {
    return jsonResponse(
      { error: { code: "INVALID_QUERY", message: "Enter at least 2 characters to search." } },
      400,
    );
  }

  if (/https?:\/\/\S+/i.test(body.query)) {
    const resolved = await resolveGoogleMapsLink(body.query);
    if (resolved) {
      return jsonResponse({ provider: "google", results: [resolved] });
    }
    return jsonResponse({ provider: "google", results: [] });
  }

  const combinedQuery =
    body.city_bias && !body.query.toLowerCase().includes(body.city_bias.toLowerCase())
      ? `${body.query} ${body.city_bias}`
      : body.query;

  const googleKey = Deno.env.get("GOOGLE_MAPS_API_KEY")?.trim();
  if (googleKey) {
    try {
      const gResults = await searchGooglePlaces(googleKey, combinedQuery);
      if (gResults !== null) {
        return jsonResponse({ provider: "google", results: gResults });
      }
    } catch {
      // fall through to OSM Photon
    }
  }

  const osmResults = await searchOsmPhoton(combinedQuery);
  if (osmResults !== null) {
    return jsonResponse({ provider: "osm", results: osmResults });
  }

  return jsonResponse({
    provider: "manual",
    results: [],
    fallback_reason: "SEARCH_UNAVAILABLE",
  });
});
