import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CALENDAR_CLIENT_ID, connectCalendar, connectPersistentCalendar, calendarConnectionRequest, fetchAgendaWithRenewal, advanceAgenda, getTodayPreviewWindows, pruneElapsedAgenda, calendarAgendaHeading, getAgendaOptions, loadCalendarIdentity, selectCalendarVoice, localizeCalendarEntry, startAgendaEntryPlayback } from "../lib/calendarAgenda";

function CalendarConnect({ onConnect, profile, storageEnabled }) {
  const [oauth, setOauth] = useState(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [persistentAvailable, setPersistentAvailable] = useState(null);
  const [stayConnected, setStayConnected] = useState(true);
  const persistent = stayConnected && storageEnabled && persistentAvailable === true;
  useEffect(() => {
    let active = true;
    if (storageEnabled && window.location.hostname === "dev.brushbeats.ca") {
      setPersistentAvailable(null);
      calendarConnectionRequest("status", profile).then(result => {
        if (active) setPersistentAvailable(result?.configured === true);
      }).catch(() => { if (active) setPersistentAvailable(false); });
    }
    return () => { active = false; };
  }, [profile, storageEnabled]);

  useEffect(() => {
    let active = true;
    if (CALENDAR_CLIENT_ID) {
      loadCalendarIdentity().then(service => {
        if (active) setOauth(service);
      }).catch(() => {
        if (active) setStatus("Google sign-in is unavailable. Try reloading BrushBeats.");
      });
    }
    return () => { active = false; };
  }, []);


  return (
    <>
      {storageEnabled && <label>
        <input type="checkbox" checked={persistent} disabled={!persistentAvailable || loading}
          onChange={event => setStayConnected(event.target.checked)} /> Stay connected on this device
        {persistentAvailable === null && <small> Checking whether persistent sign-in is available…</small>}
        {persistentAvailable === false && <small> Persistent sign-in is unavailable right now. Session-only access is temporary.</small>}
      </label>}
      <button type="button" className="action-btn secondary" disabled={!oauth || loading || (storageEnabled && persistentAvailable === null)} onClick={async () => {
        setStatus("");
        setLoading(true);
        try {
          onConnect(await (persistent ? connectPersistentCalendar(oauth, profile) : connectCalendar(oauth)));
        } catch {
          setStatus(persistent ? "Persistent Google connection did not complete. Try again; if needed, revoke the previous BrushBeats permission in your Google Account and reconnect, or use session-only access." : "Google Calendar connection did not complete. Try again to allow access.");
        } finally {
          setLoading(false);
        }
      }}>{persistent ? "Connect Google Calendar" : "Connect Google Calendar for this session"}</button>
      {!CALENDAR_CLIENT_ID && <small>Google sign-in is awaiting DEV setup. You can preview the agenda with sample events.</small>}
      {status && <p role="status">{status}</p>}
    </>
  );
}

export function CalendarAgendaSettings({ preferences, onChange, authorization, onConnect, onDisconnect, speak, onSpeakChange, silentMode, displaySeconds, eveningStart, morningStart, profile, storageEnabled }) {
  const [preview, setPreview] = useState(null);
  const privacy = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <details className="routine-reminder-settings" onToggle={event => { event.stopPropagation(); setOpen(event.currentTarget.open); }}>
      <summary>Google Calendar agenda</summary>
      <div className="routine-reminder-settings-fields">
        <p className="form-note">Add event times and titles as a final step after your brushing reminders. Google Calendar requires internet access.</p>
        <button type="button" className="action-btn secondary" onClick={() => privacy.current.showModal()}>How calendar privacy works</button>
        <p className="form-note"><a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> · <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a></p>
        <dialog ref={privacy} aria-label="How calendar privacy works" className="brain-challenge-modal" style={{ maxHeight: "85vh", overflowY: "auto" }}>
          <h3>How calendar privacy works</h3>
          <p><strong>Disconnecting affects BrushBeats only.</strong> You stay signed in to Google on your phone. Your events, calendar sync and other calendar apps keep working.</p>
          {!CALENDAR_CLIENT_ID && <p>Google sign-in is awaiting DEV setup. The sample agenda uses fictional events.</p>}
          <p><strong>Session only.</strong> When you connect, your browser keeps a temporary access token in memory until you reload, close the page or the token expires. Disconnecting clears the token in this tab and turns off agenda reminders for this profile in this browser. Google may still remember your permission.</p>
          <p>Google grants read-only access to events on calendars you own. Your browser gets times and titles directly from your main Google Calendar. BrushBeats keeps them out of its servers, analytics and saved reminders. Spoken agendas use an on-device voice. Otherwise, events appear on screen.</p>
          <p><strong>Stay connected on this device (recommended).</strong> If you leave this checked when you connect, BrushBeats stores an encrypted credential on its server that allows it to renew read access. Your agenda still goes directly to your browser. Google can expire or revoke access, so you may need to reconnect.</p>
          <ul>
            <li><strong>Forget BrushBeats on this device</strong> removes the saved connection for this profile.</li>
            <li><strong>Revoke Google permission</strong> in your Google Account to end BrushBeats authorization on all devices.</li>
          </ul>
          <p>You can revoke BrushBeats access anytime in your <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Google Account</a>.</p>
          <p><a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> · <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a></p>
          <form method="dialog"><button className="action-btn">Close</button></form>
        </dialog>
        {getAgendaOptions(eveningStart, undefined, morningStart).map(([key, label]) => (
          <label key={key}>
            <input type="checkbox" checked={preferences?.[key] === true} onChange={event => onChange({ ...preferences, [key]: event.target.checked })} />
            {" "}{label}
          </label>
        ))}
        <CalendarSpeechSwitch speak={speak} onSpeakChange={onSpeakChange} silentMode={silentMode} />
        {authorization
          ? (
            <>
              {authorization.persistent ? <p role="status">Google Calendar stays connected on this device.</p> : storageEnabled && <CalendarConnect onConnect={onConnect} profile={profile} storageEnabled={storageEnabled} />}
              <small id="calendar-disconnect-help">Ends calendar access for this BrushBeats profile and turns off its agenda reminders. Your other devices stay connected. Your Google account, calendar events and phone sync stay as they are.</small>
              <button type="button" className="action-btn secondary" aria-describedby="calendar-disconnect-help" onClick={onDisconnect}>
                {authorization.persistent ? "Forget Google Calendar on this device" : "Disconnect BrushBeats in this tab"}
              </button>
            </>
          )
          : open && <>
            <CalendarConnect onConnect={onConnect} profile={profile} storageEnabled={storageEnabled} />
            {storageEnabled && <button type="button" className="action-btn secondary" onClick={onDisconnect}>Forget any saved calendar connection</button>}
          </>}
        <button type="button" className="action-btn secondary" onClick={() => setPreview("sample")}>
          Preview sample agenda
        </button>
        {authorization && <button type="button" className="action-btn" onClick={() => {
          setPreview(getTodayPreviewWindows());
        }}>Preview today’s calendar</button>}
        {preview && <CalendarAgenda
          sample={preview === "sample"}
          windows={preview}
          authorization={authorization}
          profile={profile}
          storageEnabled={storageEnabled}
          onConnect={onConnect}
          speak={speak}
          onSpeakChange={onSpeakChange}
          silentMode={silentMode}
          displaySeconds={displaySeconds}
          onDone={() => setPreview(null)}
        />}
      </div>
    </details>
  );
}

