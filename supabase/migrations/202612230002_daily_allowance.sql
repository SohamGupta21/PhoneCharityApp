alter table public.tax_settings
  add column free_minutes_per_day integer not null default 5
    check (free_minutes_per_day >= 0);

-- Preserve amounts already sent to Stripe or waiting for a retry.
alter table public.daily_charges
  add column free_minutes_applied integer not null default 0
    check (free_minutes_applied >= 0 and free_minutes_applied < minutes);
alter table public.daily_charges
  alter column amount_cents set expression as ((minutes - free_minutes_applied) * 100);
alter table public.daily_charges
  alter column free_minutes_applied drop default;

create or replace function public.claim_daily_charge(p_customer text, p_payment_method text)
returns setof public.daily_charges
language plpgsql
set search_path = ''
as $$
declare
  closed_before date;
  payment_namespace uuid;
  daily_allowance integer;
begin
  perform pg_advisory_xact_lock(1294820154);
  select ((clock_timestamp() at time zone billing_time_zone) - interval '4 hours')::date,
    stripe_namespace, free_minutes_per_day
    into closed_before, payment_namespace, daily_allowance
    from public.tax_settings where singleton;
  if closed_before is null then
    raise exception 'Billing time zone is missing';
  end if;

  -- Stripe can discard idempotency keys after 24 hours. Stop retrying well before then.
  update public.daily_charges
    set status = 'review', error_code = 'retry_window_expired'
    where status = 'pending' and claimed_at <= now() - interval '20 hours';

  if exists (select 1 from public.daily_charges where status = 'pending') then
    return query select * from public.daily_charges
      where status = 'pending' order by day limit 1;
    return;
  end if;

  return query
    insert into public.daily_charges (
      day, minutes, free_minutes_applied, stripe_customer, stripe_payment_method, stripe_idempotency_key
    )
      select m.day, count(*)::integer, daily_allowance, p_customer, p_payment_method,
        'instagram-tax:' || payment_namespace || ':' || m.day
      from public.minute_events m
      where m.day < closed_before and not m.late
        and not exists (select 1 from public.daily_charges c where c.day = m.day)
      group by m.day having count(*) > daily_allowance
      order by m.day limit 1
    returning *;
end;
$$;
