import { describe, expect, it } from "vitest";
import {
  createVapidAuthHeader,
  decodeBase64Flexible,
  encodeBase64Url,
  encryptWebPushPayload,
  sendWebPushNotification,
} from "../../supabase/functions/dispatch-notifications/web-push";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeStandardBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function generateVapidTestPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwkPriv = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    publicKeyObj: pair.publicKey,
    publicKey: encodeBase64Url(rawPub),
    privateKey: jwkPriv.d!,
  };
}

async function generateSubscriberTestPair(format: "standard" | "base64url") {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const authSecretBytes = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(authSecretBytes);
  const encode = format === "standard" ? encodeStandardBase64 : encodeBase64Url;
  return {
    keyPair: pair,
    uaPublicBytes: rawPub,
    authSecretBytes,
    p256dh: encode(rawPub),
    authSecret: encode(authSecretBytes),
  };
}

async function decryptRfc8291(
  message: Uint8Array<ArrayBuffer>,
  subscriber: Awaited<ReturnType<typeof generateSubscriberTestPair>>,
): Promise<string> {
  const salt = message.subarray(0, 16);
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  const rs = view.getUint32(16, false);
  expect(rs).toBe(4096);
  const idlen = message[20]!;
  expect(idlen).toBe(65);
  const asPublicBytes = message.subarray(21, 21 + idlen);
  const ciphertext = message.subarray(21 + idlen);

  const asPublicKey = await crypto.subtle.importKey(
    "raw",
    asPublicBytes,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ecdhSecret = await crypto.subtle.deriveBits(
    { name: "ECDH", public: asPublicKey },
    subscriber.keyPair.privateKey,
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
    subscriber.uaPublicBytes,
    asPublicBytes,
  );
  const ikmBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: subscriber.authSecretBytes,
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
    ["decrypt"],
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(nonceBits) },
    cekKey,
    ciphertext,
  );
  const plainBytes = new Uint8Array(plainBuf);
  expect(plainBytes[plainBytes.byteLength - 1]).toBe(0x02);
  return textDecoder.decode(plainBytes.subarray(0, plainBytes.byteLength - 1));
}

describe("web-push RFC 8291 / RFC 8292 helper", () => {
  it("creates a verifiable ES256 VAPID Authorization header", async () => {
    const vapid = await generateVapidTestPair();
    const nowSec = 1_766_700_000;
    const header = await createVapidAuthHeader({
      endpoint: "https://fcm.googleapis.com/fcm/send/test-token-123",
      subject: "mailto:ops@saraidesk.in",
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      nowSec,
    });

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const jwt = match![1]!;
    const keyPart = match![2]!;
    expect(keyPart).toBe(vapid.publicKey);

    const [hB64, pB64, sB64] = jwt.split(".");
    expect(hB64 && pB64 && sB64).toBeTruthy();

    const claims = JSON.parse(textDecoder.decode(decodeBase64Flexible(pB64!))) as {
      aud: string;
      sub: string;
      exp: number;
    };
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.sub).toBe("mailto:ops@saraidesk.in");
    expect(claims.exp).toBe(nowSec + 12 * 3600);

    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      vapid.publicKeyObj,
      decodeBase64Flexible(sB64!),
      textEncoder.encode(`${hB64}.${pB64}`),
    );
    expect(verified).toBe(true);
  });

  it("encrypts and decrypts RFC 8291 aes128gcm payload with standard base64 and base64url keys", async () => {
    const payloadJson = JSON.stringify({
      title: "Chef Suggestion",
      message: "Your food is ready in the dining hall.",
      guest_alert_id: "00000000-0000-4000-8000-000000000001",
      url: "/c/midway101",
    });

    for (const fmt of ["standard", "base64url"] as const) {
      const sub = await generateSubscriberTestPair(fmt);
      const encrypted = await encryptWebPushPayload({
        payloadJson,
        p256dh: sub.p256dh,
        authSecret: sub.authSecret,
      });
      const decrypted = await decryptRfc8291(encrypted, sub);
      expect(decrypted).toBe(payloadJson);
    }
  });

  it("classifies 201 as ok, 410/404 as permanent+gone, and 503 as retryable", async () => {
    const vapid = await generateVapidTestPair();
    const sub = await generateSubscriberTestPair("standard");
    const subscription = {
      id: "sub-1",
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      p256dh: sub.p256dh,
      auth_secret: sub.authSecret,
    };

    const okRes = await sendWebPushNotification({
      subscription,
      payload: { title: "Hi", message: "Test" },
      vapid: {
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
        subject: "mailto:ops@saraidesk.in",
      },
      fetchImpl: async (url, init) => {
        expect(url).toBe(subscription.endpoint);
        const headers = new Headers(init?.headers);
        expect(headers.get("Content-Encoding")).toBe("aes128gcm");
        expect(headers.get("Content-Type")).toBe("application/octet-stream");
        expect(headers.get("Authorization")).toMatch(/^vapid t=.+, k=.+$/);
        expect(headers.get("Urgency")).toBe("high");
        expect(init?.body).toBeInstanceOf(Uint8Array);
        return new Response("", { status: 201 });
      },
    });
    expect(okRes).toEqual({ ok: true, permanent: false, gone: false, status: 201 });

    for (const status of [404, 410] as const) {
      const goneRes = await sendWebPushNotification({
        subscription,
        payload: { title: "Hi", message: "Test" },
        vapid: {
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
          subject: "mailto:ops@saraidesk.in",
        },
        fetchImpl: async () => new Response("expired", { status }),
      });
      expect(goneRes.ok).toBe(false);
      expect(goneRes.permanent).toBe(true);
      expect(goneRes.gone).toBe(true);
      expect(goneRes.status).toBe(status);
    }

    const retryRes = await sendWebPushNotification({
      subscription,
      payload: { title: "Hi", message: "Test" },
      vapid: {
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
        subject: "mailto:ops@saraidesk.in",
      },
      fetchImpl: async () => new Response("busy", { status: 503 }),
    });
    expect(retryRes.ok).toBe(false);
    expect(retryRes.permanent).toBe(false);
    expect(retryRes.gone).toBe(false);
    expect(retryRes.status).toBe(503);
  });
});
