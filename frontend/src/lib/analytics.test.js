import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const moduleUrl = new URL("./analytics.js", import.meta.url);
let sequence = 0;
async function loadAnalytics(hostname, initialConsent = "granted", existingScripts = []) {
  const dataLayer = [], scripts = [...existingScripts];
  let consent = initialConsent;
  globalThis.window = {
    location: { hostname, href: "https://" + hostname + "/private-token?code=123#secret" },
    localStorage: { getItem: () => consent, setItem: (_key, value) => { consent = value; } },
    dataLayer
  };
  globalThis.document = {
    referrer: "https://example.com/private?token=secret",
    querySelectorAll: () => scripts,
    createElement: () => ({ setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; } }),
    head: { appendChild: script => scripts.push(script) }
  };
  const analytics = await import(moduleUrl.href + "?test=" + sequence++);
  return { ...analytics, dataLayer, scripts };
}
afterEach(() => { delete globalThis.window; delete globalThis.document; });
const events = data => data.filter(args => args[0] === "event");

test("exact hostname routing and unknown hosts disabled", async () => {
  const { resolveAnalyticsConfig } = await loadAnalytics("dev.brushbeats.ca");
  assert.deepEqual(resolveAnalyticsConfig("dev.brushbeats.ca"), { measurementId: "G-GH6EXCTYL4", appEnvironment: "development" });
  assert.deepEqual(resolveAnalyticsConfig("brushbeats.ca"), { measurementId: "G-WENBEFTL9J", appEnvironment: "production" });
  for (const host of ["localhost", "127.0.0.1", "brushbeats.ca.evil.test", "preview.brushbeats.ca", "develop.brushbeats.pages.dev", "www.brushbeats.ca", "constructor", "__proto__"]) assert.equal(resolveAnalyticsConfig(host), null);
});
test("one manual page view, explicit destination, environment, and privacy filtering", async () => {
  const { initializeAnalytics, trackEvent, dataLayer, scripts } = await loadAnalytics("dev.brushbeats.ca");
  assert.equal(initializeAnalytics(), true);
  assert.equal(initializeAnalytics(), false);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /id=G-GH6EXCTYL4$/);
  const config = dataLayer.find(args => args[0] === "config");
  assert.equal(config[1], "G-GH6EXCTYL4");
  assert.equal(config[2].send_page_view, false);
  assert.equal(events(dataLayer).length, 1);
  assert.equal(events(dataLayer)[0][1], "page_view");
  assert.equal(events(dataLayer)[0][2].page_location, "https://dev.brushbeats.ca/");
  assert.equal(events(dataLayer)[0][2].page_referrer, "https://example.com/");
  trackEvent("brushing_started", { duration_seconds: 120, song_title: "private song", top_teeth: 12 });
  assert.deepEqual({ ...events(dataLayer)[1][2] }, { duration_seconds: 120, app_environment: "development", send_to: "G-GH6EXCTYL4" });
  trackEvent("teeth_selected_25_28");
  trackEvent("unregistered_event");
  assert.equal(events(dataLayer).length, 2);
  trackEvent("flossing_started", { duration_seconds: 140 });
  trackEvent("flossing_completed");
  assert.deepEqual(events(dataLayer).slice(2).map(x => x[1]), ["flossing_started", "flossing_completed"]);
});
test("production uses its own measurement ID", async () => {
  const { initializeAnalytics, dataLayer, scripts } = await loadAnalytics("brushbeats.ca");
  assert.equal(initializeAnalytics(), true);
  assert.match(scripts[0].src, /id=G-WENBEFTL9J$/);
  assert.equal(events(dataLayer)[0][2].app_environment, "production");
  assert.equal(events(dataLayer)[0][2].send_to, "G-WENBEFTL9J");
});
test("hostname change cannot redirect an initialized document", async () => {
  const { initializeAnalytics, trackEvent, dataLayer } = await loadAnalytics("dev.brushbeats.ca");
  initializeAnalytics();
  const count = dataLayer.length;
  window.location.hostname = "brushbeats.ca";
  trackEvent("brushing_started");
  assert.equal(initializeAnalytics(), false);
  assert.equal(dataLayer.length, count);
});
test("localhost never loads the tag", async () => {
  const { analyticsEnabled, initializeAnalytics, scripts } = await loadAnalytics("localhost");
  assert.equal(analyticsEnabled(), false);
  assert.equal(initializeAnalytics(), false);
  assert.equal(scripts.length, 0);
});
test("no collection before consent, sanitized language flush, and revocation", async () => {
  const { initializeAnalytics, setAnalyticsConsent, trackLanguageContext, trackEvent, dataLayer, scripts } = await loadAnalytics("dev.brushbeats.ca", "unknown");
  trackLanguageContext({ requested_language: "en-CA", resolved_language: "en", page_path: "/private?code=1" });
  assert.equal(initializeAnalytics(), false);
  assert.equal(scripts.length, 0);
  assert.equal(dataLayer.length, 0);
  assert.equal(setAnalyticsConsent(true), "granted");
  assert.equal(initializeAnalytics(), true);
  assert.deepEqual(events(dataLayer).map(x => x[1]), ["page_view", "language_context"]);
  assert.equal(events(dataLayer)[1][2].page_path, undefined);
  assert.equal(setAnalyticsConsent(false), "denied");
  const count = events(dataLayer).length;
  trackEvent("brushing_started");
  assert.equal(events(dataLayer).length, count);
});
test("refuses a pre-existing conflicting Google tag", async () => {
  const { initializeAnalytics, dataLayer } = await loadAnalytics("dev.brushbeats.ca", "granted", [{ getAttribute: () => "G-WENBEFTL9J" }]);
  assert.equal(initializeAnalytics(), false);
  assert.equal(dataLayer.length, 0);
});
