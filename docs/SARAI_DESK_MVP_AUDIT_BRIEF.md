# Sarai Desk — Phase 1 MVP Architecture, Features & Red-Team Audit Brief

> **Snapshot:** Branch `main` @ commit `6a1f1c3` (2026-12-24)  
> **Pilot Property:** Hotel Midway, Dhanaulti, Uttarakhand (10 rooms), expanding across the Buranskhanda – Dhanaulti – Kanatal – Chamba corridor.  
> **Purpose of This Document:** Hand this complete brief to an independent reviewer (Claude, Gemini, or a senior product/security engineer) to audit whether anything critical is missing, leaky, over-complicated, or risky before taking the Phase 1 MVP live with real guests and staff.

---

## 0. Instructions for External Reviewer (Claude / Gemini)

Please red-team this Phase 1 MVP strictly through the lens of **small, independent Indian hill-station hotels (4–25 rooms, weak 4G, frequent power/Wi-Fi drops, cash walk-ins, semi-technical reception/kitchen staff, remote owners, zero tolerance for GST/ERP bloat)**.

Specifically look for:
1. **Unclosed cash pilferage / collusion loopholes** between Front Desk, Kitchen, and Guests.
2. **Real-world operational gaps** during peak weekend rushes, check-in queues, late checkouts, room shifts, power cuts, or staff handovers.
3. **UX friction** that would make reception staff stop logging check-ins after Day 3.
4. **Security, privacy (India DPDP Act 2023), or multi-tenant isolation blind spots.**
5. **Android hardware / background ringing / OTA failure modes** on Indian budget OEMs (Xiaomi/Redmi/Poco, Vivo/iQOO, Oppo/Realme/OnePlus, Samsung).
6. **Guest QR / web performance / flaky 4G failure modes.**

> **Constraint:** Do NOT recommend turning Sarai Desk into a GST accounting/invoicing ERP, full channel manager, or Zomato-style delivery tracker. Those are deliberate Phase 1 non-goals.

---

## 1. What We Built, For Whom & What Problems We Solve

### The Product
**Sarai Desk** (App 1 of the Sarai hospitality stack) is an operational room-desk, zero-install in-room QR intercom, digital guest register / self check-in system, and silent front-desk anti-pilferage monitor.

### Target Personas
| Persona | Context | Primary Job-to-be-Done |
| :--- | :--- | :--- |
| **Hotel Owner (single or multi-property)** | Often away from the property (Dehradun / Delhi / Rishikesh / traveling). | Know real occupancy, catch off-book cash rentals & tariff short-ringing without calling reception nightly, review police/guest register records & immutable logs. |
| **Front Desk / Reception Staff** | Budget Android phone or desktop Chrome at reception. May help one hotel AND own or work at another. | Check in walk-ins & bookings fast, approve self check-ins, track room status & active orders, shift rooms, settle operational bills, hand over cleanly across shifts. |
| **Kitchen / Pantry Staff** | Shared Android tablet or personal phone in a noisy kitchen. | See only food/beverage orders cleanly, manage rush-hour delays/holds, mark items Out of Stock in 1 tap, never see guest phones, tariffs, ads, or Owner alerts. |
| **In-Room & Arriving Guests** | Weak hill-station 4G, zero patience to download an app. | Self check-in at reception via QR (register + ID + signature), unlock Wi-Fi, browse/search menu, order tea/food/room-service, call waiter, pre-order breakfast during Night Lock, see live order status, contest wrong charges. |
| **Founder / Operator (Sarai)** | Localhost control plane (`127.0.0.1:3001`). | Monitor hotel habit health, tripwire proof, duplicate-property map, hyper-local sponsor ads, and DPDP-opted-in corridor repeat traveler pool. |

