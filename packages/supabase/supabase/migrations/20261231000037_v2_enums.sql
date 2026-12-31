-- 0037: v2 Enum Additions (must run before migration 0038 uses these enum values)

ALTER TYPE public.alert_status ADD VALUE IF NOT EXISTS 'review_later';
ALTER TYPE public.alert_type ADD VALUE IF NOT EXISTS 'short_collected_bill';
