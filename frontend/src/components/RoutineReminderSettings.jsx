import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DEFAULT_ROUTINE_REMINDER, MAX_REMINDER_LENGTH, MAX_ROUTINE_REMINDERS, MIN_REMINDER_DISPLAY_SECONDS, MAX_REMINDER_DISPLAY_SECONDS, DEFAULT_REMINDER_DISPLAY_SECONDS, REMINDER_DISPLAY_MARKS } from "../lib/routineReminder";
import { trackRoutineReminderEvent } from "../lib/routineReminderAnalytics";

export default function RoutineReminderSettings({ settings, onChange, startOpen, storageEnabled, displaySeconds = DEFAULT_REMINDER_DISPLAY_SECONDS, onDisplaySecondsChange, speechEnabled = false, speechSupported = false, onSpeechEnabledChange, morningStart, onMorningStartChange, eveningStart, onEveningStartChange, calendarSettings }) {
  const { t } = useTranslation();
  const summaryRef = useRef(null);
  const [feedback, setFeedback] = useState({});
  const [drafts, setDrafts] = useState({});
  const dragRef = useRef(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [orderFeedback, setOrderFeedback] = useState("");
  const listRef = useRef(null);

  const moveReminder = (from, to) => {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to ||
        from < 0 || to < 0 || from >= settings.length || to >= settings.length) return;
    const order = settings.map((_, index) => index);
    order.splice(to, 0, order.splice(from, 1)[0]);
    const remap = current => Object.fromEntries(order.flatMap((oldIndex, newIndex) =>
      Object.prototype.hasOwnProperty.call(current, oldIndex) ? [[newIndex, current[oldIndex]]] : []));
    const result = onChange(order.map(index => settings[index]));
    setDrafts(remap);
    setFeedback(remap);
    setOrderFeedback(result === "saved"
      ? t("settings.routineReminder.orderSaved", { defaultValue: "Reminder order saved on this device." })
      : t("settings.routineReminder.orderApplied", { defaultValue: "Reminder order applied for this visit (not saved)." }));
  };

  const targetAt = (event) => {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-reminder-index]");
    return row && listRef.current?.contains(row) ? Number(row.dataset.reminderIndex) : null;
  };

  const startDrag = (event, index) => {
    if (!event.isPrimary || event.button !== 0 || settings.length < 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { index, pointerId: event.pointerId };
    setDragPreview({ from: index, to: index });
    setOrderFeedback("");
  };

  const updateDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.clientY < 64) window.scrollBy(0, -16);
    else if (event.clientY > window.innerHeight - 64) window.scrollBy(0, 16);
    setDragPreview({ from: drag.index, to: targetAt(event) });
  };

  const finishDrag = (event, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragPreview(null);
    if (!cancelled) {
      const target = targetAt(event);
      if (target !== null) moveReminder(drag.index, target);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const draftFor = (index) => drafts[index] || settings[index];
  const isDirty = (index) => JSON.stringify(draftFor(index)) !== JSON.stringify(settings[index]);
  const edit = (index, patch) => {
    setDrafts(current => ({ ...current, [index]: { ...(current[index] || settings[index]), ...patch } }));
    setFeedback(current => ({ ...current, [index]: "" }));
  };
  const confirmChange = (index, result) => setFeedback((current) => ({ ...current, [index]: result === "saved" ? "✓ Saved on this device" : "✓ Applied for this visit (not saved)" }));
  useEffect(() => {
    if (startOpen) summaryRef.current?.focus();
  }, [startOpen]);

  const save = (index) => {
    const previous = settings[index];
    const draft = draftFor(index);
    const patch = draft;
    const next = settings.map((item, i) => i === index ? draft : item);
    if (patch.enabled !== undefined && patch.enabled !== previous.enabled) {
      trackRoutineReminderEvent("routine_reminder_enabled_changed", next, { enabled: patch.enabled, reminder_number: index + 1 });
    }
    if (patch.frequency !== undefined && patch.frequency !== previous.frequency) {
      trackRoutineReminderEvent("routine_reminder_frequency_changed", next, { frequency: patch.frequency, reminder_number: index + 1 });
    }
    if (patch.message !== undefined) {
      const wasSet = Boolean(previous.message.trim());
      const isSet = Boolean(patch.message.trim());
      if (!wasSet && isSet) trackRoutineReminderEvent("routine_reminder_message_set", next, { reminder_number: index + 1 });
      if (wasSet && !isSet) trackRoutineReminderEvent("routine_reminder_message_cleared", next, { reminder_number: index + 1 });
    }
    const result = onChange(next);
    trackRoutineReminderEvent("routine_reminder_saved", next, { reminder_number: index + 1 });
    setDrafts(current => { const updated = { ...current }; delete updated[index]; return updated; });
    confirmChange(index, result);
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
      <div ref={listRef} className="routine-reminder-settings-fields">
        <div style={{display:"block",width:"100%",maxWidth:"24rem"}}>
          <label htmlFor="reminder-display-seconds">{speechEnabled && speechSupported ? "Pause between spoken reminders" : "Reminder display time"}: <strong>{displaySeconds} {displaySeconds === 1 ? "second" : "seconds"}</strong></label>
          <span className="tooth-range-shell">
            <input id="reminder-display-seconds" className="tooth-range-input" type="range" min={MIN_REMINDER_DISPLAY_SECONDS} max={MAX_REMINDER_DISPLAY_SECONDS} step="1" value={displaySeconds}
              onChange={event => onDisplaySecondsChange?.(Number(event.target.value))}
              aria-label={speechEnabled && speechSupported ? "Seconds of silence between spoken reminders" : "Seconds per reminder"} />
            <span className="tooth-range-ticks" aria-hidden="true">
              {REMINDER_DISPLAY_MARKS.map(seconds => <span key={seconds} className={`tooth-range-tick${displaySeconds === seconds ? " selected" : ""}`} style={{left: `${(seconds - MIN_REMINDER_DISPLAY_SECONDS) / (MAX_REMINDER_DISPLAY_SECONDS - MIN_REMINDER_DISPLAY_SECONDS) * 100}%`}} />)}
            </span>
          </span>
          <div className="floss-slider-scale" aria-label="Reminder display time shortcuts">
            {REMINDER_DISPLAY_MARKS.map(seconds => <button key={seconds} type="button" className={`floss-slider-mark-button${displaySeconds === seconds ? " selected" : ""}`} style={{left: `${(seconds - MIN_REMINDER_DISPLAY_SECONDS) / (MAX_REMINDER_DISPLAY_SECONDS - MIN_REMINDER_DISPLAY_SECONDS) * 100}%`, minWidth: 0, paddingInline: 0}} aria-label={`${seconds} seconds per reminder`} aria-pressed={displaySeconds === seconds} onClick={() => onDisplaySecondsChange?.(seconds)}>{seconds}</button>)}
          </div>
          <small>{speechEnabled && speechSupported ? "After each reminder finishes speaking, wait this long before speaking the next unfinished reminder (or repeating the last one)." : "Each visual-only reminder stays visible for this long before the next one appears."}</small>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
          <span>{t("settings.routineReminder.morningStart", { defaultValue: "Morning starts at" })}</span>
          <input type="time" value={morningStart} onChange={event => { if (event.target.value) onMorningStartChange(event.target.value); }} />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
          <span>{t("settings.routineReminder.cutoff", { defaultValue: "Evening starts at" })}</span>
          <input type="time" value={eveningStart} onChange={event => { if (event.target.value) onEveningStartChange(event.target.value); }} />
        </label>
        <small>{t("settings.routineReminder.sharedRoutineTimeHint", { defaultValue: "Applies to all time-specific reminders and the Google Calendar agenda. Evening continues past midnight until morning starts." })}</small>
        {settings.length > 1 && <small>{t("settings.routineReminder.reorderHint", { defaultValue: "Drag a reminder by its handle or use the up and down buttons to change its order." })}</small>}
        <span role="status" aria-live="polite" style={{ fontSize: ".85rem" }}>{orderFeedback}</span>
        {settings.map((savedReminder, index) => { const reminder = draftFor(index); return (
          <fieldset key={index} data-reminder-index={index} className="routine-reminder-settings-fields" style={{ minWidth: 0, width: "100%", boxSizing: "border-box", opacity: dragPreview?.from === index ? 0.65 : 1, outline: dragPreview?.to === index && dragPreview.from !== index ? "2px solid currentColor" : undefined, outlineOffset: "2px" }}>
            <legend>{t("settings.routineReminder.number", { defaultValue: "Reminder {{number}}", number: index + 1 })}</legend>
            {settings.length > 1 && (
              <div style={{ display: "flex", gap: ".4rem", alignItems: "center", justifyContent: "flex-end" }}>
                <button type="button" className="action-btn secondary" style={{ touchAction: "none", userSelect: "none", cursor: dragPreview?.from === index ? "grabbing" : "grab", minHeight: "44px", minWidth: "44px", padding: ".35rem" }}
                  aria-label={t("settings.routineReminder.drag", { defaultValue: "Drag reminder {{number}} to reorder", number: index + 1 })}
                  title={t("settings.routineReminder.drag", { defaultValue: "Drag reminder {{number}} to reorder", number: index + 1 })}
                  onPointerDown={event => startDrag(event, index)} onPointerMove={updateDrag}
                  onPointerUp={event => finishDrag(event)} onPointerCancel={event => finishDrag(event, true)}
                  onLostPointerCapture={event => finishDrag(event, true)}
                  onKeyDown={event => {
                    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                      event.preventDefault();
                      moveReminder(index, index + (event.key === "ArrowUp" ? -1 : 1));
                    }
                  }}><span aria-hidden="true">⠿</span></button>
                <button type="button" className="action-btn secondary" style={{ minHeight: "44px", minWidth: "44px", padding: ".35rem" }}
                  aria-label={t("settings.routineReminder.moveUp", { defaultValue: "Move reminder {{number}} up", number: index + 1 })}
                  disabled={index === 0} onClick={() => moveReminder(index, index - 1)}>↑</button>
                <button type="button" className="action-btn secondary" style={{ minHeight: "44px", minWidth: "44px", padding: ".35rem" }}
                  aria-label={t("settings.routineReminder.moveDown", { defaultValue: "Move reminder {{number}} down", number: index + 1 })}
                  disabled={index === settings.length - 1} onClick={() => moveReminder(index, index + 1)}>↓</button>
              </div>
            )}
            <label style={{ display: "flex", alignItems: "center", justifyContent: "flex-start", gap: ".4rem", width: "100%" }}>
              <span>{t("settings.routineReminder.enabled", { defaultValue: "Show after brushing" })}</span>
              <input type="checkbox" checked={reminder.enabled} onChange={(event) => edit(index, { enabled: event.target.checked })} />
            </label>
            <label style={{ display: "block", width: "100%", minWidth: 0, opacity: reminder.enabled ? 1 : 0.6 }}>
              <span>{t("settings.routineReminder.message", { defaultValue: "Reminder message" })}</span>
              <textarea rows={2} disabled={!reminder.enabled} maxLength={MAX_REMINDER_LENGTH} value={reminder.message} onChange={(event) => edit(index, { message: event.target.value })} style={{ display: "block", width: "100%", minWidth: 0, boxSizing: "border-box", resize: "vertical" }} />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".75rem", flexWrap: "wrap" }}>
                <small aria-label="Characters remaining">{MAX_REMINDER_LENGTH - reminder.message.length}/{MAX_REMINDER_LENGTH}</small>
                <span role="status" aria-live="polite" style={{ fontSize: ".85rem", fontWeight: 600, color: feedback[index] ? "var(--color-success, #237a46)" : "inherit" }}>
                  {feedback[index]}
                </span>
              </div>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap", opacity: reminder.enabled ? 1 : 0.6 }}>
              <span>{t("settings.routineReminder.frequency", { defaultValue: "When to show it" })}</span>
              <select disabled={!reminder.enabled} style={{ display: "inline-block", width: "auto", maxWidth: "100%", minWidth: 0 }} value={reminder.frequency} onChange={(event) => edit(index, { frequency: event.target.value })}>
                <option value="morning">{t("settings.routineReminder.morning", { defaultValue: "Mornings only" })}</option>
                <option value="evening">{t("settings.routineReminder.evening", { defaultValue: "Evenings only" })}</option>
                <option value="always">{t("settings.routineReminder.always", { defaultValue: "Every time" })}</option>
              </select>
            </label>
            {reminder.frequency === "morning" && (
              <label>
                <span>{t("settings.routineReminder.morningEnd", { defaultValue: "Morning ends at" })}</span>
                <input type="time" disabled={!reminder.enabled} value={reminder.morningEnd} onChange={(event) => edit(index, { morningEnd: event.target.value })} />
              </label>
            )}
            {!reminder.enabled && <p className="form-note">Reminder off — your message and timing are kept.</p>}
            <div style={{ display: "flex", gap: ".4rem", alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className="action-btn" style={{ padding: ".35rem .65rem", fontSize: ".85rem" }} disabled={!isDirty(index)} onClick={() => save(index)}>Save reminder</button>
              <button type="button" className="action-btn secondary" style={{ padding: ".35rem .65rem", fontSize: ".85rem" }} onClick={() => {
                const next = settings.filter((_, i) => i !== index);
                setDrafts({});
                setFeedback({});
                trackRoutineReminderEvent("routine_reminder_removed", next, { removed_configured: Boolean(savedReminder.message.trim()), reminder_number: index + 1 });
                onChange(next);
              }}>
                {t("settings.routineReminder.remove", { defaultValue: "Remove reminder" })}
              </button>
              {isDirty(index) && <small role="status">Unsaved changes</small>}
            </div>
          </fieldset>
        ); })}
        {settings.length < MAX_ROUTINE_REMINDERS && (
          <button type="button" className="action-btn secondary" onClick={() => {
            const next = [...settings, { ...DEFAULT_ROUTINE_REMINDER, enabled: true }];
            setDrafts({});
            setFeedback({});
            trackRoutineReminderEvent("routine_reminder_added", next, { reminder_number: next.length });
            onChange(next);
          }}>
            {t("settings.routineReminder.add", { defaultValue: "Add reminder" })}
          </button>
        )}
        <label style={{ display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
          <input type="checkbox" role="switch" checked={speechEnabled} onChange={event => onSpeechEnabledChange?.(event.target.checked)} />
          <span>{t("settings.routineReminder.speak", { defaultValue: "Speak reminders aloud" })}</span>
        </label>
        <small>{speechSupported
          ? t("settings.routineReminder.speechHint", { defaultValue: "When on, each reminder is read aloud in your selected language, followed by the configured silent pause. Unfinished reminders repeat until marked complete or dismissed. When off, reminders are shown only." })
          : t("settings.routineReminder.speechUnavailable", { defaultValue: "Speech is unavailable in this browser. Reminders will still be shown." })}</small>
        <p className="form-note">{t("settings.routineReminder.note", { limit: MAX_ROUTINE_REMINDERS, defaultValue: "Up to {{limit}} reminders cycle after brushing. Mark each complete to stop repeating it, or select Done or Edit reminders to close the list. These are not scheduled notifications." })}</p>
        {calendarSettings}
        {!storageEnabled && <p className="form-note">{t("settings.routineReminder.storageOff", { defaultValue: "Session storage is off. These reminders will last until you reload or close the page." })}</p>}
      </div>
    </details>
  );
}
