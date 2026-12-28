import { isEveningAt, normalizeEveningStart, normalizeMorningStart } from "./routineReminder.js";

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

// Only a short-lived access token reaches browser JS; the refresh token stays server-side.
async function requestCalendarConnection(action, profile, extra = {}) {
  const response = await fetch("/api/calendar/" + action, {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Requested-With": "BrushBeats" },
    body: JSON.stringify({ profile, ...extra })
  });
  return { ok: response.ok, status: response.status, data: await response.json() };
}

export async function calendarConnectionRequest(action, profile, extra = {}) {
  const result = await requestCalendarConnection(action, profile, extra);
  return result.ok ? result.data : null;
}

// Share refresh requests between app startup, the background timer and the agenda.
const pendingRenewals = new Map();
export function renewCalendarConnection(profile) {
  if (pendingRenewals.has(profile)) return pendingRenewals.get(profile);
  const pending = (async () => {
    try {
      const { ok, status, data } = await requestCalendarConnection("renew", profile);
      if (ok && data?.token && data.persistent === true && data.expiresAt > Date.now()) {
        return { grant: data };
      }
      if ((status === 404 && data?.error === "not_connected") ||
          (status === 401 && data?.error === "reconnect")) return { reconnect: true };
      return { unavailable: true };
    } catch {
      return { unavailable: true };
    }
  })().finally(() => pendingRenewals.delete(profile));
  pendingRenewals.set(profile, pending);
  return pending;
}

// Recover a saved connection before asking the user to sign in again. Retry a
// rejected access token once; network/server errors are not a loss of consent.
export async function fetchAgendaWithRenewal(windows, authorization, profile, storageEnabled, signal) {
  let grant = authorization;
  let renewed = false;
  let renewalUnavailable = false;
  let updatedGrant;
  async function renew() {
    renewed = true;
    const next = await renewCalendarConnection(profile);
    renewalUnavailable = next.unavailable === true;
    if (next.grant) {
      grant = next.grant;
      updatedGrant = grant;
    }
    return next;
  }
  const valid = grant?.token && grant.expiresAt > Date.now();
  if (storageEnabled && (!valid || (grant.persistent && grant.expiresAt <= Date.now() + 60000))) {
    const next = await renew();
    if (next.reconnect) return { result: { reconnect: true }, authorization: null };
    if (next.unavailable && !valid) return { result: { unavailable: true } };
  } else if (!valid) {
    return { result: { reconnect: true } };
  }
  if (signal?.aborted) return { result: { unavailable: true } };
  let result = await fetchAgenda(windows, grant, signal, new Date());
  if (result.reconnect && storageEnabled && !renewed) {
    const next = await renew();
    if (next.reconnect) return { result: { reconnect: true }, authorization: null };
    if (next.unavailable) return { result: { unavailable: true } };
    if (signal?.aborted) return { result: { unavailable: true } };
    result = await fetchAgenda(windows, grant, signal, new Date());
  }
  if (result.reconnect && renewalUnavailable) return { result: { unavailable: true } };
  return { result, authorization: updatedGrant };
}

export function connectPersistentCalendar(oauth, profile) {
  return new Promise((resolve, reject) => {
    oauth.initCodeClient({
      client_id: CALENDAR_CLIENT_ID, scope: CALENDAR_SCOPE,
      include_granted_scopes: false, ux_mode: "popup",
      callback: async response => {
        try {
          if (!response.code) throw new Error("No authorization code");
          const grant = await calendarConnectionRequest("connect", profile, { code: response.code });
          if (!grant?.token) throw new Error("Persistent connection failed");
          resolve(grant);
        } catch (error) { reject(error); }
      },
      error_callback: () => reject(new Error("Google sign-in did not complete"))
    }).requestCode();
  });
}

function localDateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, "0")).join("-");
}

export function getAgendaOptions(eveningStart, locale, morningStart) {
  const [hour, minute] = normalizeEveningStart(eveningStart).split(":").map(Number);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    .format(new Date(2000, 0, 1, hour, minute));
  const [morningHour, morningMinute] = normalizeMorningStart(morningStart).split(":").map(Number);
  const morningTime = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, morningHour, morningMinute));
  return [
    ["morning", "Morning from " + morningTime + " before noon · Today"],
    ["eveningToday", "Evening from " + time + " · Rest of today"],
    ["eveningTomorrow", "Evening from " + time + " · Tomorrow"]
  ];
}

