import { authorized, json } from "./http.mjs";
import { StripeError, stripeTestClient } from "./stripe.mjs";

export async function settleDay(charge, { rpc, stripe }) {
  const finish = (status, intent, error) => rpc("finish_daily_charge", {
    p_day: charge.day, p_status: status, p_intent: intent, p_error: error,
  });
  let intent;
  try {
    intent = await stripe("payment_intents", {
      amount: String(charge.amount_cents),
      currency: "usd",
      customer: charge.stripe_customer,
      payment_method: charge.stripe_payment_method,
      off_session: "true",
      confirm: "true",
      "payment_method_types[]": "card",
      "metadata[instagram_tax_day]": charge.day,
      description: `Instagram Tax · ${charge.day}`,
    }, charge.stripe_idempotency_key);
  } catch (error) {
    if (!(error instanceof StripeError) || ![400, 402].includes(error.status) ||
        error.code === "idempotency_key_in_use") throw error;
    await finish("review", error.intent, error.code);
    return "review";
  }
  if (intent.status === "succeeded" && intent.amount_received === charge.amount_cents &&
      intent.currency === "usd" && intent.customer === charge.stripe_customer &&
      intent.payment_method === charge.stripe_payment_method && intent.livemode === false) {
    await finish("succeeded", intent.id, null);
    return "succeeded";
  }
  // A processing or declined payment needs review in Stripe before any manual retry.
  await finish("review", intent.id, "unexpected_" + intent.status);
  return "review";
}

export function nightlyHandler(env, rpc, fetcher = fetch) {
  return async (request) => {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!authorized(request, env("NIGHTLY_TOKEN"))) return json({ error: "Unauthorized" }, 401);

    const customer = env("STRIPE_TEST_CUSTOMER");
    const paymentMethod = env("STRIPE_TEST_PAYMENT_METHOD");
    const stripeKey = env("STRIPE_TEST_SECRET_KEY");
    if (!/^cus_[a-zA-Z0-9]+$/.test(customer ?? "") || !/^pm_[a-zA-Z0-9]+$/.test(paymentMethod ?? "") ||
        !/^(sk|rk)_test_\S+$/.test(stripeKey ?? "")) {
      return json({ error: "Stripe test configuration is incomplete" }, 503);
    }

    const stripe = stripeTestClient(stripeKey, fetcher);
    const processed = [];
    try {
      // Bound the runtime. The next cron invocation will pick up the rest.
      for (let index = 0; index < 3; index++) {
        const [charge] = await rpc("claim_daily_charge", { p_customer: customer, p_payment_method: paymentMethod });
        if (!charge) break;
        const status = await settleDay(charge, { rpc, stripe });
        processed.push({ day: charge.day, status, amount_cents: charge.amount_cents });
      }
      return json({ mode: "test", processed });
    } catch {
      return json({ error: "Billing interrupted. Pending payments use the same idempotency key on retry.", processed }, 503);
    }
  };
}
