# Instagram Tax

The first 5 full minutes of Instagram each day are free across iPhone and Chrome combined. Every minute beyond that adds $1 USD to the donation total. For example, 12 minutes add $7 and produce one $7 Stripe **test** charge if test billing is configured. The default charity is Lurie Children’s Foundation. The apps link to its official donation page.

## 1. Set up Supabase

1. In a dedicated Supabase project on PostgreSQL 17 or later, install the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started), then run `supabase login`, `supabase link --project-ref YOUR_PROJECT_REF`, and `supabase db push` from this checkout.
2. The billing time zone defaults to `America/Chicago`. To change it before tracking, run `update public.tax_settings set billing_time_zone = 'America/New_York' where singleton;` in SQL Editor. Use the same time zone on both clients.
3. Copy `.env.example` to `.env`. Put a different random token in each of `IOS_DEVICE_TOKEN`, `CHROME_DEVICE_TOKEN`, and `NIGHTLY_TOKEN`. Run `openssl rand -hex 32` once per token. Keep `.env` private and put each device token only on its intended device.
4. Run `supabase secrets set --env-file .env` and `supabase functions deploy minutes --no-verify-jwt`. The function validates its own device tokens. The clients need the project URL and their own token, and can start logging before Stripe is configured.

To change the daily allowance, run `update public.tax_settings set free_minutes_per_day = 5 where singleton;` in SQL Editor with the number you want. The setting applies when the nightly job prepares a charge. Existing charges keep their original amount. Run `supabase db push` to apply new migrations to an existing installation.

## 2. Install on iPhone

