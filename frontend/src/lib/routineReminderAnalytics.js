import { trackEvent } from "./analytics.js";
import { normalizeRoutineReminders } from "./routineReminder.js";

// Message contents and schedule times stay local. A configured reminder is a
// reminder with a non-empty message; an enabled reminder must also be enabled.
export function summarizeRoutineReminders(reminders) {
  const items = normalizeRoutineReminders(reminders);
  const configured = items.filter((item) => typeof item?.message === "string" && item.message.trim());
  return {
    slot_count: items.length,
    configured_count: configured.length,
    enabled_count: configured.filter((item) => item.enabled).length
  };
}

export function trackRoutineReminderEvent(name, reminders, params = {}, track = trackEvent) {
  track(name, { ...summarizeRoutineReminders(reminders), ...params });
}
