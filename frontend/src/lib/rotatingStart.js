// Flossing uses one starting area per jaw and side; brushing uses both surfaces.
export const BRUSH_START_SEQUENCE = Object.freeze([
  "back-top-left", "front-top-left", "back-top-right", "front-top-right",
  "back-bottom-left", "front-bottom-left", "back-bottom-right", "front-bottom-right"
]);
const FLOSS_START_SEQUENCE = Object.freeze(BRUSH_START_SEQUENCE.filter((_, index) => index % 2 === 0));

export function nextRotatingStart(index, isFlossing = false) {
  const sequence = isFlossing ? FLOSS_START_SEQUENCE : BRUSH_START_SEQUENCE;
  const safeIndex = Math.min(7, Math.max(0, Math.floor(Number(index) || 0))) % sequence.length;
  return { segmentKey: sequence[safeIndex], nextIndex: (safeIndex + 1) % sequence.length };
}
