import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFlossingSettings } from "./flossingSettings.js";

test("whole-second floss settings survive preference serialization and reload", () => {
  const normalizedForSave = normalizeFlossingSettings({
    flossSecondsPerEdge: 5,
    flossFocusAdjustmentSeconds: 4
  });
  const reloaded = JSON.parse(JSON.stringify({
    unrelatedPreference: "preserved",
    ...normalizedForSave
  }));

  assert.equal(reloaded.unrelatedPreference, "preserved");
  assert.deepEqual(normalizeFlossingSettings(reloaded), normalizedForSave);
});

test("legacy half-second timing preferences migrate to the nearest whole second", () => {
  assert.deepEqual(normalizeFlossingSettings({
    flossSecondsPerEdge: 4.5,
    flossFocusAdjustmentSeconds: 2.5
  }), {
    flossSecondsPerEdge: 5,
    flossFocusAdjustmentSeconds: 3
  });
});


test("first-use pace is four seconds and every saved pace is preserved", () => {
  assert.equal(normalizeFlossingSettings().flossSecondsPerEdge, 4);
  assert.equal(normalizeFlossingSettings({ flossSecondsPerEdge: null }).flossSecondsPerEdge, 4);
  for (const seconds of [2, 3, 4, 5, 6]) {
    const saved = JSON.parse(JSON.stringify(normalizeFlossingSettings({ flossSecondsPerEdge: seconds })));
    assert.equal(normalizeFlossingSettings(saved).flossSecondsPerEdge, seconds);
  }
});
