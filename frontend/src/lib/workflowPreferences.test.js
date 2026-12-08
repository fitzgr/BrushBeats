import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorkflowPreferences, updateWorkflowPreference } from "./workflowPreferences.js";

test("migrate shared preferences to both guides, preserving explicit Extend off", () => {
  const p = normalizeWorkflowPreferences({ rotatingStartEnabled: true, rotatingStartIndex: 3, extendEnabled: false, extendPreferenceVersion: 2, brainChallengeEnabled: true, brainChallengeNextHand: "left" });
  assert.deepEqual(p.floss, p.brush);
  assert.notEqual(p.floss, p.brush);
  assert.equal(p.brush.extendEnabled, false);
  assert.equal(p.floss.offlineModeEnabled, false);
  assert.equal(p.floss.brainChallengeNextHand, "left");
  assert.equal(normalizeWorkflowPreferences({extendEnabled:false}).brush.extendEnabled,true);
});
test("each guide keeps its own options and progression after a storage round trip", () => {
  let p = normalizeWorkflowPreferences();
  for (const [field, value] of Object.entries({rotatingStartEnabled:true, rotatingStartIndex:5, extendEnabled:false, offlineModeEnabled:true, brainChallengeEnabled:true, brainChallengeNextHand:"left"})) p = updateWorkflowPreference(p, "floss", field, value);
  const restored = normalizeWorkflowPreferences(JSON.parse(JSON.stringify({workflowPreferences:p})));
  assert.deepEqual(restored,p);
  assert.equal(restored.brush.offlineModeEnabled,false);
  assert.equal(restored.brush.rotatingStartIndex,0);
  assert.equal(restored.brush.extendEnabled,true);
  assert.equal(restored.brush.brainChallengeEnabled,false);
});
