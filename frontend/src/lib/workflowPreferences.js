// Keep each guide's preferences (and its rotation/alternate progress) separate.
export function normalizeWorkflowPreferences(snapshot = {}) {
  snapshot = snapshot && typeof snapshot === "object" ? snapshot : {};
  const legacy = {
    rotatingStartEnabled: Boolean(snapshot.rotatingStartEnabled),
    rotatingStartIndex: Math.min(7, Math.max(0, Math.floor(Number(snapshot.rotatingStartIndex) || 0))),
    extendEnabled: snapshot.extendPreferenceVersion === 2 ? snapshot.extendEnabled !== false : true,
    offlineModeEnabled: Boolean(snapshot.offlineModeEnabled),
    brainChallengeEnabled: Boolean(snapshot.brainChallengeEnabled),
    brainChallengeNextHand: snapshot.brainChallengeNextHand === "left" ? "left" : "right"
  };
  const normalize = (value = {}) => {
    value = value && typeof value === "object" ? value : {};
    return {
    rotatingStartEnabled: Boolean(value.rotatingStartEnabled ?? legacy.rotatingStartEnabled),
    rotatingStartIndex: Math.min(7, Math.max(0, Math.floor(Number(value.rotatingStartIndex ?? legacy.rotatingStartIndex) || 0))),
    extendEnabled: Boolean(value.extendEnabled ?? legacy.extendEnabled),
    offlineModeEnabled: Boolean(value.offlineModeEnabled ?? legacy.offlineModeEnabled),
    brainChallengeEnabled: Boolean(value.brainChallengeEnabled ?? legacy.brainChallengeEnabled),
    brainChallengeNextHand: (value.brainChallengeNextHand ?? legacy.brainChallengeNextHand) === "left" ? "left" : "right"
    };
  };
  return { floss: normalize(snapshot.workflowPreferences?.floss), brush: normalize(snapshot.workflowPreferences?.brush) };
}
export function updateWorkflowPreference(preferences, activity, field, value) {
  const key = activity === "floss" ? "floss" : "brush";
  return { ...preferences, [key]: { ...preferences[key], [field]: value } };
}
