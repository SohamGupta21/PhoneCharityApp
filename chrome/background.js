import { dayAt, isInstagram, sampleClock } from "./clock.js";

const IDLE_SECONDS = 15;
const MINUTE_MS = 60_000;
const ALARM = "retry-uploads";
let baseline = null;
let work = Promise.resolve();
let uploading = false;
let syncRequested = false;

function serial(action) {
  const result = work.then(action);
  work = result.catch((error) => console.warn("Instagram Tax:", error.message));
  return result;
}

async function readState() {
  const { tax = {} } = await chrome.storage.local.get("tax");
  return { config: null, days: {}, uploadStatus: "", ...tax };
}

function save(state) {
  return chrome.storage.local.set({ tax: state });
}

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !isInstagram(tab.url)) return null;
  const [window, idle] = await Promise.all([
    chrome.windows.get(tab.windowId).catch(() => null),
    chrome.idle.queryState(IDLE_SECONDS),
  ]);
  return window?.focused && idle === "active" ? tab.id : null;
}

function record(atTransition = false, senderTabId) {
  const now = Date.now();
  return serial(async () => {
    const state = await readState();
    if (!state.config) return;
    const active = await activeTabId();
    if (senderTabId !== undefined && active !== senderTabId) return;

    const sample = sampleClock(baseline, active, now, state.config.timeZone, atTransition);
    baseline = sample.next;
    let ready = false;
    for (const [day, amount] of sample.increments) {
      if (!amount) continue;
      const bucket = state.days[day] ??= { milliseconds: 0, synced: 0 };
      const previousMinutes = Math.floor(bucket.milliseconds / MINUTE_MS);
      bucket.milliseconds = Math.min(1500 * MINUTE_MS, bucket.milliseconds + amount);
      ready ||= Math.floor(bucket.milliseconds / MINUTE_MS) > previousMinutes;
    }
    if (sample.increments.length) await save(state);
    if (ready) requestSync();
  });
}

function endpointFor(value) {
  const url = new URL(value.trim());
  const isSupabase = url.protocol === "https:" && /^[a-z0-9-]+\.supabase\.co$/.test(url.host);
  const isLocal = url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((!isSupabase && !isLocal) || url.username || url.password) {
    throw new Error("Enter the HTTPS Supabase project URL or a loopback HTTP URL.");
  }
  return new URL("/functions/v1/minutes", url.origin).href;
}

function status(state) {
  if (!state.config) return { configured: false };
  const { endpoint, timeZone } = state.config;
  const day = dayAt(Date.now(), timeZone);
  const today = state.days[day] ?? { milliseconds: 0, synced: 0 };
  return {
    configured: true, endpoint: new URL(endpoint).origin, timeZone,
    minutes: Math.floor(today.milliseconds / MINUTE_MS),
    synced: today.synced, uploadStatus: state.uploadStatus,
  };
}

function saveSettings(message) {
  return serial(async () => {
    const state = await readState();
    const endpoint = endpointFor(message.endpoint);
    const token = message.token.trim() || state.config?.token;
    const timeZone = message.timeZone.trim();
    if (!/^[a-zA-Z0-9_-]{32,128}$/.test(token ?? "")) throw new Error("Enter your Chrome device token.");
    dayAt(Date.now(), timeZone);
    if (state.config?.timeZone !== timeZone && Object.keys(state.days).length) {
      throw new Error("The billing time zone is fixed once this profile has tracked time.");
    }
    if (state.config?.endpoint !== endpoint) {
      for (const bucket of Object.values(state.days)) bucket.synced = 0;
    }
    state.config = { endpoint, token, timeZone };
    state.uploadStatus = "";
    baseline = null;
    await save(state);
    requestSync();
    return status(state);
  });
}

function pending(state) {
  const today = dayAt(Date.now(), state.config.timeZone);
  const firstDay = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10);
  return Object.entries(state.days)
    .filter(([day, bucket]) => day >= firstDay && day <= today &&
      Math.floor(bucket.milliseconds / MINUTE_MS) > bucket.synced)
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([day, bucket]) => ({ day, through: Math.floor(bucket.milliseconds / MINUTE_MS) }));
}

function requestSync() {
  syncRequested = true;
  if (uploading) return;
  uploading = true;
  void (async () => {
    while (syncRequested) {
      syncRequested = false;
      const { config, days } = await serial(readState);
      if (!config) continue;
      for (const minute of pending({ config, days })) {
        let accepted = false;
        let uploadStatus = "";
        try {
          const response = await fetch(config.endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
            body: JSON.stringify(minute),
            signal: AbortSignal.timeout(10_000),
          });
          accepted = response.ok;
          if (!accepted) uploadStatus = `Upload rejected (${response.status}).`;
        } catch {
          uploadStatus = "Offline. Minutes are saved on this device.";
        }
        await serial(async () => {
          const state = await readState();
          if (state.config?.endpoint !== config.endpoint || state.config?.token !== config.token) return;
          if (accepted) {
            const bucket = state.days[minute.day];
            bucket.synced = Math.max(bucket.synced, minute.through);
          }
          state.uploadStatus = uploadStatus;
          await save(state);
        });
        // A date-specific rejection should not hold up later days.
        if (uploadStatus && uploadStatus !== "Upload rejected (422).") break;
      }
    }
  })().catch((error) => console.warn("Instagram Tax:", error.message))
    .finally(() => { uploading = false; if (syncRequested) requestSync(); });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "sample" && sender.frameId === 0 && isInstagram(sender.url)) {
    record(false, sender.tab?.id).then(() => respond({}), () => respond({}));
    return true;
  }
  if (sender.url !== chrome.runtime.getURL("settings.html")) return false;
  const result = message.type === "save" ? saveSettings(message) : serial(async () => status(await readState()));
  result.then(respond, (error) => respond({ error: error.message }));
  return true;
});

chrome.tabs.onActivated.addListener(() => record(true));
chrome.tabs.onRemoved.addListener((tabId) => { if (baseline?.activeTab === tabId) record(true); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url && (baseline?.activeTab === tabId || isInstagram(change.url))) record(true);
});
chrome.windows.onFocusChanged.addListener(() => record(true));
chrome.idle.onStateChanged.addListener(() => record(true));
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === ALARM) requestSync(); });
chrome.runtime.onStartup.addListener(requestSync);
chrome.idle.setDetectionInterval(IDLE_SECONDS);
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.alarms.create(ALARM, { periodInMinutes: 1 });
