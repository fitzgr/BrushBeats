import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMetronomeBpm, chooseMetronomeReason, advanceLocalClock, shouldWatchPlayback, createLocalMetronome, getMetronomeBeatPhase, getMetronomeBeatState, getMetronomeOrbPosition } from "./offlineMetronome.js";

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

test("visual beat works without Web Audio and resets on stop", () => {
  let time = 1000;
  const metronome = createLocalMetronome({ performance: { now: () => time } });
  metronome.unlock();
  metronome.start(120);
  assert.equal(metronome.getBeatPhase(), null);
  time = 1025;
  assert.equal(metronome.getBeatPhase(), 0);
  time = 1275;
  assert.equal(metronome.getBeatPhase(), 0.5);
  time = 1525;
  assert.equal(metronome.getBeatPhase(), 0);
  metronome.stop();
  assert.equal(metronome.getBeatPhase(), null);
  metronome.start(100);
  time = 1850;
  assert.equal(metronome.getBeatPhase(), 0.5);
  assert.equal(getMetronomeBeatPhase(10, null, 500), null);
});

test("audio scheduling and visual pulse share beat origin", () => {
  let time = 1000;
  let schedule;
  const starts = [];
  class AudioContext {
    state = "running";
    get currentTime() { return time / 1000; }
    destination = {};
    createOscillator() { return { frequency: {}, connect() {}, disconnect() {}, start(at) { starts.push(at); }, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  }
  const metronome = createLocalMetronome({ performance: { now: () => time }, AudioContext, setInterval(fn) { schedule = fn; return 1; }, clearInterval() {} });
  metronome.unlock();
  metronome.start(120);
  assert.ok(Math.abs(starts[0] - 1.025) < 0.000001);
  time = 1025;
  assert.equal(metronome.getBeatPhase(), 0);
  time = 1450;
  schedule();
  assert.ok(Math.abs(starts[1] - 1.525) < 0.000001);
  time = 1525;
  assert.equal(metronome.getBeatPhase(), 0);
  metronome.stop();
});

test("visual cue follows opposite jaw and makes room for positioning cues", () => {
  assert.deepEqual(getMetronomeOrbPosition("bottom"), { x: 180, y: 125 });
  assert.deepEqual(getMetronomeOrbPosition("top"), { x: 180, y: 295 });
  assert.deepEqual(getMetronomeOrbPosition("top", true), { x: 252, y: 295 });
});

test("manual offline mode overrides video availability without changing automatic fallback", () => {
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: true, manual: true }), "manual");
  assert.equal(chooseMetronomeReason({ online: false, hasVideo: true, manual: true }), "manual");
  assert.equal(chooseMetronomeReason({ online: true, hasVideo: true, manual: false }), null);
  assert.equal(chooseMetronomeReason({ online: false, hasVideo: true, manual: false }), "offline");
});

test("sound toggle preserves visual clock and cancels scheduled tones", () => {
  let time = 1000;
  let tick;
  const starts = [];
  const stops = [];
  class AudioContext {
    state = "running";
    get currentTime() { return time / 1000; }
    destination = {};
    createOscillator() { return { frequency: {}, connect() {}, disconnect() {}, start(at) { starts.push(at); }, stop(at) { stops.push(at); } }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
  }
  const m = createLocalMetronome({ performance: { now: () => time }, AudioContext, setInterval(fn) { tick = fn; return 1; }, clearInterval() {} });
  m.unlock();
  m.start(120);
  assert.equal(starts.length, 1);
  m.setSoundEnabled(false);
  assert.ok(stops.includes(undefined));
  time = 1275;
  tick();
  assert.equal(m.getBeatPhase(), 0.5);
  assert.equal(starts.length, 1);
  m.setSoundEnabled(true);
  time = 1450;
  tick();
  assert.equal(starts.length, 2);
  assert.ok(Math.abs(starts[1] - 1.525) < 0.000001);
  m.stop();
  m.setSoundEnabled(false);
  m.start(120);
  time = 1725;
  tick();
  assert.equal(starts.length, 2);
  assert.equal(m.getBeatPhase(), 0.5);
  m.stop();
});

test("four-beat measure accents beat one without changing tempo, even while muted", () => {
  let time = 1000;
  let tick;
  const tones = [];
  const gains = [];
  class AudioContext {
    state = "running";
    get currentTime() { return time / 1000; }
    destination = {};
    createOscillator() {
      const frequency = {};
      return { frequency, connect() {}, disconnect() {}, start(at) { tones.push({ at, frequency: frequency.value }); }, stop() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime(value) { if (value > 0.01) gains.push(value); } }, connect() {}, disconnect() {} };
    }
  }
  const m = createLocalMetronome({ performance: { now: () => time }, AudioContext, setInterval(fn) { tick = fn; return 1; }, clearInterval() {} });
  m.unlock();
  m.start(120);
  assert.equal(m.getBeatState(), null);
  for (let i = 0; i < 5; i++) {
    time = 1025 + i * 500 - 50;
    if (i > 0) tick();
    time = 1025 + i * 500;
    assert.deepEqual(m.getBeatState(), { phase: 0, downbeat: i % 4 === 0 });
  }
  assert.equal(tones.length, 5);
  assert.deepEqual(tones.map(tone => tone.frequency), [1100, 950, 950, 950, 1100]);
  assert.deepEqual(gains, [0.30, 0.19, 0.19, 0.19, 0.30]);
  tones.forEach((tone, i) => assert.ok(Math.abs(tone.at - (1.025 + i * 0.5)) < 0.000001));
  m.setSoundEnabled(false);
  time = 3525;
  tick();
  assert.deepEqual(m.getBeatState(), { phase: 0, downbeat: false });
  time = 5025;
  tick();
  assert.deepEqual(m.getBeatState(), { phase: 0, downbeat: true });
  assert.equal(tones.length, 5);
  m.stop();
  assert.equal(m.getBeatState(), null);
  assert.equal(getMetronomeBeatState(1250, 1000, 500).phase, 0.5);
});
