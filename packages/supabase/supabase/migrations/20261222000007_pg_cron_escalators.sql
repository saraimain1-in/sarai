-- 0007: pg_cron Scheduler for Grace-Window & No-Scan Overstay Escalators

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sarai-grace-and-overstay-escalator') THEN
    PERFORM cron.unschedule('sarai-grace-and-overstay-escalator');
  END IF;
END;
$$;

SELECT cron.schedule(
  'sarai-grace-and-overstay-escalator',
  '* * * * *',
  $$SELECT public.escalate_expired_grace_alerts();$$
);