function CalendarSpeechSwitch({ speak, onSpeakChange, silentMode, voiceUnavailable = false }) {
  const { t } = useTranslation();
  return (
    <div style={{ width: "100%" }}>
      <label style={{ display: "flex", alignItems: "center", gap: ".5rem" }}>
        <input type="checkbox" role="switch" checked={speak === true} onChange={event => onSpeakChange(event.target.checked)} />
        <span>{t("calendarAgenda.enableSpeech", { defaultValue: "Enable spoken calendar" })}</span>
      </label>
      {speak && silentMode && <small>{t("calendarAgenda.silentMode", { defaultValue: "Silent mode is on; calendar events will be displayed only." })}</small>}
      {speak && !silentMode && voiceUnavailable && <small>{t("calendarAgenda.voiceUnavailable", { defaultValue: "No on-device speech voice is available for your selected language. Calendar events will be displayed only." })}</small>}
    </div>
  );
}

function buildSampleEntries() {
  const at = (hour, minute) => new Date(2000, 0, 1, hour, minute).toISOString();
  return [
    { label: "Today", title: "Team meeting", sampleKey: "sampleMeeting", startsAt: at(9, 0) },
    { label: "Today", title: "Library pickup", sampleKey: "sampleLibrary", startsAt: at(14, 30) },
    { label: "Tomorrow", title: "Birthday", sampleKey: "sampleBirthday", allDay: true }
  ];
}

