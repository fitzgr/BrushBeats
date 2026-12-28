import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { advanceAgenda, calendarAgendaAvailable, fetchAgenda, fetchAgendaWithRenewal, renewCalendarConnection, getTodayPreviewWindows, getAgendaWindows, getAgendaOptions, calendarSpeechSettingKey, selectCalendarVoice, localizeCalendarEntry, startAgendaEntryPlayback } from "./calendarAgenda.js";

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

test("overnight evening agenda uses the upcoming waking day and switches at morning start", () => {
  const preferences = { morning: true, eveningToday: true, eveningTomorrow: true };
  const at = (hour, minute) => new Date(2026, 11, 19, hour, minute);
  const windows = getAgendaWindows(preferences, at(0, 25));
  assert.deepEqual(windows.map(window => window.label), ["Today"]);
  assert.equal(windows[0].start.getTime(), at(0, 25).getTime());
  assert.equal(windows[0].end.getTime(), new Date(2026, 11, 20).getTime());
  assert.deepEqual(getAgendaWindows({ morning: true }, at(3, 59)), []);
  assert.deepEqual(getAgendaWindows({ eveningToday: true }, at(3, 59)), []);
  assert.deepEqual(getAgendaWindows({ morning: true }, at(4, 0)).map(window => window.label), ["Today"]);
  assert.deepEqual(getAgendaWindows({ morning: true }, at(5, 29), "18:00", "05:30"), []);
  assert.deepEqual(getAgendaWindows({ morning: true }, at(5, 30), "18:00", "05:30").map(window => window.label), ["Today"]);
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
  assert.equal(entries[0].title, "Team check-in");
  assert.equal(entries[0].startsAt, new Date(2026, 11, 16, 19).toISOString());
  assert.equal(entries[1].title, "All-day event");
  assert.equal(entries[1].allDay, true);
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
  const defaultLocal = { localService: true, default: true, lang: "en-US" };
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
  let headingsSpoken = 0;
  const synthesis = { speak(utterance) { spoken.push(utterance); }, cancel() { cancelled++; } };
  class Utterance { constructor(text) { this.text = text; } }
  const stop = startAgendaEntryPlayback({ entry, heading: "Tomorrow. ", speak, voice, synthesis, Utterance, displaySeconds: 3, onAdvance: () => advanced++, onHeadingSpoken: () => headingsSpoken++, timers });
  return { pending, spoken, stop, get advanced() { return advanced; }, get cancelled() { return cancelled; }, get headingsSpoken() { return headingsSpoken; }, run(delay) {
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

test("calendar voice matches the app language instead of the device default", () => {
  const wrongDefault = { localService: true, default: true, lang: "tr-TR" };
  const english = { localService: true, lang: "en-CA" };
  const british = { localService: true, lang: "en-GB" };
  const spanish = { localService: true, lang: "es-MX" };
  const remoteExact = { localService: false, lang: "es-ES", default: true };
  const voices = [wrongDefault, english, british, spanish, remoteExact];
  assert.equal(selectCalendarVoice(voices, "en-GB"), british);
  assert.equal(selectCalendarVoice(voices, "en"), english);
  assert.equal(selectCalendarVoice(voices, "es-ES"), spanish);
  assert.equal(selectCalendarVoice(voices, "tr"), wrongDefault);
  assert.equal(selectCalendarVoice([wrongDefault, remoteExact], "en"), null);
});

test("calendar speech and display localize the date labels and times without changing real event titles", () => {
  const translate = lang => {
    const data = JSON.parse(readFileSync(new URL("../../public/locales/" + lang + "/translation.json", import.meta.url)));
    return (key, { defaultValue }) => data.calendarAgenda[key.split(".")[1]] || defaultValue;
  };
  const allDay = { label: "Tomorrow", title: "My event", allDay: true };
  assert.deepEqual(localizeCalendarEntry(allDay, "es", translate("es")), { label: "Mañana", text: "Todo el día, My event" });
  assert.deepEqual(localizeCalendarEntry(allDay, "tr", translate("tr")), { label: "Yarın", text: "Tüm gün, My event" });
  const timed = { label: "Today", title: "My event", startsAt: new Date(2026, 11, 16, 19, 30).toISOString() };
  assert.equal(localizeCalendarEntry(timed, "tr", translate("tr")).text, "19:30, My event");
  assert.match(localizeCalendarEntry(timed, "en", translate("en")).text, /7:30\s*PM, My event/i);
  assert.equal(localizeCalendarEntry({ label: "Today", empty: true }, "es", translate("es")).text, "No hay eventos.");
  assert.equal(localizeCalendarEntry({ ...allDay, sampleKey: "sampleBirthday" }, "tr", translate("tr")).text, "Tüm gün, Doğum günü");
});

test("live preview begins now and rotation drops elapsed timed events", async () => {
  const { getTodayPreviewWindows, pruneElapsedAgenda, calendarAgendaHeading } = await import("./calendarAgenda.js");
  const now = new Date(2026, 11, 16, 17, 31);
  const [window] = getTodayPreviewWindows(now);
  assert.equal(window.start.getTime(), now.getTime());
  assert.equal(window.includeAllDay, false);
  const past = { label: "Rest of today", startsAt: new Date(2026, 11, 16, 17).toISOString() };
  const future = { label: "Rest of today", startsAt: new Date(2026, 11, 16, 18).toISOString() };
  const tomorrow = { label: "Tomorrow", allDay: true };
  const pruned = pruneElapsedAgenda({ entries: [past, future, tomorrow] }, now);
  assert.deepEqual(pruned.entries, [future, tomorrow]);
  assert.equal(pruned.index, 0);
  const translate = (key, options) => options.defaultValue;
  assert.equal(calendarAgendaHeading(pruned.entries, 1, "Tomorrow", translate, new Set(["Rest of today"])), "And for tomorrow. ");
  assert.equal(calendarAgendaHeading([tomorrow], 0, "Tomorrow", translate, new Set()), "Here are tomorrow’s events. ");
});

test("agenda introductions are spoken once per section per reminder session, including wraparound", async () => {
  const { calendarAgendaHeading } = await import("./calendarAgenda.js");
  const entries = [
    { label: "Rest of today" }, { label: "Rest of today" },
    { label: "Tomorrow" }, { label: "Tomorrow" }
  ];
  const translate = (key, options) => options.defaultValue;
  const play = (index, introduced) => {
    const entry = entries[index];
    const heading = calendarAgendaHeading(entries, index, entry.label, translate, introduced);
    if (heading) introduced.add(entry.label);
    return heading;
  };
  for (let session = 0; session < 2; session++) {
    const introduced = new Set();
    assert.deepEqual([0, 1, 2, 3, 0, 1, 2, 3].map(index => play(index, introduced)),
      ["Rest of today. ", "", "And for tomorrow. ", "", "", "", "", ""]);
    assert.equal(play(0, introduced), "");
    assert.equal(play(2, introduced), "");
  }
  const startedSilently = new Set();
  assert.equal(play(1, startedSilently), "Rest of today. ");
  assert.equal(play(3, startedSilently), "And for tomorrow. ");
});

test("an introduction is recorded only when local speech actually begins", () => {
  const silent = playbackFixture(false);
  assert.equal(silent.headingsSpoken, 0);
  silent.stop();
  const spoken = playbackFixture(true);
  assert.equal(spoken.headingsSpoken, 0);
  spoken.spoken[0].onstart();
  assert.equal(spoken.headingsSpoken, 1);
  spoken.spoken[0].onend();
  assert.equal(spoken.headingsSpoken, 1);
  spoken.stop();
  const cancelled = playbackFixture(true);
  const start = cancelled.spoken[0].onstart;
  cancelled.stop();
  start();
  assert.equal(cancelled.headingsSpoken, 0);
});

test("a new agenda restores a saved connection after reload without asking for consent", async context => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(String(url));
    if (url === "/api/calendar/renew") {
      assert.equal(JSON.parse(options.body).profile, "guest");
      assert.equal(options.credentials, "same-origin");
      return new Response(JSON.stringify({ token: "restored", expiresAt: Date.now() + 3600000, persistent: true }));
    }
    assert.equal(options.headers.Authorization, "Bearer restored");
    return new Response(JSON.stringify({ items: [] }));
  });
  const windows = getTodayPreviewWindows();
  const next = await fetchAgendaWithRenewal(windows, undefined, "guest", true);
  assert.equal(next.authorization.token, "restored");
  assert.equal(next.result.entries[0].empty, true);
  assert.equal(requests.length, 2);
});

test("an API-rejected access token is silently renewed once", async context => {
  let googleCalls = 0;
  let renewCalls = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "/api/calendar/renew") {
      renewCalls++;
      return new Response(JSON.stringify({ token: "new", expiresAt: Date.now() + 3600000, persistent: true }));
    }
    if (++googleCalls === 1) {
      assert.equal(options.headers.Authorization, "Bearer old");
      return new Response(null, { status: 401 });
    }
    assert.equal(options.headers.Authorization, "Bearer new");
    return new Response(JSON.stringify({ items: [] }));
  });
  const next = await fetchAgendaWithRenewal(getTodayPreviewWindows(), {
    token: "old", persistent: true, expiresAt: Date.now() + 3600000
  }, "guest", true);
  assert.equal(next.authorization.token, "new");
  assert.ok(next.result.entries);
  assert.equal(renewCalls, 1);
  assert.equal(googleCalls, 2);
});

