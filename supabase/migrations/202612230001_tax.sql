create table public.tax_settings (
  singleton boolean primary key default true check (singleton),
  billing_time_zone text not null default 'America/Chicago',
  stripe_namespace uuid not null default gen_random_uuid()
);
insert into public.tax_settings default values;

create table public.minute_events (
  day date not null,
  source text not null check (source in ('ios', 'chrome')),
  ordinal smallint not null check (ordinal between 1 and 1500),
  received_at timestamptz not null default now(),
  late boolean not null,
  primary key (day, source, ordinal)
);

create table public.daily_charges (
  day date primary key,
  minutes integer not null check (minutes > 0),
  amount_cents integer generated always as (minutes * 100) stored,
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'review')),
  claimed_at timestamptz not null default now(),
  -- Keep identical Stripe parameters across retries and secret changes.
  stripe_customer text not null,
  stripe_payment_method text not null,
  stripe_idempotency_key text not null unique,
  stripe_payment_intent text unique,
  error_code text,
  check (status <> 'succeeded' or stripe_payment_intent is not null)
);

create table public.donation_ledger (
  day date primary key references public.daily_charges (day),
  amount_cents integer not null check (amount_cents > 0),
  recorded_at timestamptz not null default now(),
  status text not null default 'test_only' check (status = 'test_only')
);

alter table public.tax_settings enable row level security;
alter table public.minute_events enable row level security;
alter table public.daily_charges enable row level security;
alter table public.donation_ledger enable row level security;

create function public.record_minutes(p_source text, p_day date, p_through integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  local_today date;
  added integer;
begin
  if p_source is null or p_source not in ('ios', 'chrome') or p_day is null
    or p_through is null or p_through not between 1 and 1500 then
    raise exception 'Invalid minute report' using errcode = '22023';
  end if;
  select (clock_timestamp() at time zone billing_time_zone)::date into local_today
    from public.tax_settings where singleton;
  if local_today is null then
    raise exception 'Billing time zone is missing';
  end if;
  if p_day < local_today - 30 or p_day > local_today then
    raise exception 'Minute report date out of range' using errcode = '22023';
  end if;

  -- Serialize receipt and billing snapshots so each minute is billed or marked late.
  perform pg_advisory_xact_lock(1294820154);
  insert into public.minute_events (day, source, ordinal, late)
    select p_day, p_source, ordinal,
      exists (select 1 from public.daily_charges where day = p_day)
    from generate_series(1, p_through) as minutes(ordinal)
    on conflict (day, source, ordinal) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

create function public.claim_daily_charge(p_customer text, p_payment_method text)
returns setof public.daily_charges
language plpgsql
set search_path = ''
as $$
declare
  closed_before date;
  payment_namespace uuid;
begin
  perform pg_advisory_xact_lock(1294820154);
  select ((clock_timestamp() at time zone billing_time_zone) - interval '4 hours')::date,
    stripe_namespace into closed_before, payment_namespace from public.tax_settings where singleton;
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
    insert into public.daily_charges (day, minutes, stripe_customer, stripe_payment_method, stripe_idempotency_key)
      select m.day, count(*)::integer, p_customer, p_payment_method,
        'instagram-tax:' || payment_namespace || ':' || m.day
      from public.minute_events m
      where m.day < closed_before and not m.late
        and not exists (select 1 from public.daily_charges c where c.day = m.day)
      group by m.day order by m.day limit 1
    returning *;
end;
$$;

create function public.finish_daily_charge(
  p_day date, p_status text, p_intent text default null, p_error text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('succeeded', 'review') then
    raise exception 'Invalid charge status' using errcode = '22023';
  end if;

  -- A confirmed success can resolve a review set by another concurrent retry.
  update public.daily_charges
    set status = p_status, stripe_payment_intent = coalesce(p_intent, stripe_payment_intent),
      error_code = p_error
    where day = p_day and status in ('pending', 'review');

  if p_status = 'succeeded' then
    insert into public.donation_ledger (day, amount_cents)
      select day, amount_cents from public.daily_charges
      where day = p_day and status = 'succeeded'
      on conflict (day) do nothing;
  end if;
end;
$$;

revoke all on public.tax_settings, public.minute_events, public.daily_charges,
  public.donation_ledger from anon, authenticated;
revoke execute on function public.record_minutes(text, date, integer),
  public.claim_daily_charge(text, text), public.finish_daily_charge(date, text, text, text)
  from public, anon, authenticated;
grant select on public.tax_settings to service_role;
grant select, insert on public.minute_events, public.donation_ledger to service_role;
grant select, insert, update on public.daily_charges to service_role;
grant execute on function public.record_minutes(text, date, integer),
  public.claim_daily_charge(text, text), public.finish_daily_charge(date, text, text, text)
  to service_role;
