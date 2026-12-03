const CONSENT_STORAGE_KEY = "brushbeats_analytics_consent";
const CONSENT_STATUS = { granted: "granted", denied: "denied", unknown: "unknown" };
const INITIALIZED_KEY = "__brushBeatsGa4Initialized";
const ENVIRONMENTS = Object.freeze({
  "dev.brushbeats.ca": { measurementId: "G-GH6EXCTYL4", appEnvironment: "development" },
  "brushbeats.ca": { measurementId: "G-WENBEFTL9J", appEnvironment: "production" }
});
const SAFE_EVENT_PARAMS = new Set(["duration_seconds", "remaining_seconds", "session_type", "trigger", "source", "step", "status", "kind", "result", "has_error", "review_source", "migration_review"]);
const LANGUAGE_FIELDS = new Set(["requested_language", "resolved_language", "fallback_language"]);
let initialized = false;
const pendingLanguageFallbackEvents = [];

export function resolveAnalyticsConfig(hostname) {
  const host = typeof hostname === "string" ? hostname.toLowerCase().replace(/\.$/, "") : "";
  return ENVIRONMENTS[host] || null;
}

function currentConfig() {
  return typeof window === "undefined" ? null : resolveAnalyticsConfig(window.location.hostname);
}

function canUseLocalStorage() {
  try { return typeof window !== "undefined" && typeof window.localStorage !== "undefined"; } catch { return false; }
}

function consentPayload(analyticsStorage) {
  return { analytics_storage: analyticsStorage, ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
}

function ensureGtagShim() {
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== "function") window.gtag = function gtag() { window.dataLayer.push(arguments); };
}

function sendGtagEvent(eventName, params = {}) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return false;
  const config = currentConfig();
  const initializedConfig = window[INITIALIZED_KEY];
  if (!config || !initializedConfig || initializedConfig.measurementId !== config.measurementId) return false;
  window.gtag("event", eventName, { ...params, app_environment: config.appEnvironment });
  return true;
}

function sanitizedLanguagePayload(payload) {
  return Object.fromEntries(Object.entries(payload || {}).filter(([key, value]) => LANGUAGE_FIELDS.has(key) && typeof value === "string" && /^[a-z]{2,3}(?:-[A-Z]{2})?$/i.test(value)));
}

function flushPendingLanguageFallbackEvents() {
  if (!initialized || !hasAnalyticsConsent()) return;
  while (pendingLanguageFallbackEvents.length > 0) sendGtagEvent("language_fallback", pendingLanguageFallbackEvents.shift());
}

export function analyticsEnabled() { return Boolean(currentConfig()); }

export function getAnalyticsConsentStatus() {
  if (!canUseLocalStorage()) return CONSENT_STATUS.unknown;
  try {
    const stored = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    return stored === CONSENT_STATUS.granted || stored === CONSENT_STATUS.denied ? stored : CONSENT_STATUS.unknown;
  } catch { return CONSENT_STATUS.unknown; }
}

export function hasAnalyticsConsent() { return getAnalyticsConsentStatus() === CONSENT_STATUS.granted; }

export function setAnalyticsConsent(granted) {
  const nextStatus = granted ? CONSENT_STATUS.granted : CONSENT_STATUS.denied;
  if (canUseLocalStorage()) {
    try { window.localStorage.setItem(CONSENT_STORAGE_KEY, nextStatus); } catch { /* Continue with in-memory consent for this page. */ }
  }
  if (typeof window !== "undefined" && typeof window.gtag === "function" && currentConfig()) window.gtag("consent", "update", consentPayload(granted ? "granted" : "denied"));
  return nextStatus;
}

export function initializeAnalytics() {
  const config = currentConfig();
  if (!config || !hasAnalyticsConsent()) return false;
  if (window[INITIALIZED_KEY]) {
    initialized = window[INITIALIZED_KEY].measurementId === config.measurementId;
    return false;
  }
  if (initialized) return false;

  ensureGtagShim();
  const existingScripts = [...document.querySelectorAll("script[data-ga4-id]")];
  if (existingScripts.some((script) => script.getAttribute("data-ga4-id") !== config.measurementId)) return false;
  window.gtag("consent", "default", consentPayload("denied"));
  window.gtag("consent", "update", consentPayload("granted"));
  if (!existingScripts.some((script) => script.getAttribute("data-ga4-id") === config.measurementId)) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${config.measurementId}`;
    script.setAttribute("data-ga4-id", config.measurementId);
    document.head.appendChild(script);
  }
  window.gtag("js", new Date());
  window.gtag("config", config.measurementId, { anonymize_ip: true, send_page_view: false });
  window[INITIALIZED_KEY] = config;
  initialized = true;
  flushPendingLanguageFallbackEvents();
  return true;
}

export function trackEvent(eventName, params = {}) {
  if (typeof eventName !== "string" || /tooth|teeth|health|dental|user|email|name/i.test(eventName)) return;
  if (!analyticsEnabled() || !hasAnalyticsConsent()) return;
  const safeParams = Object.fromEntries(Object.entries(params || {}).filter(([key, value]) => SAFE_EVENT_PARAMS.has(key) && ["string", "number", "boolean"].includes(typeof value)));
  sendGtagEvent(eventName, safeParams);
}

export function trackLanguageFallback(payload) {
  if (!analyticsEnabled()) return;
  const safePayload = sanitizedLanguagePayload(payload);
  if (!hasAnalyticsConsent() || !initialized || !sendGtagEvent("language_fallback", safePayload)) pendingLanguageFallbackEvents.push(safePayload);
}
