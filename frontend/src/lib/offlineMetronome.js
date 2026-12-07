export function normalizeMetronomeBpm(value){const bpm=Number(value);return Number.isFinite(bpm)&&bpm>0?Math.min(300,Math.max(30,bpm)):120;}

export function chooseMetronomeReason({online,hasVideo,stalled=false,videoFailed=false}){if(online===false)return "offline";if(!hasVideo)return "no-video";if(stalled||videoFailed)return "video-unavailable";return null;}

export function advanceLocalClock(elapsed,deltaMs,total){return Math.min(total,Math.max(0,elapsed)+Math.max(0,deltaMs)/1000);}

export function shouldWatchPlayback(phase){return ["awaitingPlayback","countdown","running"].includes(phase);}

export const PLAYBACK_STALL_MS = 8000;

// Generated tones only; no media downloads or external requests.
export function createLocalMetronome(browser = window) {
  let context = null;
  let interval = null;
  let scheduled = new Set();
  let nextBeat = 0;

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

  function stop() {
    if (interval !== null) browser.clearInterval(interval);
    interval = null;
    for (const oscillator of scheduled) {
      try { oscillator.stop(); } catch { /* already ended */ }
    }
    scheduled.clear();
  }

  function start(value) {
    stop();
    if (!context || context.state === "closed") return;
    const period = 60 / normalizeMetronomeBpm(value);
    nextBeat = context.currentTime + 0.025;
    function schedule() {
      if (context.state !== "running") return;
      if (nextBeat < context.currentTime) nextBeat = context.currentTime + 0.025;
      while (nextBeat < context.currentTime + 0.1) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 950;
        gain.gain.setValueAtTime(0.0001, nextBeat);
        gain.gain.exponentialRampToValueAtTime(0.24, nextBeat + 0.004);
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
        nextBeat += period;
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

  return { unlock, start, stop, close };
}
