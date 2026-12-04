import { previousDayUtcBounds } from "./dates.js";
const CF_API = "https://api.cloudflare.com/client/v4";
const GQL = "https://api.cloudflare.com/client/v4/graphql";

async function cfJson(url, token, fetcher = fetch) {
  const response = await fetcher(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  if (!response.ok) throw new Error(`Cloudflare request failed (${response.status})`);
  const json = await response.json();
  if (json.success === false) throw new Error("Cloudflare API rejected the request");
  return json.result;
}

async function zoneStats(zoneId, host, start, end, token, fetcher) {
  const query = `query Daily($zone: String!, $from: Time!, $to: Time!, $host: String!) {
    viewer { zones(filter: {zoneTag: $zone}) {
      httpRequestsAdaptiveGroups(limit: 1000, filter: {datetime_geq: $from, datetime_lt: $to, clientRequestHTTPHost: $host, requestSource: "eyeball"}) {
        count sum { edgeResponseBytes } dimensions { edgeResponseStatus }
      }
    } }
  }`;
  const response = await fetcher(GQL, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { zone: zoneId, from: start, to: end, host } }) });
  if (!response.ok) throw new Error(`Cloudflare analytics failed (${response.status})`);
  const json = await response.json();
  if (json.errors?.length) throw new Error("Cloudflare analytics query is unavailable");
  const groups = json.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups;
  if (!groups) throw new Error("Cloudflare analytics dataset is unavailable");
  const totals = groups.reduce((out, row) => {
    const status = Number(row.dimensions?.edgeResponseStatus || 0);
    out.requests += Number(row.count || 0);
    out.bandwidthBytes += Number(row.sum?.edgeResponseBytes || 0);
    if (status >= 400 && status < 500) out.errors4xx += Number(row.count || 0);
    if (status >= 500) out.errors5xx += Number(row.count || 0);
    return out;
  }, { requests: 0, bandwidthBytes: 0, errors4xx: 0, errors5xx: 0 });
  return { status: "available", ...totals };
}

async function latestPagesDeployment(accountId, host, projectName, environment, token, fetcher) {
  const projects = await cfJson(`${CF_API}/accounts/${accountId}/pages/projects`, token, fetcher);
  const project = projects.find(item => item.name === projectName);
  if (!project) return { status: "unavailable", reason: "Configured Pages project was not found" };
  if (!project.domains?.includes(host)) return { status: "unavailable", reason: "Configured Pages project does not list the expected custom hostname" };
  const result = await cfJson(`${CF_API}/accounts/${accountId}/pages/projects/${encodeURIComponent(project.name)}/deployments?per_page=10`, token, fetcher);
  const deployment = (Array.isArray(result) ? result : result.deployments || []).find(item => item.environment === environment) || null;
  return deployment ? { status: "available", project: project.name, id: deployment.id, createdOn: deployment.created_on,
    state: deployment.latest_stage?.status || deployment.deployment_trigger?.type || "unknown", commit: deployment.deployment_trigger?.metadata?.commit_hash || null,
    branch: deployment.deployment_trigger?.metadata?.branch || null, url: deployment.url ? `https://${deployment.url}` : null }
    : { status: "unavailable", reason: "No deployments returned" };
}

export async function collectCloudflare({ environments, date, token, accountId, fetcher = fetch, now = new Date() }) {
  const { start: startIso, end: endIso } = previousDayUtcBounds(date);
  const results = await Promise.all(Object.entries(environments).map(async ([key, env]) => {
    let availability;
    try {
      const startedAt = performance.now();
      const response = await fetcher(env.url, { method: "HEAD", redirect: "follow" });
      availability = { status: response.ok ? "available" : "alert", reachable: response.ok, httpStatus: response.status,
        responseMilliseconds: Math.round(performance.now() - startedAt), checkedAt: now.toISOString() };
    } catch (error) { availability = { status: "unavailable", reachable: false, reason: error.message, checkedAt: now.toISOString() }; }
    let traffic = { status: "unavailable", reason: "Cloudflare read credentials are not configured" };
    let deployment = traffic;
    if (token && env.zoneId) {
      try { traffic = await zoneStats(env.zoneId, env.host, startIso, endIso, token, fetcher); }
      catch (error) { traffic = { status: "unavailable", reason: error.message }; }
    }
    if (token && accountId && env.pagesProject) {
      try { deployment = await latestPagesDeployment(accountId, env.host, env.pagesProject, env.pagesEnvironment || "", token, fetcher); }
      catch (error) { deployment = { status: "unavailable", reason: error.message }; }
    }
    return [key, { availability, traffic, deployment }];
  }));
  return Object.fromEntries(results);
}
