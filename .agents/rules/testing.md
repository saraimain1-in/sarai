---
trigger: always_on
description: Enforces step-by-step milestone gating and automated test suites (pgTAP/SQL, Vitest, Playwright, Expo checks) before advancing.
---

# Milestone Gating & Testing Standards (Mandatory)

1. **Strict One-Step-at-a-Time Execution:**
   - NEVER build multiple milestones at once or jump ahead to unapproved screens.
   - At the end of every step, run all automated tests, print a concise verification checklist for the user, and **STOP and wait for explicit user sign-off** before starting the next step.

2. **Test Quality Rules (No Trivial Mocks for Security/Business Logic):**
   - **Database, RLS & Anti-Pilferage RPCs (`packages/supabase`):** Write integration tests against a real local Supabase Postgres instance (`supabase test db` / `Vitest` against local Supabase) — NEVER mock Postgres RLS or PL/pgSQL RPCs. Explicitly test adversarial cases:
     - Front Desk / Kitchen JWTs attempting to `SELECT` from `alerts`, `hotel_activity_logs`, or revenue fields (must return 0 rows / denied).
     - Cross-hotel isolation (Hotel A member querying Hotel B's `stays`, `rooms`, `orders`, or `return_codes` must return 0 rows).
     - `DELETE` attempts by authenticated staff on `stays`, `bookings`, `orders`, or `rooms` (must fail).
     - All tripwire state machines: 10-minute grace window (`pending_grace` -> cancelled if checked in <10m vs. escalated if >10m), incident deduplication, whitelisted phones, `<8h` short stay, below-floor tariff, phone mismatch + overstay, same-day return-code block, room shift QR invalidation, and `is_backfilled` (`server_received_at - client_recorded_at > 5 min`).
   - **Shared Schemas & Offline Queue (`packages/shared` & `apps/staff-android`):** Use `Vitest` for Zod validation, FIFO SQLite offline mutation replay idempotency (`mutation_uuid`), and PIN rate-limiting/lockout logic.
   - **Guest Wall QR Webapp (`apps/guest-web`):** Use `Playwright` for mobile viewport flows (read-only scan triggers zero alert; first action gates on Name + Phone with DPDP opt-in unticked by default; double-tap order idempotency; Night Lock morning slot picker) AND assert initial page transfer stays within the `< 80 KB` budget.
