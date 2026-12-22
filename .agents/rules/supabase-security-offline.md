---
trigger: glob
globs: "packages/supabase/**, packages/shared/**, apps/**/lib/**"
description: "Enforces multi-tenant RLS isolation, append-only audit trails, non-blocking pilferage tripwires, and tamper-evident offline sync."
---

# Database, RLS & Anti-Pilferage Invariants

1. **Strict Multi-Tenant & Inter-Hotel Isolation:**
   - Every hotel-scoped table MUST have `hotel_id UUID NOT NULL REFERENCES hotels(id)` with RLS verifying `EXISTS (SELECT 1 FROM hotel_memberships hm WHERE hm.hotel_id = table.hotel_id AND hm.user_id = auth.uid() AND hm.status = 'active')`.
   - Hotel A must NEVER be able to read or auto-fill guest names, phones, or stay counts from Hotel B. Cross-hotel guest analytics live strictly in `platform_guests` (accessible ONLY to service-role / `founder-admin`, storing salted SHA-256 phone hashes for un-consented guests and raw phone strictly when `sarai_marketing_opt_in = true`).

2. **Role Secret Isolation at Postgres Level (Never Hide Only in UI):**
   - `alerts` and `hotel_activity_logs` RLS `SELECT` policies MUST require `hm.role = 'owner'`. Front Desk and Kitchen tokens must receive 0 rows if querying `alerts`, `hotel_activity_logs`, or Owner revenue RPC fields.
   - Revoke `DELETE` privileges on `stays`, `bookings`, `orders`, `rooms`, `alerts`, and `hotel_activity_logs` for `authenticated` users. Mutations happen strictly via `SECURITY DEFINER` RPCs that validate `hm.role` and append forensic records to `hotel_activity_logs`.

3. **Physical QR Immutability & Offline Tamper Detection:**
   - Wall QRs resolve via `qr_shortlinks (short_code -> room_id, qr_token)`. Renaming `rooms.label` (`104` -> `G4`) never changes `room_id` or `short_code`, and logs an amber `room_renamed` event.
   - Offline sync RPCs MUST accept `mutation_uuid` (idempotency) and `client_recorded_at`, stamp `server_received_at = now()`, and automatically set `is_backfilled = (now() - client_recorded_at > interval '5 minutes')`.
