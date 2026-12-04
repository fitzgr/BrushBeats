import { addDays } from "./dates.js";

const API_ROOT = "https://analyticsdata.googleapis.com/v1beta/properties";
const SENSITIVE_EVENT = /(tooth|teeth|household|user|profile|age|reminder|member|email|phone|identity)/i;

async function runReport(propertyId, token, body, fetcher = fetch) {
  const response = await fetcher(`${API_ROOT}/${encodeURIComponent(propertyId)}:runReport`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`GA4 report failed (${response.status})`);
  return response.json();
}

function rowsOf(response) {
  const dims = (response.dimensionHeaders || []).map(x => x.name);
  const metrics = (response.metricHeaders || []).map(x => x.name);
  return (response.rows || []).map(row => ({
    ...Object.fromEntries(row.dimensionValues.map((v, i) => [dims[i], v.value])),
    ...Object.fromEntries(row.metricValues.map((v, i) => [metrics[i], Number(v.value)]))
  }));
}

function metricValue(rows, name) { return rows[0]?.[name] ?? 0; }
function daysBefore(date, count) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - count)).toISOString().slice(0, 10);
}

export async function collectGa4({ propertyId, token, date, firstDate = "1900-01-01", fetcher = fetch }) {
  try {
    const range = [{ startDate: date, endDate: date }];
    const base = await runReport(propertyId, token, { dateRanges: range, metrics: [
      { name: "totalUsers" }, { name: "activeUsers" }, { name: "newUsers" },
      { name: "sessions" }, { name: "screenPageViews" }, { name: "userEngagementDuration" }
    ] }, fetcher);
    const returning = await runReport(propertyId, token, { dateRanges: range,
      dimensions: [{ name: "newVsReturning" }], metrics: [{ name: "activeUsers" }] }, fetcher);
    const events = await runReport(propertyId, token, { dateRanges: range,
      dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], limit: 100 }, fetcher);
    const [countries, devices, browsers, operatingSystems, sources, trend] = await Promise.all([
      runReport(propertyId, token, { dateRanges: range, dimensions: [{ name: "country" }], metrics: [{ name: "activeUsers" }], limit: 8 }, fetcher),
      runReport(propertyId, token, { dateRanges: range, dimensions: [{ name: "deviceCategory" }], metrics: [{ name: "activeUsers" }], limit: 10 }, fetcher),
      runReport(propertyId, token, { dateRanges: range, dimensions: [{ name: "browser" }], metrics: [{ name: "activeUsers" }], limit: 8 }, fetcher),
      runReport(propertyId, token, { dateRanges: range, dimensions: [{ name: "operatingSystem" }], metrics: [{ name: "activeUsers" }], limit: 8 }, fetcher),
      runReport(propertyId, token, { dateRanges: range, dimensions: [{ name: "sessionDefaultChannelGroup" }, { name: "sessionSourceMedium" }], metrics: [{ name: "sessions" }, { name: "activeUsers" }], limit: 12 }, fetcher),
      runReport(propertyId, token, { dateRanges: [{ startDate: daysBefore(date, 6), endDate: date }], dimensions: [{ name: "date" }], metrics: [{ name: "activeUsers" }, { name: "sessions" }, { name: "screenPageViews" }], limit: 7, orderBys: [{ dimension: { dimensionName: "date" } }] }, fetcher)
    ]);
    const eventRows = rowsOf(events);
    const count = (name) => eventRows.find(row => row.eventName === name)?.eventCount ?? 0;
    const returningRows = rowsOf(returning);
    const returningUsers = returningRows.filter(row => /returning/i.test(row.newVsReturning)).reduce((sum, row) => sum + row.activeUsers, 0);
    const brStarted = count("brushing_started");
    const brCompleted = count("brushing_completed");
    const flStarted = count("flossing_started");
    const flCompleted = count("flossing_completed");
    const summary = rowsOf(base);
    const sessionCount = metricValue(summary, "sessions");
    const trendRows = new Map(rowsOf(trend).map(row => {
      const rawDate = String(row.date);
      const isoDate = rawDate.length === 8 ? `${rawDate.slice(0,4)}-${rawDate.slice(4,6)}-${rawDate.slice(6,8)}` : rawDate;
      return [isoDate, { ...row, date: isoDate }];
    }));
    const trendSeries = Array.from({ length: 7 }, (_, index) => {
      const day = addDays(daysBefore(date, 6), index);
      if (day < firstDate) return { date: day, activeUsers: null, sessions: null, screenPageViews: null, availability: "before_property_launch" };
      return trendRows.get(day) || { date: day, activeUsers: 0, sessions: 0, screenPageViews: 0, availability: "available" };
    });
    return {
      status: "available", provisional: true, propertyId, date,
      metrics: { totalUsers: metricValue(summary, "totalUsers"), activeUsers: metricValue(summary, "activeUsers"), newUsers: metricValue(summary, "newUsers"), returningUsers,
        sessions: sessionCount, pageViews: metricValue(summary, "screenPageViews"), averageEngagementTimePerSession: sessionCount ? metricValue(summary, "userEngagementDuration") / sessionCount : null },
      activity: {
        brushing: { started: brStarted, completed: brCompleted, completionRate: brStarted ? brCompleted / brStarted : null },
        flossing: { started: flStarted, completed: flCompleted, completionRate: flStarted ? flCompleted / flStarted : null }
      },
      events: eventRows.filter(row => !SENSITIVE_EVENT.test(row.eventName) && !["session_start", "first_visit", "user_engagement"].includes(row.eventName)).slice(0, 12),
      countries: rowsOf(countries), devices: rowsOf(devices), browsers: rowsOf(browsers), operatingSystems: rowsOf(operatingSystems), sources: rowsOf(sources), trend: trendSeries
    };
  } catch (error) {
    return { status: "unavailable", propertyId, date, reason: error.message };
  }
}

export { rowsOf };
