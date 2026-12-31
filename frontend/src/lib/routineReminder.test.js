import test from "node:test";
import assert from "node:assert/strict";
import { getRoutineReminderMessage, normalizeRoutineReminder, getRoutineReminderMessages, normalizeRoutineReminders, getRoutineReminderEntries, normalizeReminderDisplaySeconds, REMINDER_DISPLAY_MARKS, resolveEveningStart, startRoutineReminderPlayback } from "./routineReminder.js";

const at = (hour, minute) => new Date(2026, 11, 3, hour, minute);
const settings = { enabled: true, message: "  My reminder  " };

test("off, blank, and unset reminders are silent", () => {
  for (const fixture of [undefined, { ...settings, enabled: false }, { ...settings, message: "   " }]) {
    assert.equal(getRoutineReminderMessage(fixture, "brush", at(20, 0)), "");
  }
});

test("every-time mode reminds only when brushing is completed", () => {
  assert.equal(getRoutineReminderMessage(settings, "brush", at(7, 0)), "My reminder");
  assert.equal(getRoutineReminderMessage(settings, "floss", at(20, 0)), "");
  assert.equal(getRoutineReminderMessage(settings, "brush", undefined), "");
});

test("evening cutoff uses local completion time and does not trigger before cutoff", () => {
  const evening = { ...settings, frequency: "evening", eveningStart: "19:30" };
  assert.equal(getRoutineReminderMessage(evening, "brush", at(19, 29)), "");
  assert.equal(getRoutineReminderMessage(evening, "brush", at(19, 30)), "My reminder");
  assert.equal(getRoutineReminderMessage(evening, "brush", at(0, 30)), "My reminder");
  assert.equal(getRoutineReminderMessage(evening, "brush", at(3, 59)), "My reminder");
  assert.equal(getRoutineReminderMessage(evening, "brush", at(4, 0)), "");
  assert.equal(normalizeRoutineReminder({ eveningStart: "25:00" }).eveningStart, "18:00");
});

test("morning cutoff and multiple matching reminders use local completion time", () => {
  const reminders = [
    { enabled: true, message: "Retainer" },
    { enabled: true, message: "Morning", frequency: "morning", morningEnd: "10:30" },
    { enabled: true, message: "Evening", frequency: "evening" },
    { enabled: false, message: "Disabled" },
    { enabled: true, message: "  " },
    { enabled: true, message: "Sixth reminder" }
  ];
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(10, 29)), ["Retainer", "Morning", "Sixth reminder"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(10, 30)), ["Retainer", "Sixth reminder"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(18, 0)), ["Retainer", "Evening", "Sixth reminder"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "floss", at(18, 0)), []);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", undefined), []);
  assert.equal(normalizeRoutineReminders(reminders).length, 6);
  const many = Array.from({ length: 11 }, (_, i) => ({ enabled: true, message: String(i + 1) }));
  assert.equal(normalizeRoutineReminders(many).length, 10);
  assert.deepEqual(getRoutineReminderMessages(many, "brush", at(18, 0)), many.slice(0, 10).map(item => item.message));
});
test("shared morning start controls both morning and evening reminders", () => {
  const reminders = [{ ...settings, message: "Morning", frequency: "morning" }, { ...settings, message: "Evening", frequency: "evening" }];
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(0, 25)), ["Evening"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(4, 0)), ["Morning"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(5, 29), "18:00", "05:30"), ["Evening"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(5, 30), "18:00", "05:30"), ["Morning"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(12, 0)), []);
});
test("legacy single reminders migrate without losing their settings", () => {
  const legacy = { enabled: true, message: "Night guard", frequency: "evening", eveningStart: "20:30" };
  assert.deepEqual(normalizeRoutineReminders(legacy), [{ ...legacy, morningEnd: "12:00" }]);
  assert.deepEqual(getRoutineReminderMessages(legacy, "brush", at(20, 30)), ["Night guard"]);
  assert.deepEqual(normalizeRoutineReminders(undefined), []);
  assert.equal(normalizeRoutineReminder({ morningEnd: "25:00" }).morningEnd, "12:00");
});

test("display time supports every whole-second shortcut through ten and survives reload", () => {
  assert.deepEqual(REMINDER_DISPLAY_MARKS, [1,2,3,4,5,6,7,8,9,10]);
  for (const seconds of REMINDER_DISPLAY_MARKS) {
    assert.equal(normalizeReminderDisplaySeconds(JSON.parse(JSON.stringify(seconds))), seconds);
  }
  assert.equal(normalizeReminderDisplaySeconds(undefined),2);
  assert.equal(normalizeReminderDisplaySeconds(null),2);
  assert.equal(normalizeReminderDisplaySeconds(0),1);
  assert.equal(normalizeReminderDisplaySeconds(99),10);
});
test("eligible reminders preserve original slot numbers through ten", () => {
  const reminders = Array.from({length:11}, (_, index) => ({enabled: index === 5 || index === 9 || index === 10, message: String(index+1)}));
  assert.deepEqual(getRoutineReminderEntries(reminders,"brush",at(18,0)), [{message:"6",reminderNumber:6},{message:"10",reminderNumber:10}]);
  assert.deepEqual(getRoutineReminderEntries(reminders,"floss",at(18,0)), []);
});

