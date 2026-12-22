---
description: Core product context, business logic, system architecture, and milestone plan for Sarai Desk (Phase 1 MVP).
---

# Sarai Desk — Project Context & Master Engineering Instructions

## 1. What We Are Building & Why

We are building **Sarai Desk** (Phase 1 / App 1 of the **Sarai** hospitality stack), an operational room-desk, digital in-room QR intercom, and front-desk anti-pilferage system built for small, independent Indian hill-station hotels (4 to 25 rooms).

- **Live Pilot Property:** **Hotel Midway, Dhanaulti, Uttarakhand** (10 rooms), expanding across the Buranskhanda – Dhanaulti – Kanatal – Chamba corridor.
- **Why Traditional Hotel PMS Fails Here:** Small hill-station owners refuse monthly SaaS fees for manual tasks and avoid formal GST/accounting billing software that conflicts with physical registers. Sarai Desk stays completely out of tax/accounting books.
- **Core Problems We Solve:**
  1. **Front-Desk Cash Pilferage:** Reception staff renting vacant rooms to cash walk-ins off-register, short-ringing room tariffs, reselling stale occupied rooms, or pocketing return-code discounts while owners are away.
  2. **Zero Remote Visibility:** Owners having to call reception every night for occupancy and checkout counts.
  3. **Broken Room-Service Intercoms:** Missed/misattributed tea, food, heater, and waiter calls.
  4. **OTA Dependency (23.6%+ Effective Cut):** Converting MakeMyTrip/Booking.com and walk-in guests into a direct repeat database via tracked checkout Return Codes and DPDP-compliant WhatsApp opt-in (feeding our future Phase 2 marketplace, **Sarai Direct**).

## 2. Monorepo Surfaces (`pnpm` + `Turborepo`)

1. `apps/staff-android`: **Expo SDK 58 Stable (`expo@^58.0.0`, React Native `0.88`)** using **Expo Prebuild (CNG)** + a small local Kotlin ForegroundService module + `@notifee/react-native`. Builds ONE single role-routed Android `.apk` (sideloaded at Midway, JS OTA via `eas update`, native APK self-updater via `app_releases` table) serving three roles: **Owner**, **Front Desk**, and **Kitchen**.
2. `apps/guest-web`: **Next.js (`^16.5.2` App Router)** deployed on **Cloudflare Workers** via `@opennextjs/cloudflare` (NEVER Vercel Hobby, which prohibits commercial use). Serves the zero-install Guest Wall QR webapp (`< 80 KB` initial load budget for weak hill-station 4G). Physical wall QR stickers point to an owned redirect domain (`https://qr.<our-domain>/c/<shortCode>`) via a shortlink router so printed stickers never change.
3. `apps/founder-admin`: **Next.js (`^16.5.2`)** internal Founder Control Plane running strictly on `localhost:3001` during Phase 1 (Ad Studio, Hotel Habit Health, Tripwire Analytics, and DPDP-separated `platform_guests` Corridor Vault).
4. `packages/shared`: Generated Supabase TypeScript types, shared `Zod` schemas, design tokens, and the ~70-item Hill-Station Starter Menu Catalog.
5. `packages/supabase`: PostgreSQL migrations (`ap-south-1` Mumbai), strict Row-Level Security (RLS), atomic PL/pgSQL RPCs, `pg_cron` jobs, Edge Functions (FCM V1 high-priority push, Multi-Owner Telegram Bot fan-out, Gemini Vision Paper Menu OCR), and nightly GitHub Action `pg_dump` backups to Cloudflare R2.

## 3. Roles, Auth & Visibility Boundaries

- **Multi-Tenant Additive Memberships:** Global `users` table + `hotel_memberships (user_id, hotel_id, role, status)`. Multiple Owners per hotel are supported (each with independent FCM + Telegram alert preferences). Inviting staff adds a hotel without removing their previous hotels unless explicitly `revoked`.
- **Authentication:**
  - **Owners:** Mobile OTP login (Firebase Phone Auth free tier for pilot `<10 SMS/day` with `+91`-only region lock; pluggable `AuthOtpProvider` ready for Meta WhatsApp Cloud API Auth at scale) + mandatory Recovery Email & 8-char hashed Recovery Code for SIM-loss recovery.
  - **Front Desk & Kitchen:** NO SMS OTP at install. Owners generate a 6-digit 15-minute Device Pairing Code + 4-digit daily PIN bound to `hotel_memberships.id` (instant revocation on staff removal).
