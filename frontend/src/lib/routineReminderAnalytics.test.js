import test from "node:test";
import assert from "node:assert/strict";
import { summarizeRoutineReminders, trackRoutineReminderEvent } from "./routineReminderAnalytics.js";
import { sanitizeAnalyticsEvent } from "./analyticsSanitizer.js";

test("counts configured and enabled reminders without using message content", () => {
  const reminders = [
    { message: "Retainer", enabled: true },
    { message: "   ", enabled: true },
    { message: "Brush guard", enabled: false }
  ];
  assert.deepEqual(summarizeRoutineReminders(reminders), {
    slot_count: 3,
    configured_count: 2,
    enabled_count: 1
  });
  assert.deepEqual(summarizeRoutineReminders(null), {
    slot_count: 0,
    configured_count: 0,
    enabled_count: 0
  });
});

test("event tracking adds only aggregate counts and explicitly supplied low-cardinality metadata", () => {
  const calls = [];
  trackRoutineReminderEvent("routine_reminder_settings_opened", [
    { message: "private reminder", enabled: true },
    { message: "", enabled: true }
  ], { entry_point: "teeth_step" }, (name, params) => calls.push(sanitizeAnalyticsEvent(name, params)));
  assert.deepEqual(calls, [{
    name: "routine_reminder_settings_opened",
    params: { slot_count: 2, configured_count: 1, enabled_count: 1, entry_point: "teeth_step" }
  }]);
});

test("all ten slots are tracked for each configuration and per-slot usage event without private data", () => {
  const reminders = Array.from({length:10}, (_, i) => ({message: "private " + i, enabled: i !== 2}));
  const names = ["added","removed","enabled_changed","frequency_changed","message_set","message_cleared","saved","shown","completed"];
  for (const suffix of names) {
    for (let slot = 1; slot <= 10; slot++) {
      trackRoutineReminderEvent("routine_reminder_" + suffix, reminders, {reminder_number:slot, message:"private", user_id:"private", schedule_time:"09:00"}, (name, params) => {
        assert.deepEqual(sanitizeAnalyticsEvent(name,params), {name,params:{slot_count:10,configured_count:10,enabled_count:9,reminder_number:slot}});
      });
    }
  }
  assert.deepEqual(summarizeRoutineReminders({message:"legacy",enabled:true}), {slot_count:1,configured_count:1,enabled_count:1});
});
test("invalid slot numbers and counts are dropped", () => {
  for (const invalid of [-1,0,11,1.5,"10"]) {
    assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_saved",{reminder_number:invalid}), {name:"routine_reminder_saved",params:{}});
  }
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_saved",{slot_count:11,configured_count:2.5,enabled_count:-1,reminder_number:10}), {name:"routine_reminder_saved",params:{reminder_number:10}});
});
