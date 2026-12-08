export function normalizeMetronomeBpm(value){const bpm=Number(value);return Number.isFinite(bpm)&&bpm>0?Math.min(300,Math.max(30,bpm)):120;}

export function chooseMetronomeReason({online,hasVideo,stalled=false,videoFailed=false,manual=false}){if(manual)return "manual";if(online===false)return "offline";if(!hasVideo)return "no-video";if(stalled||videoFailed)return "video-unavailable";return null;}

export function advanceLocalClock(elapsed,deltaMs,total){return Math.min(total,Math.max(0,elapsed)+Math.max(0,deltaMs)/1000);}

export function shouldWatchPlayback(phase){return ["awaitingPlayback","countdown","running"].includes(phase);}

export const PLAYBACK_STALL_MS = 8000;

// Audio and visual cues share one monotonic beat origin.
export function getMetronomeBeatPhase(now, origin, periodMs) {
  if (origin === null || now < origin || !(periodMs > 0)) return null;
  return ((now - origin) % periodMs) / periodMs;
}

export function isMetronomeDownbeat(beatIndex) {
  return beatIndex % 4 === 0;
}

export function getMetronomeBeatState(now, origin, periodMs) {
  const phase = getMetronomeBeatPhase(now, origin, periodMs);
  if (phase === null) return null;
  const beatIndex = Math.floor((now - origin) / periodMs);
  return { phase, downbeat: isMetronomeDownbeat(beatIndex) };
}

export function getMetronomeOrbPosition(activeJaw, offsetForCue = false) {
  return { x: offsetForCue ? 252 : 180, y: activeJaw === "bottom" ? 125 : 295 };
}

// Choose a whole number of beats for the normal tooth/edge duration.
export function deriveOfflineBpm(secondsPerAction, targetBpm) {
  const seconds = Number(secondsPerAction);
  const target = normalizeMetronomeBpm(targetBpm);
  if (!(seconds > 0) || !Number.isFinite(seconds)) return target;
  const min = Math.max(1, Math.ceil(seconds * 30 / 60));
  const max = Math.floor(seconds * 300 / 60);
  if (max < min) return target;
  const beats = Math.min(max, Math.max(min, Math.round(seconds * target / 60)));
  return normalizeMetronomeBpm(60 * beats / seconds);
}

// End the countdown exactly on an accented beat without changing its duration.
export function getCountdownBeatAnchor(seconds, bpm) {
  const remaining = Math.max(0, Number(seconds) || 0);
  const bar = 4 * 60 / normalizeMetronomeBpm(bpm);
  const routineOrigin = Math.ceil(remaining / bar) * bar;
  return { routineOrigin, offset: Math.max(0, routineOrigin - remaining) };
}

// Keep the existing clinical timeline and map its boundaries onto one beat grid.
// Round cumulative boundaries (rather than each duration) to prevent drift.
export function buildOfflineBeatGrid(timeline, bpm) {
  const period = 60 / normalizeMetronomeBpm(bpm);
  let previousBeat = 0;
  return timeline.filter(entry => entry.endsAt > entry.startsAt).map(entry => {
    const nextBeat = Math.max(previousBeat + 1, Math.round(entry.endsAt / period));
    const mapped = {
      nominalStart: entry.startsAt, nominalEnd: entry.endsAt,
      gridStart: previousBeat * period, gridEnd: nextBeat * period
    };
    previousBeat = nextBeat;
    return mapped;
  });
}

function mapBeatGrid(grid, seconds, sourceStart, sourceEnd, targetStart, targetEnd) {
  if (!grid.length) return Math.max(0, seconds);
  if (seconds <= 0) return 0;
  const entry = grid.find(item => seconds < item[sourceEnd]);
  if (!entry) return grid.at(-1)[targetEnd];
  const fraction = Math.max(0, Math.min(1, (seconds - entry[sourceStart]) / (entry[sourceEnd] - entry[sourceStart])));
  return entry[targetStart] + fraction * (entry[targetEnd] - entry[targetStart]);
}
export function nominalToBeatGrid(grid, seconds) {
  return mapBeatGrid(grid, seconds, "nominalStart", "nominalEnd", "gridStart", "gridEnd");
}
export function beatGridToNominal(grid, seconds) {
  return mapBeatGrid(grid, seconds, "gridStart", "gridEnd", "nominalStart", "nominalEnd");
}

