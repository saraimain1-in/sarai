# Sarai Desk — Hotel Midway Pilot Deployment & Physical Test Runbook

This runbook takes **Sarai Desk** from local Docker verification to the live pilot at **Hotel Midway, Dhanaulti** on real Android phones.

> **Important Pre-Print Check:** Fix the live test hotel spelling (`"Midway resturant and guest house, Dhanolti"` → `"Midway Restaurant & Guest House, Dhanaulti"`) before printing physical A4 Room Wall QR sheets.

---

## 1. Hosted Supabase (`ap-south-1` Mumbai) Cutover

1. Create a new Supabase project in **`ap-south-1` (Mumbai)** and note the `<PROJECT_REF>`, URL, anon key, and service-role key.
2. Link and push all migrations (`0001`–`0029`):
   ```bash
   cd packages/supabase
   supabase link --project-ref <PROJECT_REF>
   supabase db push
   ```
3. Set Edge Function secrets:
   ```bash
   supabase secrets set \
     FCM_SERVICE_ACCOUNT_JSON='<single-line Firebase Admin service account JSON>' \
     DISPATCH_CRON_SECRET='<random-32-byte-hex>' \
     TELEGRAM_BOT_TOKEN='<optional Telegram bot token>' \
     GEMINI_API_KEY='<optional Gemini API key for menu OCR>' \
     GOOGLE_PLACES_API_KEY='<optional Google Places API key>'
   ```
4. Deploy Edge Functions:
   ```bash
   supabase functions deploy dispatch-notifications --no-verify-jwt
   supabase functions deploy menu-ocr
   supabase functions deploy places-search
   ```
   *(Note: `dispatch-notifications` enforces `x-sarai-cron-secret` or `service_role` authorization inside the function body.)*
5. Insert the two runtime config rows so the instant `pg_net` trigger and 1-minute retry sweep wake `dispatch-notifications` in `<2s`:
   ```sql
   INSERT INTO public.app_runtime_config (key, value) VALUES
     ('dispatch_notifications_url', 'https://<PROJECT_REF>.supabase.co/functions/v1/dispatch-notifications'),
     ('dispatch_cron_secret', '<SAME random-32-byte-hex>')
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
   ```
