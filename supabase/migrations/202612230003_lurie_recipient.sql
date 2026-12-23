-- Older simulated entries did not identify a recipient.
alter table public.donation_ledger
  add column recipient_name text,
  add column recipient_ein text check (recipient_ein ~ '^[0-9]{2}-[0-9]{7}$'),
  add column donation_url text;

alter table public.donation_ledger
  alter column recipient_name set default 'Ann & Robert H. Lurie Children''s Hospital of Chicago Foundation',
  alter column recipient_ein set default '36-3357006',
  alter column donation_url set default 'https://my.luriechildrens.org/page/43035/donate/1';