1. Open `ios/InstagramTax.xcodeproj` in Xcode 15.4 or newer. Add your paid Apple Developer account in **Xcode → Settings → Accounts**.
2. In the project’s **Signing & Capabilities** tab, select your paid development team and enable automatic signing for **InstagramTax** and **InstagramTaxMonitor**. Verify both targets have **Family Controls** and the App Group `group.com.sohamgupta.instagramtax`. If Xcode needs the group created, register that identifier with your team and select it on both targets. The checked-in entitlements cover development builds. [Family Controls capability](https://developer.apple.com/documentation/xcode/configuring-family-controls)
3. Plug in an iPhone running iOS 17.4 or later, trust the Mac, and enable **Settings → Privacy & Security → Developer Mode** on the iPhone. Choose the **InstagramTax** scheme and the connected iPhone, then press **Run**. The app embeds the monitor extension.
4. Tap **Choose Instagram**, approve Screen Time access, and select just Instagram under **Apps**. Enter the Supabase project URL, the iPhone token, and the billing time zone. Choose a daily tracking limit and tap **Start tracking**. Turn on **Block Instagram at the limit** if you want iOS to shield the app when the last enrolled threshold fires.
5. Leave Instagram in the foreground for just over a minute. Check `public.minute_events` in Supabase for `source = 'ios'`. Repeat with the app closed, then with the phone offline and reopened, to verify your iOS version's threshold callbacks and background sync.

iOS reports cumulative thresholds within each daily Screen Time interval. Higher thresholds recover skipped lower callbacks. The app enrolls 30 thresholds per schedule and defaults to 360 thresholds across 12 schedules. You can request up to 600, and the app displays the highest threshold successfully enrolled if iOS refuses a later schedule. Tracking above the enrolled limit requires a higher enrollment. Screen Time can delay callbacks, and individual authorization can be revoked in Settings. Start and verify tracking while the phone is in the configured time zone. If you stop and restart on the same day, the backend keeps that day's highest reported threshold for iPhone. Apple can include web domains associated with the selected app in its Screen Time measurements. [Device Activity thresholds](https://developer.apple.com/documentation/deviceactivity/deviceactivityevent)

## 3. Install in Chrome

1. Open `chrome://extensions`, turn on **Developer mode**, then click **Load unpacked** and select this repo’s `chrome` folder.
2. Open **Instagram Tax** from Chrome’s Extensions menu. Enter the Supabase project URL, the Chrome token, and the same billing time zone. Click **Save settings**.
3. Use Instagram in a focused Chrome window for one minute. The extension shows minutes tracked and synced. It counts the active Instagram tab while Chrome reports the user active. It keeps partial minutes across sessions on the same calendar day and retries queued reports after network interruptions.

The two sources are additive, including simultaneous use. Use a single Chrome profile and a single iPhone per backend. Each source has one daily high-water mark.

## 4. Optional Stripe test billing

1. In a Stripe sandbox, put its test secret key into `STRIPE_TEST_SECRET_KEY` in `.env`. Run `node --env-file=.env scripts/stripe-setup.mjs start`, open the printed Stripe Checkout URL, and use Stripe's test card `4242 4242 4242 4242` with a future expiry and any valid-format CVC. The browser may show a loopback connection error after successful setup. The following command verifies the result directly. [Stripe test cards](https://docs.stripe.com/testing)
2. Run the printed `verify` command with `node --env-file=.env` and copy its two values into `.env` as `STRIPE_TEST_CUSTOMER` and `STRIPE_TEST_PAYMENT_METHOD`. Run `supabase secrets set --env-file .env` and `supabase functions deploy nightly --no-verify-jwt`.
3. Enable Supabase Cron and pg_net. In Supabase Vault, add `instagram_tax_project_url` with the root project URL and `instagram_tax_nightly_token` with the same `NIGHTLY_TOKEN`. Run [scripts/schedule-nightly.sql](scripts/schedule-nightly.sql) in SQL Editor. The job first closes each day at 4 a.m. the next day in the billing time zone and can retry every 30 minutes. [Supabase scheduled functions](https://supabase.com/docs/guides/functions/schedule-functions)

Stripe cards and keys stay server-side. The nightly action accepts test keys and checks the Stripe response before writing the donation ledger. The database combines deduplicated minutes from both devices and subtracts the allowance once per billing day. Days at or below the allowance are skipped. The database freezes each day's amount and allowance before payment and persists a Stripe idempotency key for retries. A decline or an unresolved retry after 20 hours goes to `review` in `daily_charges`. Investigate it in the Stripe sandbox before taking manual action. If a device uploads additional minutes after the day's amount is frozen, those rows have `late = true` in `minute_events` and do not trigger a second charge.

## 5. Donate to Lurie Children’s

The legal recipient is Ann & Robert H. Lurie Children's Hospital of Chicago Foundation, EIN 36-3357006. New entries in `donation_ledger` identify the Foundation and are marked `test_only`. [Foundation name and EIN](https://www.luriechildrens.org/en/ways-to-help/Ways-to-Give/gift-matching/)

**Recommended.** Use the query below for a completed month, then enter that total as a one-time gift directly on the Foundation’s checkout. This includes minutes that synced after a test charge. The checkout also offers a fixed monthly gift. [Lurie Children’s donation form](https://my.luriechildrens.org/page/43035/donate/1)

**Stripe.** The sample checkout and nightly charges run in test mode. A live payment would settle into your own Stripe account’s Payments balance. Stripe bans personal use of its services and prohibits processing without a bona fide good or service sold or donation accepted. Charging your own card into your own account to fund a later gift does not meet those terms. [Stripe General Terms, §1](https://stripe.com/legal/ssa#1-services) · [Stripe prohibited uses](https://stripe.com/legal/restricted-businesses) · [Stripe balances](https://docs.stripe.com/payments/balances)

**Every.org.** The same Foundation is listed under EIN 36-3357006. Every.org receives the donation, issues the receipt, and later disburses the proceeds to the charity. Its public Donate Link can prefill an amount for a one-time, monthly, or yearly checkout. The public API documents no unattended variable donation endpoint. [Foundation listing](https://www.every.org/ann-and-robert-h-lurie-childrens-hospital-of-chicago-foundation) · [Every.org disbursements](https://support.every.org/hc/en-us/articles/360059359213-How-does-making-a-donation-on-Every-org-work) · [Donate Link API](https://docs.every.org/docs/donate-link) · [Public API overview](https://docs.every.org/docs/intro)

**Automation option.** A funded Daffy donor-advised fund can submit variable grant recommendations for this Foundation through its API. The documented API minimum is $10 per grant. A future job could check each day and carry smaller balances forward until the minimum is reached. Daffy reviews and disburses grants on its own schedule. This build leaves grant submission to a separate authorized integration. [Foundation listing on Daffy](https://www.daffy.org/charities/363357006-ann-robert-h-lurie-childrens-hospital-of-chicago-foundation-chicago-il) · [Daffy Donations API](https://docs.daffy.org/ref/donations#create-donation) · [Daffy grant timing](https://help.daffy.org/en/articles/5596760-when-will-the-charity-receive-my-donation)

```sql
with daily as (
  select m.day, greatest(count(*) - coalesce(c.free_minutes_applied, s.free_minutes_per_day), 0) as billable
  from public.minute_events m
  cross join public.tax_settings s
  left join public.daily_charges c on c.day = m.day
  group by m.day, c.free_minutes_applied, s.free_minutes_per_day
)
select date_trunc('month', day)::date as month, sum(billable) as donation_usd
from daily
group by 1
order by 1 desc;
```

## Checks

Run `npm ci && npm test` on Node 22 or later. The tests cover Chrome timing, idle gaps, midnight rollover, device authentication, database deduplication, the daily allowance, late reports, and Stripe retry behavior. They run the PostgreSQL migrations in PGlite and simulate Stripe responses. The iPhone callback and signing checks require your physical device.
