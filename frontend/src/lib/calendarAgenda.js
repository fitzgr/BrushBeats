import { isEveningAt, normalizeEveningStart } from "./routineReminder.js";

export const CALENDAR_CLIENT_ID = import.meta.env?.VITE_GOOGLE_CALENDAR_CLIENT_ID?.trim();
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events.owned.readonly";

export function calendarAgendaAvailable(hostname) {
  return ["dev.brushbeats.ca", "localhost", "127.0.0.1"].includes(hostname);
}

let identityScript;
export function loadCalendarIdentity() {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  identityScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      const oauth = window.google?.accounts?.oauth2;
      if (oauth) resolve(oauth);
      else reject(new Error("Google sign-in is unavailable"));
    };
    script.onerror = () => reject(new Error("Google sign-in is unavailable"));
    document.head.append(script);
  }).catch(error => {
    identityScript = undefined;
    throw error;
  });
  return identityScript;
}

export function connectCalendar(oauth) {
  return new Promise((resolve, reject) => {
    oauth.initTokenClient({
      client_id: CALENDAR_CLIENT_ID,
      scope: CALENDAR_SCOPE,
      include_granted_scopes: false,
      callback: response => {
        if (!response.access_token || !oauth.hasGrantedAllScopes(response, CALENDAR_SCOPE)) {
          reject(new Error("Calendar access was not granted"));
          return;
        }
        resolve({ token: response.access_token, expiresAt: Date.now() + Number(response.expires_in) * 1000 });
      },
      error_callback: () => reject(new Error("Google sign-in did not complete"))
    }).requestAccessToken();
  });
}

function localDateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, "0")).join("-");
}

export function getAgendaOptions(eveningStart, locale) {
  const [hour, minute] = normalizeEveningStart(eveningStart).split(":").map(Number);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    .format(new Date(2000, 0, 1, hour, minute));
  return [
    ["morning", "Morning before noon · Today"],
    ["eveningToday", "Evening from " + time + " · Rest of today"],
    ["eveningTomorrow", "Evening from " + time + " · Tomorrow"]
  ];
}

export function getAgendaWindows(preferences, now, eveningStart) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dayAfter = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
  const evening = isEveningAt(now, eveningStart);
  if (!evening && now.getHours() < 12 && preferences?.morning) {
    return [{ label: "Today", start: today, end: tomorrow, includeAllDay: true }];
  }
  if (!evening) return [];
  return [
    ...(preferences?.eveningToday ? [{ label: "Rest of today", start: now, end: tomorrow, includeAllDay: false }] : []),
    ...(preferences?.eveningTomorrow ? [{ label: "Tomorrow", start: tomorrow, end: dayAfter, includeAllDay: true }] : [])
  ];
}

export async function fetchAgenda(windows, authorization, signal) {
  const entries = [];
  for (const { label, start, end, includeAllDay } of windows) {
    const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    url.search = new URLSearchParams({
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      fields: "nextPageToken,items(summary,status,start(date,dateTime),end(date))"
    });
    const allDay = [];
    const timed = [];
    do {
      const response = await fetch(url, {
        headers: { Authorization: "Bearer " + authorization.token },
        cache: "no-store",
        signal
      });
      if (response.status === 401 || response.status === 403) return { reconnect: true };
      if (!response.ok) throw new Error("Calendar unavailable");
      const { items = [], nextPageToken } = await response.json();
      for (const event of items) {
        if (event.status === "cancelled") continue;
        const title = event.summary?.trim() || "";
        const eventDate = event.start?.date;
        if (eventDate) {
          const date = localDateKey(start);
          if (includeAllDay && eventDate <= date && (event.end?.date || "") > date) {
            allDay.push({ label, title, allDay: true });
          }
          continue;
        }
        const eventStart = new Date(event.start?.dateTime);
        if (eventStart >= start && eventStart < end) {
          timed.push({ label, title, startsAt: eventStart.toISOString() });
        }
      }
      if (nextPageToken) url.searchParams.set("pageToken", nextPageToken);
      else url.searchParams.delete("pageToken");
    } while (url.searchParams.has("pageToken"));
    const matches = [...allDay, ...timed];
    entries.push(...matches);
  }
  if (!entries.length) {
    entries.push({ label: windows.map(day => day.label).join(" / "), empty: true });
  }
  return { entries };
}

export function advanceAgenda({ entries, index = 0 }, action) {
  if (action === "dismiss") {
    const remaining = entries.filter((_, position) => position !== index);
    return { entries: remaining, index: index < remaining.length ? index : 0 };
  }
  const step = action === "previous" ? -1 : 1;
  return { entries, index: (index + step + entries.length) % entries.length };
}


// Store a boolean in the existing IndexedDB appSettings store, scoped to the profile.
export function calendarSpeechSettingKey(profile) {
  return "calendarAgenda.spoken." + profile;
}

function normalizeSpeechLanguage(language) {
  return String(language || "en").replaceAll("_", "-").toLowerCase();
}

export function selectCalendarVoice(voices = [], language = "en") {
  const requested = normalizeSpeechLanguage(language);
  const primary = requested.split("-")[0];
  const local = voices.filter(voice => voice.localService === true &&
    typeof voice.lang === "string" && normalizeSpeechLanguage(voice.lang).split("-")[0] === primary);
  const exact = local.filter(voice => normalizeSpeechLanguage(voice.lang) === requested);
  return exact.find(voice => voice.default) || exact[0] || local.find(voice => voice.default) || local[0] || null;
}

const labelKeys = { "Today": "today", "Rest of today": "restOfToday", "Tomorrow": "tomorrow" };

export function localizeCalendarEntry(entry, language, translate) {
  const t = (key, defaultValue) => translate("calendarAgenda." + key, { defaultValue });
  const label = entry.label.split(" / ").map(value => labelKeys[value] ? t(labelKeys[value], value) : value).join(" / ");
  if (entry.empty) return { label, text: t("noEvents", "No events.") };
  const title = entry.sampleKey ? t(entry.sampleKey, entry.title) : entry.title || t("untitled", "Untitled event");
  const time = entry.allDay ? t("allDay", "All day") : new Intl.DateTimeFormat(language, {
    hour: "numeric", minute: "2-digit"
  }).format(new Date(entry.startsAt));
  return { label, text: time + ", " + title };
}

export function startAgendaEntryPlayback({ entry, heading = "", speak, voice, synthesis, Utterance, displaySeconds, onAdvance, timers = globalThis }) {
  let timeout;
  let watchdog;
  let utterance;
  let finished = false;
  let cancelled = false;
  function advance() {
    if (finished || cancelled) return;
    finished = true;
    timers.clearTimeout(watchdog);
    if (!entry.empty) timeout = timers.setTimeout(onAdvance, displaySeconds * 1000);
  }
  if (speak && voice?.localService === true && synthesis && Utterance) {
    try {
      utterance = new Utterance(heading + entry.text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = advance;
      utterance.onerror = advance;
      watchdog = timers.setTimeout(() => {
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
    cancelled = true;
    timers.clearTimeout(timeout);
    timers.clearTimeout(watchdog);
    if (utterance) {
      utterance.onend = null;
      utterance.onerror = null;
      if (!finished) synthesis.cancel();
    }
  };
}
