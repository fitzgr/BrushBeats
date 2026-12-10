import test from "node:test";
import assert from "node:assert/strict";
import { nextRotatingStart, BRUSH_START_SEQUENCE } from "./rotatingStart.js";

function cycle(isFlossing, count) {
  let index = 0;
  return Array.from({ length: count }, () => {
    const step = nextRotatingStart(index, isFlossing);
    index = step.nextIndex;
    return step.segmentKey;
  });
}
test("brush rotation preserves all eight positions", () => {
  assert.deepEqual(cycle(false, 9), [...BRUSH_START_SEQUENCE, BRUSH_START_SEQUENCE[0]]);
});
test("floss rotation visits four distinct jaw and side combinations", () => {
  assert.deepEqual(cycle(true, 5).map(key => key.split("-").slice(1).join("-")),
    ["top-left", "top-right", "bottom-left", "bottom-right", "top-left"]);
  for (let index = 0; index <= 7; index++) {
    assert.ok(nextRotatingStart(index, true).nextIndex < 4);
  }
});
