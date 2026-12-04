import test from "node:test";
import assert from "node:assert/strict";
import { restoreHouseholdOnDevice } from "./restoreHouseholdOnDevice.js";

function createDevice(households = [], members = []) {
  const householdRecords = new Map(households.map((item) => [item.householdId, item]));
  const memberRecords = new Map(members.map((item) => [item.userId, item]));
  const calls = [];
  let selectedHouseholdId = null;
  const deps = {
    getHousehold: async (id) => householdRecords.get(id) || null,
    hydrateHousehold: async (id) => {
      calls.push(["hydrate", id]);
      return { ok: false };
    },
    getUsersByHousehold: async (id) => [...memberRecords.values()].filter((item) => item.householdId === id),
    selectLocalHousehold: async (id) => { selectedHouseholdId = id; },
    setActiveUser: async (userId, householdId) => calls.push(["activate", userId, householdId]),
    setAppSetting: async (key, value) => calls.push(["setting", key, value])
  };
  return {
    deps,
    calls,
    householdRecords,
    memberRecords,
    get selectedHouseholdId() { return selectedHouseholdId; }
  };
}

test("restoring an existing household selects its current local copy without hydrating or syncing", async () => {
  const local = createDevice(
    [{ householdId: "vn", householdName: "Vn", activeUserId: "vn-parent", trialDaysRemaining: 45 }],
    [{ userId: "vn-parent", householdId: "vn", name: "Local unsynced name" }]
  );
  const restored = await restoreHouseholdOnDevice({
    householdId: "vn",
    currentHouseholdId: "brushbeats",
    ...local.deps
  });
  assert.equal(restored.household.householdName, "Vn");
  assert.equal(restored.household.trialDaysRemaining, 45);
  assert.equal(restored.active.name, "Local unsynced name");
  assert.equal(local.selectedHouseholdId, "vn");
  assert.deepEqual(local.calls.map(([type]) => type), ["activate", "setting"]);
});

test("restoring on a new device hydrates once, selects the server active member, and keeps trial metadata", async () => {
  const local = createDevice([{ householdId: "brushbeats", householdName: "Device family" }]);
  const cloudHousehold = { householdId: "vn", householdName: "Vn", activeUserId: "child", trialDaysRemaining: 45 };
  local.deps.hydrateHousehold = async (id) => {
    local.calls.push(["hydrate", id]);
    local.householdRecords.set(id, cloudHousehold);
    local.memberRecords.set("parent", { userId: "parent", householdId: id });
    local.memberRecords.set("child", { userId: "child", householdId: id });
    return { ok: true, household: cloudHousehold };
  };
  const restored = await restoreHouseholdOnDevice({
    householdId: "vn",
    currentHouseholdId: "brushbeats",
    ...local.deps
  });
  assert.equal(local.householdRecords.get("brushbeats").householdName, "Device family");
  assert.equal(local.householdRecords.get("vn"), cloudHousehold);
  assert.equal(restored.household.trialDaysRemaining, 45);
  assert.deepEqual(local.calls.filter(([type]) => type === "activate"), [["activate", "child", "vn"]]);
  assert.equal(local.selectedHouseholdId, "vn");
});

test("restoring the current household is a no-op and reports already open", async () => {
  const local = createDevice();
  const restored = await restoreHouseholdOnDevice({
    householdId: "vn",
    currentHouseholdId: "vn",
    ...local.deps
  });
  assert.deepEqual(restored, { alreadyOpen: true });
  assert.deepEqual(local.calls, []);
});

test("switching back to the original household selects its existing record without duplicating it", async () => {
  const original = { householdId: "brushbeats", householdName: "Device family", activeUserId: "original-user" };
  const local = createDevice(
    [original, { householdId: "vn", householdName: "Vn", activeUserId: "vn-user" }],
    [
      { userId: "original-user", householdId: "brushbeats" },
      { userId: "vn-user", householdId: "vn" }
    ]
  );
  await restoreHouseholdOnDevice({ householdId: "brushbeats", currentHouseholdId: "vn", ...local.deps });
  assert.equal(local.selectedHouseholdId, "brushbeats");
  assert.equal(local.householdRecords.size, 2);
  assert.equal(local.memberRecords.size, 2);
  assert.deepEqual(local.calls.filter(([type]) => type === "hydrate"), []);
});

test("re-entering after reload reuses persisted household and does not repeat cloud hydration", async () => {
  const local = createDevice([
    { householdId: "vn", householdName: "Vn", activeUserId: "vn-user" },
    { householdId: "brushbeats", householdName: "Device family", activeUserId: "original-user" }
  ], [
    { userId: "vn-user", householdId: "vn" },
    { userId: "original-user", householdId: "brushbeats" }
  ]);
  await restoreHouseholdOnDevice({ householdId: "vn", currentHouseholdId: "brushbeats", ...local.deps });
  await restoreHouseholdOnDevice({ householdId: "brushbeats", currentHouseholdId: "vn", ...local.deps });
  assert.equal(local.householdRecords.size, 2);
  assert.equal(local.memberRecords.size, 2);
  assert.deepEqual(local.calls.filter(([type]) => type === "hydrate"), []);
});

test("a failed cloud request leaves local records and selected household untouched", async () => {
  const original = { householdId: "brushbeats", householdName: "Device family" };
  const local = createDevice([original], [{ userId: "original-user", householdId: "brushbeats" }]);
  local.deps.hydrateHousehold = async () => { throw new Error("network unavailable"); };
  await assert.rejects(restoreHouseholdOnDevice({
    householdId: "vn",
    currentHouseholdId: "brushbeats",
    ...local.deps
  }), /network unavailable/);
  assert.deepEqual([...local.householdRecords.values()], [original]);
  assert.equal(local.memberRecords.has("original-user"), true);
  assert.equal(local.selectedHouseholdId, null);
  assert.deepEqual(local.calls, []);
});

test("a failed hydration response does not select a partial household", async () => {
  const local = createDevice([{ householdId: "brushbeats" }]);
  await assert.rejects(restoreHouseholdOnDevice({
    householdId: "vn",
    currentHouseholdId: "brushbeats",
    ...local.deps
  }), /could not be restored/);
  assert.equal(local.selectedHouseholdId, null);
  assert.deepEqual(local.calls, [["hydrate", "vn"]]);
});