- **Strict Role Isolation:**
  - **Owner:** Sees `LOGGED REV.` (explicitly labeled _logged_, never _collected_) · `ROOMS` · `ORDERS` snapshot; Crimson Tripwire Alerts; 2xN Room Matrix (`2x5` for Midway); 30/60/90-day Forensic Calendar Log (`Log` tab); Menu/Room/Floor-Rate/Staff settings; below-rooms native sponsor card.
  - **Front Desk:** Sees `ROOMS` · `BOOKINGS` (`1 Today / at 2:00 PM` -> `2 / tomorrow` -> `0 / + add booking`) · `ORDERS`. **NEVER sees revenue totals, Crimson Tripwire Alerts, or Owner Calendar Logs.** Can check in, checkout, add upcoming bookings with `Advance Paid (UPI/Cash/OTA Prepaid)`, shift rooms (`103 -> 102`), toggle Master Night Lock (`Accepting Live Orders: ON/OFF`), edit menu/stock, and rename room labels (logged). Offline-capable via `expo-sqlite` FIFO mutation queue.
  - **Kitchen:** Distraction-free KDS. Sees `NEW ORDERS` · `PREPARING` · `DONE TODAY` snapshot, live food cards, morning pre-order strip, and 1-tap `Out of Stock` + `Turn all back on`. **Zero ads, zero room matrix, zero guest phone numbers or tariffs.**
  - **Guest (Wall QR Webapp):** Read-only scan triggers zero alert. First interactive action (`Wi-Fi copy`, `Call Waiter`, or `Place Order`) asks once for `Name + 10-digit WhatsApp` + **unchecked-by-default** DPDP marketing opt-in. Features Zomato-style menu UX, 20-min `Nudge Desk` button, and Night Lock morning slot pre-ordering (`7:30 AM - 9:30 AM`) with emergency reception call link.

## 4. Non-Negotiable Anti-Pilferage & Operational Rules

1. **Grace Window & Noise Control:** Unregistered QR action on a `vacant` room immediately serves the guest and nudges Front Desk (`Room 104 active on QR — complete check-in`), starting a configurable **10-minute grace timer** (`pending_grace`). If checked in within 10m, log quietly as `info`; if still vacant after 10m, escalate to Crimson Owner Alert + FCM + Telegram. Deduplicate multiple actions per room into ONE open incident, and provide 1-tap **"False Alarm — Whitelist Phone"** (staff phones auto-whitelisted).
2. **Loophole Closures:**
   - **Seasonal Floor Rates:** Per-room/tier floor tariffs (`off_season` / `peak_season`); check-ins below floor succeed for Desk while firing a silent `below_floor_tariff` Owner alert.
   - **Short-Stay (`<8h`), Overstay & Phone Mismatch:** Checkout `<8h` triggers `short_stay_under_8h` alert. QR phone mismatch on an occupied room logs a soft amber notice during stay dates, escalating to critical crimson if past planned checkout cutoff (`overstay_or_resold_room`).
   - **Zero-Scan Sticker Tamper Check:** Flag rooms with 3 consecutive occupied stays (`>=12h`) having zero QR scans, or staff shifts exceeding 70% zero-scan stays.
   - **No Hard Deletes & Guarded Edits:** Front Desk cannot `DELETE` stays, bookings, orders, or rooms. Lowering tariff/advance, redeeming a Return Code (same-day blocked), changing menu prices, or renaming room labels writes immutable entries to `hotel_activity_logs`.
   - **Offline Backfill Audit:** Offline check-ins record both `client_recorded_at` and `server_received_at`; deltas `>5 minutes` stamp `is_backfilled = true` visibly for the Owner.

## 5. Build Execution Workflow

Always follow **Plan -> Review -> Execute** in strict milestone order:

- **Step 0A:** Android Persistent Ringing (`USAGE_ALARM` loop + Android 14/15 `USE_FULL_SCREEN_INTENT` + Xiaomi/Vivo/Oppo/Realme 4-step battery wizard + `eas update`) hardware spike APK.
- **Step 0B:** Monorepo scaffold + complete Supabase schema, RLS, RPCs, `pg_cron` grace escalator, and R2 backup workflow.
- **Step 1:** Owner App Part A (OTP + Recovery setup, Multi-Hotel Hub, `2xN` custom rooms, Floor Rates, 70-item Starter Catalog + Gemini Vision Menu OCR, A4 QR PDF print, Staff Pairing/PIN generator).
- **Step 2:** Front Desk & Kitchen App (PIN pairing, Snapshots, Walk-in & Upcoming Bookings + Advance, Room Shift, Checkout + Return Code `wa.me`, SQLite offline queue, Night Lock, Kitchen KDS & Stock).
- **Step 3:** Guest Wall QR Webapp (`qr.` shortlink worker + `<80 KB` menu, Wi-Fi, Call Waiter, Night pre-orders).
- **Step 4:** Owner App Part B (Live Tripwire Queue, Whitelisting, Multi-Owner Telegram fan-out, 30/60/90-day Forensic Calendar Log).
- **Step 5:** Local Founder Dashboard (`localhost:3001` Ad Studio + Habit Health + DPDP Traveler Vault).

## 6. Engineering & UX Autonomy

Treat visual references in `docs/design-refs/` and UI layouts as baseline starting points, not rigid constraints. Whenever you see a measurably better UX pattern, cleaner state model, or faster mobile interaction that still respects our core security/pilferage invariants and non-serif `0px` design language, surface the improvement in your Plan before executing.
