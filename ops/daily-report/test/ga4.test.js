import test from "node:test";
import assert from "node:assert/strict";
import { collectGa4 } from "../src/ga4.js";

function responseFor(body) {
  const dimension = body.dimensions?.[0]?.name;
  const metricNames = body.metrics.map(x => x.name);
  const row = (dimensions, values) => ({ dimensionValues: dimensions.map(value => ({ value: String(value) })), metricValues: values.map(value => ({ value: String(value) })) });
  let rows = [];
  if (!dimension) rows = [row([], [4, 3, 2, 5, 7, 90])];
  else if (dimension === "newVsReturning") rows = [row(["new"], [2]), row(["returning"], [1])];
  else if (dimension === "eventName") rows = [row(["brushing_started"], [2]), row(["brushing_completed"], [1]), row(["song_selected"], [4]), row(["teeth_selected_29_32"], [9])];
  else if (dimension === "date") rows = [row(["20261201"], [2, 3, 4]), row(["20261202"], [3, 5, 7])];
  else if (dimension === "sessionDefaultChannelGroup") rows = [row(["Organic Search", "google / organic"], [3, 2])];
  else rows = [row(["Canada"], [3])];
  return { dimensionHeaders: (body.dimensions || []).map(x => ({ name: x.name })), metricHeaders: metricNames.map(name => ({ name })), rows };
}

test("collects aggregate GA4 metrics, completion, and suppresses sensitive event labels", async () => {
  const seen = [];
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body); seen.push(body);
    return new Response(JSON.stringify(responseFor(body)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await collectGa4({ propertyId: "123", token: "token", date: "2026-12-02", fetcher });
  assert.equal(result.status, "available");
  assert.equal(result.metrics.totalUsers, 4);
  assert.equal(result.metrics.returningUsers, 1);
  assert.deepEqual(result.activity.brushing, { started: 2, completed: 1, completionRate: 0.5 });
  assert.equal(result.events.some(event => event.eventName.startsWith("teeth_")), false);
  assert.equal(result.events.find(event => event.eventName === "song_selected").eventCount, 4);
  const trend = seen.find(body => body.dimensions?.[0]?.name === "date");
  assert.deepEqual(trend.dateRanges[0], { startDate: "2026-11-26", endDate: "2026-12-02" });
  assert.equal(JSON.stringify(seen).includes("userId"), false);
});

test("reports unavailable GA4 clearly when the Data API rejects a request", async () => {
  const result = await collectGa4({ propertyId: "123", token: "token", date: "2026-12-02", fetcher: async () => new Response("", { status: 403 }) });
  assert.equal(result.status, "unavailable");
  assert.match(result.reason, /403/);
});
