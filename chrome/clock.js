const formatters = new Map();
const MAX_GAP_MS = 12_000;

export function dayAt(timestamp, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat("en", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }));
  }
  const parts = Object.fromEntries(formatters.get(timeZone).formatToParts(timestamp)
    .map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isInstagram(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" &&
      (url.hostname === "instagram.com" || url.hostname.endsWith(".instagram.com"));
  } catch {
    return false;
  }
}

// The caller supplies a verified active tab ID, or null when inactive.
export function sampleClock(previous, activeTab, now, timeZone, atTransition = false) {
  const next = activeTab === null ? null : { activeTab, timestamp: now };
  const elapsed = previous ? now - previous.timestamp : 0;
  if (!previous || elapsed <= 0 || elapsed > MAX_GAP_MS ||
      (previous.activeTab !== activeTab && !atTransition)) {
    return { next, increments: [] };
  }

  const startDay = dayAt(previous.timestamp, timeZone);
  const endDay = dayAt(now, timeZone);
  if (startDay === endDay) return { next, increments: [[startDay, elapsed]] };

  let low = previous.timestamp;
  let high = now;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (dayAt(mid, timeZone) === startDay) low = mid;
    else high = mid;
  }
  return { next, increments: [[startDay, high - previous.timestamp], [endDay, now - high]] };
}
