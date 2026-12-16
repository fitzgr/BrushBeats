import test from "node:test";
import assert from "node:assert/strict";
import { advanceAgenda, calendarAgendaAvailable, fetchAgenda, getAgendaWindows, getAgendaOptions, calendarSpeechSettingKey, selectCalendarVoice, startAgendaEntryPlayback } from "./calendarAgenda.js";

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

test("calendar speech settings are separately keyed by profile", () => {
  assert.notEqual(calendarSpeechSettingKey("guest"), calendarSpeechSettingKey("profile:one"));
  assert.notEqual(calendarSpeechSettingKey("profile:one"), calendarSpeechSettingKey("profile:two"));
  assert.equal(calendarSpeechSettingKey("guest"), "calendarAgenda.spoken.guest");
});

const localVoice = { localService: true, default: false, lang: "en-CA" };
test("calendar speech uses only on-device voices, including non-default Android voices", () => {
  const remote = { localService: false, default: true };
  const defaultLocal = { localService: true, default: true };
  assert.equal(selectCalendarVoice([remote]), null);
  assert.equal(selectCalendarVoice([remote, localVoice]), localVoice);
  assert.equal(selectCalendarVoice([localVoice, defaultLocal]), defaultLocal);
});

function playbackFixture(speak, entry = { text: "7:30 PM, Team meeting" }, voice = localVoice) {
  const pending = new Map();
  let nextId = 0;
  const timers = {
    setTimeout(callback, delay) { const id = ++nextId; pending.set(id, { callback, delay }); return id; },
    clearTimeout(id) { pending.delete(id); }
  };
  const spoken = [];
  let advanced = 0;
  let cancelled = 0;
  const synthesis = { speak(utterance) { spoken.push(utterance); }, cancel() { cancelled++; } };
  class Utterance { constructor(text) { this.text = text; } }
  const stop = startAgendaEntryPlayback({ entry, heading: "Tomorrow. ", speak, voice, synthesis, Utterance, displaySeconds: 3, onAdvance: () => advanced++, timers });
  return { pending, spoken, stop, get advanced() { return advanced; }, get cancelled() { return cancelled; }, run(delay) {
    const [id, task] = [...pending].find(([, item]) => item.delay === delay);
    pending.delete(id);
    task.callback();
  } };
}

test("visual-only rotation does not speak and advances after the display time", () => {
  const fixture = playbackFixture(false);
  assert.equal(fixture.spoken.length, 0);
  fixture.run(3000);
  assert.equal(fixture.advanced, 1);
  fixture.stop();
});

test("spoken rotation waits until the time and title finish, then the pause", () => {
  const fixture = playbackFixture(true);
  assert.equal(fixture.spoken[0].text, "Tomorrow. 7:30 PM, Team meeting");
  assert.equal(fixture.advanced, 0);
  assert.deepEqual([...fixture.pending.values()].map(task => task.delay), [30000]);
  fixture.spoken[0].onend();
  assert.deepEqual([...fixture.pending.values()].map(task => task.delay), [3000]);
  fixture.run(3000);
  assert.equal(fixture.advanced, 1);
  fixture.stop();
});

test("switching speech off mid-event cancels the old utterance and timers", () => {
  const fixture = playbackFixture(true);
  const oldEnd = fixture.spoken[0].onend;
  fixture.stop();
  oldEnd();
  assert.equal(fixture.cancelled, 1);
  assert.equal(fixture.pending.size, 0);
  assert.equal(fixture.advanced, 0);
});

test("a remote-only voice falls back to silent rotation; empty agendas never loop", () => {
  const fixture = playbackFixture(true, undefined, { localService: false });
  assert.equal(fixture.spoken.length, 0);
  fixture.run(3000);
  assert.equal(fixture.advanced, 1);
  const empty = playbackFixture(true, { text: "No events.", empty: true });
  empty.spoken[0].onend();
  assert.equal(empty.pending.size, 0);
  empty.stop();
});
