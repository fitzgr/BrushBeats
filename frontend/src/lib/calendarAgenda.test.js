import test from "node:test";
import assert from "node:assert/strict";
import { calendarAgendaAvailable, fetchAgenda, getAgendaWindows } from "./calendarAgenda.js";

test("the agenda is enabled only on development and local hosts", () => {
  assert.equal(calendarAgendaAvailable("dev.brushbeats.ca"), true);
  assert.equal(calendarAgendaAvailable("brushbeats.ca"), false);
});

test("morning and evening select the right time windows in order", () => {
  const preferences = { morning: true, eveningToday: true, eveningTomorrow: true };
  const labels = hour => getAgendaWindows(preferences, new Date(2026, 11, 16, hour)).map(window => window.label);
  assert.deepEqual(labels(9), ["Today"]);
  assert.deepEqual(labels(12), []);
  assert.deepEqual(labels(18), ["Rest of today", "Tomorrow"]);
});

test("calendar fetch goes directly to Google and returns only the agenda text", async context => {
  const now = new Date(2026, 11, 16, 18);
  const windows = getAgendaWindows({ eveningToday: true, eveningTomorrow: true }, now);
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(url.href);
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(url.pathname, "/calendar/v3/calendars/primary/events");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(options.cache, "no-store");
    assert.equal(url.searchParams.get("fields").includes("description"), false);
    const eventAt = hour => ({ dateTime: new Date(2026, 11, 16, hour).toISOString() });
    return {
      ok: true,
      json: async () => requests.length === 1
        ? { nextPageToken: "next", items: [
          { summary: "Already started", start: eventAt(17) },
          { summary: "Team check-in", description: "Private", start: eventAt(19) }
        ] }
        : requests.length === 2 ? { items: [] } : { items: [
          { summary: "All-day event", start: { date: "2026-12-17" }, end: { date: "2026-12-18" } }
        ] }
    };
  });
  const { entries } = await fetchAgenda(windows, { token: "test-token" });
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map(entry => entry.label), ["Rest of today", "Tomorrow"]);
  assert.match(entries[0].text, /, Team check-in$/);
  assert.equal(entries[1].text, "All day, All-day event");
  assert.equal(new URL(requests[1]).searchParams.get("pageToken"), "next");
});

test("expired or revoked calendar grants request reconnection", async context => {
  context.mock.method(globalThis, "fetch", async () => ({ status: 401 }));
  const windows = getAgendaWindows({ morning: true }, new Date(2026, 11, 16, 9));
  assert.deepEqual(await fetchAgenda(windows, { token: "expired" }), { reconnect: true });
});