// Generated tones only; no media downloads or external requests.
export function createLocalMetronome(browser = window) {
  let context = null;
  let interval = null;
  let scheduled = new Set();
  let soundEnabled = true;
  let beatOrigin = null;
  let periodMs = 500;
  let nextBeatIndex = 0;
  let resumeAt = null;
  let resumeOffset = 0;
  const now = () => browser.performance.now();
  const getBeatState = () => resumeAt !== null && now() >= resumeAt ? getMetronomeBeatState(now(), beatOrigin, periodMs) : null;
  const getBeatPhase = () => getBeatState()?.phase ?? null;
  const getElapsedSeconds = () => beatOrigin === null ? null : Math.max(resumeOffset, (now() - beatOrigin) / 1000);

  function unlock() {
    try {
      const AudioContext = browser.AudioContext || browser.webkitAudioContext;
      if (!AudioContext) return;
      if (!context || context.state === "closed") context = new AudioContext();
      if (context.state !== "running") void context.resume().catch(() => {});
    } catch {
      // The visual guide and clock still work if browser audio is unavailable.
    }
  }

  function cancelScheduledTones() {
    for (const oscillator of scheduled) {
      try { oscillator.stop(); } catch { /* already ended */ }
    }
    scheduled.clear();
  }

  function setSoundEnabled(enabled) {
    soundEnabled = Boolean(enabled);
    if (!soundEnabled) cancelScheduledTones();
  }

  function stop() {
    if (interval !== null) browser.clearInterval(interval);
    interval = null;
    beatOrigin = null;
    resumeAt = null;
    resumeOffset = 0;
    cancelScheduledTones();
  }

  function start(value, offsetSeconds = 0) {
    stop();
    periodMs = 60000 / normalizeMetronomeBpm(value);
    resumeOffset = Math.max(0, Number(offsetSeconds) || 0);
    resumeAt = now() + 25;
    beatOrigin = resumeAt - resumeOffset * 1000;
    nextBeatIndex = Math.max(0, Math.ceil((resumeOffset * 1000 - 0.000001) / periodMs));
    // Keep the visual clock running even when Web Audio is unavailable.
    if (typeof browser.setInterval !== "function") return;
    function schedule() {
      if (!soundEnabled || !context || context.state !== "running") return;
      const wallTime = now();
      const audioTime = context.currentTime;
      nextBeatIndex = Math.max(nextBeatIndex, Math.ceil((wallTime - beatOrigin) / periodMs));
      while (beatOrigin + nextBeatIndex * periodMs < wallTime + 100) {
        const nextBeat = audioTime + Math.max(0, (beatOrigin + nextBeatIndex * periodMs - wallTime) / 1000);
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        const downbeat = isMetronomeDownbeat(nextBeatIndex);
        oscillator.frequency.value = downbeat ? 1100 : 950;
        gain.gain.setValueAtTime(0.0001, nextBeat);
        gain.gain.exponentialRampToValueAtTime(downbeat ? 0.30 : 0.19, nextBeat + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, nextBeat + 0.055);
        oscillator.connect(gain);
        gain.connect(context.destination);
        scheduled.add(oscillator);
        oscillator.onended = () => {
          scheduled.delete(oscillator);
          oscillator.disconnect();
          gain.disconnect();
        };
        oscillator.start(nextBeat);
        oscillator.stop(nextBeat + 0.06);
        nextBeatIndex += 1;
      }
    }
    schedule();
    interval = browser.setInterval(schedule, 25);
  }

  function close() {
    stop();
    if (context && context.state !== "closed") void context.close().catch(() => {});
    context = null;
  }

  return { unlock, start, stop, close, getBeatPhase, getBeatState, getElapsedSeconds, setSoundEnabled };
}
