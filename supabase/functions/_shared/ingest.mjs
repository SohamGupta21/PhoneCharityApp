import { authorized, json } from "./http.mjs";

const sourceKeys = { ios: "IOS_DEVICE_TOKEN", chrome: "CHROME_DEVICE_TOKEN" };

function validDate(day) {
  if (typeof day !== "string" || !/^20\d{2}-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}

export function minuteHandler(env, rpc) {
  return async (request) => {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const source = Object.keys(sourceKeys).find((name) => authorized(request, env(sourceKeys[name])));
    if (!source) return json({ error: "Unauthorized" }, 401);
    let payload;
    try {
      // Clients send one high-water mark per request.
      const body = await request.text();
      if (body.length > 200) return json({ error: "Report too large" }, 413);
      payload = JSON.parse(body);
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }

    const { day, through } = payload ?? {};
    if (!validDate(day) || !Number.isInteger(through) || through < 1 || through > 1500) {
      return json({ error: "Invalid minute report" }, 422);
    }
    try {
      const added = await rpc("record_minutes", { p_source: source, p_day: day, p_through: through });
      return json({ added });
    } catch (error) {
      if (error.code === "22023") return json({ error: "Minute report date out of range" }, 422);
      return json({ error: "Could not save minutes" }, 503);
    }
  };
}
