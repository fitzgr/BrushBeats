import test from "node:test";
import assert from "node:assert/strict";
import { advanceAgenda, calendarAgendaAvailable, fetchAgenda, getAgendaWindows, getAgendaOptions } from "./calendarAgenda.js";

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

test("agenda loops in both directions and dismisses one occurrence per routine", () => {
  const entries = [{ text: "A" }, { text: "A" }, { text: "B" }];
  const last = advanceAgenda({ entries }, "previous");
  assert.equal(last.index, 2);
  assert.equal(advanceAgenda(last, "next").index, 0);
  const two = advanceAgenda(last, "dismiss");
  assert.equal(two.index, 0);
  const single = advanceAgenda(two, "dismiss");
  assert.equal(single.entries[0], entries[1]);
  const repeat = advanceAgenda(single, "next");
  assert.equal(repeat.index, 0);
  assert.notEqual(repeat, single);
  assert.deepEqual(advanceAgenda(repeat, "dismiss").entries, []);
  assert.equal(entries.length, 3);
});

test("an empty agenda is a single non-repeating status", async context => {
  context.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => ({ items: [] }) }));
  const windows = getAgendaWindows({ eveningToday: true, eveningTomorrow: true }, new Date(2026, 11, 16, 19));
  const { entries } = await fetchAgenda(windows, { token: "test" });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].empty, true);
});

test("both evening options use the shared cutoff, including minutes", () => {
  const preferences = { morning: true, eveningToday: true, eveningTomorrow: true };
  const at = (hour, minute) => new Date(2026, 11, 16, hour, minute);
  assert.deepEqual(getAgendaWindows(preferences, at(19, 29), "19:30"), []);
  const windows = getAgendaWindows(preferences, at(19, 30), "19:30");
  assert.deepEqual(windows.map(window => window.label), ["Rest of today", "Tomorrow"]);
  assert.equal(windows[0].start.getTime(), at(19, 30).getTime());
  assert.equal(windows[1].start.getHours(), 0);
  assert.deepEqual(getAgendaWindows(preferences, at(9, 0), "19:30").map(window => window.label), ["Today"]);
  const options = getAgendaOptions("19:30", "en-US");
  assert.match(options[1][1], /7:30\s*PM/i);
  assert.match(options[2][1], /7:30\s*PM/i);
  assert.deepEqual(getAgendaWindows({ eveningToday: true }, at(11, 30), "11:30").map(window => window.label), ["Rest of today"]);
});