test("temporary renewal errors do not prompt consent; the next routine retries", async context => {
  let renewCalls = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (url === "/api/calendar/renew") {
      if (++renewCalls === 1) return new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
      return new Response(JSON.stringify({ token: "recovered", expiresAt: Date.now() + 3600000, persistent: true }));
    }
    return new Response(JSON.stringify({ items: [] }));
  });
  const expired = { token: "old", persistent: true, expiresAt: Date.now() - 1000 };
  assert.deepEqual(await fetchAgendaWithRenewal(getTodayPreviewWindows(), expired, "guest", true), { result: { unavailable: true } });
  const next = await fetchAgendaWithRenewal(getTodayPreviewWindows(), expired, "guest", true);
  assert.equal(next.authorization.token, "recovered");
  assert.equal(renewCalls, 2);
});

test("explicit Google revocation or a forgotten connection requires reconnection", async context => {
  let status = 401;
  context.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    error: status === 401 ? "reconnect" : "not_connected"
  }), { status }));
  for (const code of [401, 404]) {
    status = code;
    assert.deepEqual(await fetchAgendaWithRenewal(getTodayPreviewWindows(), null, "guest", true), {
      result: { reconnect: true }, authorization: null
    });
  }
});

test("concurrent renewal is shared per profile and session-only mode does not restore a saved grant", async context => {
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ token: "new", expiresAt: Date.now() + 3600000, persistent: true }));
  });
  const one = renewCalendarConnection("guest");
  const two = renewCalendarConnection("guest");
  assert.equal(one, two);
  assert.equal((await one).grant.token, "new");
  assert.equal(calls, 1);
  assert.deepEqual(await fetchAgendaWithRenewal(getTodayPreviewWindows(), null, "guest", false), { result: { reconnect: true } });
  assert.equal(calls, 1);
});

test("a near-expiry access token rejected during a temporary refresh outage does not prompt for consent", async context => {
  context.mock.method(globalThis, "fetch", async url => url === "/api/calendar/renew"
    ? new Response(JSON.stringify({ error: "unavailable" }), { status: 503 })
    : new Response(null, { status: 401 }));
  assert.deepEqual(await fetchAgendaWithRenewal(getTodayPreviewWindows(), {
    token: "old", persistent: true, expiresAt: Date.now() + 30000
  }, "guest", true), { result: { unavailable: true } });
});
