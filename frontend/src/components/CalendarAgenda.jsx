import { useEffect, useRef, useState } from "react";
import { CALENDAR_CLIENT_ID, connectCalendar, fetchAgenda, loadCalendarIdentity } from "../lib/calendarAgenda";

function CalendarConnect({ onConnect }) {
  const [oauth, setOauth] = useState(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);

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

  if (!CALENDAR_CLIENT_ID) return <p className="form-note">Google Calendar connection is awaiting setup on DEV.</p>;
  return (
    <>
      <button type="button" className="action-btn secondary" disabled={!oauth || loading} onClick={async () => {
        setStatus("");
        setLoading(true);
        try {
          onConnect(await connectCalendar(oauth));
        } catch {
          setStatus("Google Calendar connection did not complete. Try again to allow access.");
        } finally {
          setLoading(false);
        }
      }}>Connect Google Calendar</button>
      {status && <p role="status">{status}</p>}
    </>
  );
}

const OPTIONS = [
  ["morning", "Morning before noon · Today"],
  ["eveningToday", "Evening from 6 p.m. · Rest of today"],
  ["eveningTomorrow", "Evening from 6 p.m. · Tomorrow"]
];

export function CalendarAgendaSettings({ preferences, onChange, authorization, onConnect, onDisconnect }) {
  const privacy = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <details className="routine-reminder-settings" onToggle={event => { event.stopPropagation(); setOpen(event.currentTarget.open); }}>
      <summary>Google Calendar agenda</summary>
      <div className="routine-reminder-settings-fields">
        <p className="form-note">Add event times and titles as a final step after your brushing reminders. Google Calendar requires internet access.</p>
        <button type="button" className="action-btn secondary" onClick={() => privacy.current.showModal()}>How calendar privacy works</button>
        <dialog ref={privacy} aria-label="How calendar privacy works" className="brain-challenge-modal" style={{ maxHeight: "85vh", overflowY: "auto" }}>
          <h3>How calendar privacy works</h3>
          <p><strong>Your device ↔ Google Calendar</strong></p>
          <p>BrushBeats' website runs on your device. Your browser asks Google Calendar directly for your agenda. The event times and titles stay in temporary memory on your device, outside BrushBeats servers, analytics, and saved reminders.</p>
          <p>Google grants read-only access to events on calendars you own. BrushBeats uses your main calendar for the selected agenda. Your device reads it aloud only if its default voice runs on the device. Otherwise, the agenda appears on screen.</p>
          <p>Google may ask you to reconnect when access expires. You can remove Google’s permission anytime in your <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">Google Account</a>.</p>
          <form method="dialog"><button className="action-btn">Close</button></form>
        </dialog>
        {CALENDAR_CLIENT_ID && OPTIONS.map(([key, label]) => (
          <label key={key}>
            <input type="checkbox" checked={preferences?.[key] === true} onChange={event => onChange({ ...preferences, [key]: event.target.checked })} />
            {" "}{label}
          </label>
        ))}
        {authorization
          ? <button type="button" className="action-btn secondary" onClick={onDisconnect}>Disconnect on this device</button>
          : open && <CalendarConnect onConnect={onConnect} />}
      </div>
    </details>
  );
}

export function CalendarAgenda({ windows, authorization, onConnect, onDone, speak, displaySeconds }) {
  const [result, setResult] = useState(null);
  const [index, setIndex] = useState(0);
  const needsConnection = !authorization;
  const entries = result?.entries;
  const entry = entries?.[index];
  const last = entries && index === entries.length - 1;

  useEffect(() => {
    if (needsConnection) return undefined;
    const controller = new AbortController();
    fetchAgenda(windows, authorization, controller.signal).then(next => {
      if (!controller.signal.aborted) setResult(next);
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ unavailable: true });
    });
    return () => controller.abort();
  }, [authorization, needsConnection, windows]);

  useEffect(() => {
    if (!entry) return undefined;
    const synthesis = window.speechSynthesis;
    const voice = speak && synthesis?.getVoices().find(option => option.default && option.localService);
    let timeout;
    let watchdog;
    let utterance;
    let finished = false;
    function advance() {
      if (finished) return;
      finished = true;
      window.clearTimeout(watchdog);
      if (!last) timeout = window.setTimeout(() => setIndex(current => current + 1), displaySeconds * 1000);
    }
    if (voice && window.SpeechSynthesisUtterance) {
      try {
        const heading = index === 0 || entries[index - 1].label !== entry.label ? entry.label + ". " : "";
        utterance = new window.SpeechSynthesisUtterance(heading + entry.text);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.onend = advance;
        utterance.onerror = advance;
        watchdog = window.setTimeout(() => {
          advance();
          synthesis.cancel();
        }, 30000);
        synthesis.speak(utterance);
      } catch {
        advance();
      }
    } else {
      advance();
    }
    return () => {
      window.clearTimeout(timeout);
      window.clearTimeout(watchdog);
      if (utterance) {
        utterance.onend = null;
        utterance.onerror = null;
        if (!finished) synthesis.cancel();
      }
    };
  }, [entry, entries, index, last, speak, displaySeconds]);

  return (
    <div className="brain-challenge-backdrop" role="presentation">
      <section className="brain-challenge-modal" role="dialog" aria-modal="true" aria-label="Calendar agenda" onKeyDown={event => { if (event.key === "Escape") onDone(); }}>
        <h3>Calendar agenda</h3>
        {entry ? (
          <>
            <p><strong>{entry.label}</strong> · {index + 1} of {entries.length}</p>
            <p aria-live="polite" style={{ fontSize: "clamp(1.4rem, 5vw, 2rem)", overflowWrap: "anywhere" }}>{entry.text}</p>
          </>
        ) : needsConnection || result?.reconnect ? (
          <>
            <p>Connect Google Calendar to see your agenda.</p>
            <CalendarConnect onConnect={next => {
              setResult(null);
              setIndex(0);
              onConnect(next);
            }} />
          </>
        ) : <p role="status">{result?.unavailable ? "Calendar is unavailable. The agenda needs an internet connection." : "Loading your agenda…"}</p>}
        <div style={{ display: "flex", gap: ".75rem", flexWrap: "wrap" }}>
          {entry && <button type="button" className="action-btn secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>}
          {entry && !last && <button type="button" className="action-btn secondary" onClick={() => setIndex(index + 1)}>Next</button>}
          <button type="button" className="action-btn" autoFocus onClick={onDone}>Done</button>
        </div>
      </section>
    </div>
  );
}
