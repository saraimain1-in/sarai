// Zero-dependency Web Crypto implementation of RFC 8292 (VAPID ES256 auth)
// and RFC 8291 (Message Encryption for Web Push, aes128gcm / RFC 8188).
// Uses only standard Web APIs so it runs identically in Deno Edge Functions and Node.js.

export interface GuestWebPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth_secret: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WebPushSendResult {
  ok: boolean;
  permanent: boolean;
  gone: boolean;
  status?: number;
  error?: string;
}

const textEncoder = new TextEncoder();

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Decodes both standard Base64 (from GuestOrderTracker.tsx window.btoa)
 * and Base64url (from VAPID keys / PushManager exports).
 */
export function decodeBase64Flexible(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!cleaned) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJsonBase64Url(obj: Record<string, unknown>): string {
  return encodeBase64Url(textEncoder.encode(JSON.stringify(obj)));
}

/**
 * Builds an RFC 8292 `Authorization: vapid t=..., k=...` header signed with ES256.
 */
export async function createVapidAuthHeader(params: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  nowSec?: number;
}): Promise<string> {
  const aud = new URL(params.endpoint).origin;
  const pub = decodeBase64Flexible(params.publicKey);
  if (pub.byteLength !== 65 || pub[0] !== 0x04) {
    throw new Error("INVALID_VAPID_PUBLIC_KEY");
  }
  const priv = decodeBase64Flexible(params.privateKey);
  if (priv.byteLength !== 32) {
    throw new Error("INVALID_VAPID_PRIVATE_KEY");
  }

  const x = encodeBase64Url(pub.subarray(1, 33));
  const y = encodeBase64Url(pub.subarray(33, 65));
  const d = encodeBase64Url(priv);

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const header = encodeJsonBase64Url({ typ: "JWT", alg: "ES256" });
  const claims = encodeJsonBase64Url({
    aud,
    exp: nowSec + 12 * 3600,
    sub: params.subject,
  });
  const signingInput = `${header}.${claims}`;

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    textEncoder.encode(signingInput),
  );

  const jwt = `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
  return `vapid t=${jwt}, k=${encodeBase64Url(pub)}`;
}

/**
 * Encrypts a UTF-8 JSON payload per RFC 8291 (`aes128gcm`) with RFC 8188 framing.
 */
export async function encryptWebPushPayload(params: {
  payloadJson: string;
  p256dh: string;
  authSecret: string;
}): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = decodeBase64Flexible(params.p256dh);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error("INVALID_SUBSCRIPTION_P256DH");
  }
  const authSecretBytes = decodeBase64Flexible(params.authSecret);
  if (authSecretBytes.byteLength !== 16) {
    throw new Error("INVALID_SUBSCRIPTION_AUTH_SECRET");
  }

  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);

  const asKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublicRaw = await crypto.subtle.exportKey("raw", asKeyPair.publicKey);
  const asPublicBytes = new Uint8Array(asPublicRaw);

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ecdhSecret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: uaPublicKey },
    asKeyPair.privateKey,
    256,
  );

  const ecdhKeyMaterial = await crypto.subtle.importKey(
    "raw",
    ecdhSecret,
    { name: "HKDF" },
    false,
    ["deriveBits"],
  );

  const keyInfo = concatBytes(
    textEncoder.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes,
  );

  const ikmBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: authSecretBytes,
      info: keyInfo,
    },
    ecdhKeyMaterial,
    256,
  );

  const ikmKeyMaterial = await crypto.subtle.importKey(
    "raw",
    ikmBits,
    { name: "HKDF" },
    false,
    ["deriveBits"],
  );

  const cekBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode("Content-Encoding: aes128gcm\0"),
    },
    ikmKeyMaterial,
    128,
  );

  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: textEncoder.encode("Content-Encoding: nonce\0"),
    },
    ikmKeyMaterial,
    96,
  );

  const cekKey = await crypto.subtle.importKey(
    "raw",
    cekBits,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );

  const plaintext = concatBytes(
    textEncoder.encode(params.payloadJson),
    Uint8Array.of(0x02),
  );

  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: new Uint8Array(nonceBits) },
    cekKey,
    plaintext,
  );

  const header = new Uint8Array(new ArrayBuffer(86));
  header.set(salt, 0);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(16, 4096, false);
  header[20] = asPublicBytes.byteLength;
  header.set(asPublicBytes, 21);

  return concatBytes(header, new Uint8Array(ciphertextBuffer));
}

export async function sendWebPushNotification(params: {
  subscription: GuestWebPushSubscription;
  payload: Record<string, unknown>;
  vapid: VapidConfig;
  fetchImpl?: typeof fetch;
}): Promise<WebPushSendResult> {
  const fetchFn = params.fetchImpl ?? fetch;

  let authorization: string;
  let body: Uint8Array<ArrayBuffer>;
  try {
    authorization = await createVapidAuthHeader({
      endpoint: params.subscription.endpoint,
      subject: params.vapid.subject,
      publicKey: params.vapid.publicKey,
      privateKey: params.vapid.privateKey,
    });
    body = await encryptWebPushPayload({
      payloadJson: JSON.stringify(params.payload),
      p256dh: params.subscription.p256dh,
      authSecret: params.subscription.auth_secret,
    });
  } catch (err) {
    return {
      ok: false,
      permanent: true,
      gone: false,
      error: err instanceof Error ? err.message.slice(0, 180) : "WEB_PUSH_ENCRYPT_ERROR",
    };
  }

  try {
    const res = await fetchFn(params.subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "120",
        Urgency: "high",
      },
      body,
    });

    if (res.ok) {
      return { ok: true, permanent: false, gone: false, status: res.status };
    }

    const errText = await res.text().catch(() => "");
    const errorMsg = `WEB_PUSH_HTTP_${res.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`;

    if (res.status === 404 || res.status === 410) {
      return { ok: false, permanent: true, gone: true, status: res.status, error: errorMsg };
    }

    if (
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 413
    ) {
      return { ok: false, permanent: true, gone: false, status: res.status, error: errorMsg };
    }

    return { ok: false, permanent: false, gone: false, status: res.status, error: errorMsg };
  } catch (err) {
    return {
      ok: false,
      permanent: false,
      gone: false,
      error: err instanceof Error ? err.message.slice(0, 180) : "WEB_PUSH_FETCH_ERROR",
    };
  }
}