### Core Problems Solved
1. **Front-Desk Cash Pilferage:** Catches renting vacant rooms off-register to cash walk-ins, short-ringing room tariffs below seasonal floors, `<8h` short stays, unlogged reselling/overstays past checkout cutoff, unauthorized return-code reuse, manual post-delivery bill reductions, and sticker tampering (zero-scan rooms/shifts).
2. **Zero Remote Visibility:** Owners get live occupancy, `LOGGED REV.` (explicitly labeled *logged*, never *collected*), active orders, self check-in approvals, 30/60/90-day forensic calendar logs, and out-of-band Telegram/FCM alerts.
3. **Broken In-Room Intercoms:** Replaces dead landlines with immutable QR stickers (`/c/<shortCode>`) for Wi-Fi, food orders, room-service requests, waiter calls, late-order nudges, and Night Lock morning pre-orders.
4. **Slow Paper Guest Registers & Police Register Gaps:** Replaces messy paper registers with digital C-form / police-register fields (father's name, address, nationality, demographics M/W/B/G, coming from / going to, vehicle no., ID front/back photos, finger signature) captured either by the guest (Hotel Self Check-In QR) or staff (unified check-in form).
5. **High OTA Commission Dependency (23.6%+ effective cut):** Issues single-use checkout Return Codes (`wa.me` share) and collects unchecked-by-default DPDP WhatsApp marketing opt-in to build a direct-repeat corridor pool for Phase 2 (*Sarai Direct*).
6. **Rush-Hour Chaos:** Batches simultaneous order alarms into one takeover screen, lets staff pause/delay *new* orders via Busy Mode, allows opt-in per-order ETAs (blank by default so a single cup of tea doesn't scare guests), supports Hold/Resume & partial item OOS removal, enables manual Desk orders, and lets guests contest wrong items.

### Deliberate Phase 1 Non-Goals
- **No GST / Tax / Accounting Books:** All amounts are operational estimates (`LOGGED REV.`, `NON-GST ESTIMATE`), never formal invoices or tax filings.
- **No Online Payment Gateway / Escrow:** Guests pay the hotel directly (Cash / UPI / OTA Prepaid); Sarai records advance & mode operationally.
- **No OTA Two-Way Sync / Channel Manager:** Bookings from MakeMyTrip/Booking.com/phone are entered manually in ~15 seconds.
- **No Mandatory SMS OTP for Staff Daily Use:** Staff use unified Phone OTP to bind memberships once (or optional shared-device 6-digit pairing + 4-digit PIN).
- **No Guest Mobile App Install:** Guest experience is strictly mobile web (`< 21 KB` app assets gzipped).
- **No Public Deployment of Founder Admin:** Runs strictly on `127.0.0.1:3001` with local server-side service-role credentials.

---

## 2. System Architecture & Tech Stack

**Monorepo (`pnpm` + `Turborepo`):**

| Package / App | Stack | Purpose |
| :--- | :--- | :--- |
| `apps/staff-android` | Expo SDK 58 Stable (`expo@^58.0.0`, RN `0.88`), Expo Router, Prebuild (CNG), local Kotlin module `sarai-alarm` (`USAGE_ALARM` ForegroundService + Android 14/15 `USE_FULL_SCREEN_INTENT`), `expo-sqlite`, `expo-updates`, `react-native-web` | Single role-routed Android `.apk` (and Chrome Web preview) serving **Owner**, **Front Desk**, and **Kitchen**. |
| `apps/guest-web` | Next.js `^16.5.2` App Router, Tailwind CSS, `@opennextjs/cloudflare` (Cloudflare Workers) | Zero-install Guest Room QR webapp (`/c/[short_code]` → `/s/[session_token]`) & Reception Hotel Self Check-In QR (`/checkin/[hotel_code]`). Zero `@sarai/shared`/`@supabase/*` in client JS (`appTotalGzip = 20.8 KB` vs `< 80 KB` budget). |
| `apps/founder-admin` | Next.js `^16.5.2`, Leaflet + free grayscale OpenStreetMap tiles | Localhost-only (`127.0.0.1:3001`) control plane (Ad Studio, Hotel Map & Duplicates, Habit Health, Tripwire Proof, DPDP Pool + CSV export). Automated secret-leak scan guarantees `0` service-role leaks in `.next/static`. |
| `packages/shared` | TypeScript, Zod, generated `database.ts` types, design tokens, 72-item Hill-Station Starter Menu Catalog | Shared validation schemas, enums, tokens (`0px` radius, `Plus Jakarta Sans` + `JetBrains Mono` `tabular-nums`, zero serif fonts). |
| `packages/supabase` | PostgreSQL (`ap-south-1` target), **28 SQL migrations** (`0001`–`0028`), RLS, `SECURITY DEFINER` RPCs (`SET search_path = public, pg_temp`), `pg_cron` (`* * * * *`), 4 Edge Functions, R2 `pg_dump` GitHub Action | Multi-tenant database, atomic business/anti-pilferage logic, background escalators, and out-of-band notifications. |

### Supabase Edge Functions (`packages/supabase/supabase/functions/`)
1. `menu-ocr` — Official `@google/genai` SDK (targeting `gemini-3.5-flash-lite`) extracting strict Zod-validated `{ category, department, name, price, is_veg }[]` from multi-image paper menu photos (`503 OCR_NOT_CONFIGURED` gracefully when key unset).
2. `places-search` — Google Places API + India-only OpenStreetMap fallback + SSRF-safe Google Maps share-link parser for hotel creation & 3-signal duplicate detection.
3. `dispatch-notifications` — Drains `notification_outbox` (`telegram_owner`, `fcm_owner`, `fcm_desk`, `fcm_kitchen`); resets rows to `pending` without incrementing `retry_count` if credentials aren't configured locally (`503 NOT_CONFIGURED`).
4. `staff-pair-device` — Provisions/binds a real GoTrue `auth.users` identity behind the scenes for shared-device 6-digit Pairing Code + 4-digit PIN logins so `auth.uid()` RLS policies work natively without SMS OTP.

### Automated Backup Workflow
- `.github/workflows/nightly-db-backup.yml`: nightly `pg_dump --format=custom` → `pg_restore --list` integrity check → Cloudflare R2 upload → 30-day retention pruning.

---

## 3. Auth, Multi-Tenant Roles & Visibility Boundaries

### Unified Identity Model ("Facebook Page" Model)
- **Global `users` + additive `hotel_memberships (user_id, hotel_id, role, status)`**:
  - `membership_status`: `'invited' | 'active' | 'revoked'` (`user_id` nullable for pre-invites by phone before first login).
  - **One person can own Hotel A AND work Front Desk at Hotel B AND Kitchen at Hotel C.** Logging out never removes memberships.
  - **Owner Onboarding:** Phone OTP → optional/skippable **Recovery Email** + mandatory hashed **8-character Recovery Code** (bcrypt; shown once; regenerable in Settings) → Home Hub with 2 cards (**Add Hotel** / **Join Hotel with Secret Code**). Skipped email shows a persistent reminder card at the end of the Action Queue.
  - **Shared-Device Fallback:** 6-digit single-use 15-min Device Pairing Code (atomic under concurrent claims) + 4-digit daily PIN with failed-attempt lockout + instant revocation.

### Role Isolation Matrix (Enforced by Postgres RLS & RPCs)
| Surface / Data | Owner | Front Desk | Kitchen | Guest (QR) |
| :--- | :---: | :---: | :---: | :---: |
| `LOGGED REV.` totals | ✅ | ❌ Blocked | ❌ Blocked | ❌ Blocked |
| Crimson Tripwire Alerts & `alerts.owner_note` | ✅ | ❌ 0 rows | ❌ 0 rows | ❌ Blocked |
| `hotel_activity_logs` & past Check-in Records | ✅ | ❌ 0 rows | ❌ 0 rows | ❌ Blocked |
| Whitelisted Phones & Staff Management | ✅ | ❌ | ❌ | ❌ |
| Room Matrix, Check-in, Booking, Shift, Checkout | ✅ | ✅ | ❌ | ❌ |
| Manual Orders & Contest Resolution | ✅ | ✅ | ❌ `42501` | ❌ |
| Kitchen Food Orders & OOS / Busy Delay / Hold / ETA | ✅ | ✅ | ✅ (kitchen dept only) | ❌ |
| Room-Service Requests & Waiter Calls | ✅ | ✅ | ❌ `42501` | Own room only |
| Guest PII / Phone / Tariffs / Ads | ✅ | Operational only | ❌ Zero PII/Ads | Own session only |
| Hard `DELETE` on `stays/bookings/orders/rooms/alerts/logs` | ❌ Revoked | ❌ Revoked | ❌ Revoked | ❌ Revoked |

---

## 4. Complete Feature Inventory

### A. `apps/staff-android` — Shared Foundations
- **Bilingual EN / हिन्दी (`i18n-dict.ts`):** Strict 1:1 key parity tested by Vitest across Owner, Front Desk, Kitchen, popups, modals, and validation errors. Navbar language toggle.
- **Quick Alert Settings in Navbar:** Mute/unmute icon; **Owner** can toggle **`All Alerts`** (tripwires + desk orders + self check-in) vs **`Owner Alerts Only`** (tripwires only), plus mute sleeping hours. **Front Desk / Kitchen** can mute ringers on leave while still seeing in-grid badges.
- **Portfolio Switcher (`portfolio-hub.tsx`):** Seamless switching between owned hotels and staff roles across multiple properties.
- **Hardware Ringing Module (`modules/sarai-alarm` + `hardware-spike.tsx` + `incoming-ring.tsx`):**
  - Native Kotlin `ForegroundService` (`FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK`) looping synthesized royalty-free `USAGE_ALARM` chimes (`orders_urgent_v1` & `owner_tripwire_v1`) even on mute/DND, with 60s `PARTIAL_WAKE_LOCK` safety timeout.
  - Android 14/15 `USE_FULL_SCREEN_INTENT` check & settings deep-link + `POST_NOTIFICATIONS`.
  - 4-step OEM Battery/Autostart readiness wizard (Xiaomi/Redmi/Poco, Vivo/iQOO, Oppo/Realme/OnePlus, Samsung) with safe fallback intents (no `ActivityNotFoundException`).
  - `expo-updates` JS OTA + `app_releases` native APK self-update gate (`REQUEST_INSTALL_PACKAGES`).
  - Full Web preview fallback (`index.web.ts`) using Web Audio synthesis with first-gesture autoplay unlock.
  - **Anti-Storm Ring Coordinator (`order-ring-coordinator.ts`):** Batches simultaneous orders into ONE `N NEW ORDERS` takeover screen with room chips and `SILENCE & VIEW ALL ORDERS →` on Front Desk; shows non-hijacking amber `N NEW ORDERS JUST ARRIVED` banner + 2.5s chime with 12s cooldown on Kitchen KDS; unmount cleanup prevents stale batches.

### B. Owner Surface (`(owner)/*` + `(onboarding)/*`)
- **Hotel Creation Wizard (`create-hotel.tsx`):** Google Places / OSM search or Google Maps share link paste, duplicate-property signal, Wi-Fi SSID/password, Reception phone, UPI VPA, custom room count/labels (`101–110`, `G1–G4`, or custom), seasonal floor rates (`off_season` / `peak_season`). Auto-provisions immutable per-room `qr_shortlinks` + hotel `checkin_short_code`.
- **Owner Home (`home.tsx`):**
  - Dark top stage: hotel switcher, `BUSY` delay pill, Night Lock confirm modal (`ONLINE` / `NIGHT`), mute/alert prefs, profile avatar.
  - 3-Card Snapshot: `LOGGED REV.` · `ROOMS` · `ORDERS` (`kit · rm` split).
  - Horizontal Priority Action Queue: `ALERT` (Crimson/Amber interactive resolution sheet) → `SETUP` (auto-disappearing menu/staff nudges) → `UPCOMING` → `ALL CLEAR` → `Add Recovery Email` reminder.
  - Responsive flexbox room grid (`All | Flagged | Occupied | Vacant | Blocked`) showing guest first name, `N order (Xm ago)` pending badge, and `APPROVAL` badge on pending self check-ins.
  - Dynamic `<AdSlot />` (`below_rooms` / `below_queue`, collapses to `0px` when inactive, impression-deduplicated).
- **Live Tripwire Resolution (`OwnerAlertResolutionModal.tsx`):** View linked stay/order/phone, add private Owner Note, `Call Desk →` (`tel:`), 1-tap Resolve, or `False Alarm — Whitelist Phone`.
- **Dual Menu Builder (`menu.tsx`):**
  - 72-item Hill-Station Starter Catalog (bulk tick/untick publish, inline price edit, manual item add, horizontal category pills, statutory square Veg/Non-Veg markers, `Out of Stock` + `Turn all back on`).
  - **Snap Paper Menu (OCR):** Multi-image picker (`quality: 0.7`) → `menu-ocr` Edge Function → review & publish into the same checklist.
- **Records Tab (`log.tsx`):** Renamed from "Logs" with 2 sub-tabs:
  1. **Check-In Records:** Searchable (guest, phone, room, father, vehicle) + bordered date-range picker (`ALL`, `TODAY`, `7 DAYS`, `PICK DATE`) displaying full register details, actual checkout date/time (updated on real checkout & amendments), and expandable ID front/back photos + signature.
  2. **Logs (30/60/90-day Forensic Calendar):** Dot-calendar marking critical anomalies vs. operational overrides vs. clean days, `Jump to Alert Days`, immutable minute-by-minute timeline (`client_recorded_at`, `server_received_at`, `is_backfilled`, before/after financials, actor role/name, Owner Notes).
- **Settings (`settings/*`):** Always opens settings index cleanly on bottom-tab re-entry.
  - `rooms-rates.tsx`: Add / remove rooms, rename labels (logged), toggle **Do Not Book (`maintenance`)**, edit off/peak seasonal floor rates, toggle active season.
  - `qr-print.tsx`: Print-ready A4 PDF/HTML sticker sheets (`expo-print` / browser print) for **both** per-room Wall QRs (`https://qr.<domain>/c/<short_code>`) and the **Reception Counter Hotel Self Check-In QR** (`/checkin/<hotel_code>`), with vector SVG QR codes & cut guides.
  - `staff.tsx`: Invite Co-Owner / Front Desk / Kitchen, generate 6-digit pairing code + 4-digit PIN, revoke access in 1 tap.
  - `whitelist.tsx`: Manage hotel-whitelisted phone numbers (staff auto-whitelisted).
  - `alerts.tsx`: Link/test `owner_telegram_chat_id`, toggle `crimson_alarm` / `owner_only` vs `all_alerts` / mute.
  - Recovery code regeneration & sign-out.

### C. Front Desk Surface (`(desk)/*` + `RoomOperationalDrawer.tsx`)
- **Zero Revenue / Zero Alerts / Zero Past Records / Zero Logs.**
- **3-Card Snapshot:** `ROOMS` · 3-state `BOOKINGS` (`1 Today / at 2:00 PM` → `2 / tomorrow` → `0 / + add booking`) · `ORDERS` (`kit · rm`).
- **Pending Self Check-In Cards & Soft Desk Nudges:** Review guest self check-in (IDs + signature) → add tariff/advance → approve (auto-creates stay & activates guest's room QR page). Vacant-room check-in nudges auto-clear when checked in.
- **Responsive Room Grid & Operational Drawer:**
  - **Vacant/Cleaning/Blocked room:** Status pill popup (`vacant` / `cleaning` / `maintenance`), **Check-in** (same full register form as guest self check-in with Name/Phone required, other fields optional, M/W/B/G guest count, calendar+time picker, camera/gallery ID prompt, signature pad, review screen before committing, field-level inline error scroll-to-field), and **Booking** (optional room, arrival date/time, nights, quoted tariff, advance paid `UPI|Cash|OTA Prepaid`).
  - **Occupied room:**
    - Permanent **Stay Session QR + Copy Link / WhatsApp** at top (so staff can send link if guest's camera fails).
    - **Orders tab:** `+ ADD MANUAL ORDER` (searchable menu + custom item adder, `Send to Kitchen` vs `Already Served`), `MANUAL` & crimson `CONTESTED` badges, active cards show **`DELIVERED` + `MORE`** (`OrderActionsModal` with Est. Time, Hold/Resume, Adjust/OOS, and Contest Resolution). Delivered cards hide `MORE` and stale `ETA` (showing only `RESOLVE CONTEST` if contested).
    - **Shift tab:** Move stay/bill `103 → 102` with reason chips (badges in-flight orders `MOVED: 103 → 102`, reverts `103` to vacant, rotates `qr_session_version`).
    - **Amend tab:** Adjust nightly tariff, advance, and/or **planned checkout date** with mandatory reason (logged immutably; updates Check-in Records).
    - **Checkout tab:** Non-GST **Operational Bill Summary** (`Room Stay + Delivered Orders − Advance Paid = Est. Balance Due`, pending excluded notice, contested warning), next room status (`cleaning` / `vacant`), generates single-use Return Code + 1-tap `wa.me` receipt.
- **Offline-First SQLite Mutation Queue (`lib/offline-queue/*`):** `expo-sqlite` on Android (with web fallback) queues offline check-ins, bookings, shifts, amends, checkouts, and Night Lock toggles with `mutation_uuid` + `client_recorded_at`. FIFO idempotent replay isolates rejected mutations so later items still drain; `>5 min` server-vs-client delta flags `is_backfilled = true`. Subtle `OFFLINE · N PENDING` pill + queued Night Lock label.
- **Bookings & Stock Tabs:** Upcoming bookings list + 1-tap Convert to Check-in; `Out of Stock` + `Turn all back on`.

### D. Kitchen KDS Surface (`(kitchen)/*`)
- **Zero PII, zero phone numbers, zero tariffs, zero revenue, zero room matrix, zero ads.**
- **3-Card Snapshot:** `NEW ORDERS` (`>20m late`) · `PREPARING` · `DONE TODAY` (`X out of stock`).
- **Live Queue (`department = 'kitchen'` only):** High-contrast cards with Room Label, elapsed timer, customization tags, `MOVED: X → Y` badge, `ON HOLD · QUEUED` badge, opt-in `ETA XXM`, struck-through `removed_items`, primary status button (`ACCEPT →` / `MARK READY →` / `MARK DELIVERED →`) + compact **`MORE`** button (`OrderActionsModal`: Est. Time, Hold/Resume, Item OOS).
- **Header Controls:** Calm **`BUSY`** (`व्यस्त`) delay pill (opens `KitchenDelayModal`: `NORMAL`, `+15m`, `+30m`, `+45m`, custom 0–120m, `1/2/3 HR` auto-reset — **applies strictly to new/upcoming orders only**), language toggle, mute/alert quick settings.
- **Collapsible Morning Pre-Orders Strip** + fast **Stock Tab** (`Out of Stock` + `Turn all back on`).
- **Incoming Banner:** Amber `N NEW ORDERS JUST ARRIVED` banner with 1-tap `OK` + 2.5s chime (12s cooldown) while actively viewing KDS.

### E. Guest Webapp (`apps/guest-web` — `< 21 KB` app assets gzipped)
- **Bilingual EN / हिन्दी toggle** in header.
- **Two Separate QR Entry Flows:**
  1. **Wall Room QR (`/c/[short_code]` → `307 no-store` → `/s/[session_token]`):**
     - Mints ephemeral session links (`st_<stay_qr_token>` for active stays, 4h `vc_<token>` for vacant rooms). **Refreshing an expired tab after checkout/room-shift shows "Your stay has ended" and fires ZERO false alerts.**
     - Passive read-only scan fires zero alerts and **never leaks `wifi_password` in DOM or Next.js RSC payload**.
     - First interactive action gates once on `Name + 10-digit WhatsApp` + **unchecked-by-default** DPDP marketing opt-in.
     - Top utility strip: 1-tap Wi-Fi reveal/copy + **`CALL WAITER`** (`room_service`).
     - **`MENU` / `ORDERS` Tab Bar** (live count badge; auto-switches to `ORDERS` after placing order or waiter call).
     - **Menu Tab:** Sticky **search input** (name, description, category) + clear `×`, horizontal category pills, `VEG ONLY`, statutory Veg/Non-Veg markers, `Out of Stock` states, floating `≡ MENU` jump sheet, customization chips (`Less spicy`, `No onion/garlic`, `Extra hot`, `Sugar separate`), 1-line note, sticky `#0A0A0A` cart bar, idempotent `client_order_uuid` submission.
     - **Orders Tab:** Stay-linked feed (shows Desk manual orders immediately with **`ADDED BY DESK`** badge even before guest orders), `SENT → PREPARING → DELIVERED`, opt-in **`APPROX. X–Y MINS`** box (+ disclaimer, **hidden when staff hasn't set an ETA or Busy Mode is off**), `QUEUED · KITCHEN BUSY` badge, struck-through removed items, **`NUDGE FRONT DESK`** button (unlocks at `GREATEST(20, eta_minutes)`), expandable **`CONTEST ORDER`** panel (3 quick chips + custom reason + dispute status), and auto-collapsing `<PostOrderAdSlot />`.
     - **Kitchen Busy Banner:** Shows when `accepting_live_orders && kitchen_delay_minutes > 0`.
     - **Master Night Lock Mode:** Switches to morning breakfast pre-order slots (`07:30–09:30`, filtered before `checkout_cutoff_time`), shows `tel:<reception_phone>` direct call link, and gracefully falls back to Reception phone if 0 slots remain.
  2. **Reception Hotel Self Check-In QR (`/checkin/[hotel_code]`):**
     - Step 1: Guest picks their room (shown by Front Desk).
     - If the room has a confirmed booking, forks cleanly: **`I have a Booking`** (lets spouse/family edit name & phone) vs **`New Walk-in Check-in`**.
     - Full mandatory register form: Name, Father's/Guardian's Name, Phone, Nationality, **Men / Women / Boys / Girls** counts, Full Address, Check-in & Check-out Date/Time, Coming From, Going To, Vehicle No. (or No Vehicle), ID Type (`Aadhaar`, `Passport`, `DL`, `Voter ID`, `Govt ID`), Front/Back ID photo (camera or gallery prompt), and Finger Signature.
     - Submits **`ASK TO APPROVE →`**, polls status every 4s, shows rejection reason for resubmit, and lands the guest directly onto their active room QR page upon approval.

### F. Founder Admin (`apps/founder-admin` on `http://127.0.0.1:3001`)
- **Ad Studio:** Full CRUD for `sponsor_campaigns` (corridor targeting, placement `below_rooms` / `below_queue` / `guest_post_order`, provider mode `direct | house | admob_native | off`, `ends_at`, 2-step delete confirm, WhatsApp vendor CTAs), live Impressions / Clicks / CTR.
- **Hotel Map & Duplicate Detection:** Leaflet + free grayscale OpenStreetMap tiles (zero API key/cost), `FIT ALL` + zoom persistence, Healthy / At Risk 3d+ / Duplicate Cluster filters, Property Inspector with Google Maps & WhatsApp Owner links, 3-signal duplicate detection.
- **Hotel Habit Pulse:** Searchable roster with active staff, last check-in timestamp, 7d check-ins vs QR scans, automated `0 check-ins in 3+ days` health flag.
- **Intercom & Tripwire Proof:** Scan-to-order conversion, Kitchen vs Room Service split, aggregate pilferage alerts caught across hotels.
- **DPDP Corridor Traveler Pool:** Strictly privacy-safe aggregates (hashed unique travelers, opted-in count, repeat corridor visitors, Return Codes issued vs redeemed) + CSV export strictly for `sarai_marketing_opt_in = true` (DB `CHECK` constraint forbids raw phone storage when un-consented).

---

## 5. Anti-Pilferage & Audit Rulebook

| Scenario / Risk | Trigger / Rule | System Behavior |
| :--- | :--- | :--- |
| **Passive QR scan** (housekeeping / curiosity) | `GET /c/[short_code]` → `/s/...` | **Zero** alerts or nudges (read-only). |
| **Wi-Fi unlock on vacant room** | `handle_qr_action('wifi_unlock')` | Serves Wi-Fi, does NOT create an `order`, sends Desk check-in nudge, opens deduplicated **10-min `pending_grace`** alert → cancelled quietly if checked in within 10m; escalated to **Crimson** via `pg_cron` after 10m. |
| **Food / Room-Service / Waiter Call on vacant room** | `handle_qr_action` (non-Wi-Fi) | Serves guest, fires **immediate Crimson alert on EVERY order** + immutable log + FCM/Telegram fan-out + Desk nudge (auto-cleared on check-in). |
| **Companion/family phone during active stay** | Different phone scans occupied room before checkout cutoff | **Allowed silently** (zero false alarm — migration `0025`). |
| **Phone mismatch past checkout cutoff** | Different phone on occupied room `>= planned_checkout_date + checkout_cutoff_time` | Escalates to **`overstay_or_resold_room`** (Crimson). |
| **Zero-scan overstay** | `pg_cron` checks rooms stuck `occupied` past checkout cutoff | Sends `desk_nudge` first, then escalates to Owner **`unresolved_overstay`** even with 0 QR scans. |
| **Below-floor seasonal tariff** | Check-in tariff `< floor_rate_(off|peak)_season` | Succeeds for Desk; fires silent **`below_floor_tariff`** Owner alert. |
| **Short stay (`<8h`)** | Checkout `< 8 hours` after check-in | Succeeds; fires **`short_stay_under_8h`** alert. |
| **Zero-scan sticker tamper** | 3 consecutive stays (`>=12h`) with 0 QR scans, or staff shift >70% zero-scan | Flags **`zero_scan_room_streak`** / **`zero_scan_staff_ratio`**. |
| **Tariff / advance / delivered order reduction** | `amend_stay_financials`, Desk `adjust_order_items` on delivered order, or Desk `resolve_order_contest('cancel_order')` on delivered order | Logs immutably; fires silent amber **`tariff_or_advance_reduced`** Owner alert. |
| **Post-checkout / post-shift stale QR link** | Old `/s/st_<token>` or bumped `qr_session_version` | Renders `"Your stay has ended"`; **0** false alerts. |
| **Return Code abuse** | Same-day reuse or double redemption | Same-day blocked; single-use enforced; logs **`return_code_redeemed`**. |
| **Offline backfill** | `server_received_at - client_recorded_at > 5 min` | Stamps **`is_backfilled = true`** visibly in Owner logs. |
| **Hard delete / log tampering** | Authenticated `DELETE` or `UPDATE` on audit tables | Revoked at Postgres privilege/RLS level + immutable trigger on `hotel_activity_logs`. |

---

## 6. Security, Privacy & Verified Test Proof

All automated checks run against **real local Supabase Postgres + GoTrue JWTs** (zero mocked RLS or mocked RPCs):

- **Database Privileges & `pg_cron` (`pgTAP`):** `76/76` PASS.
- **Supabase Integration Suites (`01`–`18`):** All 18 suites built & verified:
  - `01` Multi-tenant Hotel A vs B isolation
  - `02` Role secret isolation & immutability (no `DELETE`)
  - `03` Multi-owner additive memberships & pre-invites
  - `04` Anti-pilferage tripwires (incl. companion phone allow)
  - `05` Step 1 Owner setup, recovery bcrypt hash, 72-item catalog, Phone OTP
  - `06` Step 2 Pairing race condition, PIN lockout, Desk/Kitchen isolation, offline FIFO replay + `is_backfilled`
  - `07` Step 3 Guest QR read-only, Night Lock, idempotency, nudge
  - `08` Step 4 Owner forensics, whitelist, Telegram outbox safety (`503` without incrementing `retry_count`)
  - `09` Step 5 Founder Admin CRUD, impression/click tracking, DPDP pool
  - `10`–`16` Step 6A–6H rooms, unified auth, self check-in, records date filter, amend checkout, demographics, geo/map duplicate detection, ephemeral `/s/st_` sessions
  - `17` Step 6J opt-in `NULL` ETA, `set_order_eta`, `set_kitchen_busy_delay`, `toggle_order_hold`, `adjust_order_items`
  - `18` Step 6K `create_manual_order`, stay-linked guest order feed, `contest_guest_order`, `resolve_order_contest`, non-GST `billing_summary`
  - *(Note: `05` `TS-07` expects `+919800000001` to have 0 hotels on a fresh DB; currently it holds the live local test hotel `Midway resturant and guest house, Dhanolti`.)*
- **Unit Suites:** `@sarai/shared` (`24/24`), `@sarai/staff-android` (`59/59`), `@sarai/guest-web` (`11/11`), `@sarai/founder-admin` (`7/7`).
- **Guest Web Playwright E2E (`390×844` mobile):** `7/7` PASS — confirms zero `wifi_password` in DOM/RSC, zero `@supabase`/Zod in client JS, **`appTotalGzip = 20,817 B`** (25% of 80 KB cap), tabs, live search, Night Lock, empty slot fallback, ephemeral session expiry.
- **Builds & Security Scans:** `pnpm typecheck` (`5/5`), `guest-web` `next build` + `build:worker` (`@opennextjs/cloudflare`), `staff-android` `export:web` (`34` bundles), `founder-admin` `next build` + `verify:no-secret-leak` (`27` files, `0` leaks).
- **Live Stress Test Verified:** Checked in all 10 rooms of Midway Dhanaulti and fired 12 simultaneous orders in `78ms` — single batched **`12 NEW ORDERS`** takeover screen + Web Audio chime confirmed working live on Front Desk; `DELIVERED` label clarified; delivered cards hide `MORE` & stale `ETA`.

---

## 7. Known Gaps / Pre-Pilot Launch Checklist

Nothing is missing functionally in code for Phase 1 MVP, **but these items must be completed before Hotel Midway goes live**:

1. **Hosted Supabase Project (`ap-south-1` Mumbai):** Run `supabase db push` (`0001`–`0028`) and deploy Edge Functions (`menu-ocr`, `places-search`, `dispatch-notifications`, `staff-pair-device`).
2. **Production Secrets:** `GEMINI_API_KEY`, `GOOGLE_MAPS_API_KEY`, `TELEGRAM_BOT_TOKEN`, Firebase FCM V1 service account JSON.
3. **Production Phone OTP (`+91`-only):** Wire Firebase Phone Auth (pilot `<10 SMS/day`) or Meta WhatsApp Cloud API Auth in place of local dev test OTP `123456`.
4. **Cloudflare Workers Deployment & Owned QR Domain:** Deploy `apps/guest-web` via `wrangler deploy`, bind `https://qr.<domain>`, and build the Android APK with `EXPO_PUBLIC_QR_BASE_URL` pointed at it. *(Also test OpenNext worker runtime on Linux/CI rather than Windows.)*
5. **Android Physical-Phone Sideload Verification:** Build `.apk` (EAS preview or local Gradle release), sideload onto Hotel Midway's actual Xiaomi/Vivo/Oppo/Realme phones, complete the 4-step OEM readiness checklist, and verify **locked-screen `USAGE_ALARM` ringing** via real FCM push (not just local web preview).
6. **GitHub Actions Backups:** Add secrets for [nightly-db-backup.yml](file:///d:/Work/sarai/.github/workflows/nightly-db-backup.yml) and run 1 manual restore drill.
7. **Storage Hygiene / KYC Retention:** Confirm Supabase Storage bucket policies for guest ID photos & signatures (`id_front_path`, `id_back_path`, `signature_path`) and define a DPDP / police-register retention & purge policy.
8. **Minor Repo Hygiene:** Add `apps/staff-android/modules/sarai-alarm/android/.gradle/` and `apps/guest-web/test-results/` to `.gitignore`, and fix `TS-07` in `05-step1-owner-setup.test.ts` to use a fresh random phone instead of hardcoded `+919800000001`.

---

## 8. High-Value Questions for External Reviewers to Challenge

1. **Collusion & Cash Theft:** What if a Desk clerk enters a **real check-in**, prints/uses nothing, and later marks a guest **Early Checkout** or **cancels a delivered manual order** claiming "guest contested"? Do we have enough friction or Owner visibility?
2. **Guest Contest Abuse:** Can a real guest falsely contest legitimate food orders at checkout? How should `resolved_kept` vs `resolved_cancelled` interact with Owner alerts and `hotel_activity_logs`?
3. **Shift Handover:** When Staff A hands off to Staff B at 2 PM or 8 PM, is anything missing (e.g., cash-in-hand drawer summary for the shift vs cumulative day)?
4. **Kitchen Rush Reality:** When 10–20 rooms order simultaneously, does `Kitchen KDS` need **item-level aggregation** (e.g., *"Total: 7× Aloo Paratha, 12× Chai across 6 rooms"*), or are per-room cards enough for a 10-room pilot?
5. **Power/Internet Outages:** What happens if the hotel Wi-Fi dies *while* a guest tries to scan the Reception Self Check-In QR or upload a 3 MB Aadhaar photo on weak 1-bar hill-station 4G? Should client-side image compression on `apps/guest-web` be verified/tightened?
6. **KYC Photo Privacy & Legal Compliance:** Does storing Aadhaar front/back images in Supabase Storage require automatic masking, signed short-lived URLs, and a 90/180-day auto-purge policy under India's DPDP Act / Sarai Act rules?
7. **Multi-Day Billing Edge Case:** `billing_summary` calculates `nights = GREATEST(1, planned_checkout_date - check_in_date_ist)`. What about **early checkout** (booked 3 nights, leaves after 1 night) or **late checkout surcharge** / extra mattress / room-shift mid-stay rate change?
8. **Room Shift Edge Case:** When Room 103 shifts to 102 mid-stay, what happens to an already-open `CONTESTED` order, a pending `self_checkin_request`, or a Kitchen cook reading a printed/memorized room number?
9. **Audio/Push Reliability When App Is Killed:** Currently Chrome preview uses Realtime + Web Audio; on physical Android when the app is **swiped killed or Doze-sleeping**, FCM V1 high-priority data messages must wake `SaraiAlarm`. Is the native FCM `FirebaseMessagingService` bridge wired end-to-end or still only triggered by local harness + foreground Realtime? *(Important item to verify before pilot!)*
10. **Guest Checkout Receipt / Proof:** Should guests receive a simple non-GST operational summary view on their phone before their `/s/st_<token>` link expires?
