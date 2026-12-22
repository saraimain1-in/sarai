-- 0015: Step 5 Founder Admin Ad Placement Enum Value
-- Isolated migration so subsequent migrations can reference 'below_queue' without PostgreSQL 55P04.

ALTER TYPE public.ad_placement ADD VALUE IF NOT EXISTS 'below_queue';
