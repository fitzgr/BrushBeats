import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_ROUTINE_REMINDER, MAX_REMINDER_LENGTH, MAX_ROUTINE_REMINDERS } from "../lib/routineReminder";
import { trackRoutineReminderEvent } from "../lib/routineReminderAnalytics";

export default function RoutineReminderSettings({ settings, onChange, startOpen, storageEnabled }) {
  const { t } = useTranslation();
  const summaryRef = useRef(null);
  useEffect(() => {
    if (startOpen) summaryRef.current?.focus();
  }, [startOpen]);

  const update = (index, patch) => {
    const previous = settings[index];
    const next = settings.map((item, i) => i === index ? { ...item, ...patch } : item);
    if (patch.enabled !== undefined && patch.enabled !== previous.enabled) {
      trackRoutineReminderEvent("routine_reminder_enabled_changed", next, { enabled: patch.enabled });
    }
    if (patch.frequency !== undefined && patch.frequency !== previous.frequency) {
      trackRoutineReminderEvent("routine_reminder_frequency_changed", next, { frequency: patch.frequency });
    }
    if (patch.message !== undefined) {
      const wasSet = Boolean(previous.message.trim());
      const isSet = Boolean(patch.message.trim());
      if (!wasSet && isSet) trackRoutineReminderEvent("routine_reminder_message_set", next);
      if (wasSet && !isSet) trackRoutineReminderEvent("routine_reminder_message_cleared", next);
    }
    onChange(next);
  };

  return (
    <details
      className="routine-reminder-settings"
      open={startOpen || undefined}
      onToggle={(event) => {
        if (event.currentTarget.open && !startOpen) {
          trackRoutineReminderEvent("routine_reminder_settings_opened", settings, { entry_point: "teeth_step" });
        }
      }}
    >
      <summary ref={summaryRef}>{t("settings.routineReminder.title", { defaultValue: "After-routine reminders" })}</summary>
      <div className="routine-reminder-settings-fields">
        {settings.map((reminder, index) => (
          <fieldset key={index} className="routine-reminder-settings-fields">
            <legend>{t("settings.routineReminder.number", { defaultValue: "Reminder {{number}}", number: index + 1 })}</legend>
            <label>
              <input type="checkbox" checked={reminder.enabled} onChange={(event) => update(index, { enabled: event.target.checked })} />
              {t("settings.routineReminder.enabled", { defaultValue: "Show after brushing" })}
            </label>
            <label>
              <span>{t("settings.routineReminder.message", { defaultValue: "Reminder message" })}</span>
              <input type="text" maxLength={MAX_REMINDER_LENGTH} value={reminder.message} onChange={(event) => update(index, { message: event.target.value })} />
            </label>
            <label>
              <span>{t("settings.routineReminder.frequency", { defaultValue: "When to show it" })}</span>
              <select value={reminder.frequency} onChange={(event) => update(index, { frequency: event.target.value })}>
                <option value="always">{t("settings.routineReminder.always", { defaultValue: "Every time" })}</option>
                <option value="morning">{t("settings.routineReminder.morning", { defaultValue: "Mornings only" })}</option>
                <option value="evening">{t("settings.routineReminder.evening", { defaultValue: "Evenings only" })}</option>
              </select>
            </label>
            {reminder.frequency === "morning" && (
              <label>
                <span>{t("settings.routineReminder.morningEnd", { defaultValue: "Morning ends at" })}</span>
                <input type="time" value={reminder.morningEnd} onChange={(event) => update(index, { morningEnd: event.target.value })} />
              </label>
            )}
            {reminder.frequency === "evening" && (
              <label>
                <span>{t("settings.routineReminder.cutoff", { defaultValue: "Evening starts at" })}</span>
                <input type="time" value={reminder.eveningStart} onChange={(event) => update(index, { eveningStart: event.target.value })} />
              </label>
            )}
            <button type="button" className="action-btn secondary" onClick={() => {
              const next = settings.filter((_, i) => i !== index);
              trackRoutineReminderEvent("routine_reminder_removed", next, { removed_configured: Boolean(reminder.message.trim()) });
              onChange(next);
            }}>
              {t("settings.routineReminder.remove", { defaultValue: "Remove reminder" })}
            </button>
          </fieldset>
        ))}
        {settings.length < MAX_ROUTINE_REMINDERS && (
          <button type="button" className="action-btn secondary" onClick={() => {
            const next = [...settings, { ...DEFAULT_ROUTINE_REMINDER, enabled: true }];
            trackRoutineReminderEvent("routine_reminder_added", next);
            onChange(next);
          }}>
            {t("settings.routineReminder.add", { defaultValue: "Add reminder" })}
          </button>
        )}
        <p className="form-note">{t("settings.routineReminder.note", { defaultValue: "Up to five reminders appear together when you finish brushing. These are not scheduled notifications." })}</p>
        {!storageEnabled && <p className="form-note">{t("settings.routineReminder.storageOff", { defaultValue: "Session storage is off. These reminders will last until you reload or close the page." })}</p>}
      </div>
    </details>
  );
}
