import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const moduleUrl = new URL("./analytics.js", import.meta.url);
let callSequence = 0;

async function loadAnalytics(hostname) {
  const dataLayer = [];
  const scripts = [];
  globalThis.window = {
    location: { hostname },
    localStorage: { getItem: () => "granted", setItem: () => {} },
    dataLayer
  };
  globalThis.document = {
    querySelectorAll: () => scripts,
    createElement: () => ({ setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; } }),
    head: { appendChild: (script) => scripts.push(script) }
  };
  const analytics = await import(`${moduleUrl.href}?test=${callSequence++}`);
  return { ...analytics, dataLayer, scripts };
}

afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
});

test("routes only recognized production and development hostnames", async () => {
  const { resolveAnalyticsConfig } = await loadAnalytics("dev.brushbeats.ca");
  assert.deepEqual(resolveAnalyticsConfig("dev.brushbeats.ca"), { measurementId: "G-GH6EXCTYL4", appEnvironment: "development" });
  assert.deepEqual(resolveAnalyticsConfig("brushbeats.ca"), { measurementId: "G-WENBEFTL9J", appEnvironment: "production" });
  for (const host of ["localhost", "127.0.0.1", "brushbeats.ca.evil.test", "preview.brushbeats.ca"]) assert.equal(resolveAnalyticsConfig(host), null);
});

test("initializes once on the selected stream, disables automatic views and tags events with environment", async () => {
  const { initializeAnalytics, trackEvent, dataLayer, scripts } = await loadAnalytics("dev.brushbeats.ca");
  assert.equal(initializeAnalytics(), true);
  assert.equal(initializeAnalytics(), false);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /id=G-GH6EXCTYL4$/);
  const config = dataLayer.find((args) => args[0] === "config");
  assert.equal(config[1], "G-GH6EXCTYL4");
  assert.equal(config[2].send_page_view, false);
  trackEvent("brushing_started", { duration_seconds: 120, song_title: "private song", top_teeth: 12 });
  const event = dataLayer.find((args) => args[0] === "event");
  assert.deepEqual({ ...event[2] }, { duration_seconds: 120, app_environment: "development" });
  trackEvent("teeth_selected_25_28");
  assert.equal(dataLayer.filter((args) => args[0] === "event").length, 1);
});

test("does not send events after hostname changes to a different property", async () => {
  const { initializeAnalytics, trackEvent, dataLayer } = await loadAnalytics("dev.brushbeats.ca");
  initializeAnalytics();
  const countBefore = dataLayer.length;
  window.location.hostname = "brushbeats.ca";
  trackEvent("brushing_started");
  assert.equal(dataLayer.length, countBefore);
});

test("localhost stays disabled and does not load a Google tag", async () => {
  const { analyticsEnabled, initializeAnalytics, scripts } = await loadAnalytics("localhost");
  assert.equal(analyticsEnabled(), false);
  assert.equal(initializeAnalytics(), false);
  assert.equal(scripts.length, 0);
});
