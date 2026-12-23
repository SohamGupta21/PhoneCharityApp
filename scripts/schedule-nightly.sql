-- Supabase SQL Editor. Enable Cron (pg_cron) and pg_net from Database > Extensions.
-- Create these in Vault first: instagram_tax_project_url and instagram_tax_nightly_token.
-- The function enforces 4 a.m. in the billing time zone, including daylight saving changes.
select cron.schedule(
  'instagram-tax-nightly',
  '*/30 * * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'instagram_tax_project_url') || '/functions/v1/nightly',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'instagram_tax_nightly_token')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);
