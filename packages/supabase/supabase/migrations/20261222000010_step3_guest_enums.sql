-- 0010: Step 3 enum value (isolated transaction to avoid PostgreSQL 55P04)

ALTER TYPE public.ad_placement ADD VALUE IF NOT EXISTS 'guest_post_order';
