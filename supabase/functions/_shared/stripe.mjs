export class StripeError extends Error {
  constructor(status, problem) {
    super("Stripe request failed");
    this.status = status;
    this.code = problem?.code ?? problem?.type ?? "stripe_error";
    this.intent = problem?.payment_intent?.id ?? null;
  }
}

export function stripeTestClient(secret, fetcher = fetch) {
  if (!/^(sk|rk)_test_\S+$/.test(secret ?? "")) {
    throw new Error("A Stripe test key is required");
  }

  return async (path, fields, idempotencyKey) => {
    const headers = { Authorization: `Bearer ${secret}`, "Stripe-Version": "2025-02-24.acacia" };
    if (fields) headers["Content-Type"] = "application/x-www-form-urlencoded";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    const reply = await fetcher(`https://api.stripe.com/v1/${path}`, {
      method: fields ? "POST" : "GET",
      headers,
      body: fields && new URLSearchParams(fields),
      signal: AbortSignal.timeout(15_000),
    });
    const result = await reply.json();
    if (!reply.ok) throw new StripeError(reply.status, result.error);
    if (result.livemode !== false) throw new Error("Unexpected Stripe mode");
    return result;
  };
}