6. **Phone Auth Cutover (No Dev OTP in Prod — Founder Telegram OTP Hook):**
   - In **Supabase Dashboard → Authentication → Providers → Phone**, turn **Enable Phone provider** ON (do **not** leave `123456` enabled for real accounts).
   - In **Supabase Dashboard → Authentication → Hooks → Send SMS Hook**, click **Generate secret** and copy the `v1,whsec_...` value.
   - Set the three Edge Function secrets and deploy `send-sms-hook`:
     ```bash
     supabase secrets set \
       SEND_SMS_HOOK_SECRET='v1,whsec_<copied-from-dashboard>' \
       TELEGRAM_BOT_TOKEN='<your-bot-token>' \
       FOUNDER_TELEGRAM_CHAT_ID='<your-personal-telegram-chat-id>'

     supabase functions deploy send-sms-hook --no-verify-jwt
     ```
     *(Note: `send-sms-hook` verifies Supabase's Standard Webhooks HMAC-SHA256 signature on every request and enforces `+91`-only Indian mobile numbers.)*
   - Back in **Auth → Hooks → Send SMS Hook**, set the HTTPS URL to:
     `https://<PROJECT_REF>.supabase.co/functions/v1/send-sms-hook`
     and save. Now every login generates a real random 5-minute OTP and pings your Telegram (`🔐 Sarai Desk Login OTP`) so you can share it directly over call/WhatsApp with verified owners or nearby hotels.
   - **Scale / Automated Delivery Later:** Swap the single Telegram `fetch()` inside `packages/supabase/supabase/functions/send-sms-hook/index.ts` for **Meta WhatsApp Cloud API** or **MSG91** with **zero Android APK update**.
7. **Backup & Restore Drill:**
   - Set GitHub Actions secrets for `.github/workflows/nightly-db-backup.yml` using Supabase's **Session/Transaction Pooler** connection string.
   - Trigger one manual backup run and test restoring it to a scratch database once before Week 2.

---

## 2. Firebase Console Setup (Killed-App `USAGE_ALARM` Wakeup)

1. Create a Firebase project (free Spark plan is sufficient for FCM V1).
2. Add an **Android app** with exact package name: **`com.saraidesk.staff`**.
3. Download **`google-services.json`** and place it at:
   ```
   apps/staff-android/google-services.json
   ```
   *(Already gitignored in `.gitignore` — never commit this file! For EAS Cloud Builds, upload it as an EAS File Secret named `GOOGLE_SERVICES_JSON`.)*
4. Go to **Project Settings → Service Accounts → Generate new private key**. Minify that JSON onto one line and store it in Supabase Edge Function secret `FCM_SERVICE_ACCOUNT_JSON`.
5. `dispatch-notifications` automatically mints short-lived OAuth2 tokens via Deno Web Crypto (`crypto.subtle`) and sends **HIGH-priority data-only FCM V1 messages** so `SaraiFirebaseMessagingService.onMessageReceived()` always fires even when the phone is locked or the app is swiped away.

---

## 3. Build & Sideload Android `.apk`

### Option A — EAS Cloud Build (Recommended)
```bash
cd apps/staff-android
eas build --profile preview --platform android
```
Download the generated `.apk` and share it to Midway's Owner, Reception, and Kitchen phones over WhatsApp.

### Option B — Local Android Gradle Build (with `google-services.json` present)
```bash
cd apps/staff-android
pnpm run prebuild:android
cd android
./gradlew assembleRelease
```

---

## 4. Hotel Midway Physical Phone Test Script

Run this exact 5-minute check on **every** physical phone (especially Xiaomi HyperOS/MIUI, Vivo FuntouchOS, Oppo/Realme ColorOS):

1. Install the `.apk` and sign in with Phone OTP.
2. Open **Settings → Hardware Ringing & Device Readiness** and turn all 4 steps green:
   - Notification permission (`POST_NOTIFICATIONS`) + `orders_urgent_v1` / `owner_tripwire_v1` DND override enabled.
   - Battery optimization set to **Unrestricted**.
   - OEM **Autostart / Background Activity** enabled (crucial on Xiaomi/Vivo/Oppo/Realme).
   - Android 14/15 **Full-Screen Intent** permission granted.
3. Verify the phone's FCM token saved (`SELECT display_name, role, left(fcm_token, 12) FROM public.hotel_memberships WHERE hotel_id = '<MIDWAY_ID>';`).
4. **Swipe-kill Sarai Desk** from recent apps, **lock the phone screen**, and wait 60 seconds.
5. From another phone, place a test Room QR order (or trigger a vacant-room alert):
   - **Pass criteria:** Phone screen wakes within **<5 seconds**, looping `USAGE_ALARM` chime rings even if media/ring volume is muted, full-screen `/incoming-ring` takeover appears, and **SILENCE & ACKNOWLEDGE** stops the alarm cleanly.
6. Confirm a **downward checkout amendment** (`amend_stay_financials` shortening `planned_checkout_date`) immediately fires a Crimson `tariff_or_advance_reduced` alert to Owner devices.

---

## 5. `apps/guest-web` Cloudflare Workers Deploy & Phased Rollout

1. Deploy `apps/guest-web` from Linux/GitHub Actions CI (`@opennextjs/cloudflare` is most reliable on Linux) pointing your owned redirect domain `qr.<your-domain>` to the Worker.
2. Set Worker environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_ANON_KEY`
3. **Recommended Week 1 vs Week 2 Rollout:**
   - **Week 1 (Low-risk, core value):** Print & stick **Room Wall QRs** only. Run Desk Check-In, Room QR Food/Waiter Orders, Killed-App Ringing, and Vacant-Room Alerts. Watch alert volume for 48 hours (if Saturday check-in rush causes noise on vacant-room orders, tune to a 5–10 min grace window).
   - **Week 2 (After Week 1 is rock solid):** Print the public **Hotel Self Check-In QR** (`/checkin/<hotel_code>`) after adding Cloudflare Turnstile / WAF rate limiting. Note that migration `0029` + `0030` already run the daily **180-day `guest-kyc` metadata purge cron** (`0 22 * * *` UTC / `03:30 IST`), which nulls expired `stays` KYC paths and queues both expired stay files and abandoned 7-day self check-in uploads into `public.kyc_deletion_queue` for removal via the Supabase Storage API (`DELETE /storage/v1/object/guest-kyc`).
