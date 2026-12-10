import test from "node:test";
import assert from "node:assert/strict";
import { FLOSSING_SLIDERS, formatFlossingSliderValue, getFlossingSliderMarks, getFlossingSliderPosition } from "./flossingSliderConfig.js";

test("floss timing scales allow tenths with whole-second shortcuts and retain the existing ranges and defaults", () => {
  const [edge, focus] = FLOSSING_SLIDERS;
  assert.deepEqual([edge.min, edge.max, edge.step], [2, 6, 0.1]);
  assert.deepEqual(getFlossingSliderMarks(edge).map(value => formatFlossingSliderValue(value, edge)), ["2s", "3s", "4s", "5s", "6s"]);
  assert.deepEqual([focus.min, focus.max, focus.step], [0, 5, 0.1]);
  assert.deepEqual(getFlossingSliderMarks(focus).map(value => formatFlossingSliderValue(value, focus)), ["+0s", "+1s", "+2s", "+3s", "+4s", "+5s"]);
  assert.equal(formatFlossingSliderValue(3, edge), "3s");
  assert.equal(formatFlossingSliderValue(3.7, edge), "3.7s");
  assert.equal(formatFlossingSliderValue(1.4, focus), "+1.4s");
  assert.equal(formatFlossingSliderValue(2, focus), "+2s");
});

test("tick labels map to the slider's full track range", () => {
  const [edge, focus] = FLOSSING_SLIDERS;
  assert.equal(getFlossingSliderPosition(edge.min, edge), 0);
  assert.equal(getFlossingSliderPosition(4, edge), 50);
  assert.ok(Math.abs(getFlossingSliderPosition(3.7, edge) - 42.5) < 1e-9);
  assert.equal(getFlossingSliderPosition(edge.max, edge), 100);
  assert.equal(getFlossingSliderPosition(focus.min, focus), 0);
  assert.equal(getFlossingSliderPosition(3, focus), 60);
  assert.equal(getFlossingSliderPosition(focus.max, focus), 100);
});
