export const TIME_ZONE = "America/Toronto";

export function localParts(date, timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]));
}

export function previousLocalDate(date = new Date(), timeZone = TIME_ZONE) {
  const { year, month, day } = localParts(date, timeZone);
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) - 1));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}-${String(utc.getUTCDate()).padStart(2, "0")}`;
}

export function isLocalSixAm(date = new Date(), timeZone = TIME_ZONE) {
  const p = localParts(date, timeZone);
  return p.hour === "06" && p.minute === "00";
}

export function dayWindowUtc(dateString, timeZone = TIME_ZONE) {
  // Use the property’s calendar date; GA4 date filters are interpreted in property timezone.
  return { startDate: dateString, endDate: dateString, timeZone };
}

export function previousDayUtcBounds(dateString) {
  return { start: zonedMidnightUtc(dateString), end: zonedMidnightUtc(addDays(dateString, 1)) };
}

export function addDays(dateString, count) {
  const [year, month, day] = dateString.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + count));
  return value.toISOString().slice(0, 10);
}

function zonedMidnightUtc(dateString, timeZone = TIME_ZONE) {
  const [year, month, day] = dateString.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), timeZone);
    const represented = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    guess += target - represented;
  }
  return new Date(guess).toISOString();
}