test("shared cutoff overrides legacy per-reminder times and keeps original order", () => {
  const reminders = [
    { ...settings, message: "First", frequency: "evening", eveningStart: "17:00" },
    { ...settings, message: "Second", frequency: "evening", eveningStart: "21:00" },
    { ...settings, message: "Every time" }
  ];
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(19, 14), "19:15"), ["Every time"]);
  assert.deepEqual(getRoutineReminderMessages(reminders, "brush", at(19, 15), "19:15"), ["First", "Second", "Every time"]);
  assert.equal(resolveEveningStart(undefined, reminders), "17:00");
  assert.equal(resolveEveningStart(undefined, [{ ...reminders[0], enabled: false }, reminders[1]]), "21:00");
  assert.equal(resolveEveningStart("19:15", reminders), "19:15");
  assert.equal(resolveEveningStart("invalid", []), "18:00");
});

function reminderPlaybackFixture({ speak = true, reminderCount = 3 } = {}) {
  const pending = new Map();
  const spoken = [];
  let nextId = 0;
  let advanced = 0;
  let cancellations = 0;
  const timers = {
    setTimeout(fn, ms) { const id = ++nextId; pending.set(id, { fn, ms }); return id; },
    clearTimeout(id) { pending.delete(id); }
  };
  const synthesis = {
    getVoices: () => [],
    speak(utterance) { spoken.push(utterance); },
    cancel() { cancellations++; }
  };
  class Utterance { constructor(text) { this.text = text; } }
  function start() {
    return startRoutineReminderPlayback({
      message: "Take medication", reminderCount, displaySeconds: 4,
      speak, language: "en-CA", timers, synthesis, Utterance,
      onAdvance: () => { advanced++; }
    });
  }
  function runTimer(ms) {
    const timer = [...pending].find(([, entry]) => entry.ms === ms);
    assert.ok(timer);
    pending.delete(timer[0]);
    timer[1].fn();
  }
  return { start, pending, spoken, runTimer, get advanced() { return advanced; }, get cancellations() { return cancellations; } };
}

test("pause cancels active speech and watchdog; resume speaks the same reminder and advances after its delay", () => {
  const fixture = reminderPlaybackFixture();
  const pause = fixture.start();
  assert.equal(fixture.spoken.length, 1);
  const staleEnd = fixture.spoken[0].onend;
  const staleWatchdog = [...fixture.pending.values()][0].fn;
  pause();
  assert.equal(fixture.cancellations, 1);
  assert.equal(fixture.pending.size, 0);
  assert.equal(fixture.spoken[0].onend, null);
  staleEnd();
  staleWatchdog();
  assert.equal(fixture.pending.size, 0);
  assert.equal(fixture.advanced, 0);
  pause();
  assert.equal(fixture.cancellations, 1);
  const stop = fixture.start();
  assert.equal(fixture.spoken[1].text, fixture.spoken[0].text);
  fixture.spoken[1].onend();
  fixture.runTimer(4000);
  assert.equal(fixture.advanced, 1);
  stop();
  assert.equal(fixture.pending.size, 0);
});

test("pause during the inter-reminder delay cancels the advance and restarts the delay on resume", () => {
  const fixture = reminderPlaybackFixture({ speak: false });
  const pause = fixture.start();
  const stale = [...fixture.pending.values()][0].fn;
  pause();
  assert.equal(fixture.pending.size, 0);
  stale();
  assert.equal(fixture.advanced, 0);
  const stop = fixture.start();
  fixture.runTimer(4000);
  assert.equal(fixture.advanced, 1);
  stop();
});

test("pausing after speech finishes cancels the repeat without cutting unrelated audio", () => {
  const fixture = reminderPlaybackFixture({ reminderCount: 1 });
  const pause = fixture.start();
  fixture.spoken[0].onend();
  const stale = [...fixture.pending.values()][0].fn;
  pause();
  assert.equal(fixture.cancellations, 0);
  assert.equal(fixture.pending.size, 0);
  stale();
  assert.equal(fixture.advanced, 0);
  const stop = fixture.start();
  fixture.spoken[1].onend();
  fixture.runTimer(4000);
  assert.equal(fixture.advanced, 1);
  stop();
});

test("a single visual reminder remains visible and doesn't auto-advance", () => {
  const fixture = reminderPlaybackFixture({ speak: false, reminderCount: 1 });
  const stop = fixture.start();
  assert.equal(fixture.pending.size, 0);
  assert.equal(fixture.advanced, 0);
  stop();
});