export function getAgendaWindows(preferences, now, eveningStart, morningStart) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dayAfter = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
  const evening = isEveningAt(now, eveningStart, morningStart);
  const currentTime = [now.getHours(), now.getMinutes()].map(value => String(value).padStart(2, "0")).join(":");
  const morning = normalizeMorningStart(morningStart);
  const eveningCutoff = normalizeEveningStart(eveningStart);
  if (evening && eveningCutoff > morning && currentTime < morning) {
    // The prior evening continues, but its next calendar day is now today.
    return preferences?.eveningTomorrow ? [{ label: "Today", start: now, end: tomorrow, includeAllDay: true }] : [];
  }
  if (!evening && currentTime >= morning && now.getHours() < 12 && preferences?.morning) {
    return [{ label: "Today", start: today, end: tomorrow, includeAllDay: true }];
  }
  if (!evening) return [];
  return [
    ...(preferences?.eveningToday ? [{ label: "Rest of today", start: now, end: tomorrow, includeAllDay: false }] : []),
    ...(preferences?.eveningTomorrow ? [{ label: "Tomorrow", start: tomorrow, end: dayAfter, includeAllDay: true }] : [])
  ];
}

export function getTodayPreviewWindows(now = new Date()) {
  return [{ label: "Rest of today", start: now,
    end: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), includeAllDay: false }];
}

export async function fetchAgenda(windows, authorization, signal, now) {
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
      if (response.status === 401) return { reconnect: true };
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
        if (eventStart >= start && eventStart < end && (!now || eventStart >= now)) {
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

export function pruneElapsedAgenda(state, now) {
  if (!state?.entries?.length || !now) return state;
  const { entries, index = 0 } = state;
  const upcoming = entries.filter(entry => !entry.startsAt || new Date(entry.startsAt) >= now);
  if (upcoming.length === entries.length) return state;
  if (!upcoming.length) return { entries: [{ label: entries.map(entry => entry.label).filter((label, i, labels) => labels.indexOf(label) === i).join(" / "), empty: true }], index: 0 };
  // Keep the selected event if possible; otherwise continue at the next surviving event.
  const next = [...entries.slice(index), ...entries.slice(0, index)].find(entry => upcoming.includes(entry));
  return { entries: upcoming, index: upcoming.indexOf(next) };
}

export function advanceAgenda({ entries, index = 0 }, action, now) {
  if (action === "dismiss") {
    const remaining = entries.filter((_, position) => position !== index);
    return pruneElapsedAgenda({ entries: remaining, index: index < remaining.length ? index : 0 }, now);
  }
  const step = action === "previous" ? -1 : 1;
  return pruneElapsedAgenda({ entries, index: (index + step + entries.length) % entries.length }, now);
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

export function calendarAgendaHeading(entries, index, translatedLabel, translate, introducedLabels) {
  const entry = entries?.[index];
  if (!entry || introducedLabels.has(entry.label)) return "";
  if (entry.label === "Tomorrow" && !entry.empty) {
    return translate("calendarAgenda." + (introducedLabels.size === 0 ? "tomorrowIntro" : "tomorrowTransition"), {
      defaultValue: introducedLabels.size === 0 ? "Here are tomorrow’s events." : "And for tomorrow."
    }) + " ";
  }
  return translatedLabel + ". ";
}

export function startAgendaEntryPlayback({ entry, heading = "", speak, voice, synthesis, Utterance, displaySeconds, onAdvance, onHeadingSpoken, timers = globalThis }) {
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
      let headingSpoken = false;
      const markHeadingSpoken = () => {
        if (!cancelled && !headingSpoken && heading) {
          headingSpoken = true;
          onHeadingSpoken?.();
        }
      };
      utterance.onstart = markHeadingSpoken;
      utterance.onend = () => { markHeadingSpoken(); advance(); };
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
      utterance.onstart = null;
      utterance.onend = null;
      utterance.onerror = null;
      if (!finished) synthesis.cancel();
    }
  };
}
