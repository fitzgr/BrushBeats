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
