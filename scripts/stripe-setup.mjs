import { stripeTestClient } from "../supabase/functions/_shared/stripe.mjs";

try {
  const stripe = stripeTestClient(process.env.STRIPE_TEST_SECRET_KEY);
  const [command, id] = process.argv.slice(2);
  if (command === "start" && (!id || /^cus_[a-zA-Z0-9]+$/.test(id))) {
    const customer = id ?? (await stripe("customers", { description: "Instagram Tax sandbox" })).id;
    const session = await stripe("checkout/sessions", {
      customer,
      mode: "setup",
      currency: "usd",
      "payment_method_types[]": "card",
      success_url: "http://localhost:4242/complete",
      cancel_url: "http://localhost:4242/cancelled",
    });
    console.log(session.url);
    console.log(`Then run: node --env-file=.env scripts/stripe-setup.mjs verify ${session.id}`);
  } else if (command === "verify" && /^cs_test_[a-zA-Z0-9]+$/.test(id ?? "")) {
    const session = await stripe(`checkout/sessions/${id}`);
    if (session.mode !== "setup" || session.status !== "complete" || !session.setup_intent) {
      throw new Error("The Checkout setup session is incomplete");
    }
    const setup = await stripe(`setup_intents/${session.setup_intent}`);
    if (setup.status !== "succeeded" || !setup.payment_method) throw new Error("Stripe did not save a test card");
    console.log(`STRIPE_TEST_CUSTOMER=${setup.customer}\nSTRIPE_TEST_PAYMENT_METHOD=${setup.payment_method}`);
  } else {
    throw new Error("Use start [cus_…] or verify cs_test_…");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
