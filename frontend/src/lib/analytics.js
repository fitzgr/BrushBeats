import { safePageLocation, sanitizeAnalyticsEvent, sanitizeLanguageEvent } from "./analyticsSanitizer.js";

const CONSENT_STORAGE_KEY = "brushbeats_analytics_consent";
const INITIALIZED_KEY = "__brushBeatsGa4Initialized";
const ENVIRONMENTS = Object.freeze({
  "dev.brushbeats.ca": Object.freeze({ measurementId: "G-GH6EXCTYL4", appEnvironment: "development" }),
  "brushbeats.ca": Object.freeze({ measurementId: "G-WENBEFTL9J", appEnvironment: "production" })
});
const pendingLanguageEvents = new Map();

export function resolveAnalyticsConfig(hostname) {
  const host = typeof hostname === "string" ? hostname.toLowerCase().replace(/\.$/, "") : "";
  return Object.hasOwn(ENVIRONMENTS, host) ? ENVIRONMENTS[host] : null;
}
function currentConfig() {
  return typeof window === "undefined" ? null : resolveAnalyticsConfig(window.location?.hostname);
}
function isInitializedFor(config) {
  return Boolean(config && typeof window !== "undefined" && window[INITIALIZED_KEY]?.measurementId === config.measurementId);
}
function consentPayload(analyticsStorage) {
  return { analytics_storage: analyticsStorage, ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" };
}
export function getAnalyticsConsentStatus() {
  try {
    const stored = typeof window !== "undefined" ? window.localStorage.getItem(CONSENT_STORAGE_KEY) : null;
    return stored === "granted" || stored === "denied" ? stored : "unknown";
  } catch { return "unknown"; }
}
export function hasAnalyticsConsent() { return getAnalyticsConsentStatus() === "granted"; }
export function analyticsEnabled() { return Boolean(currentConfig()); }

export function setAnalyticsConsent(granted) {
  const status = granted ? "granted" : "denied";
  try { window.localStorage.setItem(CONSENT_STORAGE_KEY, status); } catch { return "unknown"; }
  if (!granted) pendingLanguageEvents.clear();
  if (isInitializedFor(currentConfig()) && typeof window.gtag === "function") {
    window.gtag("consent", "update", consentPayload(status));
  }
  return status;
}

function rootLocation(href) {
  const sanitized = safePageLocation(href);
  // Do not expose arbitrary path segments, queries, fragments or URL credentials.
  return sanitized ? new URL(sanitized).origin + "/" : "";
}

function sendEvent(eventName, params = {}) {
  const config = currentConfig();
  if (!isInitializedFor(config) || !hasAnalyticsConsent() || typeof window.gtag !== "function") return false;
  window.gtag("event", eventName, {
    ...params,
    app_environment: config.appEnvironment,
    send_to: config.measurementId
  });
  return true;
}
function flushLanguageEvents() {
  for (const [name, params] of pendingLanguageEvents) {
    if (sendEvent(name, params)) pendingLanguageEvents.delete(name);
  }
}

export function initializeAnalytics() {
  const config = currentConfig();
  if (!config || !hasAnalyticsConsent() || typeof document === "undefined") return false;
  // An existing document-level initialization cannot change destinations.
  if (window[INITIALIZED_KEY]) return false;
  const scripts = [...document.querySelectorAll("script[data-ga4-id], script[src*='googletagmanager.com/gtag/js'], script[src*='googletagmanager.com/gtm.js']")];
  if (scripts.some(script => script.getAttribute("data-ga4-id") !== config.measurementId)) return false;

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== "function") window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag("consent", "default", consentPayload("denied"));
  window.gtag("consent", "update", consentPayload("granted"));
  const location = rootLocation(window.location.href) || "https://" + window.location.hostname + "/";
  const referrer = rootLocation(document.referrer);
  const page = { page_location: location, page_referrer: referrer, page_title: "BrushBeats", app_environment: config.appEnvironment };
  window.gtag("set", page);
  if (!scripts.length) {
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + config.measurementId;
    script.setAttribute("data-ga4-id", config.measurementId);
    document.head.appendChild(script);
  }
  window.gtag("js", new Date());
  window.gtag("config", config.measurementId, { anonymize_ip: true, send_page_view: false, ...page });
  window[INITIALIZED_KEY] = config;
  // Explicitly send one consented page view; never also enable automatic config page views.
  sendEvent("page_view", page);
  flushLanguageEvents();
  return true;
}
export function getAnalyticsDiagnostics() {
  const config = currentConfig();
  return { configured: Boolean(config), measurementId: config?.measurementId ?? null, environment: config?.appEnvironment ?? null,
    consent: getAnalyticsConsentStatus(), initialized: isInitializedFor(config) };
}
export function trackEvent(eventName, params = {}) {
  const event = sanitizeAnalyticsEvent(eventName, params);
  if (event) sendEvent(event.name, event.params);
}
function trackLanguage(type, payload) {
  if (!analyticsEnabled() || getAnalyticsConsentStatus() === "denied") return;
  const event = sanitizeLanguageEvent(type, payload);
  if (!event) return;
  if (!sendEvent(event.name, event.params)) pendingLanguageEvents.set(event.name, event.params);
}
export function trackLanguageFallback(payload) { trackLanguage("language_fallback", payload); }
export function trackLanguageContext(payload) { trackLanguage("language_context", payload); }
