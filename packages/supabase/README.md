# `@sarai/supabase` — Locked Checkpoint 0B-2 Schema & RPC Contract

SQL migrations, RLS policies, atomic PL/pgSQL RPCs, `pg_cron` jobs, nightly R2 backup workflow, and real local Supabase integration tests arrive in **Checkpoint 0B-2** (after Docker Desktop is running and Checkpoint 0B-1 is signed off).

## Locked Schema Refinements (Approved for Checkpoint 0B-2)

1. **Wi-Fi Unlocks & Order Department Split**
   - Do **NOT** insert `wifi_request` rows into `orders`. Unlocking Wi-Fi must not inflate the `ORDERS` snapshot counter or ring Kitchen/Desk; track Wi-Fi unlocks on `qr_sessions` while still running the vacant-room tripwire check in `handle_qr_action`.
   - Separate `department` (`'kitchen' | 'room_service'`) on `menu_items` and `orders` from `delivery_mode` (`'live' | 'morning_scheduled'`).
   - Food/beverage orders count as `kit` (`department = 'kitchen'`, visible to Kitchen + Front Desk), while Extra Quilt, Heater, Amenities, and `waiter_call` count as `rm` (`department = 'room_service'`, routed to Front Desk without ringing Kitchen).

2. **Pre-Invites & PIN-to-RLS Auth Bridge**
   - Include `'invited'` in `membership_status` (`'invited' | 'active' | 'revoked'`) with `user_id` nullable until claimed so an Owner can pre-invite a Co-Owner by phone before their first OTP login.
   - Ensure the device-pairing + 4-digit PIN flow provisions/binds a real `auth.users` identity behind the scenes so `auth.uid()` RLS policies and Supabase Realtime subscriptions work natively for Front Desk and Kitchen without SMS OTP.

3. **No-Scan Overstay Check in `pg_cron`**
   - Alongside QR-scan overstay (`overstay_or_resold_room`), the `pg_cron` escalator also checks rooms still stuck in `occupied` past `planned_checkout_date + checkout_cutoff_time`.
   - Creates a `desk_nudge` first, then escalates to an Owner `unresolved_overstay` alert after a configurable afternoon cutoff (default `14:00` IST) even if zero QR scan occurs.
