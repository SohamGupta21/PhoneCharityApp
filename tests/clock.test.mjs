import assert from "node:assert/strict";
import test from "node:test";
import { dayAt, isInstagram, sampleClock } from "../chrome/clock.js";

const zone = "America/Chicago";
const start = Date.parse("2026-12-23T01:00:00Z");
const day = "2026-12-22";

test("matches Instagram subdomains and rejects lookalikes", () => {
  assert.equal(isInstagram("https://www.instagram.com/reels"), true);
  assert.equal(isInstagram("https://instagram.com"), true);
  assert.equal(isInstagram("https://instagram.com.example.org"), false);
  assert.equal(isInstagram("https://example.org/instagram.com"), false);
  assert.equal(isInstagram("http://instagram.com"), false);
});

test("accumulates exactly one minute across short sessions", () => {
  let baseline = null;
  let milliseconds = 0;
  const tick = (tab, now, transition = false) => {
    const { next, increments } = sampleClock(baseline, tab, start + now, zone, transition);
    baseline = next;
    milliseconds += increments.reduce((sum, [, duration]) => sum + duration, 0);
  };
  for (let elapsed = 0; elapsed <= 25_000; elapsed += 5_000) tick(1, elapsed);
  tick(null, 28_000, true);
  tick(null, 70_000);
  assert.equal(milliseconds, 28_000);
  for (let elapsed = 70_000; elapsed <= 100_000; elapsed += 5_000) tick(2, elapsed);
  tick(null, 102_000, true);
  assert.equal(milliseconds, 60_000);
});

test("drops time across sleep, clock regression and an unobserved tab switch", () => {
  const first = sampleClock(null, 1, start, zone).next;
  assert.deepEqual(sampleClock(first, 1, start + 60_000, zone).increments, []);
  assert.deepEqual(sampleClock(first, 1, start - 5000, zone).increments, []);
  assert.deepEqual(sampleClock(first, 2, start + 5000, zone).increments, []);
  assert.deepEqual(sampleClock(first, null, start + 5000, zone, true).increments, [[day, 5000]]);
});

test("splits midnight without losing time and uses local DST dates", () => {
  const midnight = Date.parse("2027-03-15T05:00:00Z"); // CDT
  const first = sampleClock(null, 1, midnight - 2500, zone).next;
  const result = sampleClock(first, 1, midnight + 3500, zone);
  assert.deepEqual(result.increments, [["2027-03-14", 2500], ["2027-03-15", 3500]]);
  assert.equal(dayAt(Date.parse("2027-03-15T04:59:59Z"), zone), "2027-03-14");
});