export function CalendarAgenda({ sample = false, windows, authorization, onConnect, onDone, speak, onSpeakChange, silentMode, displaySeconds, profile, storageEnabled }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language || "en";
  const [result, setResult] = useState(() => sample ? { entries: buildSampleEntries() } : null);
  const [retry, setRetry] = useState(0);
  const restoredAgenda = useRef(null);
  const publishRenewal = useEffectEvent(grant => onConnect(grant));
  const entries = result?.entries;
  const index = result?.index ?? 0;
  const entry = entries?.[index];

  function dismissEvent() {
    if (entries.length === 1) onDone();
    else setResult(current => advanceAgenda(current, "dismiss", sample ? undefined : new Date()));
  }

  useEffect(() => {
    if (sample) return undefined;
    // Publishing the restored token should not restart the same agenda or replay its first event.
    const restored = restoredAgenda.current;
    restoredAgenda.current = null;
    if (restored && restored.authorization === authorization && restored.windows === windows &&
        restored.profile === profile && restored.storageEnabled === storageEnabled && restored.retry === retry) return undefined;
    const controller = new AbortController();
    fetchAgendaWithRenewal(windows, authorization, profile, storageEnabled, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setResult(pruneElapsedAgenda(next.result, new Date()));
      if (next.authorization?.token && next.result.entries) {
        restoredAgenda.current = { authorization: next.authorization, windows, profile, storageEnabled, retry };
        publishRenewal(next.authorization);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ unavailable: true });
    });
    return () => controller.abort();
  }, [sample, authorization, windows, profile, storageEnabled, retry]);

  const [voices, setVoices] = useState(() => window.speechSynthesis?.getVoices() || []);
  const voice = selectCalendarVoice(voices, language);
  useEffect(() => {
    const synthesis = window.speechSynthesis;
    if (!synthesis) return;
    const updateVoice = () => setVoices(synthesis.getVoices());
    synthesis.addEventListener?.("voiceschanged", updateVoice);
    updateVoice();
    return () => synthesis.removeEventListener?.("voiceschanged", updateVoice);
  }, []);

  const readingEnabled = speak === true && !silentMode;
  const localized = entry ? localizeCalendarEntry(entry, language, t) : null;
  const eventText = localized?.text;
  const eventLabel = localized?.label;
  // One set for each agenda instance (a new brushing routine or preview).
  const introducedLabels = useRef(new Set());

  useEffect(() => {
    if (!entry) return;
    const heading = calendarAgendaHeading(entries, index, eventLabel, t, introducedLabels.current);
    return startAgendaEntryPlayback({
      entry: { ...entry, text: eventText }, heading, speak: readingEnabled, voice,
      synthesis: window.speechSynthesis,
      Utterance: window.SpeechSynthesisUtterance,
      displaySeconds,
      onHeadingSpoken: () => introducedLabels.current.add(entry.label),
      onAdvance: () => setResult(current => current === result ? advanceAgenda(current, "next", sample ? undefined : new Date()) : current)
    });
  }, [entry, entries, index, eventText, eventLabel, t, result, readingEnabled, voice, displaySeconds, sample]);

  return (
    <div className="brain-challenge-backdrop" role="presentation">
      <section className="brain-challenge-modal" style={{ maxHeight: "85dvh", overflowY: "auto" }} role="dialog" aria-modal="true" aria-label={sample ? "Sample agenda" : "Calendar agenda"} onKeyDown={event => { if (event.key === "Escape") onDone(); }}>
        <h3>{sample ? "Sample agenda" : "Calendar agenda"}</h3>
        <CalendarSpeechSwitch speak={speak} onSpeakChange={onSpeakChange} silentMode={silentMode} voiceUnavailable={!voice || !window.SpeechSynthesisUtterance} />
        {entry ? (
          <>
            <p><strong>{eventLabel}</strong> · {index + 1} of {entries.length}</p>
            <p aria-live="polite" style={{ fontSize: "clamp(1.4rem, 5vw, 2rem)", overflowWrap: "anywhere" }}>{eventText}</p>
          </>
        ) : result?.reconnect ? (
          <>
            <p>Connect Google Calendar to see your agenda.</p>
            <CalendarConnect profile={profile} storageEnabled={storageEnabled} onConnect={next => {
              setResult(null);
              onConnect(next);
            }} />
          </>
        ) : result?.unavailable ? (
          <>
            <p role="status">Calendar is temporarily unavailable. Try again when connected to the internet; no new Google permission is needed for a temporary outage.</p>
            <button type="button" className="action-btn secondary" onClick={() => { setResult(null); setRetry(value => value + 1); }}>Try again</button>
          </>
        ) : <p role="status">Loading your agenda…</p>}
        <div style={{ display: "flex", gap: ".75rem", flexWrap: "wrap" }}>
          {entry && !entry.empty && (
            <>
              <small style={{ width: "100%" }}>Events repeat until dismissed. Dismissing only skips this event in this agenda. Your calendar stays unchanged.</small>
              <button type="button" className="action-btn" onClick={dismissEvent}>Dismiss this event</button>
              {entries.length > 1 && (
                <>
                  <button type="button" className="action-btn secondary" onClick={() => setResult(current => advanceAgenda(current, "previous", sample ? undefined : new Date()))}>Previous</button>
                  <button type="button" className="action-btn secondary" onClick={() => setResult(current => advanceAgenda(current, "next", sample ? undefined : new Date()))}>Next</button>
                </>
              )}
            </>
          )}
          <button type="button" className="action-btn" autoFocus onClick={onDone}>Done</button>
        </div>
      </section>
    </div>
  );
}
