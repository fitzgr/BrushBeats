export const DEFAULT_ROUTINE_REMINDER = Object.freeze({
  enabled: false,
  message: "",
  frequency: "always",
  morningEnd: "12:00",
  eveningStart: "18:00"
});

const VALID_LOCAL_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const MAX_REMINDER_LENGTH = 150;
export const MAX_ROUTINE_REMINDERS = 10;
export const MIN_REMINDER_DISPLAY_SECONDS = 1;
export const MAX_REMINDER_DISPLAY_SECONDS = 10;
export const DEFAULT_REMINDER_DISPLAY_SECONDS = 2;
export const REMINDER_DISPLAY_MARKS = Object.freeze(Array.from({ length: MAX_REMINDER_DISPLAY_SECONDS - MIN_REMINDER_DISPLAY_SECONDS + 1 }, (_, i) => MIN_REMINDER_DISPLAY_SECONDS + i));

export function normalizeReminderDisplaySeconds(value) {
  const numeric = value == null || value === "" ? DEFAULT_REMINDER_DISPLAY_SECONDS : Number(value);
  return Number.isFinite(numeric) ? Math.max(MIN_REMINDER_DISPLAY_SECONDS, Math.min(MAX_REMINDER_DISPLAY_SECONDS, Math.round(numeric))) : DEFAULT_REMINDER_DISPLAY_SECONDS;
}

export function normalizeRoutineReminder(settings) {
  return {
    enabled: settings?.enabled === true,
    message: typeof settings?.message === "string" ? settings.message.slice(0, MAX_REMINDER_LENGTH) : "",
    frequency: ["morning", "evening"].includes(settings?.frequency) ? settings.frequency : "always",
    morningEnd: VALID_LOCAL_TIME.test(settings?.morningEnd) ? settings.morningEnd : DEFAULT_ROUTINE_REMINDER.morningEnd,
    eveningStart: VALID_LOCAL_TIME.test(settings?.eveningStart) ? settings.eveningStart : DEFAULT_ROUTINE_REMINDER.eveningStart
  };
}

export function normalizeRoutineReminders(settings) {
  const items = Array.isArray(settings) ? settings : settings && typeof settings === "object" ? [settings] : [];
  return items.slice(0, MAX_ROUTINE_REMINDERS).map(normalizeRoutineReminder);
}

export function getRoutineReminderMessage(settings, activity, completedAt) {
  const reminder = normalizeRoutineReminder(settings);
  if (activity !== "brush" || !reminder.enabled || !reminder.message.trim() || !(completedAt instanceof Date) || Number.isNaN(completedAt.getTime())) return "";
  const minutes = completedAt.getHours() * 60 + completedAt.getMinutes();
  const toMinutes = (value) => {
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  };
  if (reminder.frequency === "morning" && minutes >= toMinutes(reminder.morningEnd)) return "";
  if (reminder.frequency === "evening" && minutes < toMinutes(reminder.eveningStart)) return "";
  return reminder.message.trim();
}

export function getRoutineReminderEntries(settings, activity, completedAt) {
  return normalizeRoutineReminders(settings)
    .map((reminder, index) => ({ message: getRoutineReminderMessage(reminder, activity, completedAt), reminderNumber: index + 1 }))
    .filter(({ message }) => Boolean(message));
}

export function getRoutineReminderMessages(settings, activity, completedAt) {
  return getRoutineReminderEntries(settings, activity, completedAt).map(({ message }) => message);
}
