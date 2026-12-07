import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMetronomeBpm, chooseMetronomeReason, advanceLocalClock, shouldWatchPlayback } from "./offlineMetronome.js";

test("fallback detects offline browser and stalled/unavailable playback even on Wi-Fi", () => {
  assert.equal(chooseMetronomeReason({ online: false, hasVideo: true }), "offline");
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: true }), null);
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: true, stalled: true }), "video-unavailable");
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: true, videoFailed: true }), "video-unavailable");
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: false }), "no-video");
});
test("local time continues from existing progress and cannot overshoot", () => {
  assert.equal(advanceLocalClock(37.5, 250, 120), 37.75);
  assert.equal(advanceLocalClock(119.9, 250, 120), 120);
  assert.equal(advanceLocalClock(37.5, -10, 120), 37.5);
});
test("metronome uses selected BPM and watches only active guide phases", () => {
  assert.equal(normalizeMetronomeBpm(113), 113);
  assert.equal(normalizeMetronomeBpm(0), 120);
  assert.equal(normalizeMetronomeBpm(Infinity), 120);
  for (const phase of ["awaitingPlayback", "countdown", "running"]) assert.equal(shouldWatchPlayback(phase), true);
  for (const phase of ["paused", "idle", "complete"]) assert.equal(shouldWatchPlayback(phase), false);
});
