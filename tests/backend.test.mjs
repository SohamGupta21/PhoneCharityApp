import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { minuteHandler } from "../supabase/functions/_shared/ingest.mjs";
import { nightlyHandler } from "../supabase/functions/_shared/billing.mjs";

const migration = await readFile(new URL("../supabase/migrations/202612230001_tax.sql", import.meta.url), "utf8");
const envValues = {
  IOS_DEVICE_TOKEN: "i".repeat(32),
  CHROME_DEVICE_TOKEN: "c".repeat(32),
  NIGHTLY_TOKEN: "n".repeat(32),
  STRIPE_TEST_SECRET_KEY: "sk_test_fake",
  STRIPE_TEST_CUSTOMER: "cus_test",
  STRIPE_TEST_PAYMENT_METHOD: "pm_test",
};

function post(token, body) {
  return new Request("http://local", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(migration);
  const sql = async (statement, args) => (await db.query(statement, args)).rows;
  const rpc = async (name, args) => {
    if (name === "record_minutes") {
      const [{ added }] = await sql("select public.record_minutes($1, $2, $3) as added",
        [args.p_source, args.p_day, args.p_through]);
      return added;
    }
    if (name === "claim_daily_charge") {
      return sql("select day::text, minutes, amount_cents, stripe_customer, stripe_payment_method, stripe_idempotency_key from public.claim_daily_charge($1, $2)",
        [args.p_customer, args.p_payment_method]);
    }
    if (name === "finish_daily_charge") {
      await sql("select public.finish_daily_charge($1, $2, $3, $4)",
        [args.p_day, args.p_status, args.p_intent, args.p_error]);
      return null;
    }
    throw new Error("Unknown RPC");
  };
  const [{ closedDay, today }] = await sql(`select
      ((now() at time zone billing_time_zone)::date - 2)::text as "closedDay",
      (now() at time zone billing_time_zone)::date::text as today from public.tax_settings`);
  const env = (name) => envValues[name];
  const ingest = minuteHandler(env, rpc);
  return { sql, rpc, ingest, env, closedDay, today };
}

function paidIntent(params, id = "pi_test") {
  return {
    id, amount_received: Number(params.get("amount")), currency: params.get("currency"),
    customer: params.get("customer"), payment_method: params.get("payment_method"),
    status: "succeeded", livemode: false,
  };
}

test("authenticates each source, backfills missed thresholds and deduplicates retries", async (t) => {
  const { ingest, closedDay, sql } = await fixture(t);
  const report = (token, through, day = closedDay) => ingest(post(token, { day, through, source: "ios" }));
  assert.equal((await report("invalid", 1)).status, 401);
  assert.equal((await report(envValues.IOS_DEVICE_TOKEN, 0)).status, 422);
  assert.equal((await report(envValues.IOS_DEVICE_TOKEN, 1, "2026-02-30")).status, 422);
  assert.equal((await report(envValues.IOS_DEVICE_TOKEN, 1, "2020-01-01")).status, 422);
  assert.deepEqual(await (await report(envValues.IOS_DEVICE_TOKEN, 4)).json(), { added: 4 });
  assert.deepEqual(await (await report(envValues.IOS_DEVICE_TOKEN, 4)).json(), { added: 0 });
  assert.deepEqual(await (await report(envValues.IOS_DEVICE_TOKEN, 2)).json(), { added: 0 });
  assert.deepEqual(await (await report(envValues.CHROME_DEVICE_TOKEN, 4)).json(), { added: 4 });
  assert.deepEqual(await sql("select source, count(*)::int as minutes from public.minute_events group by source order by source"),
    [{ source: "chrome", minutes: 4 }, { source: "ios", minutes: 4 }]);

  await sql("set role anon");
  await assert.rejects(() => sql("select * from public.minute_events"), /permission denied/);
  await assert.rejects(() => sql("select public.record_minutes('ios', current_date, 1)"), /permission denied/);
});

test("one nightly test charge totals both devices, locks the snapshot and records a ledger row", async (t) => {
  const { ingest, closedDay, today, env, rpc, sql } = await fixture(t);
  const report = (token, through, day = closedDay) => ingest(post(token, { day, through }));
  await report(envValues.IOS_DEVICE_TOKEN, 3);
  await report(envValues.CHROME_DEVICE_TOKEN, 2);
  await report(envValues.CHROME_DEVICE_TOKEN, 15, today);

  let requests = 0;
  const nightly = nightlyHandler(env, rpc, async (url, request) => {
    requests++;
    assert.equal(url, "https://api.stripe.com/v1/payment_intents");
    assert.equal(request.headers.Authorization, "Bearer sk_test_fake");
    assert.match(request.headers["Idempotency-Key"], new RegExp(`^instagram-tax:.+:${closedDay}$`));
    assert.equal(request.body.get("amount"), "500");
    assert.equal(request.body.get("off_session"), "true");
    assert.equal(request.body.get("confirm"), "true");
    await report(envValues.IOS_DEVICE_TOKEN, 4);
    return Response.json(paidIntent(request.body));
  });
  assert.equal((await nightly(post(envValues.CHROME_DEVICE_TOKEN, {}))).status, 401);
  const result = await nightly(post(envValues.NIGHTLY_TOKEN, {}));
  assert.deepEqual(await result.json(), {
    mode: "test", processed: [{ day: closedDay, status: "succeeded", amount_cents: 500 }],
  });
  assert.deepEqual(await (await nightly(post(envValues.NIGHTLY_TOKEN, {}))).json(), { mode: "test", processed: [] });
  assert.equal(requests, 1);
  assert.deepEqual(await sql("select amount_cents, status from public.donation_ledger"),
    [{ amount_cents: 500, status: "test_only" }]);
  assert.deepEqual(await sql("select ordinal from public.minute_events where late = true"), [{ ordinal: 4 }]);
});

test("an interrupted Stripe request reuses the original snapshot and key", async (t) => {
  const { ingest, closedDay, env, rpc, sql } = await fixture(t);
  await ingest(post(envValues.IOS_DEVICE_TOKEN, { day: closedDay, through: 2 }));
  const requests = [];
  const stripe = async (_url, request) => {
    requests.push([request.headers["Idempotency-Key"], request.body.toString()]);
    if (requests.length === 1) throw new Error("Response lost after submit");
    return Response.json(paidIntent(request.body));
  };
  const auth = () => post(envValues.NIGHTLY_TOKEN, {});
  assert.equal((await nightlyHandler(env, rpc, stripe)(auth())).status, 503);

  const updated = (name) => name === "STRIPE_TEST_PAYMENT_METHOD" ? "pm_new" : env(name);
  assert.equal((await nightlyHandler(updated, rpc, stripe)(auth())).status, 200);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(await sql("select status from public.daily_charges"), [{ status: "succeeded" }]);
});

test("expired retries and card declines require review and never create a donation row", async (t) => {
  const { ingest, closedDay, env, rpc, sql } = await fixture(t);
  await ingest(post(envValues.IOS_DEVICE_TOKEN, { day: closedDay, through: 1 }));
  const auth = () => post(envValues.NIGHTLY_TOKEN, {});
  let requests = 0;
  const nightly = nightlyHandler(env, rpc, async () => {
    requests++;
    throw new Error("timeout");
  });
  assert.equal((await nightly(auth())).status, 503);
  await sql("update public.daily_charges set claimed_at = now() - interval '21 hours'");
  assert.equal((await nightly(auth())).status, 200);
  assert.equal(requests, 1);
  assert.deepEqual(await sql("select status, error_code from public.daily_charges"),
    [{ status: "review", error_code: "retry_window_expired" }]);

  await sql("select public.record_minutes('ios', $1::date - 1, 1)", [closedDay]);
  const decline = nightlyHandler(env, rpc, async () =>
    Response.json({ error: { code: "card_declined", payment_intent: { id: "pi_declined" } } }, { status: 402 }));
  assert.equal((await decline(auth())).status, 200);
  assert.deepEqual(await sql("select error_code from public.daily_charges where stripe_payment_intent = 'pi_declined'"),
    [{ error_code: "card_declined" }]);
  assert.deepEqual(await sql("select * from public.donation_ledger"), []);
});

test("a live key is rejected before creating an invoice or contacting Stripe", async () => {
  const liveEnv = (name) => name === "STRIPE_TEST_SECRET_KEY" ? "sk_live_fake" : envValues[name];
  const fail = () => assert.fail("unexpected external request");
  const response = await nightlyHandler(liveEnv, fail, fail)(post(envValues.NIGHTLY_TOKEN, {}));
  assert.equal(response.status, 503);
});
