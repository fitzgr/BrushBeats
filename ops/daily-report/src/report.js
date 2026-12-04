const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const fmt = value => value === null || value === undefined ? "Unavailable" : Number.isFinite(Number(value)) ? new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 }).format(Number(value)) : esc(value);
const pct = value => value === null || value === undefined ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
const bytes = value => value === null || value === undefined ? "Unavailable" : `${(Number(value) / 1048576).toFixed(2)} MB`;
const status = value => value?.status === "available" ? "Available" : value?.status === "alert" ? "Alert" : "Unavailable";
const safeHref = value => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch { return null; }
};
const url = value => { const href = safeHref(value); return href ? `<a href="${esc(href)}">${esc(href)}</a>` : "Unavailable"; };
const link = (label, value) => { const href = safeHref(value); return href ? `<a href="${esc(href)}">${esc(label)}</a>` : esc(label); };

function table(headers, rows, empty = "No activity recorded") {
  if (!rows?.length) return `<p class="muted">${esc(empty)}</p>`;
  return `<table><thead><tr>${headers.map(h => `<th>${esc(h.label)}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${headers.map(h => `<td>${h.render ? h.render(row) : esc(h.value(row))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}
function metricTable(metrics) {
  const entries = [
    ["Total users", metrics?.totalUsers], ["Active users", metrics?.activeUsers], ["New users", metrics?.newUsers], ["Returning users", metrics?.returningUsers],
    ["Sessions", metrics?.sessions], ["Page views", metrics?.pageViews], ["Avg. engagement / session", metrics?.averageEngagementTimePerSession == null ? "N/A (no sessions)" : `${Number(metrics.averageEngagementTimePerSession).toFixed(1)} sec`]
  ];
  return table([{ label: "Metric", value: r => r[0] }, { label: "Previous day", value: r => fmt(r[1]) }], entries);
}
function environmentBlock(label, key, model, links) {
  const ga = model.analytics?.[key] || {};
  const cf = model.cloudflare?.[key] || {};
  const brushing = ga.activity?.brushing || {};
  const flossing = ga.activity?.flossing || {};
  const emptyAnalytics = ga.status === "available" ? "No activity recorded" : "Unavailable";
  const listLabel = (rows, dimension) => rows?.length ? rows.map(r => `${r[dimension] || "(not set)"} (${fmt(r.activeUsers)})`).join(" · ") : emptyAnalytics;
  const content = `<p><strong>Application:</strong> ${url(links[key])}<br><strong>Availability now:</strong> ${status(cf.availability)}${cf.availability?.httpStatus ? ` · HTTP ${fmt(cf.availability.httpStatus)}` : ""}${cf.availability?.responseMilliseconds != null ? ` · ${fmt(cf.availability.responseMilliseconds)} ms response` : ""}<br><strong>Latest deployment:</strong> ${status(cf.deployment)}${cf.deployment?.state ? ` · ${esc(cf.deployment.state)}` : ""}${cf.deployment?.commit ? ` · ${esc(cf.deployment.commit.slice(0, 7))}` : ""}${cf.deployment?.createdOn ? ` · ${esc(cf.deployment.createdOn)}` : ""}<br><strong>Analytics:</strong> ${status(ga)}${ga.provisional ? " · provisional GA4 data" : ""}</p>
    ${metricTable(ga.metrics)}
    <h3>Brushing and flossing</h3>${table([{label:"Activity",value:r=>r[0]},{label:"Started",value:r=>fmt(r[1])},{label:"Completed",value:r=>fmt(r[2])},{label:"Completion rate",value:r=>r[1] ? pct(r[3]) : "N/A (no starts)"}], [["Brushing",brushing.started,brushing.completed,brushing.completionRate],["Flossing",flossing.started,flossing.completed,flossing.completionRate]])}
    <h3>Traffic acquisition</h3>${table([{label:"Channel / source",value:r=>`${r.sessionDefaultChannelGroup || ""} · ${r.sessionSourceMedium || ""}`},{label:"Sessions",value:r=>fmt(r.sessions)}],ga.sources,emptyAnalytics)}
    <p class="muted">Countries: ${esc(listLabel(ga.countries,"country"))}<br>Devices: ${esc(listLabel(ga.devices,"deviceCategory"))}<br>Browsers: ${esc(listLabel(ga.browsers,"browser"))}<br>Operating systems: ${esc(listLabel(ga.operatingSystems,"operatingSystem"))}<br><span>Completion rate is completed event count ÷ started event count; no user-level session cohort is inferred.</span></p>
    <h3>Other tracked events</h3>${table([{label:"Event",value:r=>r.eventName},{label:"Count",value:r=>fmt(r.eventCount)}],ga.events,emptyAnalytics)}
    <h3>Cloudflare traffic · previous day</h3>${cf.traffic?.status === "available" ? `<p>${fmt(cf.traffic.requests)} requests · ${fmt(cf.traffic.errors4xx)} 4xx · ${fmt(cf.traffic.errors5xx)} 5xx · ${bytes(cf.traffic.bandwidthBytes)}</p>` : `<p class="muted">Unavailable: ${esc(cf.traffic?.reason || "No data")}</p>`}`;
  return `<section><h2>${label}</h2>${content}</section>`;
}

export function renderReport(model) {
  const date = esc(model.date);
  const links = model.links || { production: "https://brushbeats.ca", development: "https://dev.brushbeats.ca" };
  const gh = model.github || {};
  const prod = gh.branches?.production;
  const dev = gh.branches?.development;
  const prodCommit = prod ? url(prod.url) : status(gh);
  const devCommit = dev ? url(dev.url) : status(gh);
  const deploy = model.cloudflare || {};
  const alerts = [];
  for (const [key, name] of [["production", "PROD"], ["development", "DEV"]]) {
    const env = deploy[key] || {};
    if (env.availability?.status !== "available") alerts.push(`${name} availability: ${env.availability?.reason || `HTTP ${env.availability?.httpStatus || "check unavailable"}`}`);
    if (env.traffic?.status !== "available") alerts.push(`${name} Cloudflare analytics: ${env.traffic?.reason || "unavailable"}`);
  }
  for (const [name, builds] of Object.entries(gh.builds || {}).filter(([, value]) => Array.isArray(value))) {
    const latest = builds[0];
    if (latest?.conclusion === "failure") alerts.push(`${name} latest workflow failed: ${latest.name}`);
  }
  const devItems = gh.branches?.devCommitsNotInProd || [];
  const prodItems = gh.branches?.prodCommitsNotInDev || [];
  const previousDay = gh.branches?.previousDay || [];
  const prodSha = model.cloudflare?.production?.deployment?.commit;
  const devSha = model.cloudflare?.development?.deployment?.commit;
  const versionAlerts = [];
  if (prodSha && prod && prodSha !== prod.sha) versionAlerts.push(`PROD deployed ${prodSha.slice(0,7)} but main is ${prod.shortSha}.`);
  if (devSha && dev && devSha !== dev.sha) versionAlerts.push(`DEV deployed ${devSha.slice(0,7)} but develop is ${dev.shortSha}.`);
  if (!prodSha || !devSha) versionAlerts.push("Deployment commit comparison unavailable until Cloudflare deployment access is configured.");
  for (const key of ["production", "development"]) {
    const branch = gh.branches?.[key === "production" ? "production" : "development"];
    const history = gh.branches?.versionHistory?.[key];
    if (branch && history?.sha && branch.sha !== history.sha) versionAlerts.push(`${key.toUpperCase()} generated version history ends at ${history.shortSha || history.sha.slice(0,7)} but its branch tip is ${branch.shortSha}.`);
    if (branch && !history) versionAlerts.push(`${key.toUpperCase()} generated version history could not be read.`);
  }
  const trendRows = [];
  for (const [envName, key] of [["PROD", "production"], ["DEV", "development"]]) {
    for (const day of model.analytics?.[key]?.trend || []) trendRows.push({ environment: envName, ...day });
  }
  const releaseRows = (gh.releases || []).map(release => ({ name: `${release.name} (${release.tag})`, url: release.url }));
  const escapedSubject = `BrushBeats Daily Report | ${date}`;
  const summary = `<p>Report for <strong>${date}</strong> (America/Toronto). Source: GA4, Cloudflare, and GitHub where connected. GA4 data may be provisional.</p>
    <p>PROD: ${status(model.analytics?.production)} analytics; ${status(model.cloudflare?.production?.availability)} availability. DEV: ${status(model.analytics?.development)} analytics; ${status(model.cloudflare?.development?.availability)} availability.</p>
    <p>Latest branch commits: PROD ${prodCommit} · DEV ${devCommit}. ${devItems.length} committed DEV change(s) are ahead of PROD.</p>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapedSubject}</title><style>
    body{margin:0;background:#f1f5f4;color:#18352e;font:15px/1.55 Arial,sans-serif}main{max-width:760px;margin:0 auto;padding:20px}header{background:#123d34;color:white;padding:24px;border-radius:14px}h1{font-size:24px;margin:0 0 6px}h2{font-size:20px;border-bottom:1px solid #d6e2de;padding-bottom:8px;margin-top:28px}h3{font-size:16px;margin-bottom:6px}section,.card{background:white;border:1px solid #deebe6;border-radius:12px;padding:16px;margin-top:14px;overflow-wrap:anywhere}a{color:#08715c}table{width:100%;border-collapse:collapse;margin:8px 0 14px;font-size:14px}th,td{text-align:left;border-bottom:1px solid #e4ece9;padding:8px 6px;vertical-align:top}th{background:#f5f9f7}.muted,small{color:#60756f}.pill{display:inline-block;background:#e5f3ee;border-radius:999px;padding:2px 9px;font-size:12px}ul{padding-left:20px}footer{font-size:12px;color:#60756f;padding:18px 4px}@media(max-width:520px){main{padding:10px}header,section,.card{padding:14px}table{font-size:12px}th,td{padding:6px 3px}}
  </style></head><body><main><header><h1>BrushBeats Daily Report</h1><div>${date} · Previous calendar day · America/Toronto</div><span class="pill">GA4 daily data may be provisional</span></header>
    <section><h2>Executive summary</h2>${summary}</section>
    ${environmentBlock("Production environment", "production", model, links)}
    ${environmentBlock("Development environment", "development", model, links)}
    <section><h2>DEV versus PROD comparison</h2><p>DEV branch: ${devCommit}<br>PROD branch: ${prodCommit}<br>DEV has ${fmt(gh.branches?.devAheadBy)} commit(s) absent from main; main has ${fmt(gh.branches?.devBehindBy)} commit(s) absent from develop. Commit ancestry is a source-control comparison; deployment configuration is reported separately.</p>
    <h3>Seven-day usage trends</h3>${table([{label:"Environment",value:r=>r.environment},{label:"Date",value:r=>r.date},{label:"Data",value:r=>r.availability === "before_property_launch" ? "Before property launch" : "Recorded"},{label:"Active users",value:r=>fmt(r.activeUsers)},{label:"Sessions",value:r=>fmt(r.sessions)},{label:"Page views",value:r=>fmt(r.screenPageViews)}],trendRows,"Seven-day trend unavailable")}</section>
    <section><h2>Development activity</h2><h3>Changes during the previous day</h3>${table([{label:"Commit",render:r=>link(r.shortSha,r.url)},{label:"Change",value:r=>r.subject}],previousDay,"No DEV commits during the previous day")}
    <h3>DEV committed changes not promoted to PROD</h3>${table([{label:"Commit",render:r=>link(r.shortSha,r.url)},{label:"Change",value:r=>r.subject}],devItems,"No commits ahead of PROD")}
    <h3>Application/deployment version</h3><p>Production deployed: ${prodSha ? esc(prodSha.slice(0,7)) : "Unavailable"}<br>Development deployed: ${devSha ? esc(devSha.slice(0,7)) : "Unavailable"}<br>${versionAlerts.map(esc).join("<br>")}</p>
    <h3>Recent version history</h3>${table([{label:"Release",value:r=>r.name},{label:"Details",render:r=>url(r.url)}],releaseRows,"No GitHub releases found")}</section>
    <section><h2>Errors and alerts</h2>${table([{label:"Alert",value:r=>r}], [...alerts,...versionAlerts], "No reported alerts")}
    <h3>Builds and deployments</h3>${table([{label:"Branch",value:r=>r[0]},{label:"Workflow",value:r=>r[1].name},{label:"Conclusion",value:r=>r[1].conclusion || r[1].status},{label:"Link",render:r=>url(r[1].htmlUrl)}], Object.entries(gh.builds||{}).filter(([,runs])=>Array.isArray(runs)).flatMap(([branch,runs])=>runs.map(run=>[branch,run])), gh.status === "available" ? "No workflow runs returned" : "Unavailable")}</section>
    <section><h2>Outstanding release items</h2>${table([{label:"Item",value:r=>r}], [...(devItems.length ? [`${devItems.length} DEV commit(s) are absent from main ancestry.`] : []), ...(prodItems.length ? [`${prodItems.length} main commit(s) are absent from develop ancestry.`] : []), ...versionAlerts], devItems.length || prodItems.length || versionAlerts.length ? "No outstanding release items detected from connected data." : "No outstanding release items detected from connected data.")}</section>
    <footer>Aggregate reporting only. No user identifiers, dental details, reminder content, music titles/artists, or event parameters are included. Data sources that lack credentials are labeled unavailable, not zero.<br>Applications: ${url(links.production)} · ${url(links.development)}<br><a href="https://analytics.google.com/analytics/web/">Google Analytics</a> · <a href="https://dash.cloudflare.com/">Cloudflare dashboard</a> · <a href="https://github.com/fitzgr/BrushBeats/commits/develop">GitHub develop commits</a></footer>
  </main></body></html>`;
  const text = `${escapedSubject}\n\n${summary.replace(/<[^>]*>/g, " ")}\n\nPROD: ${links.production}\nDEV: ${links.development}\nGoogle Analytics: https://analytics.google.com/analytics/web/\nCloudflare: https://dash.cloudflare.com/\nGitHub: https://github.com/fitzgr/BrushBeats/commits/develop`;
  return { subject: escapedSubject, html, text };
}
