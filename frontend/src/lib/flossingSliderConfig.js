export const FLOSSING_SLIDERS = Object.freeze([
  Object.freeze({ id: "floss-edge", min: 2, max: 6, step: 0.1, markStep: 1, prefix: "", suffix: "s" }),
  Object.freeze({ id: "floss-focus", min: 0, max: 5, step: 0.1, markStep: 1, prefix: "+", suffix: "s" })
]);

export function getFlossingSliderMarks({ min, max, step, markStep = step }) {
  const count = Math.floor((max - min) / markStep);
  return Array.from({ length: count + 1 }, (_, index) => min + index * markStep);
}

export function getFlossingSliderPosition(value, { min, max }) {
  return max === min ? 0 : ((value - min) / (max - min)) * 100;
}

export function formatFlossingSliderValue(value, { prefix = "", suffix = "s" } = {}) {
  return `${prefix}${value}${suffix}`;
}
