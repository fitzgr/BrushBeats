export const DEFAULT_MORNING_START = "04:00";
export const DEFAULT_EVENING_START = "18:00";

export const DEFAULT_ROUTINE_REMINDER = Object.freeze({
  enabled: false,
  message: "",
  frequency: "always",
  morningEnd: "12:00",
  eveningStart: DEFAULT_EVENING_START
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

export function normalizeEveningStart(value) {
  return typeof value === "string" && VALID_LOCAL_TIME.test(value) ? value : DEFAULT_EVENING_START;
}

export function resolveEveningStart(value, legacyReminders) {
  if (typeof value === "string" && VALID_LOCAL_TIME.test(value)) return value;
  const items = Array.isArray(legacyReminders) ? legacyReminders : [legacyReminders];
  const evening = items.filter(item => item?.frequency === "evening" && typeof item.eveningStart === "string" && VALID_LOCAL_TIME.test(item.eveningStart));
  return normalizeEveningStart((evening.find(item => item.enabled) || evening[0])?.eveningStart);
}

export function normalizeMorningStart(value) {
  return typeof value === "string" && VALID_LOCAL_TIME.test(value) ? value : DEFAULT_MORNING_START;
}

function toMinutes(value) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function isEveningAt(date, eveningStart, morningStart) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const minutes = date.getHours() * 60 + date.getMinutes();
  const evening = toMinutes(normalizeEveningStart(eveningStart));
  const morning = toMinutes(normalizeMorningStart(morningStart));
  return evening > morning ? minutes >= evening || minutes < morning : minutes >= evening && minutes < morning;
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

export function getRoutineReminderMessage(settings, activity, completedAt, eveningStart, morningStart) {
  const reminder = normalizeRoutineReminder(settings);
  if (activity !== "brush" || !reminder.enabled || !reminder.message.trim() || !(completedAt instanceof Date) || Number.isNaN(completedAt.getTime())) return "";
  const minutes = completedAt.getHours() * 60 + completedAt.getMinutes();
  const evening = isEveningAt(completedAt, eveningStart ?? reminder.eveningStart, morningStart);
  if (reminder.frequency === "morning" && (evening || minutes < toMinutes(normalizeMorningStart(morningStart)) || minutes >= toMinutes(reminder.morningEnd))) return "";
  if (reminder.frequency === "evening" && !evening) return "";
  return reminder.message.trim();
}

export function getRoutineReminderEntries(settings, activity, completedAt, eveningStart, morningStart) {
  return normalizeRoutineReminders(settings)
    .map((reminder, index) => ({ message: getRoutineReminderMessage(reminder, activity, completedAt, eveningStart, morningStart), reminderNumber: index + 1 }))
    .filter(({ message }) => Boolean(message));
}

export function getRoutineReminderMessages(settings, activity, completedAt, eveningStart, morningStart) {
  return getRoutineReminderEntries(settings, activity, completedAt, eveningStart, morningStart).map(({ message }) => message);
}

/** Start one reminder's speech/automatic display cycle. Disposing it stops
 * both the pending timer and the utterance, without advancing the reminder. */
export function startRoutineReminderPlayback({ message, reminderCount, displaySeconds, speak, language = "en", synthesis, Utterance, timers = globalThis, onAdvance }) {
  let disposed = false;
  let speechFinished = !speak || !synthesis || !Utterance;
  let timeout = null;
  let advanced = false;
  let utterance = null;
  let watchdog = null;
  const scheduleAdvance = (repeatSingle = false) => {
    if (disposed || timeout !== null) return;
    speechFinished = true;
    if (watchdog !== null) timers.clearTimeout(watchdog);
    if (!repeatSingle && reminderCount < 2) return;
    timeout = timers.setTimeout(() => {
      if (disposed || advanced) return;
      advanced = true;
      onAdvance();
    }, displaySeconds * 1000);
  };
  const finishSpeech = () => scheduleAdvance(true);
  const visualFallback = () => scheduleAdvance(false);
  if (speechFinished) {
    visualFallback();
  } else {
    try {
      utterance = new Utterance(message);
      utterance.lang = language;
      const normalized = language.toLowerCase().replaceAll("_", "-");
      const primaryLanguage = normalized.split("-")[0];
      const voices = synthesis.getVoices().filter(voice => voice.lang.toLowerCase().split("-")[0] === primaryLanguage);
      const exact = voice => voice.lang.toLowerCase() === normalized;
      const chosenVoice = voices.find(voice => voice.localService && exact(voice))
        || voices.find(voice => voice.localService)
        || voices.find(exact)
        || voices[0];
      if (chosenVoice) utterance.voice = chosenVoice;
      utterance.onend = finishSpeech;
      utterance.onerror = visualFallback;
      // Recover if the browser never reports speech completion.
      watchdog = timers.setTimeout(() => {
        if (disposed) return;
        utterance.onend = null;
        utterance.onerror = null;
        synthesis.cancel();
        visualFallback();
      }, 60000);
      synthesis.speak(utterance);
    } catch { visualFallback(); }
  }
  return () => {
    if (disposed) return;
    disposed = true;
    if (timeout !== null) timers.clearTimeout(timeout);
    if (watchdog !== null) timers.clearTimeout(watchdog);
    if (utterance) {
      utterance.onend = null;
      utterance.onerror = null;
      try { if (!speechFinished) synthesis.cancel(); } catch { /* browser speech unavailable */ }
    }
  };
}
