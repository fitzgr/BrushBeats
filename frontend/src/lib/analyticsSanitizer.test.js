import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeAnalyticsEvent, sanitizeLanguageEvent, safePageLocation, appEnvironment
} from "./analyticsSanitizer.js";

test("GA4 events never expose identities, songs, browser URLs or dental profile data", () => {
  const event = sanitizeAnalyticsEvent("phase3_active_user_switched", {
    household_id: "household-secret", user_id: "user-secret"
  });
  assert.deepEqual(event, { name: "phase3_active_user_switched", params: {} });

  const selected = sanitizeAnalyticsEvent("song_selected", {
    title: "Treasure", artist: "Bruno Mars", source: "favorites",
    email: "user@example.com", household_id: "123"
  });
  assert.deepEqual(selected, { name: "song_selected", params: { source: "favorites" } });

  assert.deepEqual(sanitizeAnalyticsEvent("bpm_calculated", {
    top_teeth: 14, bottom_teeth: 14, search_bpm: 118
  }), { name: "bpm_calculated", params: {} });

  assert.equal(sanitizeAnalyticsEvent("nonexistent_event", { email: "user@example.com" }), null);
});

test("track only bounded numeric, boolean and low-cardinality values", () => {
  assert.deepEqual(sanitizeAnalyticsEvent("brushing_started", {
    extend_enabled: true, duration_seconds: 123.4, song_title: "Private"
  }), { name: "brushing_started", params: { extend_enabled: true, duration_seconds: 123 } });
  assert.deepEqual(sanitizeAnalyticsEvent("workflow_step_view", {
    step: "https://example.com/?auth=secret"
  }), { name: "workflow_step_view", params: {} });
});

test("language analytics drops referrer, full URL, and verbose browser languages", () => {
  const event = sanitizeLanguageEvent("language_context", {
    requested_language: "en-CA", resolved_language: "en",
    did_fallback: false, match_type: "regional_match",
    browser_languages: "en-CA,fr-CA", page_path: "/?token=secret"
  });
  assert.deepEqual(event, {
    name: "language_context",
    params: { requested_language: "en", resolved_language: "en", did_fallback: false, match_type: "regional_match" }
  });
  assert.equal(sanitizeLanguageEvent("language_context", { requested_language: "sensitive@email.com" }).params.requested_language,"unknown");
});

test("page locations never contain verification codes, query strings or hashes", () => {
  assert.equal(safePageLocation("https://brushbeats.ca/?videoId=abc&code=123#secret"), "https://brushbeats.ca/");
  assert.equal(safePageLocation("https://fitzgr.github.io/BrushBeats-dev/?token=abc"), "https://fitzgr.github.io/BrushBeats-dev/");
  assert.equal(safePageLocation("javascript:alert(1)"), null);
  assert.equal(appEnvironment("production"), "production");
  assert.equal(appEnvironment("unknown"), "development");
});

test("tooth-specific analytics are not allowed, including previously grouped ranges", () => {
  for (const event of ["teeth_selected_01_20", "teeth_selected_21_24", "teeth_selected_25_28", "teeth_selected_29_32", "tooth_selected"]) {
    assert.equal(sanitizeAnalyticsEvent(event, { age: 63, email: "person@example.com", tooth_count: 28 }), null);
  }
  assert.deepEqual(sanitizeAnalyticsEvent("flossing_started", { duration_seconds: 120, top_teeth: 14, song_title: "private" }), { name: "flossing_started", params: { duration_seconds: 120 } });
  assert.deepEqual(sanitizeAnalyticsEvent("flossing_completed"), { name: "flossing_completed", params: {} });
  assert.deepEqual(sanitizeAnalyticsEvent("flossing_resumed", { remaining_seconds: 75, tooth_count: 28 }), { name: "flossing_resumed", params: { remaining_seconds: 75 } });
  assert.deepEqual(sanitizeAnalyticsEvent("flossing_reset", { duration_seconds: 120, tooth_count: 28 }), { name: "flossing_reset", params: { duration_seconds: 120 } });
  assert.deepEqual(sanitizeAnalyticsEvent("song_playback_finished_during_flossing", { song_title: "private" }), { name: "song_playback_finished_during_flossing", params: {} });
  assert.deepEqual(sanitizeAnalyticsEvent("song_selected", { source: "private-user-slug" }), { name: "song_selected", params: {} });
});

test("routine reminder analytics allow only aggregate choices and counts", () => {
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_settings_opened", {
    entry_point: "completion_prompt", slot_count: 3, configured_count: 2, enabled_count: 1,
    reminder_message: "Private health detail", user_id: "user-secret", household_id: "household-secret"
  }), {
    name: "routine_reminder_settings_opened",
    params: { entry_point: "completion_prompt", slot_count: 3, configured_count: 2, enabled_count: 1 }
  });
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_removed", {
    slot_count: 1, configured_count: 1, enabled_count: 1, removed_configured: true,
    message: "private", morningEnd: "09:30"
  }), {
    name: "routine_reminder_removed",
    params: { slot_count: 1, configured_count: 1, enabled_count: 1, removed_configured: true }
  });
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_frequency_changed", {
    frequency: "morning", morningEnd: "09:30", slot_count: 1
  }), { name: "routine_reminder_frequency_changed", params: { frequency: "morning", slot_count: 1 } });
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminder_frequency_changed", {
    frequency: "private-user-value", slot_count: 1
  }), { name: "routine_reminder_frequency_changed", params: { slot_count: 1 } });
  assert.deepEqual(sanitizeAnalyticsEvent("routine_reminders_shown", {
    shown_count: 2, messages: ["private"], schedule_time: "20:30"
  }), { name: "routine_reminders_shown", params: { shown_count: 2 } });
});
