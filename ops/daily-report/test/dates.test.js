import test from "node:test";
import assert from "node:assert/strict";
import { addDays, isLocalSixAm, previousDayUtcBounds, previousLocalDate } from "../src/dates.js";

test("UTC trigger gate chooses 6 a.m. Toronto in EST and EDT", () => {
  assert.equal(isLocalSixAm(new Date("2026-12-03T11:00:00Z")), true);
  assert.equal(isLocalSixAm(new Date("2026-12-03T10:00:00Z")), false);
  assert.equal(isLocalSixAm(new Date("2026-07-03T10:00:00Z")), true);
  assert.equal(isLocalSixAm(new Date("2026-07-03T11:00:00Z")), false);
});

test("report date is the prior Toronto calendar day around midnight", () => {
  assert.equal(previousLocalDate(new Date("2026-12-03T11:00:00Z")), "2026-12-02");
  assert.equal(previousLocalDate(new Date("2026-07-03T10:00:00Z")), "2026-07-02");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("Cloudflare local-day bounds follow DST day length", () => {
  const spring = previousDayUtcBounds("2026-03-08");
  const fall = previousDayUtcBounds("2026-11-01");
  assert.equal((Date.parse(spring.end) - Date.parse(spring.start)) / 3600000, 23);
  assert.equal((Date.parse(fall.end) - Date.parse(fall.start)) / 3600000, 25);
});
