import { nowIso } from "./indexedDbService.js";

export async function restoreHouseholdOnDevice({
  householdId,
  currentHouseholdId,
  getHousehold,
  hydrateHousehold,
  getUsersByHousehold,
  selectLocalHousehold,
  setActiveUser,
  setAppSetting
}) {
  if (!householdId || householdId === currentHouseholdId) {
    return { alreadyOpen: true };
  }

  let restoredHousehold = await getHousehold(householdId);
  if (!restoredHousehold) {
    const result = await hydrateHousehold(householdId);
    if (!result?.ok || !result.household) {
      throw new Error("The family could not be restored. Existing households were preserved.");
    }
    restoredHousehold = result.household;
  }

  const members = await getUsersByHousehold(householdId);
  const active = members.find((item) => item.userId === restoredHousehold.activeUserId) ||
    members.find((item) => item.isActive) || members[0];
  if (!active) throw new Error("The cloud household has no usable profiles to restore.");

  await selectLocalHousehold(householdId);
  await setActiveUser(active.userId, householdId);
  await setAppSetting("system.householdOnboarding", {
    completedAt: nowIso(),
    householdId,
    userId: active.userId,
    additionalUserIds: members.filter((item) => item.userId !== active.userId).map((item) => item.userId),
    reviewSource: "verified-cloud-restore",
    reviewedMigration: false
  });
  return { household: restoredHousehold, members, active };
}
