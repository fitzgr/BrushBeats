import { normalizeFlossEdgeSeconds, normalizeFlossFocusAdjustmentSeconds } from "./brushingTimeline.js";

export function normalizeFlossingSettings(settings = {}) {
  return {
    flossSecondsPerEdge: normalizeFlossEdgeSeconds(settings.flossSecondsPerEdge),
    flossFocusAdjustmentSeconds: normalizeFlossFocusAdjustmentSeconds(settings.flossFocusAdjustmentSeconds)
  };
}
