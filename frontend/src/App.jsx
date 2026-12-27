import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import BPMCalculator from "./components/BPMCalculator";
import { CalendarAgenda, CalendarAgendaSettings } from "./components/CalendarAgenda";
import { CALENDAR_CLIENT_ID, calendarAgendaAvailable, getAgendaWindows, calendarSpeechSettingKey, calendarConnectionRequest } from "./lib/calendarAgenda";
import { getRoutineReminderEntries, normalizeRoutineReminders, normalizeReminderDisplaySeconds, normalizeEveningStart, normalizeMorningStart, resolveEveningStart } from "./lib/routineReminder";
import { trackRoutineReminderEvent } from "./lib/routineReminderAnalytics";
import { normalizeWorkflowPreferences, updateWorkflowPreference } from "./lib/workflowPreferences";
import { BRUSH_START_SEQUENCE, nextRotatingStart } from "./lib/rotatingStart";
import { getNextGuideStepAfterCompletion } from "./lib/guideWorkflow";
import { clearPersistedPhase2Data, loadPersistedAppState } from "./db/appStateService";
import { loadHouseholdOverview, switchActiveHouseholdUser } from "./db/householdOverviewService";
import { awardAchievementsForUser } from "./db/achievementEngineService";
import { archiveHouseholdMember, loadHouseholdManagement, removeHouseholdMember, restoreHouseholdMember, saveHouseholdMember, saveHouseholdSettings } from "./db/householdManagementService";
import { initializePhase2Migration } from "./db/migrationService";
import { loadUserProgressDashboard } from "./db/progressDashboardService";
import { completeHouseholdOnboarding, saveHouseholdOnboardingDraft, setHouseholdOnboardingUiDismissed } from "./db/householdSetupService";
import { createBrushingSession, logToothChange, updateUser, getAppSetting, setAppSetting } from "./db/storeHelpers";
import { getUserScopedState, saveUserScopedDefaults, saveUserScopedFavoriteSongs, saveUserScopedLastSession } from "./db/userScopedStateService";
import { getLanguageFallbackInfo, setPreferredSupportedLanguage } from "./i18n.ts";
import { getSongs } from "./api/client";
import { parsePlayerVideoId } from "./lib/playerVideoId";
import { buildOfflineBeatGrid, beatGridToNominal, nominalToBeatGrid, deriveOfflineBpm, getCountdownBeatAnchor, chooseMetronomeReason, createLocalMetronome, PLAYBACK_STALL_MS, shouldWatchPlayback } from "./lib/offlineMetronome";
import Player from "./components/Player";
import BrushingGuide from "./components/BrushingGuide";
import { calculateBpm } from "./lib/bpm";
import { buildBrushingSessionTimeline, buildSegments, buildFlossingSegments, normalizeFlossEdgeSeconds, DEFAULT_FLOSS_EDGE_SECONDS, normalizeFlossFocusAdjustmentSeconds, DEFAULT_FLOSS_FOCUS_ADJUSTMENT_SECONDS } from "./lib/brushingTimeline";
import { buildFocusSurfaceModeMapFromSelector } from "./lib/focusModes";
import { buildReinforcementPool, pickReinforcementMessage } from "./lib/reinforcementMessages";
import {
  analyticsEnabled,
  getAnalyticsConsentStatus,
  initializeAnalytics,
  setAnalyticsConsent,
  trackEvent
} from "./lib/analytics";
import {
  addFavoriteSong,
  clearFavoriteSongs,
  clearStoredPreferences,
  clearLastSession,
  getStorageConsentStatus,
  isStorageBannerDismissed,
  loadFavoriteSongs,
  loadLastSession,
  loadStoredPreferences,
  removeFavoriteSong,
  saveLastSession,
  saveStoredPreferences,
  setStorageBannerDismissed,
  setStorageConsent
} from "./lib/storagePreference";
import { estimateAgeFromTeethFull, inferMusicAgeBucket } from "./lib/teethAge";
import { buildAgeUiProfile } from "./lib/ageUiProfile";
import { useDeviceContext } from "./lib/deviceContext";
import { OVERLAY_THEME_AUTO } from "./lib/overlayThemes";
import { mergePreferenceDefaults } from "./lib/preferenceFreshness";
import { buildUserMusicContext } from "./lib/userMusicContext";
import "./App.css";

const SongList = deferComponent(() => import("./components/SongList"));
const SongVideoPicker = deferComponent(() => import("./components/SongVideoPicker"));
const RoutineReminderSettings = deferComponent(() => import("./components/RoutineReminderSettings"));
const HouseholdSetupPanel = deferComponent(() => import("./components/HouseholdSetupPanel"));
const HouseholdOverviewPanel = deferComponent(() => import("./components/HouseholdOverviewPanel"));
const HouseholdManagementPanel = deferComponent(() => import("./components/HouseholdManagementPanel"));
const HouseholdAuthPanel = deferComponent(() => import("./components/HouseholdAuthPanel"));
const TranslationWorkshop = deferComponent(() => import("./components/TranslationWorkshop"));
const VersionHistory = deferComponent(() => import("./components/VersionHistory"));
const MyStoryPage = deferComponent(() => import("./components/MyStoryPage"));
const ArtistPromoPage = deferComponent(() => import("./components/ArtistPromoPage"));

function deferComponent(load) {
  const DeferredComponent = lazy(load);
  return function DeferredPanel(props) {
    const { t } = useTranslation();
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <DeferredComponent {...props} />
      </Suspense>
    );
  };
}

// Temporary development-only direct video pick; its actual BPM is not verified.
const DEV_STORED_VIDEO = Object.freeze({
  title: "BrushBeats test video",
  artist: "YouTube",
  youtubeVideoId: "VTBiSkf8pTI"
});

const DEFAULT_VALUES = { top: 16, bottom: 16 };
const DEFAULT_BRUSH_DURATION_SECONDS = 120;
const BRUSH_DURATION_OPTIONS = [90, 120, 150, 180];
const START_DELAY_SECONDS = 5;
const FLOSS_START_DELAY_SECONDS = 4;
const ROTATING_START_CUE_MS = 2000;
const ROTATING_START_DELAY_SECONDS = 3 * ROTATING_START_CUE_MS / 1000;
const ROTATING_START_SEGMENT_SEQUENCE = BRUSH_START_SEQUENCE;
const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const HYGIENIST_FOCUS_MODES = ["none", "front", "back", "both"];

function buildHygienistFocusModeMap(topTeeth, bottomTeeth, existingModes = {}) {
  const nextModes = {};
  const safeTop = Math.max(0, Math.floor(Number(topTeeth || 0)));
  const safeBottom = Math.max(0, Math.floor(Number(bottomTeeth || 0)));

  function getPersistedMode(jaw, index) {
    const canonicalKey = `${jaw}-${index}`;
    const legacyColonKey = `${jaw}:${index}`;
    const mode = existingModes?.[canonicalKey] ?? existingModes?.[legacyColonKey];
    return HYGIENIST_FOCUS_MODES.includes(mode) ? mode : "none";
  }

  for (let index = 0; index < safeTop; index += 1) {
    nextModes[`top-${index}`] = getPersistedMode("top", index);
  }

  for (let index = 0; index < safeBottom; index += 1) {
    nextModes[`bottom-${index}`] = getPersistedMode("bottom", index);
  }

  return nextModes;
}

function normalizeHygienistFocusModesForValues(rawModes, values) {
  return buildHygienistFocusModeMap(values?.top, values?.bottom, rawModes || {});
}

function normalizeYoutubeVideoId(value) {
  const candidate = String(value || "").trim();
  return YOUTUBE_VIDEO_ID_REGEX.test(candidate) ? candidate : null;
}

function buildYoutubeEmbedUrl(videoId) {
  const safeVideoId = normalizeYoutubeVideoId(videoId);
  if (!safeVideoId) {
    return null;
  }

  return `https://www.youtube-nocookie.com/embed/${safeVideoId}?rel=0`;
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getMaturityScore(totalTeeth) {
  return clampValue((Number(totalTeeth) - 1) / 31, 0, 1);
}

function createInitialSongPreferences(totalTeeth = DEFAULT_VALUES.top + DEFAULT_VALUES.bottom) {
  const maturityScore = getMaturityScore(totalTeeth);
  const ageEstimate = estimateAgeFromTeethFull(totalTeeth);
  const phaseDefaults = {
    infant: { tolerance: 7, danceabilityBase: 82, acousticnessBase: 18 },
    toddler: { tolerance: 6, danceabilityBase: 78, acousticnessBase: 22 },
    primary: { tolerance: 6, danceabilityBase: 74, acousticnessBase: 26 },
    mixed: { tolerance: 5, danceabilityBase: 62, acousticnessBase: 38 },
    adult: { tolerance: 4, danceabilityBase: 50, acousticnessBase: 54 }
  };
  const phaseConfig = phaseDefaults[ageEstimate?.phase || "adult"];

  return {
    tolerance: phaseConfig.tolerance,
    danceability: clampValue(Math.round(phaseConfig.danceabilityBase + (1 - maturityScore) * 8 + (Math.random() * 20 - 10)), 0, 100),
    acousticness: clampValue(Math.round(phaseConfig.acousticnessBase + maturityScore * 8 + (Math.random() * 20 - 10)), 0, 100)
  };
}

function formatAgeDescription(t, ageEstimate) {
  if (!ageEstimate) {
    return t("age.descriptions.unknownRange");
  }

  if (ageEstimate.simulated && Number.isFinite(Number(ageEstimate.exactAge))) {
    return ageEstimate.unit === "months"
      ? t("age.descriptions.monthExact", { value: ageEstimate.exactAge })
      : t("age.descriptions.yearExact", { value: ageEstimate.exactAge });
  }

  if (ageEstimate.unit === "months") {
    return t("age.descriptions.monthRange", {
      min: ageEstimate.minAge,
      max: ageEstimate.maxAge
    });
  }

  if (ageEstimate.maxAge >= 99) {
    return t("age.descriptions.yearsPlus", {
      min: ageEstimate.minAge
    });
  }

  return t("age.descriptions.yearRange", {
    min: ageEstimate.minAge,
    max: ageEstimate.maxAge
  });
}

function buildLocalizedBrusherProfile(t, totalTeeth, ageEstimate) {
  if (!ageEstimate) {
    return {
      safeTeeth: totalTeeth,
      estimate: null,
      label: t("age.stages.unknown.label"),
      description: t("age.stages.unknown.description")
    };
  }

  let labelKey = `age.stages.${ageEstimate.phase}`;
  if (ageEstimate.phase === "adult") {
    labelKey = totalTeeth >= 29 ? "age.stages.fullAdultSmile" : "age.stages.adultSmile";
  }

  return {
    safeTeeth: totalTeeth,
    estimate: ageEstimate,
    label: t(labelKey),
    description: formatAgeDescription(t, ageEstimate)
  };
}

function normalizeTeethDraftValue(value, fallback) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return fallback;
  }

  return Math.min(16, Math.max(0, Math.round(numericValue)));
}

function buildHouseholdSetupDraft({ household, activeUser, onboardingDraft, userDefaults, migrationState }) {
  const topTeethCount = normalizeTeethDraftValue(
    onboardingDraft?.topTeethCount ?? activeUser?.topTeethCount ?? userDefaults?.values?.top,
    16
  );
  const bottomTeethCount = normalizeTeethDraftValue(
    onboardingDraft?.bottomTeethCount ?? activeUser?.bottomTeethCount ?? userDefaults?.values?.bottom,
    16
  );
  const totalTeethCount = topTeethCount + bottomTeethCount;

  return {
    householdName: onboardingDraft?.householdName || household?.householdName || "BrushBeats Household",
    memberName: onboardingDraft?.memberName || activeUser?.name || "Primary Brusher",
    topTeethCount,
    bottomTeethCount,
    brushingHand: onboardingDraft?.brushingHand || userDefaults?.brushingHand || "right",
    brushType: onboardingDraft?.brushType || userDefaults?.brushType || "manual",
    rotatingStartEnabled: Boolean(onboardingDraft?.rotatingStartEnabled ?? userDefaults?.rotatingStartEnabled ?? false),
    rotatingStartIndex: clampValue(Math.floor(Number(onboardingDraft?.rotatingStartIndex ?? userDefaults?.rotatingStartIndex ?? 0) || 0), 0, ROTATING_START_SEGMENT_SEQUENCE.length - 1),
    overlayTheme: onboardingDraft?.overlayTheme || userDefaults?.overlayTheme || OVERLAY_THEME_AUTO,
    brushDurationSeconds: Number(onboardingDraft?.brushDurationSeconds || userDefaults?.brushDurationSeconds || DEFAULT_BRUSH_DURATION_SECONDS),
    flossSecondsPerEdge: normalizeFlossEdgeSeconds(userDefaults?.flossSecondsPerEdge),
    flossFocusAdjustmentSeconds: normalizeFlossFocusAdjustmentSeconds(userDefaults?.flossFocusAdjustmentSeconds),
    keyword: onboardingDraft?.keyword || userDefaults?.keyword || "",
    filters: onboardingDraft?.filters || userDefaults?.filters || createInitialSongPreferences(totalTeethCount),
    additionalMembers: Array.isArray(onboardingDraft?.additionalMembers) ? onboardingDraft.additionalMembers : [],
    reviewSource: onboardingDraft?.reviewSource || (migrationState?.completedAt ? "migration-review" : "bootstrap")
  };
}

function mergeStoredDefaults(userDefaults, legacyPreferences) {
  const merged = mergePreferenceDefaults(userDefaults, legacyPreferences);
  if (!merged) {
    return null;
  }

  // Preserve rotation settings from whichever snapshot is newest, without
  // letting an older user defaults mirror hide newer hygienist selections.
  return {
    ...merged,
    rotatingStartEnabled: Boolean(merged.rotatingStartEnabled),
    rotatingStartIndex: clampValue(
      Math.floor(Number(merged.rotatingStartIndex ?? 0) || 0),
      0,
      ROTATING_START_SEGMENT_SEQUENCE.length - 1
    )
  };
}

