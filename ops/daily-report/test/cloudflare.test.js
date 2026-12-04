import test from "node:test";
import assert from "node:assert/strict";
import { collectCloudflare } from "../src/cloudflare.js";

test("Cloudflare report aggregates status, bytes, confirmed project and deployment commit", async () => {
  const requests = [];
  const fetcher = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (init.method === "HEAD") return new Response(null, { status: 200 });
    if (url.endsWith("/graphql")) return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [
      { count: 20, sum: { edgeResponseBytes: 1000 }, dimensions: { edgeResponseStatus: 200 } },
      { count: 3, sum: { edgeResponseBytes: 300 }, dimensions: { edgeResponseStatus: 404 } },
      { count: 2, sum: { edgeResponseBytes: 200 }, dimensions: { edgeResponseStatus: 500 } }
    ] }] } } });
    if (url.endsWith("/pages/projects")) return Response.json({ success: true, result: [{ name: "bb-prod", domains: ["brushbeats.ca"] }] });
    if (url.includes("/pages/projects/bb-prod/deployments")) return Response.json({ success: true, result: [{
      environment: "production", id: "deployment-1", created_on: "2026-12-03T14:00:00Z", latest_stage: { status: "success" },
      deployment_trigger: { metadata: { commit_hash: "abc123456789", branch: "main" } }, url: "production.pages.dev"
    }] });
    throw new Error(`Unexpected test request: ${url}`);
  };
  const result = await collectCloudflare({ date: "2026-11-01", token: "read-only", accountId: "account",
    environments: { production: { host: "brushbeats.ca", url: "https://brushbeats.ca", zoneId: "zone", pagesProject: "bb-prod", pagesEnvironment: "production" } },
    now: new Date("2026-12-04T13:00:00Z"), fetcher });
  assert.equal(result.production.availability.httpStatus, 200);
  assert.equal(result.production.traffic.requests, 25);
  assert.equal(result.production.traffic.errors4xx, 3);
  assert.equal(result.production.traffic.errors5xx, 2);
  assert.equal(result.production.traffic.bandwidthBytes, 1500);
  assert.equal(result.production.deployment.commit, "abc123456789");
  assert.equal(result.production.deployment.state, "success");
  const query = JSON.parse(requests.find(req => req.url.endsWith("/graphql")).init.body);
  assert.equal(query.variables.from, "2026-11-01T04:00:00.000Z");
  assert.equal(query.variables.to, "2026-11-02T05:00:00.000Z");
});

test("Cloudflare deployment does not infer a project by a similar name", async () => {
  const fetcher = async input => String(input).endsWith("/pages/projects")
    ? Response.json({ success: true, result: [{ name: "brushbeats-old", domains: ["brushbeats.ca"] }] })
    : new Response(null, { status: 200 });
  const result = await collectCloudflare({ date: "2026-12-03", token: "token", accountId: "account", fetcher,
    environments: { production: { host: "brushbeats.ca", url: "https://brushbeats.ca", pagesProject: "brushbeats-prod" } } });
  assert.equal(result.production.deployment.status, "unavailable");
});
