import { createHash, timingSafeEqual } from "node:crypto";

export function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function authorized(request, secret) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || !secret || secret.length < 32) return false;
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(token), digest(secret));
}

export function backend(env, fetcher = fetch) {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase runtime configuration missing");
  return async (name, args) => {
    const reply = await fetcher(new URL(`/rest/v1/rpc/${name}`, url), {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await reply.text();
    const result = data ? JSON.parse(data) : null;
    if (!reply.ok) throw Object.assign(new Error("Database request failed"), { code: result?.code });
    return result;
  };
}