function App() {
  const { t, i18n } = useTranslation();
  const [dbStatus, setDbStatus] = useState(() => {
    if (typeof window === "undefined") {
      return { ready: false, mode: "legacy-storage-fallback" };
    }

    return window.__brushbeatsDbStatus || { ready: false, mode: "legacy-storage-fallback" };
  });
  const [migrationNotice, setMigrationNotice] = useState(() => {
    if (typeof window === "undefined") {
      return null;
    }

    return window.__brushbeatsMigrationStatus || null;
  });
  const [appView, setAppView] = useState(() => {
    if (typeof window === "undefined") {
      return "brush";
    }

    const mode = new URLSearchParams(window.location.search).get("mode");
    return mode === "workshop" || mode === "history" || mode === "artists" ? mode : "brush";
  });
  const [values, setValues] = useState(DEFAULT_VALUES);
  const [bpmData, setBpmData] = useState(null);
  const [songs, setSongs] = useState([]);
  const [selectedSong, setSelectedSong] = useState(null);
  const [playerData, setPlayerData] = useState(null);
  const [songFilters, setSongFilters] = useState(() => createInitialSongPreferences(DEFAULT_VALUES.top + DEFAULT_VALUES.bottom));
  const [draftSongFilters, setDraftSongFilters] = useState(songFilters);
  const [keyword, setKeyword] = useState("");
  const [songRefreshSeed, setSongRefreshSeed] = useState(0);
  const [timer, setTimer] = useState({ running: false, remaining: DEFAULT_BRUSH_DURATION_SECONDS });
  const [brushingPhase, setBrushingPhase] = useState("idle");
  const [networkOffline, setNetworkOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  const [metronomeReason, setMetronomeReason] = useState(null);
  const [metronomeSoundEnabled, setMetronomeSoundEnabled] = useState(true);
  const [offlineModeInfoOpen, setOfflineModeInfoOpen] = useState(false);
  const [metronomeNoticeOpen, setMetronomeNoticeOpen] = useState(false);
  const metronomeReasonRef = useRef(null);
  const localMetronomeRef = useRef(null);
  const localRoutineOriginRef = useRef(0);
  const lastVideoAdvanceRef = useRef(0);
  const [playbackSeconds, setPlaybackSeconds] = useState(0);
  const [songDurationSeconds, setSongDurationSeconds] = useState(0);
  const [brushingMusicElapsedSeconds, setBrushingMusicElapsedSeconds] = useState(0);
  const [countdownRemainingMs, setCountdownRemainingMs] = useState(0);
  const [isSongPoolExhausted, setIsSongPoolExhausted] = useState(false);
  const [loading, setLoading] = useState({ bpm: false, songs: false });
  const [backendStatus, setBackendStatus] = useState("");
  const [dbRetrying, setDbRetrying] = useState(false);
  const [error, setError] = useState("");
  const [analyticsConsent, setAnalyticsConsentState] = useState(() => getAnalyticsConsentStatus());
  const [storageConsent, setStorageConsentState] = useState(() => getStorageConsentStatus());
  const [storageBannerDismissed, setStorageBannerDismissedState] = useState(() => isStorageBannerDismissed());
  const [lastSession, setLastSession] = useState(null);
  const [languageFallbackState, setLanguageFallbackState] = useState(() => getLanguageFallbackInfo());
  const [activeModal, setActiveModal] = useState(null);
  const [storageToggleRequest, setStorageToggleRequest] = useState(null);
  const [storageToggleNotice, setStorageToggleNotice] = useState("");
  const [workflowStep, setWorkflowStep] = useState("teeth");
  const isFlossing = workflowStep === "floss";
  const isGuideStep = isFlossing || workflowStep === "brush";
  const [workflowPreferences, setWorkflowPreferences] = useState(() => normalizeWorkflowPreferences());
  const activity = isFlossing ? "floss" : "brush";
  const { rotatingStartEnabled, rotatingStartIndex, extendEnabled, offlineModeEnabled, brainChallengeEnabled, brainChallengeNextHand } = workflowPreferences[activity];
  const updateGuidePreference = (field, value) => setWorkflowPreferences((previous) => updateWorkflowPreference(previous, activity, field, value));
  const setRotatingStartEnabled = (value) => updateGuidePreference("rotatingStartEnabled", value);
  const setRotatingStartIndex = (value) => updateGuidePreference("rotatingStartIndex", value);
  const setExtendEnabled = (value) => updateGuidePreference("extendEnabled", value);
  const setOfflineModeEnabled = (value) => updateGuidePreference("offlineModeEnabled", value);
  const setBrainChallengeEnabled = (value) => updateGuidePreference("brainChallengeEnabled", value);
  const setBrainChallengeNextHand = (value) => updateGuidePreference("brainChallengeNextHand", value);
  const sessionActivityRef = useRef("brush");
  const [flossFocusModes, setFlossFocusModes] = useState(() => {
    if (typeof window === "undefined" || getStorageConsentStatus() !== "granted") return {};
    try {
      const saved = JSON.parse(window.localStorage.getItem("brushbeats_floss_brushing_template_focus_v2") || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (storageConsent !== "granted") return;
    try {
      window.localStorage.setItem("brushbeats_floss_brushing_template_focus_v2", JSON.stringify(flossFocusModes));
    } catch {
      // Keep the in-memory selections if browser storage is unavailable.
    }
  }, [flossFocusModes, storageConsent]);
  const [brushingHand, setBrushingHand] = useState("right");
  const [brushType, setBrushType] = useState("manual");
  const [overlayThemeChoice, setOverlayThemeChoice] = useState(OVERLAY_THEME_AUTO);
  const [brushDurationSeconds, setBrushDurationSeconds] = useState(DEFAULT_BRUSH_DURATION_SECONDS);
  const [flossSecondsPerEdge, setFlossSecondsPerEdge] = useState(DEFAULT_FLOSS_EDGE_SECONDS);
  const [flossFocusAdjustmentSeconds, setFlossFocusAdjustmentSeconds] = useState(DEFAULT_FLOSS_FOCUS_ADJUSTMENT_SECONDS);
  const [rotatingStartPersistStatus, setRotatingStartPersistStatus] = useState("idle");
  const [brainChallengeInfoOpen, setBrainChallengeInfoOpen] = useState(false);
  const [rotatingStartInfoOpen, setRotatingStartInfoOpen] = useState(false);
  const [extendInfoOpen, setExtendInfoOpen] = useState(false);
  const [sessionBrushingHand, setSessionBrushingHand] = useState(null);
  const [hygienistFocusModes, setHygienistFocusModes] = useState(() => buildHygienistFocusModeMap(DEFAULT_VALUES.top, DEFAULT_VALUES.bottom));
  const [sessionStartSegmentKey, setSessionStartSegmentKey] = useState(null);
  const [brushControlCue, setBrushControlCue] = useState(null);
  const [queuedSongPreview, setQueuedSongPreview] = useState(null);
  const [videoPicker, setVideoPicker] = useState(null);
  const [playerCommand, setPlayerCommand] = useState({ type: "idle", nonce: 0 });
  const [autoRestoredBrushView, setAutoRestoredBrushView] = useState(false);
  const [completionMessage, setCompletionMessage] = useState("");
  const [songsDebugInfo, setSongsDebugInfo] = useState(null);
  const [favoriteSongs, setFavoriteSongs] = useState([]);
  const [householdProfile, setHouseholdProfile] = useState(null);
  const [activeHouseholdUser, setActiveHouseholdUser] = useState(null);
  const reminderStorageKey = `brushbeats:routine-reminder:v1:${import.meta.env.BASE_URL}`;
  const reminderMorningStorageKey = `brushbeats:reminder-morning:v1:${import.meta.env.BASE_URL}`;
  const reminderEveningStorageKey = `brushbeats:reminder-evening:v1:${import.meta.env.BASE_URL}`;
  const reminderSpeedStorageKey = `brushbeats:reminder-speed:v1:${import.meta.env.BASE_URL}`;
  const reminderSpeechStorageKey = `brushbeats:reminder-speech:v1:${import.meta.env.BASE_URL}`;
  const reminderProfileKey = activeHouseholdUser?.userId ? `profile:${activeHouseholdUser.userId}` : "guest";
  const calendarEnabled = calendarAgendaAvailable(window.location.hostname);
  const showDevStoredVideo = import.meta.env.DEV || window.location.hostname === "dev.brushbeats.ca";
  const calendarPreferencesKey = "brushbeats:calendar-agenda:v1";
  const [calendarPreferences, setCalendarPreferences] = useState(() => {
    if (!calendarEnabled || storageConsent !== "granted") return {};
    try {
      return JSON.parse(window.localStorage.getItem(calendarPreferencesKey) || "{}") || {};
    } catch { return {}; }
  });
  // Only the boolean preference is persisted, never calendar event content.
  const [calendarSpeechSaved, setCalendarSpeechSaved] = useState({});
  const [calendarSpeechChanges, setCalendarSpeechChanges] = useState({});
  const calendarSpeechEnabled = (calendarSpeechChanges[reminderProfileKey] ?? calendarSpeechSaved[reminderProfileKey]) === true;
  const calendarSpeechStorageReady = calendarEnabled && storageConsent === "granted" && dbStatus.ready;
  useEffect(() => {
    if (!calendarSpeechStorageReady) return;
    let active = true;
    getAppSetting(calendarSpeechSettingKey(reminderProfileKey)).then(setting => {
      if (active) setCalendarSpeechSaved(current => ({ ...current, [reminderProfileKey]: setting?.value === true }));
    }).catch(() => { /* retain the session setting if storage is unavailable */ });
    return () => { active = false; };
  }, [calendarSpeechStorageReady, reminderProfileKey]);
  useEffect(() => {
    if (!calendarSpeechStorageReady) return;
    for (const [profile, enabled] of Object.entries(calendarSpeechChanges)) {
      setAppSetting(calendarSpeechSettingKey(profile), enabled).catch(() => { /* session-only fallback */ });
    }
  }, [calendarSpeechStorageReady, calendarSpeechChanges]);
  function changeCalendarSpeechEnabled(enabled) {
    setCalendarSpeechChanges(current => ({ ...current, [reminderProfileKey]: enabled === true }));
  }
  const [calendarAccess, setCalendarAccess] = useState({});
  const [calendarDismissed, setCalendarDismissed] = useState(false);
  const calendarAuthorization = calendarAccess[reminderProfileKey];
  const persistentCalendarEnabled = calendarEnabled && storageConsent === "granted" && window.location.hostname === "dev.brushbeats.ca";
  useEffect(() => {
    if (!persistentCalendarEnabled) return;
    let active = true;
    calendarConnectionRequest("renew", reminderProfileKey).then(grant => {
      if (active && grant?.token) setCalendarAccess(current => current[reminderProfileKey] ? current : ({ ...current, [reminderProfileKey]: grant }));
    }).catch(() => {});
    return () => { active = false; };
  }, [persistentCalendarEnabled, reminderProfileKey]);
  useEffect(() => {
    if (!persistentCalendarEnabled || !calendarAuthorization?.persistent) return;
    let active = true;
    let timeout;
    async function renew() {
      const grant = await calendarConnectionRequest("renew", reminderProfileKey).catch(() => null);
      if (!active) return;
      if (!grant?.token && calendarAuthorization.expiresAt > Date.now()) {
        timeout = window.setTimeout(renew, Math.min(15000, calendarAuthorization.expiresAt - Date.now()));
        return;
      }
      setCalendarAccess(current => current[reminderProfileKey] === calendarAuthorization ? ({ ...current, [reminderProfileKey]: grant?.token ? grant : null }) : current);
    }
    timeout = window.setTimeout(renew, Math.max(0, calendarAuthorization.expiresAt - Date.now() - 60000));
    return () => { active = false; window.clearTimeout(timeout); };
  }, [persistentCalendarEnabled, reminderProfileKey, calendarAuthorization]);
  useEffect(() => {
    const expiresAt = Math.min(...Object.values(calendarAccess).filter(grant => grant && !grant.persistent).map(grant => grant.expiresAt));
    if (!Number.isFinite(expiresAt)) return undefined;
    const timeout = window.setTimeout(() => {
      const now = Date.now();
      setCalendarAccess(current => Object.fromEntries(
        Object.entries(current).filter(([, grant]) => grant && (grant.persistent || grant.expiresAt > now))
      ));
    }, Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [calendarAccess]);
  function saveCalendarPreferences(value) {
    const next = { ...calendarPreferences, [reminderProfileKey]: value };
    setCalendarPreferences(next);
    if (storageConsent === "granted") {
      try { window.localStorage.setItem(calendarPreferencesKey, JSON.stringify(next)); } catch { /* in-memory fallback */ }
    }
  }
  function changeCalendarAccess(value) {
    setCalendarAccess(current => ({ ...current, [reminderProfileKey]: value }));
  }
  const [routineReminders, setRoutineReminders] = useState(() => {
    if (storageConsent !== "granted") return {};
    try {
      const stored = JSON.parse(window.localStorage.getItem(reminderStorageKey) || "{}");
      return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    } catch {
      return {};
    }
  });
  const [reminderMorningStarts, setReminderMorningStarts] = useState(() => {
    if (storageConsent !== "granted") return {};
    try {
      const saved = JSON.parse(window.localStorage.getItem(reminderMorningStorageKey) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  });
  const reminderMorningStart = normalizeMorningStart(reminderMorningStarts[reminderProfileKey]);
  function changeReminderMorningStart(value) {
    setReminderMorningStarts(current => ({ ...current, [reminderProfileKey]: normalizeMorningStart(value) }));
  }
  useEffect(() => {
    if (storageConsent !== "granted") return;
    try { window.localStorage.setItem(reminderMorningStorageKey, JSON.stringify(reminderMorningStarts)); } catch { /* in-memory fallback */ }
  }, [reminderMorningStarts, reminderMorningStorageKey, storageConsent]);
  const [reminderEveningStarts, setReminderEveningStarts] = useState(() => {
    let saved = {};
    if (storageConsent === "granted") {
      try {
        const stored = JSON.parse(window.localStorage.getItem(reminderEveningStorageKey) || "{}");
        if (stored && typeof stored === "object" && !Array.isArray(stored)) saved = stored;
      } catch { /* in-memory fallback */ }
    }
    return Object.fromEntries([...new Set([...Object.keys(routineReminders), ...Object.keys(saved)])]
      .map(key => [key, resolveEveningStart(saved[key], routineReminders[key])]));
  });
  const reminderEveningStart = normalizeEveningStart(reminderEveningStarts[reminderProfileKey]);
  function changeReminderEveningStart(value) {
    setReminderEveningStarts(current => ({ ...current, [reminderProfileKey]: normalizeEveningStart(value) }));
  }
  useEffect(() => {
    if (storageConsent !== "granted") return;
    try { window.localStorage.setItem(reminderEveningStorageKey, JSON.stringify(reminderEveningStarts)); } catch { /* in-memory fallback */ }
  }, [reminderEveningStarts, reminderEveningStorageKey, storageConsent]);
  const [reminderSpeeds, setReminderSpeeds] = useState(() => {
    if (storageConsent !== "granted") return {};
    try {
      const saved = JSON.parse(window.localStorage.getItem(reminderSpeedStorageKey) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  });
  const reminderDisplaySeconds = normalizeReminderDisplaySeconds(reminderSpeeds[reminderProfileKey]);
  function changeReminderDisplaySeconds(value) {
    const seconds = normalizeReminderDisplaySeconds(value);
    setReminderSpeeds(current => ({...current, [reminderProfileKey]: seconds}));
  }
  useEffect(() => {
    if (storageConsent !== "granted") return;
    try { window.localStorage.setItem(reminderSpeedStorageKey, JSON.stringify(reminderSpeeds)); } catch { /* in-memory fallback */ }
  }, [reminderSpeeds, reminderSpeedStorageKey, storageConsent]);
  const [reminderSpeechPreferences, setReminderSpeechPreferences] = useState(() => {
    if (storageConsent !== "granted") return {};
    try {
      const saved = JSON.parse(window.localStorage.getItem(reminderSpeechStorageKey) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  });
  const reminderSpeechEnabled = reminderSpeechPreferences[reminderProfileKey] === true;
  const reminderSpeechSupported = typeof window !== "undefined" && Boolean(window.speechSynthesis && window.SpeechSynthesisUtterance);
  function changeReminderSpeechEnabled(value) {
    setReminderSpeechPreferences(current => ({ ...current, [reminderProfileKey]: Boolean(value) }));
  }
  useEffect(() => {
    if (storageConsent !== "granted") return;
    try { window.localStorage.setItem(reminderSpeechStorageKey, JSON.stringify(reminderSpeechPreferences)); } catch { /* in-memory fallback */ }
  }, [reminderSpeechPreferences, reminderSpeechStorageKey, storageConsent]);
  const [reminderSettingsOpen, setReminderSettingsOpen] = useState(false);
  const [completedReminder, setCompletedReminder] = useState(null);
  const [reminderDismissed, setReminderDismissed] = useState(false);
  const [reminderIndex, setReminderIndex] = useState(0);
  const reminderSwipeStart = useRef(null);
  const [completedReminderIndices, setCompletedReminderIndices] = useState(() => new Set());
  const trackedReminderSlots = useRef({ completion: null, slots: new Set() });
  const [reminderReady, setReminderReady] = useState(false);
  const [showFlossingHandoff, setShowFlossingHandoff] = useState(false);
  const routineReminder = routineReminders[reminderProfileKey];

  function changeRoutineReminder(reminders) {
    const normalized = normalizeRoutineReminders(reminders);
    const next = { ...routineReminders, [reminderProfileKey]: normalized };
    setRoutineReminders(next);
    if (storageConsent !== "granted") return "session";
    try {
      window.localStorage.setItem(reminderStorageKey, JSON.stringify(next));
      return "saved";
    } catch {
      return "session";
    }
  }

  useEffect(() => {
    if (storageConsent !== "granted") return;
    try {
      if (Object.keys(routineReminders).length) window.localStorage.setItem(reminderStorageKey, JSON.stringify(routineReminders));
    } catch {
      // The settings still work for this page visit.
    }
  }, [routineReminders, reminderStorageKey, storageConsent]);
  const [householdOverview, setHouseholdOverview] = useState(null);
  const [householdManagement, setHouseholdManagement] = useState(null);
  const [householdManagementSaving, setHouseholdManagementSaving] = useState(false);
  const [householdManagementNotice, setHouseholdManagementNotice] = useState("");
  const [progressDashboard, setProgressDashboard] = useState(null);
  const [recentUnlockedAchievements, setRecentUnlockedAchievements] = useState([]);
  const [progressDashboardFilters, setProgressDashboardFilters] = useState({ timeRange: "30d", activityType: "brushing" });
  const [persistedMigrationState, setPersistedMigrationState] = useState(null);
  const [householdOnboardingState, setHouseholdOnboardingState] = useState(null);
  const [householdOnboardingUiState, setHouseholdOnboardingUiState] = useState(null);
  const [householdSetupDraft, setHouseholdSetupDraft] = useState(null);
  const [householdSetupSaving, setHouseholdSetupSaving] = useState(false);
  const [persistedStateRevision, setPersistedStateRevision] = useState(0);
  const [queuedStoredSongKey, setQueuedStoredSongKey] = useState("");
  const seenSongsByQueryRef = useRef(new Map());
  const playedSongsRef = useRef(new Set());
  const queuedSongRef = useRef(null);
  const brushMapSectionRef = useRef(null);
  const lastPlaybackTickRef = useRef(null);
  const playbackSecondsRef = useRef(0);
  const countdownDeadlineRef = useRef(null);
  const playOnCountdownEndRef = useRef(false);
  const preferencesHydratedRef = useRef(false);
  const repeatSessionBootstrapRef = useRef(false);
  const restoredSessionRef = useRef(null);
  const lastCompletionMessageRef = useRef("");
  const trackedMigrationNoticeRef = useRef(null);
  const sessionStartedAtRef = useRef(null);
  const loggedCompletedSessionRef = useRef(null);
  const previousTrackedTeethRef = useRef(null);
  const appliedSharedVideoRef = useRef("");
  const lastRotatingPersistedRef = useRef({ enabled: false, index: 0 });
  const analyticsAvailable = useMemo(() => analyticsEnabled(), []);
  // Extra Care is available on both development and production hosts.
  const enableHygienistFocusExperience = true;
  const device = useDeviceContext();
  const totalTeeth = values.top + values.bottom;
  const toothAgeEstimate = bpmData?.ageEstimate || estimateAgeFromTeethFull(totalTeeth);
  // Teeth counts still inform coaching/song matching, without age-themed UI.
  const effectiveAgeEstimate = toothAgeEstimate;
  const detectedBrusherProfile = useMemo(
    () => buildLocalizedBrusherProfile(t, totalTeeth, effectiveAgeEstimate),
    [effectiveAgeEstimate, t, totalTeeth]
  );
  const ageUiProfile = useMemo(
    () => buildAgeUiProfile(t, effectiveAgeEstimate, {
      stageLabel: detectedBrusherProfile.label,
      ageText: formatAgeDescription(t, effectiveAgeEstimate),
      simulated: false,
      overlayTheme: OVERLAY_THEME_AUTO
    }),
    [detectedBrusherProfile.label, effectiveAgeEstimate, t]
  );
  const selectedBrushBpm = Number(selectedSong?.bpm || bpmData?.searchBpm || 120);
  // The flossing prototype uses the existing brushing surfaces and timeline.
  // Keep selections separate until the floss-specific surfaces are designed.
  const activeGuideFocusModes = isFlossing ? flossFocusModes : hygienistFocusModes;
  const enableGuideFocus = isFlossing || enableHygienistFocusExperience;
  // The same nominal timeline feeds both the guide and the offline beat mapping.
  const baseSessionSeconds = Number(bpmData?.totalBrushingSeconds || brushDurationSeconds);
  const alignedBpmSnapshot = Number(bpmData?.totalTeeth) === totalTeeth && Number.isFinite(Number(bpmData?.secondsPerTooth));
  const guideSecondsPerAction = isFlossing ? flossSecondsPerEdge : alignedBpmSnapshot ? Number(bpmData.secondsPerTooth) : baseSessionSeconds / Math.max(1, totalTeeth * 2);
  const offlineBpm = deriveOfflineBpm(guideSecondsPerAction, isFlossing ? 120 : bpmData?.searchBpm);
  const guideBpm = offlineModeEnabled || metronomeReason ? offlineBpm : selectedBrushBpm;
  const guideTimeline = useMemo(() => {
    const brushSegments = buildSegments(values.top, values.bottom, sessionStartSegmentKey, {
      brushingHand: sessionBrushingHand || brushingHand, brushType
    });
    const segments = isFlossing ? buildFlossingSegments(brushSegments, sessionStartSegmentKey) : brushSegments;
    return buildBrushingSessionTimeline({
      segments, secondsPerTooth: guideSecondsPerAction,
      transitionBufferSeconds: Number(bpmData?.transitionBufferSeconds || 1),
      baseDurationSeconds: baseSessionSeconds,
      beatsPerMinute: guideBpm,
      focusModes: enableGuideFocus ? buildFocusSurfaceModeMapFromSelector(activeGuideFocusModes) : new Map(),
      extendEnabled: extendEnabled && enableGuideFocus,
      flossing: isFlossing, flossFocusAdjustmentSeconds
    });
  }, [values.top, values.bottom, sessionStartSegmentKey, sessionBrushingHand, brushingHand, brushType, isFlossing, guideSecondsPerAction, bpmData?.transitionBufferSeconds, baseSessionSeconds, guideBpm, enableGuideFocus, activeGuideFocusModes, extendEnabled, flossFocusAdjustmentSeconds]);
  const sessionTotalSeconds = isFlossing ? guideTimeline.at(-1)?.endsAt || 0 : Math.max(baseSessionSeconds, guideTimeline.at(-1)?.endsAt || 0);
  const offlineBeatGrid = useMemo(() => buildOfflineBeatGrid(guideTimeline, offlineBpm), [guideTimeline, offlineBpm]);
  const supportedLanguageOptions = useMemo(
    () => [
      { value: "en", label: t("settings.supportedLanguage.options.english") },
      { value: "es", label: t("settings.supportedLanguage.options.spanish") },
      { value: "tr", label: t("settings.supportedLanguage.options.turkish") }
    ],
    [t]
  );
  const workshopInitialLanguage = useMemo(() => {
    if (i18n.resolvedLanguage && i18n.resolvedLanguage !== "en") {
      return i18n.resolvedLanguage;
    }

    return supportedLanguageOptions.find((option) => option.value !== "en")?.value || "es";
  }, [i18n.resolvedLanguage, supportedLanguageOptions]);
  const reinforcementPool = useMemo(
    () => buildReinforcementPool(effectiveAgeEstimate?.phase, totalTeeth, brushType),
    [effectiveAgeEstimate?.phase, brushType, totalTeeth]
  );
  const completionBannerMessage = completionMessage || t("app.success", { duration: formatTime(Math.ceil(sessionTotalSeconds)) });

  useEffect(() => {
    setHygienistFocusModes((currentModes) => buildHygienistFocusModeMap(values.top, values.bottom, currentModes));
    setFlossFocusModes((currentModes) => buildHygienistFocusModeMap(values.top, values.bottom, currentModes));
  }, [values.bottom, values.top]);

  // Remove persisted preferences for the discontinued water-floss coaching feature.
  useEffect(() => {
    try {
      window.localStorage.removeItem("brushBeats.waterFlossing.settings.v1");
    } catch {
      // Storage restrictions must not interfere with brushing.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    function handleDbStatus(event) {
      setDbStatus(event.detail || { ready: false, mode: "legacy-storage-fallback" });
    }

    function handleMigrationStatus(event) {
      setMigrationNotice(event.detail || null);
    }

    window.addEventListener("brushbeats:db-status", handleDbStatus);
    window.addEventListener("brushbeats:migration-status", handleMigrationStatus);
    return () => {
      window.removeEventListener("brushbeats:db-status", handleDbStatus);
      window.removeEventListener("brushbeats:migration-status", handleMigrationStatus);
    };
  }, []);

  useEffect(() => {
    if (!migrationNotice?.kind || trackedMigrationNoticeRef.current === migrationNotice.kind) {
      return;
    }

    trackedMigrationNoticeRef.current = migrationNotice.kind;
    trackEvent("phase2_migration_status", {
      result: migrationNotice.kind,
      has_error: migrationNotice.kind === "migration-failed"
    });
  }, [migrationNotice]);

  useEffect(() => {
    if (brushingPhase !== "complete") {
      return;
    }

    const nextMessage = pickReinforcementMessage(reinforcementPool, lastCompletionMessageRef.current);
    lastCompletionMessageRef.current = nextMessage;
    setCompletionMessage(nextMessage);
  }, [brushingPhase, reinforcementPool]);

  useEffect(() => {
    if (device.isMobile && appView === "workshop") {
      setAppView("brush");
    }
  }, [appView, device.isMobile]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const url = new URL(window.location.href);

    if (!device.isMobile && appView === "workshop") {
      url.searchParams.set("mode", "workshop");
    } else if (appView === "history" || appView === "artists") {
      url.searchParams.set("mode", appView);
    } else {
      url.searchParams.delete("mode");
    }

    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, [appView, device.isMobile]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    if (appView === "story" || appView === "history" || appView === "artists" || (appView === "workshop" && !device.isMobile)) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [appView, device.isMobile]);

  useEffect(() => {
    if (!storageToggleNotice) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setStorageToggleNotice("");
    }, 7000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [storageToggleNotice]);

  useEffect(() => {
    setLanguageFallbackState(getLanguageFallbackInfo());
  }, [i18n.language, i18n.resolvedLanguage]);

  useEffect(() => {
    playbackSecondsRef.current = playbackSeconds;
  }, [playbackSeconds]);

  function applySavedSession(session) {
    if (!session) {
      return;
    }

    const nextValues = {
      top: Number(session.values?.top ?? session.topTeethCount ?? DEFAULT_VALUES.top),
      bottom: Number(session.values?.bottom ?? session.bottomTeethCount ?? DEFAULT_VALUES.bottom)
    };
    const nextFilters = session.filters && Number.isFinite(Number(session.filters.tolerance))
      ? session.filters
      : createInitialSongPreferences(nextValues.top + nextValues.bottom);
    const nextFocusModes = normalizeHygienistFocusModesForValues(session.hygienistFocusModes, nextValues);

    setValues(nextValues);
    setSongFilters(nextFilters);
    setDraftSongFilters(nextFilters);
    setKeyword(session.keyword || "");
    setBrushingHand(session.brushingHand || "right");
    setBrushType(session.brushType || "manual");
    const nextWorkflowPreferences = normalizeWorkflowPreferences(session);
    setWorkflowPreferences(nextWorkflowPreferences);
    setSessionBrushingHand(null);
    lastRotatingPersistedRef.current = { enabled: nextWorkflowPreferences.brush.rotatingStartEnabled, index: nextWorkflowPreferences.brush.rotatingStartIndex };
    setOverlayThemeChoice(session.overlayTheme || OVERLAY_THEME_AUTO);
    setBrushDurationSeconds(session.brushDurationSeconds || DEFAULT_BRUSH_DURATION_SECONDS);
    setFlossSecondsPerEdge(normalizeFlossEdgeSeconds(session.flossSecondsPerEdge));
    setFlossFocusAdjustmentSeconds(normalizeFlossFocusAdjustmentSeconds(session.flossFocusAdjustmentSeconds));
    setHygienistFocusModes(nextFocusModes);
  }

  function handleHygienistFocusModesChange(nextModes) {
    const normalizedModes = normalizeHygienistFocusModesForValues(nextModes, values);
    setHygienistFocusModes(normalizedModes);

    // Persist during the user interaction, not just in a later React effect.
    // A quick page refresh must not lose freshly selected extra-care teeth.
    if (storageConsent === "granted") {
      saveStoredPreferences({
        ...(loadStoredPreferences() || {}),
        values,
        filters: songFilters,
        keyword,
        brushingHand,
        brushType,
        workflowPreferences,
        rotatingStartEnabled,
        rotatingStartIndex,
        extendEnabled,
        extendPreferenceVersion: 2,
        brainChallengeEnabled,
        brainChallengeNextHand,
        overlayTheme: overlayThemeChoice,
        hygienistFocusModes: normalizedModes,
        brushDurationSeconds,
        flossSecondsPerEdge,
        flossFocusAdjustmentSeconds,
        userId: activeHouseholdUser?.userId || null,
        savedAt: Date.now()
      });
    }
  }

  function handleRotatingStartEnabledChange(nextEnabled) {
    setRotatingStartEnabled(Boolean(nextEnabled));

    if (storageConsent !== "granted") {
      setRotatingStartPersistStatus("storage-off");
      return;
    }

    setRotatingStartPersistStatus("saving");
  }

  useEffect(() => {
    if (analyticsConsent === "granted") {
      initializeAnalytics();
    }
  }, [analyticsConsent]);

  useEffect(() => {
    if (analyticsConsent === "granted") {
      trackEvent("workflow_step_view", { step: workflowStep });
    }
  }, [workflowStep, analyticsConsent]);

  function handleAcceptAnalytics() {
    const nextStatus = setAnalyticsConsent(true);
    setAnalyticsConsentState(nextStatus);
    initializeAnalytics();
  }

  function handleDeclineAnalytics() {
    const nextStatus = setAnalyticsConsent(false);
    setAnalyticsConsentState(nextStatus);
  }

  useEffect(() => {
    let cancelled = false;

    async function hydratePersistedState() {
      if (storageConsent === "granted") {
        const fallbackState = {
          storageConsent,
          storageBannerDismissed,
          preferences: loadStoredPreferences(),
          lastSession: loadLastSession(),
          favoriteSongs: loadFavoriteSongs()
        };
        const persistedState = dbStatus.ready
          ? await loadPersistedAppState(fallbackState)
          : {
              ...fallbackState,
              household: null,
              activeUser: null,
              migrationState: null,
              onboardingState: null,
              onboardingDraft: null,
              userDefaults: null
            };

        const scopedState = dbStatus.ready && persistedState.activeUser?.userId
          ? await getUserScopedState(persistedState.activeUser.userId, {
              defaults: mergeStoredDefaults(persistedState.userDefaults, persistedState.preferences),
              lastSession: persistedState.lastSession,
              favoriteSongs: persistedState.favoriteSongs || []
            })
          : {
              defaults: mergeStoredDefaults(persistedState.userDefaults, persistedState.preferences),
              lastSession: persistedState.lastSession,
              favoriteSongs: persistedState.favoriteSongs || []
            };

        const overview = dbStatus.ready && persistedState.household?.householdId
          ? await loadHouseholdOverview(persistedState.household.householdId)
          : null;

        if (cancelled) {
          return;
        }

        if (persistedState.storageConsent && persistedState.storageConsent !== storageConsent) {
          setStorageConsentState(persistedState.storageConsent);
        }

        if (typeof persistedState.storageBannerDismissed === "boolean" && persistedState.storageBannerDismissed !== storageBannerDismissed) {
          setStorageBannerDismissedState(persistedState.storageBannerDismissed);
        }

        const savedPreferences = scopedState.defaults;
        const savedSession = scopedState.lastSession;
        const savedFavorites = scopedState.favoriteSongs || [];

        if (savedPreferences) {
          applySavedSession(savedPreferences);
        } else if (savedSession) {
          applySavedSession(savedSession);
        }

        restoredSessionRef.current = savedSession;
        setBpmData(savedSession?.bpmSnapshot || null);
        setLastSession(savedSession);
        setFavoriteSongs(savedFavorites);
        setHouseholdProfile(persistedState.household || null);
        setActiveHouseholdUser(persistedState.activeUser || null);
        setHouseholdOverview(overview);
        setProgressDashboard(
          dbStatus.ready && persistedState.activeUser?.userId
            ? await loadUserProgressDashboard(persistedState.activeUser.userId, progressDashboardFilters, persistedState.household?.rewardSettings, persistedState.household?.goalSettings)
            : null
        );
        setPersistedMigrationState(persistedState.migrationState || null);
        setHouseholdOnboardingState(persistedState.onboardingState || null);
        setHouseholdOnboardingUiState(persistedState.onboardingUiState || null);
        setHouseholdSetupDraft(
          persistedState.household?.householdId && !persistedState.onboardingState?.completedAt
            ? buildHouseholdSetupDraft({
                household: persistedState.household,
                activeUser: persistedState.activeUser,
                onboardingDraft: persistedState.onboardingDraft,
                userDefaults: mergeStoredDefaults(persistedState.userDefaults, persistedState.preferences),
                migrationState: persistedState.migrationState
              })
            : null
        );
        preferencesHydratedRef.current = true;
        return;
      }

      if (storageConsent === "denied") {
        clearStoredPreferences();
        clearLastSession();
      }

      preferencesHydratedRef.current = false;
      repeatSessionBootstrapRef.current = false;
      restoredSessionRef.current = null;
      setLastSession(null);
      setFavoriteSongs([]);
      setBpmData(null);
      setAutoRestoredBrushView(false);
      setHouseholdProfile(null);
      setActiveHouseholdUser(null);
      setHouseholdOverview(null);
      setProgressDashboard(null);
      setRecentUnlockedAchievements([]);
      setPersistedMigrationState(null);
      setHouseholdOnboardingState(null);
      setHouseholdOnboardingUiState(null);
      setHouseholdSetupDraft(null);
    }

    void hydratePersistedState();
    return () => {
      cancelled = true;
    };
  }, [dbStatus.ready, persistedStateRevision, progressDashboardFilters, storageBannerDismissed, storageConsent]);

  useEffect(() => {
    if (
      storageConsent !== "granted" ||
      !dbStatus.ready ||
      !householdProfile?.householdId ||
      !householdSetupDraft ||
      householdOnboardingState?.completedAt
    ) {
      return;
    }

    void saveHouseholdOnboardingDraft(householdSetupDraft);
  }, [dbStatus.ready, householdOnboardingState?.completedAt, householdProfile?.householdId, householdSetupDraft, storageConsent]);

  useEffect(() => {
    let cancelled = false;

    async function refreshHouseholdOverview() {
      if (storageConsent !== "granted" || !dbStatus.ready || !householdProfile?.householdId) {
        setHouseholdOverview(null);
        return;
      }

      const overview = await loadHouseholdOverview(householdProfile.householdId);
      if (!cancelled) {
        setHouseholdOverview(overview);
      }
    }

    void refreshHouseholdOverview();
    return () => {
      cancelled = true;
    };
  }, [dbStatus.ready, householdProfile?.householdId, persistedStateRevision, storageConsent]);

  useEffect(() => {
    let cancelled = false;

    async function refreshHouseholdManagement() {
      if (storageConsent !== "granted" || !dbStatus.ready || !householdProfile?.householdId) {
        setHouseholdManagement(null);
        return;
      }

      const management = await loadHouseholdManagement(householdProfile.householdId);
      if (!cancelled) {
        setHouseholdManagement(management);
      }
    }

    void refreshHouseholdManagement();
    return () => {
      cancelled = true;
    };
  }, [dbStatus.ready, householdProfile?.householdId, persistedStateRevision, storageConsent]);

  useEffect(() => {
    let cancelled = false;

    async function refreshProgressDashboard() {
      if (storageConsent !== "granted" || !dbStatus.ready || !activeHouseholdUser?.userId || !householdOnboardingState?.completedAt) {
        setProgressDashboard(null);
        return;
      }

      const dashboard = await loadUserProgressDashboard(activeHouseholdUser.userId, progressDashboardFilters, householdProfile?.rewardSettings, householdProfile?.goalSettings);
      if (!cancelled) {
        setProgressDashboard(dashboard);
      }
    }

    void refreshProgressDashboard();
    return () => {
      cancelled = true;
    };
  }, [activeHouseholdUser?.userId, dbStatus.ready, householdOnboardingState?.completedAt, householdProfile?.goalSettings, householdProfile?.rewardSettings, persistedStateRevision, progressDashboardFilters, storageConsent]);

  useEffect(() => {
    if (!activeHouseholdUser?.userId) {
      previousTrackedTeethRef.current = null;
      return;
    }

    previousTrackedTeethRef.current = {
      userId: activeHouseholdUser.userId,
      top: Number(activeHouseholdUser.topTeethCount ?? values.top ?? 0),
      bottom: Number(activeHouseholdUser.bottomTeethCount ?? values.bottom ?? 0),
      stage: activeHouseholdUser.toothStage || toothAgeEstimate?.phase || "unknown"
    };
  }, [activeHouseholdUser?.bottomTeethCount, activeHouseholdUser?.topTeethCount, activeHouseholdUser?.toothStage, activeHouseholdUser?.userId, toothAgeEstimate?.phase, values.bottom, values.top]);

  useEffect(() => {
    const nextSnapshot = {
      userId: activeHouseholdUser?.userId || null,
      top: Number(values.top || 0),
      bottom: Number(values.bottom || 0),
      stage: toothAgeEstimate?.phase || "unknown"
    };

    if (
      storageConsent !== "granted" ||
      !dbStatus.ready ||
      !householdOnboardingState?.completedAt ||
      !activeHouseholdUser?.userId ||
      !preferencesHydratedRef.current
    ) {
      previousTrackedTeethRef.current = nextSnapshot;
      return;
    }

    const previousSnapshot = previousTrackedTeethRef.current;
    if (!previousSnapshot || previousSnapshot.userId !== nextSnapshot.userId) {
      previousTrackedTeethRef.current = nextSnapshot;
      return;
    }

    if (
      previousSnapshot.top === nextSnapshot.top &&
      previousSnapshot.bottom === nextSnapshot.bottom &&
      previousSnapshot.stage === nextSnapshot.stage
    ) {
      return;
    }

    const nextTotal = nextSnapshot.top + nextSnapshot.bottom;
    const previousTotal = previousSnapshot.top + previousSnapshot.bottom;
    const eventType = nextTotal > previousTotal
      ? "tooth-added"
      : nextTotal < previousTotal
        ? "tooth-lost"
        : previousSnapshot.stage !== nextSnapshot.stage
          ? "stage-changed"
          : "manual-adjustment";

    previousTrackedTeethRef.current = nextSnapshot;

    void (async () => {
      const updatedUser = await updateUser(activeHouseholdUser.userId, {
        topTeethCount: nextSnapshot.top,
        bottomTeethCount: nextSnapshot.bottom,
        totalTeethCount: nextTotal,
        toothStage: nextSnapshot.stage
      });
      setActiveHouseholdUser(updatedUser);
      const toothHistoryRecord = await logToothChange({
        userId: activeHouseholdUser.userId,
        householdId: householdProfile?.householdId,
        eventType,
        previousTopTeethCount: previousSnapshot.top,
        previousBottomTeethCount: previousSnapshot.bottom,
        newTopTeethCount: nextSnapshot.top,
        newBottomTeethCount: nextSnapshot.bottom,
        previousToothStage: previousSnapshot.stage,
        newToothStage: nextSnapshot.stage,
        reason: "phase3-progress-tracking"
      });
      const unlockedAchievements = await awardAchievementsForUser(activeHouseholdUser.userId, householdProfile?.householdId, {
        sourceEventType: eventType,
        sourceEventId: toothHistoryRecord.toothHistoryId,
        sourceEventAt: toothHistoryRecord.recordedAt,
        sourceContext: {
          previousStage: previousSnapshot.stage,
          newStage: nextSnapshot.stage
        }
      });
      if (unlockedAchievements.length > 0) {
        setRecentUnlockedAchievements((current) => [...unlockedAchievements, ...current].slice(0, 4));
      }
      setProgressDashboard(await loadUserProgressDashboard(activeHouseholdUser.userId, progressDashboardFilters, householdProfile?.rewardSettings, householdProfile?.goalSettings));
      setPersistedStateRevision((current) => current + 1);
    })().catch((trackingError) => {
      setError(trackingError?.message || t("app.householdSetup.saveFailed"));
    });
  }, [activeHouseholdUser?.userId, toothAgeEstimate?.phase, dbStatus.ready, householdOnboardingState?.completedAt, householdProfile?.goalSettings, householdProfile?.householdId, householdProfile?.rewardSettings, progressDashboardFilters, storageConsent, t, values.bottom, values.top]);

  useEffect(() => {
    if (storageConsent !== "granted" || !preferencesHydratedRef.current) {
      setRotatingStartPersistStatus(storageConsent === "granted" ? "idle" : "storage-off");
      return;
    }

    const rotatingChanged =
      lastRotatingPersistedRef.current.enabled !== rotatingStartEnabled ||
      lastRotatingPersistedRef.current.index !== rotatingStartIndex;

    const saved = saveStoredPreferences({
      values,
      filters: songFilters,
      keyword,
      brushingHand,
      brushType,
      workflowPreferences,
      rotatingStartEnabled,
      rotatingStartIndex,
      extendEnabled,
      extendPreferenceVersion: 2,
      brainChallengeEnabled,
      brainChallengeNextHand,
      overlayTheme: overlayThemeChoice,
      hygienistFocusModes,
      brushDurationSeconds,
      flossSecondsPerEdge,
      flossFocusAdjustmentSeconds,
      userId: activeHouseholdUser?.userId || null,
      savedAt: Date.now()
    });

    if (rotatingChanged) {
      if (saved) {
        lastRotatingPersistedRef.current = { enabled: rotatingStartEnabled, index: rotatingStartIndex };
        setRotatingStartPersistStatus("saved");
      } else {
        setRotatingStartPersistStatus("error");
      }
    }
  }, [workflowPreferences, brainChallengeEnabled, brainChallengeNextHand, brushDurationSeconds, flossSecondsPerEdge, flossFocusAdjustmentSeconds, extendEnabled, brushingHand, brushType, hygienistFocusModes, keyword, overlayThemeChoice, rotatingStartEnabled, rotatingStartIndex, songFilters, storageConsent, values]);

  useEffect(() => {
    if (storageConsent !== "granted" || !dbStatus.ready || !activeHouseholdUser?.userId || !preferencesHydratedRef.current) {
      return;
    }

    void saveUserScopedDefaults(activeHouseholdUser.userId, {
      values,
      filters: songFilters,
      keyword,
      brushingHand,
      brushType,
      workflowPreferences,
      rotatingStartEnabled,
      rotatingStartIndex,
      extendEnabled,
      extendPreferenceVersion: 2,
      brainChallengeEnabled,
      brainChallengeNextHand,
      overlayTheme: overlayThemeChoice,
      hygienistFocusModes,
      brushDurationSeconds,
      flossSecondsPerEdge,
      flossFocusAdjustmentSeconds,
      savedAt: Date.now()
    });
  }, [activeHouseholdUser?.userId, workflowPreferences, brainChallengeEnabled, brainChallengeNextHand, brushDurationSeconds, flossSecondsPerEdge, flossFocusAdjustmentSeconds, extendEnabled, brushingHand, brushType, dbStatus.ready, hygienistFocusModes, keyword, overlayThemeChoice, rotatingStartEnabled, rotatingStartIndex, songFilters, storageConsent, values]);

  useEffect(() => {
    if (storageConsent !== "granted" || !dbStatus.ready || !activeHouseholdUser?.userId || !preferencesHydratedRef.current) {
      return;
    }

    void saveUserScopedFavoriteSongs(activeHouseholdUser.userId, favoriteSongs);
  }, [activeHouseholdUser?.userId, dbStatus.ready, favoriteSongs, storageConsent]);

  useEffect(() => {
    if (storageConsent !== "granted" || !dbStatus.ready || !activeHouseholdUser?.userId || !preferencesHydratedRef.current || !lastSession) {
      return;
    }

    void saveUserScopedLastSession(activeHouseholdUser.userId, lastSession);
  }, [activeHouseholdUser?.userId, dbStatus.ready, lastSession, storageConsent]);

  useEffect(() => {
    if (storageConsent !== "granted" || repeatSessionBootstrapRef.current || !lastSession?.song) {
      return;
    }

    repeatSessionBootstrapRef.current = true;
    // Preferences are already hydrated (from defaults, or the last session
    // when no defaults exist). Resuming music must not replace fresh overlays
    // with stale tooth modes from a previously saved brushing session.
    setWorkflowStep("floss");
    setAutoRestoredBrushView(true);
    setSelectedSong(lastSession.song);
    setError("");
    setBpmData(lastSession.bpmSnapshot || null);

    if (parsePlayerVideoId(lastSession.youtube)) {
      setPlayerData(lastSession.youtube);
      return;
    }

    setWorkflowStep("music");
  }, [lastSession, storageConsent]);

  useEffect(() => {
    if (sessionActivityRef.current === "floss" || brushingPhase !== "complete" || storageConsent !== "granted" || !dbStatus.ready || !activeHouseholdUser?.userId || !householdProfile?.householdId) {
      return;
    }

    const completionKey = `${activeHouseholdUser.userId}:${selectedSong?.title || ""}:${selectedSong?.artist || ""}:${sessionStartedAtRef.current || "none"}`;
    if (loggedCompletedSessionRef.current === completionKey) {
      return;
    }

    loggedCompletedSessionRef.current = completionKey;

    void (async () => {
      const createdSession = await createBrushingSession({
        userId: activeHouseholdUser.userId,
        householdId: householdProfile.householdId,
        sessionType: "brushing",
        startedAt: sessionStartedAtRef.current || new Date(Date.now() - Math.round(brushingMusicElapsedSeconds * 1000)).toISOString(),
        completedAt: new Date().toISOString(),
        durationSeconds: Math.max(0, Math.round(brushingMusicElapsedSeconds)),
        targetDurationSeconds: Math.ceil(sessionTotalSeconds),
        songTitle: selectedSong?.title || null,
        artistName: selectedSong?.artist || null,
        bpmUsed: Number(selectedSong?.bpm || bpmData?.searchBpm || 0),
        topTeethCount: Number(values.top || 0),
        bottomTeethCount: Number(values.bottom || 0),
        totalTeethCount: Number(values.top || 0) + Number(values.bottom || 0),
        performanceRating: "complete",
        completed: true,
        source: "phase3-progress-dashboard"
      });
      const unlockedAchievements = await awardAchievementsForUser(activeHouseholdUser.userId, householdProfile.householdId, {
        relatedSessionId: createdSession.sessionId,
        sourceEventType: "brushing-session-complete",
        sourceEventId: createdSession.sessionId,
        sourceEventAt: createdSession.completedAt,
        sourceContext: {
          sessionType: "brushing",
          brushType,
          toothStage: toothAgeEstimate?.phase || "unknown"
        }
      });
      setRecentUnlockedAchievements(unlockedAchievements);
      setProgressDashboard(await loadUserProgressDashboard(activeHouseholdUser.userId, progressDashboardFilters, householdProfile?.rewardSettings, householdProfile?.goalSettings));
      setPersistedStateRevision((current) => current + 1);
    })().catch((sessionError) => {
      setError(sessionError?.message || t("app.householdSetup.saveFailed"));
    });
  }, [activeHouseholdUser?.userId, bpmData?.searchBpm, bpmData?.totalBrushingSeconds, brushDurationSeconds, brushType, brushingMusicElapsedSeconds, brushingPhase, sessionTotalSeconds, dbStatus.ready, householdProfile?.goalSettings, householdProfile?.householdId, householdProfile?.rewardSettings, progressDashboardFilters, selectedSong?.artist, selectedSong?.bpm, selectedSong?.title, storageConsent, t, toothAgeEstimate?.phase, values.bottom, values.top]);

  async function handleAllowStorage() {
    const nextStatus = setStorageConsent(true);
    if (nextStatus !== "granted" || getStorageConsentStatus() !== "granted") {
      throw new Error("This browser is blocking local storage. Check site storage permissions and try again.");
    }

    setStorageConsentState(nextStatus);
    setStorageBannerDismissed(false);
    setStorageBannerDismissedState(false);

    if (!dbStatus.ready) {
      return "fallback";
    }

    try {
      const migrationStatus = await initializePhase2Migration();
      if (typeof window !== "undefined") {
        window.__brushbeatsMigrationStatus = migrationStatus;
        window.dispatchEvent(new CustomEvent("brushbeats:migration-status", { detail: migrationStatus }));
      }
      if (migrationStatus?.kind === "migration-failed") {
        setError(migrationStatus.error || t("app.migration.failedLegacyStorage"));
        return "fallback";
      }
      setPersistedStateRevision((current) => current + 1);
      setError("");
      return "database";
    } catch (setupError) {
      setError(setupError?.message || t("app.migration.failedLegacyStorage"));
      return "fallback";
    }
  }

  async function handleDeclineStorage() {
    if (window.location.hostname === "dev.brushbeats.ca") {
      try { await calendarConnectionRequest("forget-device", reminderProfileKey); } catch { /* unavailable; Google account can revoke access */ }
    }
    const nextStatus = setStorageConsent(false);
    setStorageConsentState(nextStatus);
    setRoutineReminders({});
    setReminderMorningStarts({});
    setReminderEveningStarts({});
    setReminderSpeechPreferences({});
    setCalendarPreferences({});
    setCalendarSpeechSaved({});
    setCalendarSpeechChanges({});
    setCalendarAccess({});
    setCompletedReminder(null);
    try {
      window.localStorage.removeItem(reminderStorageKey);
      window.localStorage.removeItem(reminderMorningStorageKey);
      window.localStorage.removeItem(reminderEveningStorageKey);
      window.localStorage.removeItem(reminderSpeechStorageKey);
      window.localStorage.removeItem(calendarPreferencesKey);
    } catch {
      // Browser storage may be unavailable.
    }
    try {
      window.localStorage.removeItem("brushbeats_floss_brushing_template_focus_v2");
      window.localStorage.removeItem("brushbeats_floss_focus_v1");
    } catch {
      // Browser storage may be unavailable.
    }
    clearStoredPreferences();
    clearLastSession();
    clearFavoriteSongs();
    setLastSession(null);
    setFavoriteSongs([]);
    setHouseholdManagement(null);
    setHouseholdOverview(null);
    setProgressDashboard(null);
    setRecentUnlockedAchievements([]);

    if (!dbStatus.ready) {
      return;
    }

    try {
      await clearPersistedPhase2Data();
      setPersistedStateRevision((current) => current + 1);
      setMigrationNotice(null);
      setError("");
    } catch (clearError) {
      setError(clearError?.message || t("app.householdSetup.saveFailed"));
    }
  }

  function handleDismissStorageBanner() {
    setStorageBannerDismissed(true);
    setStorageBannerDismissedState(true);
  }

  async function handleConfirmStorageToggle() {
    try {
      if (storageToggleRequest === "enable") {
        const storageMode = await handleAllowStorage();
        setStorageToggleNotice(storageMode === "database"
          ? "Device storage enabled. Your preferences and brushing sessions can now be saved locally."
          : "Storage permission enabled, but the household database is unavailable. Brushing history may not be saved.");
      } else if (storageToggleRequest === "disable") {
        await handleDeclineStorage();
        setStorageToggleNotice("Session storage disabled: saved preferences, last session, and favorites were cleared on this device.");
      }
    } catch (toggleError) {
      setStorageToggleNotice(toggleError?.message || "Device storage could not be enabled.");
      setError(toggleError?.message || "Device storage could not be enabled.");
    } finally {
      setStorageToggleRequest(null);
    }
  }

  async function handleRetryLocalDatabase() {
    const retry = typeof window !== "undefined" ? window.__brushbeatsRetryLocalDatabase : null;
    if (typeof retry !== "function") {
      setError("The database retry is unavailable in this version. Reload Brush Beats Dev.");
      return;
    }

    setDbRetrying(true);
    try {
      await retry();
    } catch (retryError) {
      setError(retryError?.message || "The household database could not be reopened.");
    } finally {
      setDbRetrying(false);
    }
  }

  function handleCancelStorageToggle() {
    setStorageToggleRequest(null);
  }

  function handleHouseholdSetupDraftChange(field, value) {
    setHouseholdSetupDraft((current) => {
      if (!current) {
        return current;
      }

      if (field === "topTeethCount" || field === "bottomTeethCount") {
        return {
          ...current,
          [field]: normalizeTeethDraftValue(value, current[field])
        };
      }

      return {
        ...current,
        [field]: value
      };
    });
  }

  function handleAddHouseholdMember() {
    setHouseholdSetupDraft((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        additionalMembers: [
          ...(current.additionalMembers || []),
          {
            clientId: `member-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
            memberName: "",
            topTeethCount: 16,
            bottomTeethCount: 16
          }
        ].slice(0, 4)
      };
    });
  }

  function handleRemoveHouseholdMember(clientId) {
    setHouseholdSetupDraft((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        additionalMembers: (current.additionalMembers || []).filter((member) => member.clientId !== clientId)
      };
    });
  }

  function handleAdditionalMemberChange(clientId, field, value) {
    setHouseholdSetupDraft((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        additionalMembers: (current.additionalMembers || []).map((member) => {
          if (member.clientId !== clientId) {
            return member;
          }

          if (field === "topTeethCount" || field === "bottomTeethCount") {
            return {
              ...member,
              [field]: normalizeTeethDraftValue(value, member[field])
            };
          }

          return {
            ...member,
            [field]: value
          };
        })
      };
    });
  }

  async function handleDismissHouseholdSetup() {
    setHouseholdOnboardingUiState({ dismissedAt: new Date().toISOString() });
    await setHouseholdOnboardingUiDismissed(true);
  }

  async function handleReopenHouseholdSetup() {
    if (!householdSetupDraft && householdProfile?.householdId) {
      setHouseholdSetupDraft(
        buildHouseholdSetupDraft({
          household: householdProfile,
          activeUser: activeHouseholdUser,
          onboardingDraft: null,
          userDefaults: {
            values,
            filters: songFilters,
            keyword,
            brushingHand,
            brushType,
            workflowPreferences,
            rotatingStartEnabled,
            rotatingStartIndex,
            hygienistFocusModes,
            brushDurationSeconds
          },
          migrationState: persistedMigrationState
        })
      );
    }

    setHouseholdOnboardingUiState({ dismissedAt: null });
    await setHouseholdOnboardingUiDismissed(false);
    setWorkflowStep("teeth");
  }

  async function handleCompleteHouseholdSetup(event) {
    event.preventDefault();

    if (!householdProfile?.householdId || !householdSetupDraft) {
      return;
    }

    setHouseholdSetupSaving(true);

    try {
      const result = await completeHouseholdOnboarding({
        household: householdProfile,
        activeUser: activeHouseholdUser,
        draft: householdSetupDraft,
        migrationState: persistedMigrationState
      });

      setHouseholdProfile(result.household);
      setActiveHouseholdUser(result.user);
      setHouseholdManagement(await loadHouseholdManagement(result.household.householdId));
      setHouseholdOverview(await loadHouseholdOverview(result.household.householdId));
      setProgressDashboard(await loadUserProgressDashboard(result.user.userId, progressDashboardFilters, result.household.rewardSettings, result.household.goalSettings));
      setHouseholdOnboardingState({
        completedAt: new Date().toISOString(),
        householdId: result.household.householdId,
        userId: result.user.userId,
        reviewSource: householdSetupDraft.reviewSource
      });
      setHouseholdOnboardingUiState({ dismissedAt: null });
      setHouseholdSetupDraft(null);
      applySavedSession(result.defaults);
      saveStoredPreferences(result.defaults);
      trackEvent("phase2_household_setup_completed", {
        review_source: householdSetupDraft.reviewSource,
        migration_review: householdSetupDraft.reviewSource === "migration-review"
      });
    } catch (setupError) {
      setError(setupError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdSetupSaving(false);
    }
  }

  async function handlePreferredLanguageChange(nextLanguage) {
    const nextFallbackInfo = await setPreferredSupportedLanguage(nextLanguage);
    setLanguageFallbackState(nextFallbackInfo);
  }

  async function handleSaveHouseholdSettings(nextSettings) {
    if (!householdProfile?.householdId) {
      return;
    }

    setHouseholdManagementSaving(true);
    setHouseholdManagementNotice("");
    try {
      const updatedHousehold = await saveHouseholdSettings(householdProfile.householdId, {
        householdName: nextSettings?.householdName?.trim() || "BrushBeats Household",
        rewardSettings: nextSettings?.rewardSettings || householdProfile.rewardSettings || {},
        goalSettings: nextSettings?.goalSettings || householdProfile.goalSettings || {}
      });
      setHouseholdProfile(updatedHousehold);
      setHouseholdManagement(await loadHouseholdManagement(updatedHousehold.householdId));
      setHouseholdOverview(await loadHouseholdOverview(updatedHousehold.householdId));
      if (activeHouseholdUser?.userId) {
        setProgressDashboard(await loadUserProgressDashboard(activeHouseholdUser.userId, progressDashboardFilters, updatedHousehold.rewardSettings, updatedHousehold.goalSettings));
      }
      setError("");
      setHouseholdManagementNotice(t("app.householdManagement.saved"));
    } catch (householdError) {
      setError(householdError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdManagementSaving(false);
    }
  }

  async function handleSaveHouseholdMember(userId, draft) {
    if (!householdProfile?.householdId) {
      return;
    }

    setHouseholdManagementSaving(true);
    setHouseholdManagementNotice("");
    try {
      const member = await saveHouseholdMember(householdProfile.householdId, {
        userId,
        ...draft
      });
      const [management, overview] = await Promise.all([
        loadHouseholdManagement(householdProfile.householdId),
        loadHouseholdOverview(householdProfile.householdId)
      ]);

      setHouseholdManagement(management);
      setHouseholdOverview(overview);

      if (member.userId === activeHouseholdUser?.userId) {
        setActiveHouseholdUser(member);
        applySavedSession(member);
      }

      setPersistedStateRevision((current) => current + 1);
      setError("");
      setHouseholdManagementNotice(t("app.householdManagement.saved"));
    } catch (memberError) {
      setError(memberError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdManagementSaving(false);
    }
  }

  async function handleArchiveHouseholdMember(userId) {
    if (!householdProfile?.householdId) {
      return;
    }

    setHouseholdManagementSaving(true);
    try {
      const management = await archiveHouseholdMember(householdProfile.householdId, userId);
      const [overview, scopedState] = await Promise.all([
        loadHouseholdOverview(householdProfile.householdId),
        management.household.activeUserId
          ? getUserScopedState(management.household.activeUserId, {
              defaults: { values, filters: songFilters, keyword, brushingHand, brushType, workflowPreferences: management.household.activeUserId === activeHouseholdUser?.userId ? workflowPreferences : normalizeWorkflowPreferences(), rotatingStartEnabled, rotatingStartIndex, overlayTheme: overlayThemeChoice, hygienistFocusModes, brushDurationSeconds },
              lastSession,
              favoriteSongs
            })
          : Promise.resolve(null)
      ]);

      const nextActiveUser = management.members.find((member) => member.userId === management.household.activeUserId) || null;

      setHouseholdManagement(management);
      setHouseholdOverview(overview);
      setActiveHouseholdUser(nextActiveUser);
      setHouseholdProfile(management.household);

      if (nextActiveUser && scopedState) {
        if (scopedState.defaults) {
          applySavedSession(scopedState.defaults);
        }
        setLastSession(scopedState.lastSession || null);
        setFavoriteSongs(scopedState.favoriteSongs || []);
        setProgressDashboard(await loadUserProgressDashboard(nextActiveUser.userId, progressDashboardFilters, management.household.rewardSettings, management.household.goalSettings));
      }

      setPersistedStateRevision((current) => current + 1);
      setError("");
    } catch (archiveError) {
      setError(archiveError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdManagementSaving(false);
    }
  }

  async function handleRestoreHouseholdMember(userId) {
    if (!householdProfile?.householdId) {
      return;
    }

    setHouseholdManagementSaving(true);
    try {
      setHouseholdManagement(await restoreHouseholdMember(householdProfile.householdId, userId));
      setHouseholdOverview(await loadHouseholdOverview(householdProfile.householdId));
      setPersistedStateRevision((current) => current + 1);
      setError("");
    } catch (restoreError) {
      setError(restoreError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdManagementSaving(false);
    }
  }

  async function handleDeleteHouseholdMember(userId) {
    if (!householdProfile?.householdId) {
      return;
    }

    setHouseholdManagementSaving(true);
    try {
      const management = await removeHouseholdMember(householdProfile.householdId, userId);
      const [overview, scopedState] = await Promise.all([
        loadHouseholdOverview(householdProfile.householdId),
        management?.household?.activeUserId
          ? getUserScopedState(management.household.activeUserId, {
              defaults: { values, filters: songFilters, keyword, brushingHand, brushType, workflowPreferences: management?.household?.activeUserId === activeHouseholdUser?.userId ? workflowPreferences : normalizeWorkflowPreferences(), rotatingStartEnabled, rotatingStartIndex, overlayTheme: overlayThemeChoice, hygienistFocusModes, brushDurationSeconds },
              lastSession,
              favoriteSongs
            })
          : Promise.resolve(null)
      ]);

      const nextActiveUser = management?.members?.find((member) => member.userId === management.household.activeUserId) || null;
      setHouseholdManagement(management);
      setHouseholdOverview(overview);
      setActiveHouseholdUser(nextActiveUser);
      setHouseholdProfile(management?.household || householdProfile);

      if (nextActiveUser && scopedState) {
        if (scopedState.defaults) {
          applySavedSession(scopedState.defaults);
        }
        setLastSession(scopedState.lastSession || null);
        setFavoriteSongs(scopedState.favoriteSongs || []);
        setProgressDashboard(await loadUserProgressDashboard(nextActiveUser.userId, progressDashboardFilters, management.household.rewardSettings, management.household.goalSettings));
      }

      setPersistedStateRevision((current) => current + 1);
      setError("");
    } catch (removeError) {
      setError(removeError?.message || t("app.householdSetup.saveFailed"));
    } finally {
      setHouseholdManagementSaving(false);
    }
  }

  async function handleSwitchHouseholdUser(userId) {
    if (!dbStatus.ready || !householdProfile?.householdId || !userId || userId === activeHouseholdUser?.userId) {
      return;
    }

    try {
      const [overview, scopedState] = await Promise.all([
        switchActiveHouseholdUser(householdProfile.householdId, userId),
        getUserScopedState(userId, {
          defaults: {
            values,
            filters: songFilters,
            keyword,
            brushingHand,
            brushType,
            workflowPreferences: normalizeWorkflowPreferences(),
            rotatingStartEnabled,
            rotatingStartIndex,
            hygienistFocusModes,
            brushDurationSeconds
          },
          lastSession,
          favoriteSongs
        })
      ]);

      const nextActiveUser = overview?.members?.find((member) => member.userId === userId) || null;
      const nextDefaults = scopedState.defaults;

      if (nextDefaults) {
        applySavedSession(nextDefaults);
      } else {
        setWorkflowPreferences(normalizeWorkflowPreferences());
      }

      setHouseholdOverview(overview);
  setHouseholdManagement(nextManagement);
      setActiveHouseholdUser(nextActiveUser);
  setProgressDashboard(await loadUserProgressDashboard(userId, progressDashboardFilters, householdProfile?.rewardSettings, householdProfile?.goalSettings));
      setRecentUnlockedAchievements([]);
      setLastSession(scopedState.lastSession || null);
      setFavoriteSongs(scopedState.favoriteSongs || []);
      setBpmData(scopedState.lastSession?.bpmSnapshot || null);
      setAutoRestoredBrushView(false);
      setSelectedSong(null);
      setPlayerData(null);
      setQueuedStoredSongKey("");
  loggedCompletedSessionRef.current = null;
      setWorkflowStep("teeth");
      trackEvent("phase3_active_user_switched");
    } catch (switchError) {
      setError(switchError?.message || t("app.householdSetup.saveFailed"));
    }
  }

  function handleQueueStoredSong(song, source = "favorites") {
    if (!song?.title || !song?.artist) return;

    const storedVideoId = normalizeYoutubeVideoId(song.youtubeVideoId);
    if (storedVideoId) {
      handleQueueVideo(song, source, { videoId: storedVideoId });
    } else {
      setVideoPicker({ song, source });
    }
  }

  function handleToggleFavoriteSong(song) {
    if (storageConsent !== "granted") {
      return;
    }

    const key = `${(song?.title || "").trim().toLowerCase()}::${(song?.artist || "").trim().toLowerCase()}`;
    const exists = favoriteSongs.some((item) => `${(item?.title || "").trim().toLowerCase()}::${(item?.artist || "").trim().toLowerCase()}` === key);

    if (exists) {
      removeFavoriteSong(song);
      setFavoriteSongs((current) => current.filter((item) => `${(item?.title || "").trim().toLowerCase()}::${(item?.artist || "").trim().toLowerCase()}` !== key));
      return;
    }

    addFavoriteSong(song);
    setFavoriteSongs((current) => [{ ...song, savedAt: Date.now() }, ...current.filter((item) => `${(item?.title || "").trim().toLowerCase()}::${(item?.artist || "").trim().toLowerCase()}` !== key)].slice(0, 25));
  }

  function openPrivacyModal() {
    setActiveModal("privacy");
  }

  function openStorageInfoModal() {
    setActiveModal("storage");
  }

  function closePrivacyModal() {
    setActiveModal(null);
  }

  function prepareNextSessionStartSegment() {
    if (rotatingStartEnabled) {
      const { segmentKey, nextIndex } = nextRotatingStart(rotatingStartIndex, isFlossing);
      setSessionStartSegmentKey(segmentKey);
      setRotatingStartIndex(nextIndex);
      return;
    }

    setSessionStartSegmentKey(null);
  }

  function beginBrushingCountdown() {
    const totalSeconds = sessionTotalSeconds;
    const startDelayMs = (isFlossing ? FLOSS_START_DELAY_SECONDS : sessionStartSegmentKey ? ROTATING_START_DELAY_SECONDS : START_DELAY_SECONDS) * 1000;
    countdownDeadlineRef.current = Date.now() + startDelayMs;
    setCountdownRemainingMs(startDelayMs);
    setTimer({ running: false, remaining: totalSeconds });
    setBrushingPhase("countdown");
  }

  function toSongKey(song) {
    return `${(song?.title || "").trim().toLowerCase()}::${(song?.artist || "").trim().toLowerCase()}`;
  }

  function markSongAsPlayed(song) {
    const songKey = toSongKey(song);
    if (!songKey || songKey === "::") {
      return;
    }

    playedSongsRef.current.add(songKey);
  }

  function pickRandomQueuedSong(currentSong, songPool = songs) {
    const currentSongKey = toSongKey(currentSong);
    const unplayedCandidates = songPool.filter((song) => {
      const songKey = toSongKey(song);
      return songKey !== currentSongKey && !playedSongsRef.current.has(songKey);
    });

    const fallbackCandidates = songPool.filter((song) => toSongKey(song) !== currentSongKey);
    const candidates = unplayedCandidates.length > 0 ? unplayedCandidates : fallbackCandidates;

    if (!candidates.length) {
      return null;
    }

    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  function queueNextGeneratedSong(currentSong, songPool = songs) {
    const nextSong = pickRandomQueuedSong(currentSong, songPool);
    queuedSongRef.current = nextSong;
    setQueuedSongPreview(nextSong);
    return nextSong;
  }

  useEffect(() => {
    playedSongsRef.current = new Set();
    queuedSongRef.current = null;
    setQueuedSongPreview(null);
  }, [bpmData?.searchBpm, keyword, songFilters.acousticness, songFilters.danceability, songFilters.tolerance, songRefreshSeed, totalTeeth]);

  useEffect(() => {
    if (!loading.bpm && !loading.songs) {
      setBackendStatus("");
      return;
    }

    const infoTimer = window.setTimeout(() => {
      setBackendStatus(t("app.backendStatus.waking"));
    }, 1800);

    const detailTimer = window.setTimeout(() => {
      setBackendStatus(t("app.backendStatus.connecting"));
    }, 7000);

    return () => {
      window.clearTimeout(infoTimer);
      window.clearTimeout(detailTimer);
    };
  }, [loading.bpm, loading.songs, t]);

  useEffect(() => {
    let cancelled = false;

    const restoredSession = restoredSessionRef.current;
    if (restoredSession) {
      const restoredMatches =
        restoredSession.values?.top === values.top &&
        restoredSession.values?.bottom === values.bottom &&
        restoredSession.brushDurationSeconds === brushDurationSeconds;

      if (!restoredMatches) {
        restoredSessionRef.current = null;
      } else if (restoredSession.bpmSnapshot) {
        setBpmData(restoredSession.bpmSnapshot);
        restoredSessionRef.current = null;
        return () => {
          cancelled = true;
        };
      }

      restoredSessionRef.current = null;
    }

    if (autoRestoredBrushView && workflowStep === "brush") {
      return () => {
        cancelled = true;
      };
    }

    function loadBpm() {
      try {
        setLoading((prev) => ({ ...prev, bpm: true }));
        const data = calculateBpm({ ...values, totalBrushingSeconds: brushDurationSeconds });

        if (!cancelled) {
          setBpmData(data);
          trackEvent("bpm_calculated");
          setError("");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
        }
      } finally {
        if (!cancelled) {
          setLoading((prev) => ({ ...prev, bpm: false }));
        }
      }
    }

    loadBpm();
    return () => {
      cancelled = true;
    };
  }, [autoRestoredBrushView, brushDurationSeconds, values, workflowStep]);

  useEffect(() => {
    if (timer.running || brushingPhase === "paused" || brushingPhase === "complete") {
      return;
    }

    const nextSeconds = Math.ceil(sessionTotalSeconds);
    setTimer((prev) => {
      if (prev.remaining === nextSeconds && prev.running === false) {
        return prev;
      }

      return { running: false, remaining: nextSeconds };
    });
  }, [brushingPhase, sessionTotalSeconds, timer.running]);

  useEffect(() => {
    if (brushingPhase !== "countdown" || metronomeReason) {
      return;
    }

    if (countdownRemainingMs <= 0) {
      const totalSeconds = sessionTotalSeconds;
      countdownDeadlineRef.current = null;
      setCountdownRemainingMs(0);
      setTimer({ running: true, remaining: totalSeconds });
      setBrushingPhase("running");
      lastPlaybackTickRef.current = playbackSecondsRef.current;
      return;
    }

    const intervalId = window.setInterval(() => {
      const remaining = Math.max(0, (countdownDeadlineRef.current || 0) - Date.now());
      setCountdownRemainingMs((previous) => (remaining > 0 && Math.abs(previous - remaining) < 20 ? previous : remaining));
    }, 100);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [brushingPhase, countdownRemainingMs, sessionTotalSeconds, metronomeReason]);

  useEffect(() => {
    if (networkOffline || metronomeReason || !bpmData?.searchBpm || (workflowStep !== "music" && brushingPhase !== "running")) {
      if (networkOffline || metronomeReason) setLoading((previous) => previous.songs ? { ...previous, songs: false } : previous);
      return;
    }

    let cancelled = false;

    async function loadSongs() {
      try {
        setLoading((prev) => ({ ...prev, songs: true }));
        const userMusicContext = buildUserMusicContext({
          targetBpm: Number(bpmData.searchBpm || 120),
          toothCount: totalTeeth,
          genreHint: keyword,
          ageBucket: inferMusicAgeBucket(effectiveAgeEstimate)
        });
        // The songs endpoint resolves the listener country when none is provided.
        const result = await getSongs({
          bpm: bpmData.searchBpm,
          tolerance: songFilters.tolerance,
          danceability: songFilters.danceability,
          acousticness: songFilters.acousticness,
          totalTeeth,
          keyword,
          seed: songRefreshSeed,
          browserLanguage: userMusicContext.browserLanguage,
          countryCode: userMusicContext.countryCode,
          genreHint: userMusicContext.genreHint,
          ageBucket: userMusicContext.ageBucket
        });
        if (cancelled) return;
        const queryKey = `${totalTeeth}:${Math.round(bpmData.searchBpm)}:${songFilters.tolerance}:${songFilters.danceability}:${songFilters.acousticness}:${keyword.trim().toLowerCase()}`;
        const seenForQuery = seenSongsByQueryRef.current.get(queryKey) || new Set();
        const fetchedSongs = result.songs || [];
        const unseenSongs = fetchedSongs.filter((song) => !seenForQuery.has(toSongKey(song)));

        for (const song of unseenSongs) {
          seenForQuery.add(toSongKey(song));
        }

        seenSongsByQueryRef.current.set(queryKey, seenForQuery);

        setSongs(unseenSongs);
        setSongsDebugInfo((previous) => ({
          ...(previous || {}),
          source: result.source,
          queryUsed: result.queryUsed,
          contextUsed: result.contextUsed,
          geoSource: result.geoSource,
          fetchedCount: fetchedSongs.length,
          shownCount: unseenSongs.length
        }));
        setIsSongPoolExhausted(fetchedSongs.length > 0 && unseenSongs.length === 0);
        setError("");
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
          setSongs([]);
          setSongsDebugInfo(null);
          setIsSongPoolExhausted(false);
        }
      } finally {
        if (!cancelled) {
          setLoading((prev) => ({ ...prev, songs: false }));
        }
      }
    }

    const timeout = window.setTimeout(loadSongs, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [bpmData?.searchBpm, brushingPhase, effectiveAgeEstimate, keyword, songFilters, songRefreshSeed, totalTeeth, workflowStep, networkOffline, metronomeReason]);

  function updateDraftSongFilter(key, value) {
    setDraftSongFilters((prev) => ({ ...prev, [key]: value }));
  }

  function commitSongFilter(key, value) {
    const nextFilters = { ...draftSongFilters, [key]: value };
    setDraftSongFilters(nextFilters);
    setSongFilters((prev) => {
      if (
        prev.tolerance === nextFilters.tolerance &&
        prev.danceability === nextFilters.danceability &&
        prev.acousticness === nextFilters.acousticness
      ) {
        return prev;
      }

      return nextFilters;
    });
  }

  function launchAfterBrushingRoutine(activity = "brush", preview = false) {
    const completedAt = new Date();
    const reminderEntries = getRoutineReminderEntries(routineReminder, activity, completedAt, reminderEveningStart, reminderMorningStart);
    const agendaWindows = calendarEnabled && CALENDAR_CLIENT_ID && activity === "brush"
      ? getAgendaWindows(calendarPreferences[reminderProfileKey], completedAt, reminderEveningStart, reminderMorningStart) : [];
    setCalendarDismissed(false);
    if (!preview && reminderEntries.length) {
      trackEvent("routine_reminders_shown", { shown_count: reminderEntries.length });
    }
    setReminderDismissed(false);
    setReminderIndex(0);
    setCompletedReminderIndices(new Set());
    setReminderReady(false);
    setCompletedReminder({
      profileKey: reminderProfileKey,
      entries: reminderEntries,
      agendaWindows,
      preview
    });
    if (preview) setReminderSettingsOpen(false);
    if (preview && !reminderEntries.length && !agendaWindows.length) {
      setCompletedReminder(null);
      window.alert("No reminders or calendar agenda are configured for this time.");
    }
  }

  const advanceAfterGuideCompletion = useEffectEvent((activity) => {
    const nextStep = getNextGuideStepAfterCompletion(activity, workflowStep);
    if (!nextStep) return false;
    navigateWorkflowStep(nextStep);
    setShowFlossingHandoff(true);
    return true;
  });

  useEffect(() => {
    if (!timer.running || brushingPhase !== "running") {
      return;
    }

    const totalSeconds = sessionTotalSeconds;
    const completed = brushingMusicElapsedSeconds >= totalSeconds - 0.000001;
    const remaining = completed ? 0 : Math.max(1, Math.ceil(totalSeconds - brushingMusicElapsedSeconds));

    setTimer((prev) => {
      const nextRunning = !completed;
      if (prev.remaining === remaining && prev.running === nextRunning) {
        return prev;
      }

      return { running: nextRunning, remaining };
    });

    if (remaining <= 0) {
      const activity = sessionActivityRef.current;
      trackEvent(activity === "floss" ? "flossing_completed" : "brushing_completed");
      if (advanceAfterGuideCompletion(activity)) return;
      launchAfterBrushingRoutine(activity);
      setBrushingPhase("complete");
    }
  }, [timer.running, brushingPhase, brushingMusicElapsedSeconds, sessionTotalSeconds, reminderProfileKey, routineReminder, calendarEnabled, calendarPreferences, reminderEveningStart, reminderMorningStart]);

  function selectMetronome(reason) {
    metronomeReasonRef.current = reason;
    setMetronomeReason(reason);
    setMetronomeNoticeOpen(Boolean(reason && reason !== "manual"));
  }

  const offlineModeChecked = offlineModeEnabled || Boolean(metronomeReason);
  const offlineModeLocked = false;

  function handleMetronomeSoundChange(checked) {
    setMetronomeSoundEnabled(checked);
    const metronome = localMetronomeRef.current;
    if (checked) metronome?.unlock();
    metronome?.setSoundEnabled(checked);
  }

  function handleOfflineModeChange(checked) {
    setOfflineModeEnabled(checked);
    const active = shouldWatchPlayback(brushingPhase);
    const inRoutine = active || brushingPhase === "paused";
    if (checked) {
      if (inRoutine) {
        localMetronomeRef.current ||= createLocalMetronome();
        localMetronomeRef.current.setSoundEnabled(metronomeSoundEnabled);
        if (metronomeSoundEnabled) localMetronomeRef.current.unlock();
        selectMetronome("manual");
      }
      issuePlayerCommand("pause");
      return;
    }

    // Returning to video must not count the previous player's position as
    // elapsed routine time. Keep the automatic fallback if video is unavailable.
    const fallback = inRoutine ? chooseMetronomeReason({
      online: navigator.onLine,
      hasVideo: Boolean(parsePlayerVideoId(playerData))
    }) : null;
    if (fallback) {
      selectMetronome(fallback);
      issuePlayerCommand("pause");
      return;
    }
    if (metronomeReasonRef.current && brushingPhase === "running") {
      const gridSeconds = localMetronomeRef.current?.getElapsedSeconds();
      if (gridSeconds !== null && gridSeconds !== undefined) {
        setBrushingMusicElapsedSeconds(Math.min(sessionTotalSeconds, beatGridToNominal(offlineBeatGrid, Math.max(0, gridSeconds - localRoutineOriginRef.current))));
      }
    }
    if (metronomeReasonRef.current && brushingPhase === "countdown") {
      const gridSeconds = localMetronomeRef.current?.getElapsedSeconds();
      if (gridSeconds !== null && gridSeconds !== undefined) {
        const remaining = Math.max(0, (localRoutineOriginRef.current - gridSeconds) * 1000);
        countdownDeadlineRef.current = Date.now() + remaining;
        setCountdownRemainingMs(remaining);
      }
    }
    lastPlaybackTickRef.current = null;
    setPlaybackSeconds(0);
    lastVideoAdvanceRef.current = performance.now();
    selectMetronome(null);
    issuePlayerCommand(active ? "play" : "pause");
  }

  function handlePlaybackUnavailable() {
    if (metronomeReasonRef.current || !shouldWatchPlayback(brushingPhase)) return;
    selectMetronome(chooseMetronomeReason({ online: navigator.onLine, hasVideo: Boolean(parsePlayerVideoId(playerData)), videoFailed: true }));
    issuePlayerCommand("pause");
    setError("");
  }

  const fallbackFromWatchdog = useEffectEvent(handlePlaybackUnavailable);
  const beginLocalCountdown = useEffectEvent(beginBrushingCountdown);

  useEffect(() => {
    const update = () => setNetworkOffline(navigator.onLine === false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (appView !== "brush" || !isGuideStep || metronomeReason || !shouldWatchPlayback(brushingPhase)) return;
    const check = () => {
      if (navigator.onLine === false || performance.now() - lastVideoAdvanceRef.current >= PLAYBACK_STALL_MS) fallbackFromWatchdog();
    };
    check();
    const interval = window.setInterval(check, 500);
    return () => window.clearInterval(interval);
  }, [appView, isGuideStep, metronomeReason, brushingPhase, networkOffline]);

  useEffect(() => {
    if (isGuideStep && appView === "brush" && metronomeReason && brushingPhase === "awaitingPlayback") beginLocalCountdown();
  }, [isGuideStep, appView, metronomeReason, brushingPhase]);

  const readMetronomeBeatState = useCallback(() => localMetronomeRef.current?.getBeatState() ?? null, []);
  const localBeatPlaying = Boolean(metronomeReason && isGuideStep && appView === "brush" && ["countdown", "running"].includes(brushingPhase));
  const readLocalProgress = useEffectEvent(() => ({
    elapsed: brushingMusicElapsedSeconds,
    countingDown: brushingPhase === "countdown",
    remainingMs: countdownDeadlineRef.current === null ? countdownRemainingMs : Math.max(0, countdownDeadlineRef.current - Date.now())
  }));
  useEffect(() => {
    if (!localBeatPlaying) return;
    const metronome = localMetronomeRef.current;
    if (!metronome) return;
    const progress = readLocalProgress();
    const anchor = progress.countingDown ? getCountdownBeatAnchor(progress.remainingMs / 1000, offlineBpm) : { routineOrigin: 0, offset: nominalToBeatGrid(offlineBeatGrid, progress.elapsed) };
    localRoutineOriginRef.current = anchor.routineOrigin;
    // The countdown ends on an accented beat, without restarting the clock.
    // A mid-routine fallback or resume starts at the same fractional beat.
    metronome.start(offlineBpm, anchor.offset);
    let countingDown = progress.countingDown;
    let frame;
    function tick() {
      const gridSeconds = metronome.getElapsedSeconds();
      if (gridSeconds !== null) {
        const routineSeconds = gridSeconds - anchor.routineOrigin;
        if (countingDown && routineSeconds < 0) {
          setCountdownRemainingMs(-routineSeconds * 1000);
        } else {
          if (countingDown) {
            countingDown = false;
            countdownDeadlineRef.current = null;
            setCountdownRemainingMs(0);
            setTimer({ running: true, remaining: sessionTotalSeconds });
            setBrushingPhase("running");
            lastPlaybackTickRef.current = playbackSecondsRef.current;
          }
          const nominal = beatGridToNominal(offlineBeatGrid, Math.max(0, routineSeconds));
          setBrushingMusicElapsedSeconds(Math.min(sessionTotalSeconds, nominal));
        }
      }
      frame = window.requestAnimationFrame(tick);
    }
    frame = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frame);
      metronome.stop();
    };
  }, [localBeatPlaying, offlineBpm, offlineBeatGrid, sessionTotalSeconds]);

  useEffect(() => () => localMetronomeRef.current?.close(), []);

  function issuePlayerCommand(type) {
    setPlayerCommand((previous) => ({ type, nonce: previous.nonce + 1 }));
  }

  function handlePlaybackTick(seconds) {
    if (metronomeReasonRef.current) return;
    if (Number.isFinite(seconds) && seconds > (lastPlaybackTickRef.current ?? 0)) lastVideoAdvanceRef.current = performance.now();
    setPlaybackSeconds(seconds);

    if (brushingPhase === "awaitingPlayback" && seconds > 0) {
      beginBrushingCountdown();
      lastPlaybackTickRef.current = seconds;
      return;
    }

    if (brushingPhase !== "running") {
      lastPlaybackTickRef.current = seconds;
      return;
    }

    const previousTick = lastPlaybackTickRef.current;
    lastPlaybackTickRef.current = seconds;

    if (typeof previousTick !== "number") {
      return;
    }

    const delta = seconds - previousTick;

    // New song starts near 0s; ignore negative jump and continue accumulating from subsequent ticks.
    if (delta <= 0 || delta > 5) {
      return;
    }

    setBrushingMusicElapsedSeconds((prev) => prev + delta);
  }

  function handlePlaybackDurationChange(duration) {
    setSongDurationSeconds(Number(duration) || 0);
  }

  function handleQueueVideo(song, source, video) {
    const videoId = normalizeYoutubeVideoId(video?.videoId);
    if (!videoId) return;

    const queuedSong = { ...song, youtubeVideoId: videoId };
    setVideoPicker(null);
    setSelectedSong(queuedSong);
    setPlayerData({ ...video, videoId, embedUrl: buildYoutubeEmbedUrl(videoId) });
    setSongDurationSeconds(0);
    setError("");
    if (source === "favorites" || source === "lastSession") {
      trackEvent("stored_song_queued", { source });
    }
    trackEvent("song_selected", { source });
    setAutoRestoredBrushView(false);
    setQueuedStoredSongKey(source === "favorites" || source === "lastSession" ? toSongKey(song) : "");
    setSongsDebugInfo((previous) => ({
      ...(previous || {}),
      selectionSource: source,
      selectedTitle: song.title,
      selectedArtist: song.artist,
      youtubeMatchedTitle: video?.title || null,
      youtubeMatchedChannel: video?.channelTitle || null,
      youtubeQueryMode: "user-selected-video"
    }));
    queuedSongRef.current = null;
    setQueuedSongPreview(null);
    if (storageConsent === "granted") {
      addFavoriteSong(queuedSong);
      setFavoriteSongs((current) => [{ ...queuedSong, savedAt: Date.now() }, ...current.filter((item) => toSongKey(item) !== toSongKey(song))].slice(0, 25));
    }
    setAppView("brush");
    setWorkflowStep("floss");
  }

  const preloadSharedYoutubeVideo = useCallback((videoId, videoTitle = "Artist Spotlight Video", source = "shared-video-id") => {
    const safeVideoId = normalizeYoutubeVideoId(videoId);
    const embedUrl = buildYoutubeEmbedUrl(safeVideoId);

    if (!safeVideoId || !embedUrl) {
      return false;
    }

    const normalizedTitle = String(videoTitle || "").trim() || "Artist Spotlight Video";
    const artistLabel = activeHouseholdUser?.name
      ? `${activeHouseholdUser.name} spotlight`
      : "YouTube creator";

    setAppView("brush");
    setWorkflowStep("floss");
    setAutoRestoredBrushView(false);
    setQueuedStoredSongKey("");
    queuedSongRef.current = null;
    setQueuedSongPreview(null);

    setSelectedSong({
      title: normalizedTitle,
      artist: artistLabel,
      bpm: Number(bpmData?.searchBpm || 120)
    });
    setPlayerData({
      videoId: safeVideoId,
      embedUrl,
      title: normalizedTitle,
      channelTitle: "Shared YouTube Link"
    });
    setSongsDebugInfo((previous) => ({
      ...(previous || {}),
      selectionSource: source,
      selectedTitle: normalizedTitle,
      selectedArtist: artistLabel,
      youtubeMatchedTitle: normalizedTitle,
      youtubeMatchedChannel: "Shared YouTube Link",
      youtubeQueryMode: "direct-video-id"
    }));
    setError("");
    return true;
  }, [activeHouseholdUser?.name, bpmData?.searchBpm]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const rawVideoId = params.get("videoId") || params.get("yt") || params.get("v");
    const sharedVideoId = normalizeYoutubeVideoId(rawVideoId);
    if (!sharedVideoId || appliedSharedVideoRef.current === sharedVideoId) {
      return;
    }

    const sharedTitle = params.get("videoTitle") || params.get("title") || "Artist Spotlight Video";
    const applied = preloadSharedYoutubeVideo(sharedVideoId, sharedTitle, "shared-link");
    if (applied) {
      appliedSharedVideoRef.current = sharedVideoId;
    }
  }, [activeHouseholdUser?.name, bpmData?.searchBpm, preloadSharedYoutubeVideo]);

  function handlePreviewArtistVideo({ videoId, title }) {
    preloadSharedYoutubeVideo(videoId, title, "artist-page-preview");
  }

  useEffect(() => {
    if (!isGuideStep || !selectedSong) {
      return;
    }

    window.requestAnimationFrame(() => {
      brushMapSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [selectedSong, workflowStep, isGuideStep]);

  function startBrushing(options = {}) {
    if ((bpmData?.totalTeeth || 0) <= 0) {
      setError(t("brushing.errors.needsTeeth"));
      return;
    }

    const totalSeconds = sessionTotalSeconds;
    const shouldResume = Boolean(options.resumeFromPause);
    const shouldRestartVideo = Boolean(options.restartVideo);
    const fallback = (shouldResume && metronomeReasonRef.current) || chooseMetronomeReason({
      manual: offlineModeEnabled,
      online: navigator.onLine,
      hasVideo: Boolean(parsePlayerVideoId(playerData))
    });
    if (!shouldResume || fallback !== metronomeReasonRef.current) selectMetronome(fallback);
    // Unlock local audio from the same user gesture, even when video starts normally.
    localMetronomeRef.current ||= createLocalMetronome();
    localMetronomeRef.current.setSoundEnabled(metronomeSoundEnabled);
    if (metronomeSoundEnabled) localMetronomeRef.current.unlock();
    lastVideoAdvanceRef.current = performance.now();

    if (shouldResume) {
      if (countdownRemainingMs > 0) {
        countdownDeadlineRef.current = Date.now() + countdownRemainingMs;
        setBrushingPhase("countdown");
      } else {
        lastPlaybackTickRef.current = playbackSeconds;
        setTimer((previous) => ({ ...previous, running: true }));
        setBrushingPhase("running");
      }
    } else {
      sessionActivityRef.current = isFlossing ? "floss" : "brush";
      setShowFlossingHandoff(false);
      setCompletedReminder(null);
      prepareNextSessionStartSegment();
      if (!isFlossing && brainChallengeEnabled) {
        const challengeHand = brainChallengeNextHand === "left" ? "left" : "right";
        setSessionBrushingHand(challengeHand);
        setBrainChallengeNextHand(challengeHand === "right" ? "left" : "right");
      } else {
        setSessionBrushingHand(null);
      }
      setBrushingMusicElapsedSeconds(0);
      setPlaybackSeconds(shouldRestartVideo ? 0 : playbackSeconds);
      lastPlaybackTickRef.current = shouldRestartVideo ? 0 : playbackSeconds;
      setTimer({ running: false, remaining: totalSeconds });
      setBrushingPhase("awaitingPlayback");
    }

    if (fallback) {
      issuePlayerCommand("pause");
    } else if (shouldResume) {
      issuePlayerCommand("play");
    } else if (shouldRestartVideo) {
      issuePlayerCommand("restart");
    } else {
      issuePlayerCommand("play");
    }

    if (shouldResume) {
      trackEvent(sessionActivityRef.current === "floss" ? "flossing_resumed" : "brushing_resumed", { remaining_seconds: timer.remaining });
      setError("");
      return;
    }

    sessionStartedAtRef.current = new Date().toISOString();
    loggedCompletedSessionRef.current = null;
    setRecentUnlockedAchievements([]);

    if (!fallback) markSongAsPlayed(selectedSong);

    const queuedSong = fallback ? null : queueNextGeneratedSong(selectedSong);
    if (queuedSong) {
      trackEvent("song_auto_queued", { trigger: "start_brushing" });
    }

    if (storageConsent === "granted" && selectedSong?.title && selectedSong?.artist) {
      // Save the selected music for the next visit, not as a completed brushing record.
      repeatSessionBootstrapRef.current = true;
      const sessionToSave = {
        song: {
          title: selectedSong.title,
          artist: selectedSong.artist,
          bpm: selectedSong.bpm,
          youtubeVideoId: selectedSong.youtubeVideoId
        },
        youtube: playerData?.embedUrl
          ? {
              embedUrl: playerData.embedUrl,
              videoId: playerData.videoId
            }
          : undefined,
        bpmSnapshot: bpmData,
        values,
        filters: songFilters,
        keyword,
        brushingHand,
        brushType,
        workflowPreferences,
        rotatingStartEnabled,
        rotatingStartIndex,
        extendEnabled,
        extendPreferenceVersion: 2,
        brainChallengeEnabled,
        brainChallengeNextHand,
        hygienistFocusModes,
        brushDurationSeconds,
        flossSecondsPerEdge,
        flossFocusAdjustmentSeconds,
        savedAt: Date.now()
      };

      saveStoredPreferences({
        values,
        filters: songFilters,
        keyword,
        brushingHand,
        brushType,
        workflowPreferences,
        rotatingStartEnabled,
        rotatingStartIndex,
        extendEnabled,
        extendPreferenceVersion: 2,
        brainChallengeEnabled,
        brainChallengeNextHand,
        overlayTheme: overlayThemeChoice,
        hygienistFocusModes,
        brushDurationSeconds,
        flossSecondsPerEdge,
        flossFocusAdjustmentSeconds,
        userId: activeHouseholdUser?.userId || null,
        savedAt: sessionToSave.savedAt
      });
      saveLastSession(sessionToSave);
      setLastSession(sessionToSave);
    }

    trackEvent(sessionActivityRef.current === "floss" ? "flossing_started" : "brushing_started", { duration_seconds: Math.ceil(totalSeconds), extend_enabled: extendEnabled });
    setError("");
  }

  function pauseBrushing() {
    if (brushingPhase !== "running" && brushingPhase !== "countdown" && brushingPhase !== "awaitingPlayback") {
      return;
    }

    if (metronomeReasonRef.current && brushingPhase === "running") {
      const gridSeconds = localMetronomeRef.current?.getElapsedSeconds();
      if (gridSeconds !== null && gridSeconds !== undefined) {
        setBrushingMusicElapsedSeconds(Math.min(sessionTotalSeconds, beatGridToNominal(offlineBeatGrid, Math.max(0, gridSeconds - localRoutineOriginRef.current))));
      }
    }
    setTimer((previous) => ({ ...previous, running: false }));
    setBrushingPhase("paused");
    lastPlaybackTickRef.current = playbackSeconds;
    if (brushingPhase === "countdown") {
      const gridSeconds = metronomeReasonRef.current ? localMetronomeRef.current?.getElapsedSeconds() : null;
      if (gridSeconds !== null && gridSeconds !== undefined) {
        setCountdownRemainingMs(Math.max(0, (localRoutineOriginRef.current - gridSeconds) * 1000));
      } else if (countdownDeadlineRef.current) {
        setCountdownRemainingMs(Math.max(0, countdownDeadlineRef.current - Date.now()));
      }
      countdownDeadlineRef.current = null;
    }
    issuePlayerCommand("pause");
  }

  function restartBrushing() {
    const totalSeconds = sessionTotalSeconds;
    const remainingSongSeconds = !metronomeReasonRef.current && songDurationSeconds > 0 ? Math.max(0, songDurationSeconds - playbackSeconds) : null;
    const startDelaySeconds = isFlossing ? FLOSS_START_DELAY_SECONDS : rotatingStartEnabled ? ROTATING_START_DELAY_SECONDS : START_DELAY_SECONDS;
    const needsSongRestart = remainingSongSeconds !== null && remainingSongSeconds < totalSeconds + startDelaySeconds;
    const confirmMessage = needsSongRestart
      ? t("brushing.resetConfirmRestartSuggested", {
          remaining: formatTime(Math.floor(remainingSongSeconds))
        })
      : t("brushing.resetConfirm");
    const resetBrushOnly = typeof window === "undefined" ? true : window.confirm(confirmMessage);

    if (!resetBrushOnly && !metronomeReasonRef.current) {
      issuePlayerCommand("reset");
      setPlaybackSeconds(0);
      lastPlaybackTickRef.current = 0;
    } else if (needsSongRestart) {
      issuePlayerCommand("pause");
      setError(t("brushing.errors.songMayEndEarly", {
        remaining: formatTime(Math.floor(remainingSongSeconds))
      }));
    } else {
      issuePlayerCommand("pause");
    }

    setBrushingMusicElapsedSeconds(0);
    setCountdownRemainingMs(0);
    setSessionStartSegmentKey(null);
    countdownDeadlineRef.current = null;
    playOnCountdownEndRef.current = false;
    sessionStartedAtRef.current = null;
    loggedCompletedSessionRef.current = null;
    setTimer({ running: false, remaining: totalSeconds });
    setBrushingPhase("idle");
    queuedSongRef.current = null;
    setQueuedSongPreview(null);
    trackEvent(isFlossing ? "flossing_reset" : "brushing_reset", { duration_seconds: totalSeconds });
    if (!needsSongRestart || !resetBrushOnly) {
      setError("");
    }
  }

  function navigateWorkflowStep(nextStep) {
    if (nextStep === workflowStep) return;
    setVideoPicker(null);
    if (completedReminder?.preview) setCompletedReminder(null);
    setShowFlossingHandoff(false);
    setReminderSettingsOpen(false);
    // Switching away from a guide stops the shared prototype session so a
    // flossing run cannot carry over into brushing or vice versa.
    if (isGuideStep && brushingPhase !== "idle") {
      issuePlayerCommand("pause");
      setBrushingMusicElapsedSeconds(0);
      setCountdownRemainingMs(0);
      countdownDeadlineRef.current = null;
      playOnCountdownEndRef.current = false;
      setSessionStartSegmentKey(null);
      setSessionBrushingHand(null);
      setTimer({ running: false, remaining: sessionTotalSeconds });
      setBrushingPhase("idle");
      setCompletionMessage("");
      queuedSongRef.current = null;
      setQueuedSongPreview(null);
    }
    selectMetronome(null);
    setWorkflowStep(nextStep);
  }

  const afterRoutineActive = brushingPhase === "complete" || (completedReminder?.preview === true && workflowStep === "teeth");
  const completionReminders = !isFlossing && completedReminder?.profileKey === reminderProfileKey
    ? completedReminder.entries.map((entry, originalIndex) => ({ ...entry, originalIndex }))
      .filter(({ originalIndex }) => !completedReminderIndices.has(originalIndex))
    : [];
  const calendarAgendaReady = calendarEnabled && !isFlossing && !reminderSettingsOpen && !calendarDismissed &&
    afterRoutineActive && completedReminder?.profileKey === reminderProfileKey &&
    completedReminder.agendaWindows?.length > 0 && (reminderDismissed || completionReminders.length === 0);
  useEffect(() => {
    if (calendarAgendaReady && calendarSpeechEnabled && !offlineModeChecked) {
      issuePlayerCommand("pause");
    }
  }, [calendarAgendaReady, calendarSpeechEnabled, offlineModeChecked]);
  const reminderShowing = afterRoutineActive && reminderReady && !reminderDismissed && completionReminders.length > 0 && !reminderSettingsOpen;
  useEffect(() => {
    if (!afterRoutineActive || reminderDismissed || !completionReminders.length) {
      setReminderReady(false);
      return undefined;
    }
    const timeout = window.setTimeout(() => setReminderReady(true), 1500);
    return () => window.clearTimeout(timeout);
  }, [afterRoutineActive, completedReminder, reminderDismissed, reminderProfileKey]);
  const activeReminder = reminderShowing ? completionReminders[reminderIndex % completionReminders.length] : null;
  const activeReminderNumber = activeReminder?.reminderNumber ?? null;
  const activeReminderMessage = activeReminder?.message ?? "";
  const reminderSpeechLanguage = i18n.language || i18n.resolvedLanguage || "en";
  useEffect(() => {
    if (!reminderShowing || !activeReminderMessage) return undefined;
    let disposed = false;
    let speechFinished = !reminderSpeechEnabled || !reminderSpeechSupported;
    let timeout = null;
    let advanced = false;
    let utterance = null;
    let watchdog = null;
    const scheduleAdvance = (repeatSingle = false) => {
      if (disposed || timeout !== null) return;
      speechFinished = true;
      if (watchdog !== null) window.clearTimeout(watchdog);
      if (!repeatSingle && completionReminders.length < 2) return;
      timeout = window.setTimeout(() => {
        if (disposed || advanced) return;
        advanced = true;
        // Keep the counter increasing: modulo is used when selecting the
        // visible reminder, so even one outstanding reminder can speak again.
        setReminderIndex(i => i + 1);
      }, reminderDisplaySeconds * 1000);
    };
    const finishSpeech = () => scheduleAdvance(true);
    const visualFallback = () => scheduleAdvance(false);
    if (speechFinished) {
      visualFallback();
    } else {
      try {
        const synthesis = window.speechSynthesis;
        utterance = new window.SpeechSynthesisUtterance(activeReminderMessage);
        utterance.lang = reminderSpeechLanguage;
        const language = reminderSpeechLanguage.toLowerCase().replaceAll("_", "-");
        const primaryLanguage = language.split("-")[0];
        const voices = synthesis.getVoices().filter(voice => voice.lang.toLowerCase().split("-")[0] === primaryLanguage);
        const exact = voice => voice.lang.toLowerCase() === language;
        const chosenVoice = voices.find(voice => voice.localService && exact(voice))
          || voices.find(voice => voice.localService)
          || voices.find(exact)
          || voices[0];
        if (chosenVoice) utterance.voice = chosenVoice;
        utterance.onend = finishSpeech;
        utterance.onerror = visualFallback;
        // Keep the visual reminder usable even if the browser never reports speech completion.
        watchdog = window.setTimeout(() => {
          if (disposed) return;
          // Detach callbacks before cancelling a stalled utterance.
          utterance.onend = null;
          utterance.onerror = null;
          synthesis.cancel();
          visualFallback();
        }, 60000);
        synthesis.speak(utterance);
      } catch { visualFallback(); }
    }
    return () => {
      disposed = true;
      if (timeout !== null) window.clearTimeout(timeout);
      if (watchdog !== null) window.clearTimeout(watchdog);
      if (utterance) {
        utterance.onend = null;
        utterance.onerror = null;
        try { if (!speechFinished) window.speechSynthesis.cancel(); } catch { /* browser speech unavailable */ }
      }
    };
  }, [reminderShowing, reminderIndex, activeReminderNumber, activeReminderMessage, completionReminders.length, reminderDisplaySeconds, reminderSpeechEnabled, reminderSpeechSupported, reminderSpeechLanguage, completedReminder]);
  useEffect(() => {
    if (!activeReminderNumber || !completedReminder || completedReminder.preview) return;
    if (trackedReminderSlots.current.completion !== completedReminder) {
      trackedReminderSlots.current = { completion: completedReminder, slots: new Set() };
    }
    if (trackedReminderSlots.current.slots.has(activeReminderNumber)) return;
    trackedReminderSlots.current.slots.add(activeReminderNumber);
    trackRoutineReminderEvent("routine_reminder_shown", routineReminder, { reminder_number: activeReminderNumber });
  }, [activeReminderNumber, completedReminder, routineReminder]);
  function moveReminder(direction) {
    const count = completionReminders.length;
    if (count < 2) return;
    // Keep the index non-negative for the existing modulo-based carousel.
    // Changing the index also cancels the previous speech/timer and starts a new one.
    setReminderIndex(previous => direction > 0 ? previous + 1 : previous > 0 ? previous - 1 : count - 1);
  }
  function handleReminderTouchStart(event) {
    reminderSwipeStart.current = null;
    if (completionReminders.length < 2 || event.touches.length !== 1 || event.target.closest?.("button")) return;
    const touch = event.touches[0];
    reminderSwipeStart.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }
  function handleReminderTouchEnd(event) {
    const start = reminderSwipeStart.current;
    reminderSwipeStart.current = null;
    if (!start || event.touches.length !== 0) return;
    const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // Ignore taps and predominantly vertical scrolling gestures.
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    moveReminder(dx < 0 ? 1 : -1);
  }
  function markCurrentReminderComplete() {
    if (!completionReminders.length) return;
    const index = reminderIndex % completionReminders.length;
    const { originalIndex, reminderNumber } = completionReminders[index];
    if (!completedReminder?.preview) trackRoutineReminderEvent("routine_reminder_completed", routineReminder, { reminder_number: reminderNumber });
    setCompletedReminderIndices((previous) => new Set([...previous, originalIndex]));
    // Keep the same slot: the next outstanding reminder moves into it.
    // When the final reminder is completed, the overlay closes automatically.
    setReminderIndex(index >= completionReminders.length - 1 ? 0 : index);
  }
  function dismissReminders() {
    setReminderDismissed(true);
    setReminderReady(false);
  }
  function renderReminderOverlay() {
    if (!reminderShowing) return null;
    const index = reminderIndex % completionReminders.length;
    return (
      <div role="dialog" aria-modal="true" aria-label="After-routine reminders" style={{position:"fixed",inset:0,zIndex:9999,background:"rgba(8,17,31,.88)",display:"flex",alignItems:"center",justifyContent:"center",padding:"1rem"}}>
        <section
          onTouchStart={handleReminderTouchStart}
          onTouchEnd={handleReminderTouchEnd}
          onTouchCancel={() => { reminderSwipeStart.current = null; }}
          style={{width:"100%",maxWidth:"34rem",background:"white",color:"#14243a",borderRadius:"1.25rem",padding:"2rem 1.5rem",textAlign:"center",touchAction:"pan-y"}}
        >
          <p><strong>Reminder {index + 1} of {completionReminders.length}</strong></p>
          <p aria-live="polite" style={{fontSize:"clamp(1.4rem,5vw,2rem)",lineHeight:1.4,fontWeight:700,overflowWrap:"anywhere",margin:"1.5rem 0"}}>{completionReminders[index].message}</p>
          <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:".75rem",marginBottom:"1.5rem"}}>
            {completionReminders.length > 1 && (
              <button type="button" className="action-btn secondary" style={{minWidth:44,minHeight:44,padding:".35rem .6rem",flexShrink:0}} aria-label="Previous reminder" onClick={() => moveReminder(-1)}>‹</button>
            )}
            <div aria-hidden="true" style={{display:"flex",alignItems:"center",justifyContent:"center",flexWrap:"wrap",minWidth:0,gap:".5rem"}}>
              {completionReminders.map((_,i) => <span key={i} style={{width:9,height:9,borderRadius:"50%",background:i===index?"#1764c0":"#ccd4de"}} />)}
            </div>
            {completionReminders.length > 1 && (
              <button type="button" className="action-btn secondary" style={{minWidth:44,minHeight:44,padding:".35rem .6rem",flexShrink:0}} aria-label="Next reminder" onClick={() => moveReminder(1)}>›</button>
            )}
          </div>
          <div style={{display:"flex",justifyContent:"center",gap:".75rem",flexWrap:"wrap"}}>
            <button type="button" className="action-btn" onClick={markCurrentReminderComplete}>Mark Complete</button>
            <button type="button" className="action-btn secondary" onClick={dismissReminders}>Done</button>
            <button type="button" className="action-btn secondary" onClick={() => {dismissReminders();openRoutineReminderSettings();}}>{t("settings.routineReminder.edit", {defaultValue:"Edit reminders"})}</button>
          </div>
        </section>
      </div>
    );
  }

  function openRoutineReminderSettings() {
    trackRoutineReminderEvent("routine_reminder_settings_opened", routineReminder, { entry_point: "completion_prompt" });
    navigateWorkflowStep("teeth");
    setReminderSettingsOpen(true);
  }

  function renderRoutineReminder() {
    if (isFlossing) return null;
    const messages = completedReminder?.profileKey === reminderProfileKey ? completedReminder.entries.map(({ message }) => message) : [];
    if (messages.length && !reminderDismissed) return null;
    return (
      <>
        {messages.map((message, index) => (
          <p key={index} className="routine-reminder-message"><strong>{message}</strong></p>
        ))}
        <button type="button" className="action-btn secondary" onClick={openRoutineReminderSettings}>
          {normalizeRoutineReminders(routineReminder).length > 0
            ? t("settings.routineReminder.edit", { defaultValue: "Edit reminders" })
            : t("settings.routineReminder.setup", { defaultValue: "Set a reminder" })}
        </button>
      </>
    );
  }

  function handlePrimaryBrushAction() {
    if (brushingPhase === "running" || brushingPhase === "countdown" || brushingPhase === "awaitingPlayback") {
      pauseBrushing();
      return;
    }

    if (brushingPhase === "complete") {
      const totalSeconds = sessionTotalSeconds;
      issuePlayerCommand(metronomeReasonRef.current ? "pause" : "reset");
      setMetronomeNoticeOpen(false);
      setPlaybackSeconds(0);
      lastPlaybackTickRef.current = 0;
      setBrushingMusicElapsedSeconds(0);
      setCountdownRemainingMs(0);
      countdownDeadlineRef.current = null;
      setSessionStartSegmentKey(null);
      setTimer({ running: false, remaining: totalSeconds });
      setBrushingPhase("idle");
      return;
    }

    if (brushingPhase === "paused") {
      startBrushing({ resumeFromPause: true });
      return;
    }

    startBrushing({ restartVideo: brushingPhase === "complete" });
  }

  function handleBrushDurationChange(nextDuration) {
    const safeDuration = Number(nextDuration || DEFAULT_BRUSH_DURATION_SECONDS);
    setBrushDurationSeconds(safeDuration);
  }

  function persistFlossingTimingPreference(overrides) {
    if (storageConsent !== "granted") return;

    saveStoredPreferences({
      ...(loadStoredPreferences() || {}),
      values,
      filters: songFilters,
      keyword,
      brushingHand,
      brushType,
      workflowPreferences,
      rotatingStartEnabled,
      rotatingStartIndex,
      extendEnabled,
      extendPreferenceVersion: 2,
      brainChallengeEnabled,
      brainChallengeNextHand,
      overlayTheme: overlayThemeChoice,
      hygienistFocusModes,
      brushDurationSeconds,
      flossSecondsPerEdge,
      flossFocusAdjustmentSeconds,
      userId: activeHouseholdUser?.userId || null,
      savedAt: Date.now(),
      ...overrides
    });
  }

  function handleFlossSecondsPerEdgeChange(nextSeconds) {
    const nextValue = normalizeFlossEdgeSeconds(nextSeconds);
    setFlossSecondsPerEdge(nextValue);
    persistFlossingTimingPreference({ flossSecondsPerEdge: nextValue });
  }

  function handleFlossFocusAdjustmentChange(nextSeconds) {
    const nextValue = normalizeFlossFocusAdjustmentSeconds(nextSeconds);
    setFlossFocusAdjustmentSeconds(nextValue);
    persistFlossingTimingPreference({ flossFocusAdjustmentSeconds: nextValue });
  }

  function handleProgressDashboardFilterChange(key, value) {
    setProgressDashboardFilters((current) => ({
      ...current,
      [key]: value
    }));
  }

  function updateValue(key, value) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function regenerateSongs() {
    setSongRefreshSeed((prev) => prev + 1);
  }

  function handleSongEnded(finalSeconds) {
    if (metronomeReasonRef.current) return false;
    if (brushingPhase !== "running" && brushingPhase !== "countdown" && brushingPhase !== "awaitingPlayback") {
      return false;
    }
    if (brushingPhase === "running") {
      const delta = finalSeconds - lastPlaybackTickRef.current;
      const finalDelta = typeof lastPlaybackTickRef.current === "number" && delta > 0 && delta <= 5 ? delta : 0;
      if (Number.isFinite(finalSeconds)) handlePlaybackTick(finalSeconds);
      if (brushingMusicElapsedSeconds + finalDelta >= sessionTotalSeconds - 0.000001) return false;
    }

    trackEvent(sessionActivityRef.current === "floss" ? "song_playback_finished_during_flossing" : "song_playback_finished_during_brushing");
    return true;
  }

  const subtitle = useMemo(() => {
    if (!bpmData) {
      return t("app.subtitle.withoutBpm", {
        description: detectedBrusherProfile.description
      });
    }

    return t("app.subtitle.withBpm", {
      label: detectedBrusherProfile.label,
      bpm: Math.round(bpmData.searchBpm),
      secondsPerTooth: bpmData.secondsPerTooth,
      transitionSeconds: bpmData.transitionBufferSeconds,
      ageText: formatAgeDescription(t, effectiveAgeEstimate)
    });
  }, [bpmData, detectedBrusherProfile.description, detectedBrusherProfile.label, effectiveAgeEstimate, t]);

  function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${minutes}:${secs.toString().padStart(2, "0")}`;
  }

  const primaryBrushActionLabel =
    brushingPhase === "running" || brushingPhase === "countdown" || brushingPhase === "awaitingPlayback"
      ? t("brushing.pause")
      : brushingPhase === "complete"
        ? t("common.buttons.stopMusic")
        : t("brushing.start", { duration: formatTime(Math.ceil(sessionTotalSeconds)) });

  const showTopConsentNotices = workflowStep === "teeth";
  const showAnalyticsConsentBanner = analyticsAvailable && analyticsConsent === "unknown";
  const requiresHouseholdSetup =
    appView === "brush" &&
    storageConsent === "granted" &&
    dbStatus.ready &&
    householdProfile?.householdId &&
    householdSetupDraft &&
    !householdOnboardingUiState?.dismissedAt &&
    !householdOnboardingState?.completedAt;
  const showHouseholdOverview =
    appView === "brush" &&
    storageConsent === "granted" &&
    dbStatus.ready &&
    householdOnboardingState?.completedAt &&
    householdOverview?.household;
  const showHouseholdManagement =
    appView === "brush" &&
    storageConsent === "granted" &&
    dbStatus.ready &&
    householdOnboardingState?.completedAt &&
    householdManagement?.household;

  return (
    <main
      className={`app-shell ${device.isMobile ? "mobile-shell" : "desktop-shell"}${appView === "workshop" && !device.isMobile ? " workshop-shell" : ""}`}
    >
      {!(appView === "workshop" && !device.isMobile) && (
      <header className="app-header">
        <p className="eyebrow">
          <span>{t("app.eyebrow")}</span>
          {import.meta.env.VITE_GIT_SHA && (
            <span className="top-commit-id" aria-label="Build commit id">#{import.meta.env.VITE_GIT_SHA.substring(0, 7)}</span>
          )}
        </p>
        <h1>{device.isMobile ? t("app.title.mobile") : t("app.title.desktop")}</h1>
        <p>{subtitle}</p>
        <p className={`mode-chip ${device.mode}`}>{device.isMobile ? t("common.layouts.mobile") : t("common.layouts.desktop")}</p>
        <div className="header-utility-row">
          <button
            type="button"
            className="header-utility-btn"
            onClick={() => setAppView((current) => (current === "story" ? "brush" : "story"))}
          >
            {appView === "story" ? "Return to brushing flow" : "My Story About the App"}
          </button>
          {!device.isMobile && (
            <>
              <button
                type="button"
                className="header-utility-btn"
                onClick={() => setAppView((current) => (current === "workshop" || current === "history" ? "brush" : "workshop"))}
              >
                {appView === "workshop" || appView === "history" ? "Return to brushing flow" : "Open translation workshop"}
              </button>
            </>
          )}
        </div>
      </header>
      )}

      {showAnalyticsConsentBanner && (
        <section className="consent-banner" role="region" aria-label="Privacy controls">
          <p>
            {t("privacy.analyticsMessage")}
            <button type="button" className="privacy-link" onClick={openPrivacyModal}>
              {t("common.buttons.privacyPolicy")}
            </button>
          </p>
          <div className="consent-actions">
            <button type="button" className="action-btn" onClick={handleAcceptAnalytics}>
              {t("common.buttons.allowAnalytics")}
            </button>
            <button type="button" className="action-btn secondary" onClick={handleDeclineAnalytics}>
              {t("common.buttons.decline")}
            </button>
          </div>
        </section>
      )}

      {appView === "workshop" && !device.isMobile ? (
        <TranslationWorkshop
          initialTargetLanguage={workshopInitialLanguage}
          languageOptions={supportedLanguageOptions}
          onExit={() => setAppView("brush")}
        />
      ) : appView === "story" ? (
        <MyStoryPage onExit={() => setAppView("brush")} />
      ) : appView === "artists" ? (
        <ArtistPromoPage
          onExit={() => setAppView("brush")}
          onPreviewVideo={handlePreviewArtistVideo}
          profileLabel={detectedBrusherProfile?.label}
          activeUserName={activeHouseholdUser?.name}
        />
      ) : appView === "history" ? (
        <VersionHistory
          onExit={() => setAppView("brush")}
          onOpenStory={() => setAppView("story")}
        />
      ) : (
        <>
      <nav className={`workflow-tabs ${device.isMobile ? "mobile-workflow-tabs" : "desktop-workflow-tabs"}`} aria-label={t("app.workflow.ariaLabel")}>
          <button
            type="button"
            className={`workflow-tab${workflowStep === "teeth" ? " active" : ""}`}
            onClick={() => navigateWorkflowStep("teeth")}
          >
            {t("app.workflow.teeth")}
          </button>
          <button
            type="button"
            className={`workflow-tab${workflowStep === "music" ? " active" : ""}`}
            onClick={() => navigateWorkflowStep("music")}
          >
            {t("app.workflow.music")}
          </button>
          <button type="button" className={`workflow-tab${workflowStep === "floss" ? " active" : ""}`} onClick={() => navigateWorkflowStep("floss")}>3. {t("app.workflow.floss", { defaultValue: "Floss" })}</button>
          <button
            type="button"
            className={`workflow-tab${workflowStep === "brush" ? " active" : ""}`}
            onClick={() => navigateWorkflowStep("brush")}
          >
            4. {t("app.workflow.brush").replace(/^\s*\d+\s*[.)-]?\s*/, "")}
          </button>
      </nav>

      {languageFallbackState.needsSupportedLanguageChoice && (
        <section className="language-simulator-card" aria-label={t("settings.supportedLanguage.ariaLabel")}>
          <div className="language-simulator-copy">
            <strong>{t("settings.supportedLanguage.label")}</strong>
            <span>{t("settings.supportedLanguage.hint", { requestedLanguage: languageFallbackState.requestedLanguage || t("settings.supportedLanguage.unknownLanguage") })}</span>
          </div>
          <label className="language-simulator-control">
            <span>{t("settings.language")}</span>
            <select
              value={i18n.resolvedLanguage || i18n.language || "en"}
              onChange={(event) => handlePreferredLanguageChange(event.target.value)}
            >
              {supportedLanguageOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      {showTopConsentNotices && storageConsent === "granted" && (
        <p className="info-banner storage-enabled-summary" role="status">
          <strong>Device storage: On.</strong>{" "}
          {dbStatus.ready
            ? "The local household database is available on this device."
            : "Only browser fallback storage is available; brushing history might not be saved."}
        </p>
      )}

      {showTopConsentNotices && storageConsent === "granted" && !dbStatus.ready && (
        <section className="info-banner storage-diagnostic" role="alert">
          <strong>Household database unavailable.</strong>{" "}
          {dbStatus.errorMessage
            ? `Browser error: ${dbStatus.errorName || "StorageError"} — ${dbStatus.errorMessage}`
            : "The database has not finished opening or is blocked by the browser."}
          <p>Family sign-in and brushing history require this local database. Retrying does not delete saved preferences.</p>
          <button className="action-btn secondary" type="button" disabled={dbRetrying} onClick={handleRetryLocalDatabase}>
            {dbRetrying ? "Retrying database…" : "Retry household database"}
          </button>
        </section>
      )}

      {showTopConsentNotices && storageConsent !== "granted" && !storageBannerDismissed && (
        <section className="storage-banner" role="region" aria-label="Storage consent controls">
          <p>
            {t("privacy.storageMessage")}
            <button type="button" className="privacy-link" onClick={openPrivacyModal}>
              {t("common.buttons.privacyPolicy")}
            </button>
          </p>
          <div className="consent-actions">
            <button type="button" className="action-btn" onClick={() => setStorageToggleRequest("enable")}>
              {t("common.buttons.allowStorage")}
            </button>
            <button type="button" className="action-btn secondary" onClick={() => setStorageToggleRequest("disable")}>
              {t("common.buttons.optOut")}
            </button>
            <button type="button" className="action-btn secondary" onClick={handleDismissStorageBanner}>
              {t("common.buttons.dismiss")}
            </button>
          </div>
        </section>
      )}

      {migrationNotice?.kind === "imported-legacy-storage" && !error && <p className="info-banner">{t("app.migration.importedLegacyStorage")}</p>}
      {migrationNotice?.kind === "bootstrapped-household" && !error && <p className="info-banner">{t("app.migration.bootstrappedHousehold")}</p>}
      {migrationNotice?.kind === "migration-failed" && !error && <p className="error-banner">{t("app.migration.failedLegacyStorage")}</p>}

      {networkOffline && !metronomeReason && !offlineModeEnabled && (
        <p className="info-banner" role="status">{t("offline.networkNotice", { defaultValue: "Internet connection unavailable. This may be due to a power outage or network interruption. Open Floss or Brush to continue with a local metronome." })}</p>
      )}
      {metronomeNoticeOpen && metronomeReason && isGuideStep && (
        <section
          className="info-banner"
          role="region"
          aria-labelledby="metronome-notice-title"
          style={{
            position: "fixed", top: "calc(env(safe-area-inset-top, 0px) + 0.75rem)",
            left: "50%", transform: "translateX(-50%)", zIndex: 9500,
            width: "min(30rem, calc(100% - 1.5rem))", boxSizing: "border-box",
            maxHeight: "calc(100dvh - 1.5rem)", overflowY: "auto",
            margin: 0, padding: "1rem", borderRadius: "1rem",
            background: "#fff4d6", color: "#392b0b", border: "2px solid #b87916",
            boxShadow: "0 8px 28px rgba(0,0,0,.35)", textAlign: "left"
          }}
        >
          <div role="alert">
            <h2 id="metronome-notice-title" style={{ margin: "0 0 .4rem", fontSize: "1.2rem", color: "inherit" }}>{t("offline.title", { defaultValue: "Metronome mode" })}</h2>
            <p style={{ margin: "0 0 .5rem" }}>{metronomeReason === "no-video"
              ? t("offline.noVideo", { defaultValue: "No playable video is selected. Brush Beats will use a local metronome so you can continue your routine." })
              : t("offline.fallback", { defaultValue: "Internet connection or video playback unavailable. This may be due to a power outage or network interruption. Brush Beats is switching to a metronome so you can continue your routine." })}</p>
            <p style={{ margin: "0 0 .75rem" }}>{t("offline.sessionNote", { defaultValue: "Your progress is preserved. The metronome will continue for this routine even if internet returns." })}</p>
          </div>
          <button type="button" className="action-btn secondary" onClick={() => setMetronomeNoticeOpen(false)}>{t("offline.continue", { defaultValue: "Continue" })}</button>
        </section>
      )}
      {backendStatus && !error && <p className="info-banner">{backendStatus}</p>}
      {error && <p className="error-banner">{error}</p>}

      {requiresHouseholdSetup && (
        <HouseholdSetupPanel
          t={t}
          draft={householdSetupDraft}
          saving={householdSetupSaving}
          requiresMigrationReview={householdSetupDraft.reviewSource === "migration-review"}
          onDraftChange={handleHouseholdSetupDraftChange}
          onAdditionalMemberChange={handleAdditionalMemberChange}
          onAddMember={handleAddHouseholdMember}
          onRemoveMember={handleRemoveHouseholdMember}
          onDismiss={handleDismissHouseholdSetup}
          onSubmit={handleCompleteHouseholdSetup}
        />
      )}

      {showHouseholdOverview && (
        <HouseholdOverviewPanel
          t={t}
          overview={householdOverview}
          onSwitchUser={handleSwitchHouseholdUser}
        />
      )}

      {showHouseholdManagement && (
        <HouseholdManagementPanel
          key={`${householdManagement.household.householdId}:${householdManagement.household.updatedAt || "household"}:${householdManagement.members.length}:${householdManagement.archivedMembers.length}`}
          t={t}
          management={householdManagement}
          activeUserId={activeHouseholdUser?.userId}
          saving={householdManagementSaving}
          saveNotice={householdManagementNotice}
          onSaveHousehold={handleSaveHouseholdSettings}
          onSaveMember={handleSaveHouseholdMember}
          onArchiveMember={handleArchiveHouseholdMember}
          onRestoreMember={handleRestoreHouseholdMember}
          onRemoveMember={handleDeleteHouseholdMember}
          onActivateMember={handleSwitchHouseholdUser}
        />
      )}

      {appView === "brush" && storageConsent === "granted" && dbStatus.ready && householdProfile?.householdId && (
        <HouseholdAuthPanel household={householdProfile} />
      )}

      {rotatingStartInfoOpen && (
        <div className="brain-challenge-backdrop" role="presentation" onClick={() => setRotatingStartInfoOpen(false)}>
          <section className="brain-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="rotating-start-title" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="brain-challenge-close" aria-label="Close" onClick={() => setRotatingStartInfoOpen(false)}>×</button>
            <h3 id="rotating-start-title">Rotate starting tooth</h3>
            {isFlossing ? (<>
              <p>Balanced flossing means not always beginning in the same place. Starting in one familiar spot every time can make that area consistently first while other areas are always reached later.</p>
              <p>When enabled, Brush Beats rotates through four starting areas: top left, top right, bottom left and bottom right. Across sessions, each area gets a turn as the starting area. The four-second countdown shows the jaw first, then the side where you start from the outside edge.</p>
            </>) : (<>
              <p>Balanced brushing means not always beginning in the same place. Starting in one familiar spot every time can make that area consistently first while other areas are always reached later.</p>
              <p>When enabled, Brush Beats rotates through eight starting positions: top or bottom, left or right, and outside or inside. Across sessions, every part of the mouth gets a turn as the starting area.</p>
            </>)}
          </section>
        </div>
      )}

      {extendInfoOpen && (
        <div className="brain-challenge-backdrop" role="presentation" onClick={() => setExtendInfoOpen(false)}>
          <section className="brain-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="extend-info-title" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="brain-challenge-close" aria-label="Close" onClick={() => setExtendInfoOpen(false)}>×</button>
            <h3 id="extend-info-title">{isFlossing ? "Focus Sides: how flossing time changes" : "Extend: how brushing time changes"}</h3>
            {isFlossing ? (<><p><strong>Standard (Extend off):</strong> Every edge receives your selected flossing time. Marked focus sides receive the additional seconds you specify using the Focus Sides time adjustment, without shortening other edges.</p><p><strong>Extend on:</strong> Floss all selected tooth sides during the standard pass, then revisit marked focus sides. The additional pass increases the total session time so you can wrap the floss around each tooth.</p><p>The Extend checkbox controls the extra pass; Focus Sides identifies the tooth sides receiving that attention.</p></>) : (<><p><strong>Standard (Extend off):</strong> Your entire brushing session fits the time you selected. Hygienist-highlighted surfaces get about 1.5× the attention, so other surfaces receive a little less time.</p>
            <p><strong>Extend on:</strong> First, every tooth surface gets an equal share of your selected brushing time. After the full-mouth pass, Brush Beats returns only to the highlighted surfaces and gives each the same brushing time again.</p>
            <p>Extend adds that focused second pass <strong>after</strong> your selected time. A two- or three-second starting cue shows the nearest highlighted tooth on the finishing jaw first, when available; short brush-move pauses are added when highlighted surfaces are apart, with more time for top-to-bottom moves. Rotate starting tooth also changes the starting order of this pass.</p></>)}
          </section>
        </div>
      )}

      {offlineModeInfoOpen && (
        <div className="brain-challenge-backdrop" role="presentation" onClick={() => setOfflineModeInfoOpen(false)}>
          <section className="brain-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="offline-mode-info-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") setOfflineModeInfoOpen(false); }}>
            <button type="button" className="brain-challenge-close" autoFocus aria-label="Close" onClick={() => setOfflineModeInfoOpen(false)}>×</button>
            <h3 id="offline-mode-info-title">{t("offline.silentModeTitle", { defaultValue: "Offline / Silent Mode" })}</h3>
            <p>{t("offline.modeIntro", { defaultValue: "Keep brushing and flossing to your rhythm without streaming a music video. Brush Beats uses a locally generated metronome and a synchronized visual pulse at your current BPM." })}</p>
            <p>{t("offline.modeExamples", { defaultValue: "Use it during power outages, camping, travel, poor internet connections, or whenever you want a quieter routine without music. Turn off sound below to follow just the visual pulse." })}</p>
            <p>{t("offline.modeBehavior", { defaultValue: "Check the box to use the metronome even when internet is available. Brush Beats also checks it automatically if playback fails. You can switch modes before or during brushing or flossing, including while paused, without resetting your progress. Uncheck it to return to video when available. If video is unavailable, the local metronome will continue." })}</p>
            <p><strong>Your Offline/Silent preference is saved separately for Floss and Brush.</strong> You can enable it for one, both, or neither. Each workflow remembers its own choice.</p>
            <label className="brush-start-rotation-toggle-row">
              <input type="checkbox" checked={metronomeSoundEnabled} onChange={(event) => handleMetronomeSoundChange(event.target.checked)} />
              {t("offline.soundEnabled", { defaultValue: "Play metronome sound" })}
            </label>
            <p>{t("offline.soundHelp", { defaultValue: "Turn sound off for silent brushing or flossing. The visual pulse and timing continue unchanged, and the completion chime is muted too." })}</p>
            <p>{t("offline.modeLimit", { defaultValue: "Keep Brush Beats open before losing internet. Opening the website from scratch offline is not yet supported." })}</p>
          </section>
        </div>
      )}

      {brainChallengeInfoOpen && (
        <div className="brain-challenge-backdrop" role="presentation" onClick={() => setBrainChallengeInfoOpen(false)}>
          <section className="brain-challenge-modal" role="dialog" aria-modal="true" aria-labelledby="brain-challenge-title" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="brain-challenge-close" aria-label="Close" onClick={() => setBrainChallengeInfoOpen(false)}>×</button>
            <h3 id="brain-challenge-title">{isFlossing ? "Alternate: standing by" : "Alternate: starting hand"}</h3>
            {!isFlossing && (<>
              <p>Break up your usual brushing pattern by alternating which hand you start with each session. Using your non-dominant hand can make a familiar task feel novel and challenge coordination and attention.</p>
              <p>When enabled, Brush Beats switches your starting hand between left and right each new session and shows the starting hand before brushing begins. When disabled, your regular saved hand is used.</p>
            </>)}
          </section>
        </div>
      )}

      {workflowStep === "teeth" && (
        <section className={`layout-grid ${device.isMobile ? "mobile-mode" : "desktop-mode desktop-step-layout"}`}>
          <BPMCalculator
            brushingHand={brushingHand}
            brushType={brushType}
            rotatingStartEnabled={rotatingStartEnabled}
            rotatingStartPersistStatus={rotatingStartPersistStatus}
            onBrushingHandChange={setBrushingHand}
            onBrushTypeChange={setBrushType}
            onRotatingStartEnabledChange={handleRotatingStartEnabledChange}
            brushDurationOptions={BRUSH_DURATION_OPTIONS}
            onBrushDurationChange={handleBrushDurationChange}
            isBrushControlsLocked={brushingPhase === "running" || brushingPhase === "countdown" || brushingPhase === "paused"}
            values={values}
            onChange={updateValue}
            onContinueToMusic={() => setWorkflowStep("music")}
            routineReminderSettings={
              <RoutineReminderSettings
                settings={normalizeRoutineReminders(routineReminder)}
                morningStart={reminderMorningStart}
                onMorningStartChange={changeReminderMorningStart}
                eveningStart={reminderEveningStart}
                onEveningStartChange={changeReminderEveningStart}
                displaySeconds={reminderDisplaySeconds}
                onDisplaySecondsChange={changeReminderDisplaySeconds}
                speechEnabled={reminderSpeechEnabled}
                speechSupported={reminderSpeechSupported}
                onSpeechEnabledChange={changeReminderSpeechEnabled}
                onChange={changeRoutineReminder}
                startOpen={reminderSettingsOpen}
                storageEnabled={storageConsent === "granted"}
                calendarSettings={<>
                  <button type="button" style={{ background: "none", border: 0, padding: 0, textDecoration: "underline", color: "inherit", cursor: "pointer", textAlign: "left" }} onClick={() => launchAfterBrushingRoutine("brush", true)}>Preview after-brushing routine</button>
                  {calendarEnabled && (
                  <CalendarAgendaSettings
                    key={reminderProfileKey}
                    speak={calendarSpeechEnabled}
                    onSpeakChange={changeCalendarSpeechEnabled}
                    silentMode={workflowPreferences.brush.offlineModeEnabled}
                    displaySeconds={reminderDisplaySeconds}
                    morningStart={reminderMorningStart}
                    eveningStart={reminderEveningStart}
                    preferences={calendarPreferences[reminderProfileKey]}
                    authorization={calendarAuthorization}
                    profile={reminderProfileKey}
                    storageEnabled={persistentCalendarEnabled}
                    onChange={saveCalendarPreferences}
                    onConnect={changeCalendarAccess}
                    onDisconnect={async () => {
                      if (persistentCalendarEnabled && (calendarAuthorization?.persistent || !calendarAuthorization)) {
                        try {
                          if (!(await calendarConnectionRequest("forget", reminderProfileKey))?.ok) throw new Error("failed");
                        } catch { window.alert("Could not forget the saved Google connection. Try again when online."); return; }
                      }
                      changeCalendarAccess(null);
                      saveCalendarPreferences({});
                    }}
                  />
                )}</>}
              />
            }
            bpmData={bpmData}
            brushDurationSeconds={brushDurationSeconds}
            flossSecondsPerEdge={flossSecondsPerEdge}
            onFlossSecondsPerEdgeChange={handleFlossSecondsPerEdgeChange}
            flossFocusAdjustmentSeconds={flossFocusAdjustmentSeconds}
            onFlossFocusAdjustmentSecondsChange={handleFlossFocusAdjustmentChange}
            loading={loading.bpm}
            isMobile={device.isMobile}
          />
        </section>
      )}

      {workflowStep === "music" && (
        <section className={`layout-grid ${device.isMobile ? "mobile-mode" : "desktop-mode desktop-step-layout"}`}>
          {(showDevStoredVideo || (storageConsent === "granted" && (lastSession?.song || favoriteSongs.length > 0))) && (
            <section className="stored-picks-panel" aria-live="polite">
              <strong>{t("music.favorites.title")}</strong>
              {showDevStoredVideo && (
                <div className="stored-pick-row">
                  <span>{DEV_STORED_VIDEO.title}</span>
                  <button
                    type="button"
                    className={`action-btn secondary${queuedStoredSongKey === toSongKey(DEV_STORED_VIDEO) ? " is-queued" : ""}`}
                    onClick={() => handleQueueStoredSong(DEV_STORED_VIDEO, "favorites")}
                  >
                    {queuedStoredSongKey === toSongKey(DEV_STORED_VIDEO) ? t("common.buttons.queued") : t("common.buttons.queue")}
                  </button>
                </div>
              )}
              {storageConsent === "granted" && lastSession?.song && (
                <div className="stored-pick-row">
                  <span>{t("music.favorites.lastSession", { title: lastSession.song.title, artist: lastSession.song.artist })}</span>
                  <button
                    type="button"
                    className={`action-btn secondary${queuedStoredSongKey === toSongKey(lastSession.song) ? " is-queued" : ""}`}
                    onClick={() => handleQueueStoredSong(lastSession.song, "lastSession")}
                  >
                    {queuedStoredSongKey === toSongKey(lastSession.song) ? t("common.buttons.queued") : t(lastSession.song.youtubeVideoId ? "common.buttons.queue" : "music.videoPicker.select")}
                  </button>
                </div>
              )}
              {storageConsent === "granted" && favoriteSongs
                .filter((song) => !showDevStoredVideo || song.youtubeVideoId !== DEV_STORED_VIDEO.youtubeVideoId)
                .slice(0, 8).map((song) => (
                <div key={`${song.title}-${song.artist}`} className="stored-pick-row">
                  <span>{song.title} - {song.artist}</span>
                  <div className="stored-pick-actions">
                    <button
                      type="button"
                      className={`action-btn secondary${queuedStoredSongKey === toSongKey(song) ? " is-queued" : ""}`}
                      onClick={() => handleQueueStoredSong(song, "favorites")}
                    >
                      {queuedStoredSongKey === toSongKey(song) ? t("common.buttons.queued") : t(song.youtubeVideoId ? "common.buttons.queue" : "music.videoPicker.select")}
                    </button>
                    <button type="button" className="action-btn secondary" onClick={() => handleToggleFavoriteSong(song)}>{t("music.favorites.remove")}</button>
                  </div>
                </div>
              ))}
            </section>
          )}
          {videoPicker && (
            <SongVideoPicker
              key={toSongKey(videoPicker.song)}
              song={videoPicker.song}
              onClose={() => setVideoPicker(null)}
              onChoose={(video) => handleQueueVideo(videoPicker.song, videoPicker.source, video)}
            />
          )}
          <SongList
            songs={songs}
            exhausted={isSongPoolExhausted}
            loading={loading.songs}
            tolerance={draftSongFilters.tolerance}
            danceability={draftSongFilters.danceability}
            acousticness={draftSongFilters.acousticness}
            keyword={keyword}
            isMobile={device.isMobile}
            onToleranceChange={(value) => updateDraftSongFilter("tolerance", value)}
            onDanceabilityChange={(value) => updateDraftSongFilter("danceability", value)}
            onAcousticnessChange={(value) => updateDraftSongFilter("acousticness", value)}
            onCommitTolerance={(value) => commitSongFilter("tolerance", value)}
            onCommitDanceability={(value) => commitSongFilter("danceability", value)}
            onCommitAcousticness={(value) => commitSongFilter("acousticness", value)}
            onKeywordChange={setKeyword}
            onSelectSong={(song) => setVideoPicker({ song, source: "generated" })}
            onRegenerate={regenerateSongs}
            favorites={favoriteSongs}
            onToggleFavorite={handleToggleFavoriteSong}
          />
        </section>
      )}

      {isGuideStep && (
        <section ref={brushMapSectionRef} className={`layout-grid ${device.isMobile ? "mobile-mode" : "desktop-mode desktop-brush-layout"}`}>
          <section className={`card brush-actions-card ${device.isMobile ? "" : "desktop-step-card"}`.trim()}>
            <h2>{t("brushing.controlsTitle")}</h2>
            {selectedSong && (
              <>
                <p className="brush-selected-song">{t("brushing.selectedSong", { title: selectedSong.title, artist: selectedSong.artist })}</p>
                {!parsePlayerVideoId(playerData) && !metronomeReason && !offlineModeEnabled && (
                  <p className="info-banner">{t("offline.noVideoHint", { defaultValue: "No playable video is ready. You can still start with the local metronome." })}</p>
                )}

              </>
            )}
            {!device.isMobile && (
              <>
                {brushingPhase === "complete" && (
                  <section className="success-banner brush-success-banner" aria-live="polite">
                    <span className="sparkle-stars" aria-hidden="true">✦ ✧ ✦</span>
                    <p>{completionBannerMessage}</p>
                    {renderRoutineReminder()}
                  </section>
                )}
                <p className="timer-note">{t("brushing.timerNote")}</p>
              </>
            )}
          </section>

          <Player
            selectedSong={selectedSong}
            playerData={playerData}
            brushingPhase={brushingPhase}
            isMobile={device.isMobile}
            compactMobileFrame={device.isMobile && isGuideStep}
            showRestoredSessionBadge={device.isMobile && autoRestoredBrushView}
            playbackCommand={playerCommand}
            metronomeActive={offlineModeChecked}
            disableVideo={offlineModeEnabled}
            metronomeBpm={guideBpm}
            onPlaybackUnavailable={handlePlaybackUnavailable}
            onPlaybackTick={handlePlaybackTick}
            onPlaybackDurationChange={handlePlaybackDurationChange}
            onSongEnded={handleSongEnded}
          >
            <>
              {device.isMobile && (
                <div className="mobile-rotate-start-row">
                  <label className="brush-start-rotation-toggle-row guide-rotate-start-copy" aria-label="rotate starting tooth">
                    <input
                      type="checkbox"
                      checked={Boolean(rotatingStartEnabled)}
                      onChange={(event) => handleRotatingStartEnabledChange(event.target.checked)}
                    />
                    <button type="button" className="brain-challenge-info-link" onClick={(event) => { event.preventDefault(); setRotatingStartInfoOpen(true); }}>Rotate</button>
                  </label>
                  <label className="brush-start-rotation-toggle-row extend-mode-copy">
                    <input
                      type="checkbox"
                      checked={Boolean(extendEnabled)}
                      disabled={["running", "paused", "countdown", "awaitingPlayback"].includes(brushingPhase)}
                      onChange={(event) => setExtendEnabled(event.target.checked)}
                    />
                    <button type="button" className="brain-challenge-info-link" onClick={(event) => { event.preventDefault(); setExtendInfoOpen(true); }}>Extend</button>
                  </label>
                  <label className="brush-start-rotation-toggle-row brain-challenge-copy">
                    <input type="checkbox" aria-label={t("offline.silentModeTitle", { defaultValue: "Offline / Silent Mode" })} checked={offlineModeChecked} disabled={offlineModeLocked} onChange={(event) => handleOfflineModeChange(event.target.checked)} />
                    <button type="button" className="brain-challenge-info-link" onClick={(event) => { event.preventDefault(); setOfflineModeInfoOpen(true); }}>{t("offline.silentModeShort", { defaultValue: "Offline / Silent" })}</button>
                  </label>
                  <label className="brush-start-rotation-toggle-row brain-challenge-copy">
                    <input
                      type="checkbox"
                      checked={!isFlossing && Boolean(brainChallengeEnabled)}
                      disabled={isFlossing}
                      onChange={(event) => setBrainChallengeEnabled(event.target.checked)}
                    />
                    <button type="button" className="brain-challenge-info-link" onClick={(event) => { event.preventDefault(); setBrainChallengeInfoOpen(true); }}>
                      Alternate
                    </button>
                  </label>
                </div>
              )}
              {showFlossingHandoff && !isFlossing && brushingPhase === "idle" && (
                <p className="info-banner" role="status">
                  {t("brushing.flossingHandoff", { defaultValue: "Flossing complete. Start brushing when you’re ready." })}
                </p>
              )}
              <BrushingGuide
                metronomeActive={Boolean(metronomeReason)}
                readMetronomeBeatState={readMetronomeBeatState}
                key={`guide-embedded-${workflowStep}-${device.isMobile ? "mobile" : "desktop"}-${values.top}-${values.bottom}-${brushDurationSeconds}`}
                bpmData={bpmData}
                isFlossing={isFlossing}
                flossSecondsPerEdge={flossSecondsPerEdge}
                flossFocusAdjustmentSeconds={flossFocusAdjustmentSeconds}
                timer={timer}
                brushingPhase={brushingPhase}
                values={values}
                selectedBpm={guideBpm}
                sharedTimeline={guideTimeline}
                isMobile={device.isMobile}
                playbackSeconds={playbackSeconds}
                brushingMusicElapsedSeconds={brushingMusicElapsedSeconds}
                sessionTotalSeconds={sessionTotalSeconds}
                extendEnabled={extendEnabled}
                onExtendEnabledChange={setExtendEnabled}
                onExtendInfoClick={() => setExtendInfoOpen(true)}
                offlineModeChecked={offlineModeChecked}
                silentMode={offlineModeChecked && !metronomeSoundEnabled}
                offlineModeLocked={offlineModeLocked}
                onOfflineModeChange={handleOfflineModeChange}
                onOfflineModeInfoClick={() => setOfflineModeInfoOpen(true)}
                startCountdownRemainingMs={countdownRemainingMs}
                rotatingStartCueMs={ROTATING_START_CUE_MS}
                sessionStartSegmentKey={sessionStartSegmentKey}
                brushingHand={sessionBrushingHand || brushingHand}
                showStartingHandCue={!isFlossing && brainChallengeEnabled}
                brushType={brushType}
                hideIntro
                onCueChange={setBrushControlCue}
                completionMessage={completionMessage}
                brushControlCue={brushControlCue}
                primaryBrushActionLabel={primaryBrushActionLabel}
                onPrimaryBrushAction={handlePrimaryBrushAction}
                onRestartBrushing={restartBrushing}
                rotatingStartEnabled={rotatingStartEnabled}
                onRotatingStartEnabledChange={handleRotatingStartEnabledChange}
                onRotatingStartInfoClick={() => setRotatingStartInfoOpen(true)}
                brainChallengeEnabled={brainChallengeEnabled}
                onBrainChallengeEnabledChange={setBrainChallengeEnabled}
                onBrainChallengeInfoClick={() => setBrainChallengeInfoOpen(true)}
                ageUiProfile={ageUiProfile}
                embedded
                enableHygienistFocus={enableGuideFocus}
                hygienistFocusModes={activeGuideFocusModes}
                onHygienistFocusModesChange={isFlossing ? setFlossFocusModes : handleHygienistFocusModesChange}
              />
              {device.isMobile && brushingPhase === "complete" && (
                <section className="success-banner brush-success-banner" aria-live="polite">
                  <span className="sparkle-stars" aria-hidden="true">✦ ✧ ✦</span>
                  <p>{completionBannerMessage}</p>
                  {renderRoutineReminder()}
                </section>
              )}
            </>
          </Player>
        </section>
      )}

        </>
      )}

      {renderReminderOverlay()}
      {calendarAgendaReady && (
          <CalendarAgenda
            windows={completedReminder.agendaWindows}
            authorization={calendarAuthorization}
            profile={reminderProfileKey}
            storageEnabled={persistentCalendarEnabled}
            onConnect={changeCalendarAccess}
            onDone={() => setCalendarDismissed(true)}
            speak={calendarSpeechEnabled}
            onSpeakChange={changeCalendarSpeechEnabled}
            silentMode={completedReminder?.preview ? workflowPreferences.brush.offlineModeEnabled : offlineModeChecked}
            displaySeconds={reminderDisplaySeconds}
          />
        )}
      <footer className="credit-strip" id="credit">
        <nav className="privacy-controls" aria-label="Policies">
          <a className="privacy-toggle" href="/privacy" target="_blank" rel="noopener noreferrer">{t("common.buttons.privacyPolicy")}</a>
          <a className="privacy-toggle" href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>
        </nav>
        <p>
          {t("footer.poweredBy")}
          <a href="https://getsongbpm.com" target="_blank" rel="noreferrer">
            GetSongBPM
          </a>
        </p>
        {analyticsAvailable && (
          <div className="privacy-controls">
            <span>{t("footer.analytics", { state: analyticsConsent === "granted" ? t("common.states.on") : t("common.states.off") })}</span>
            <button type="button" className="privacy-toggle" onClick={openPrivacyModal}>
              {t("common.buttons.privacyPolicy")}
            </button>
            {analyticsConsent === "granted" ? (
              <button type="button" className="privacy-toggle" onClick={handleDeclineAnalytics}>
                {t("common.buttons.turnOff")}
              </button>
            ) : (
              <button type="button" className="privacy-toggle" onClick={handleAcceptAnalytics}>
                {t("common.buttons.turnOn")}
              </button>
            )}
          </div>
        )}
        <div className="privacy-controls">
          <button
            type="button"
            className="privacy-toggle"
            onClick={() => setAppView((current) => (current === "artists" ? "brush" : "artists"))}
          >
            {appView === "artists" ? "Return to brushing flow" : "For Artists"}
          </button>
          <span>{t("footer.sessionStorage", { state: storageConsent === "granted" ? t("common.states.on") : t("common.states.off") })}</span>
          {storageConsent === "granted" ? (
            <button type="button" className="privacy-toggle" onClick={() => setStorageToggleRequest("disable")}>
              {t("common.buttons.turnOff")}
            </button>
          ) : (
            <button type="button" className="privacy-toggle" onClick={() => setStorageToggleRequest("enable")}>
              {t("common.buttons.turnOn")}
            </button>
          )}
          {storageConsent === "granted" && dbStatus.ready && householdProfile?.householdId && !householdOnboardingState?.completedAt && (
            <button type="button" className="privacy-toggle" onClick={handleReopenHouseholdSetup}>
              {t("common.buttons.householdSetup")}
            </button>
          )}
          <button type="button" className="privacy-toggle" onClick={openStorageInfoModal}>
            {t("common.buttons.storageNotice")}
          </button>
          <button type="button" className="privacy-toggle" onClick={() => setAppView("history")}>
            {t("common.buttons.versionHistory")}
          </button>
          <button
            type="button"
            className="privacy-toggle"
            onClick={() => setAppView((current) => (current === "story" ? "brush" : "story"))}
          >
            {appView === "story" ? "Return to brushing flow" : "About the Developer"}
          </button>
        </div>
        {storageToggleNotice && <p className="storage-toggle-notice" aria-live="polite">{storageToggleNotice}</p>}
      </footer>

      {storageToggleRequest && (
        <div className="privacy-modal-overlay" role="presentation" onClick={handleCancelStorageToggle}>
          <section
            className="privacy-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Session storage confirmation"
            onClick={(event) => event.stopPropagation()}
          >
            <h2>Confirm Session Storage Change</h2>
            {storageToggleRequest === "enable" ? (
              <>
                <p>
                  Turning this on stores your preferences, recent session, and favorite songs on this device so your experience can resume quickly.
                </p>
                <p>
                  This can include playback choices and profile-related settings used to personalize brushing flow.
                </p>
              </>
            ) : (
              <>
                <p>
                  Turning this off clears locally saved preferences, recent session data, and favorites for this browser.
                </p>
                <p>
                  You can still use BrushBeats, but personalization and restore features will be limited until storage is re-enabled.
                </p>
              </>
            )}
            <div className="privacy-modal-actions">
              <button type="button" className="action-btn secondary" onClick={handleCancelStorageToggle}>
                Cancel
              </button>
              <button type="button" className="action-btn" onClick={handleConfirmStorageToggle}>
                {storageToggleRequest === "enable" ? "Enable session storage" : "Disable session storage"}
              </button>
            </div>
          </section>
        </div>
      )}

      {activeModal && (
        <div className="privacy-modal-overlay" role="presentation" onClick={closePrivacyModal}>
          <section
            className="privacy-modal"
            role="dialog"
            aria-modal="true"
            aria-label={activeModal === "privacy" ? t("privacy.modalTitle") : t("privacy.storageModalTitle")}
            onClick={(event) => event.stopPropagation()}
          >
            <h2>{activeModal === "privacy" ? t("privacy.modalTitle") : t("privacy.storageModalTitle")}</h2>
            {activeModal === "privacy" ? (
              <>
                <p>{t("privacy.modalBody1")}</p>
                <p>{t("privacy.modalBody2")}</p>
                <p>{t("privacy.modalBody3")}</p>
                <p>{t("privacy.modalBody4")}</p><p><a href="/privacy" target="_blank" rel="noopener noreferrer">Read the full Privacy Policy</a></p>
              </>
            ) : (
              <>
                <p>{t("privacy.storageModalBody1")}</p>
                <p>{t("privacy.storageModalBody2")}</p>
                <p>{t("privacy.storageModalBody3")}</p>
                <p>{t("privacy.storageModalBody4")}</p>
              </>
            )}
            <div className="privacy-modal-actions">
              <button type="button" className="action-btn secondary" onClick={closePrivacyModal}>
                {t("common.buttons.close")}
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

export default App;
