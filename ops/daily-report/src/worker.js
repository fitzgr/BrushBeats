import { isLocalSixAm, previousLocalDate } from "./dates.js";
import { googleAccessToken } from "./oauth.js";
import { collectGa4 } from "./ga4.js";
import { collectGitHub } from "./github.js";
import { collectCloudflare } from "./cloudflare.js";
import { renderReport } from "./report.js";

const DEFAULT_ENVS = {
  production: { host: "brushbeats.ca", url: "https://brushbeats.ca" },
  development: { host: "dev.brushbeats.ca", url: "https://dev.brushbeats.ca" }
};

function json(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }

export async function buildReport(env, now = new Date(), options = {}) {
  const date = options.date || previousLocalDate(now, env.REPORT_TIME_ZONE || "America/Toronto");
  let token = null;
  let tokenError = null;
  try { if (env.GA4_SERVICE_ACCOUNT_JSON) token = await googleAccessToken(env.GA4_SERVICE_ACCOUNT_JSON); else tokenError = "GA4 service account secret is not configured"; }
  catch (error) { tokenError = error.message; }
  const analytics = {};
  for (const [key, propertyId] of [["production", env.GA4_PROD_PROPERTY || "543948567"], ["development", env.GA4_DEV_PROPERTY || "567114852"]]) {
    const firstDate = key === "development" ? env.GA4_DEV_START_DATE || "2026-12-03" : env.GA4_PROD_START_DATE || "2026-07-02";
    analytics[key] = date < firstDate ? { status: "unavailable", propertyId, date, reason: `GA4 property/stream did not exist on ${date}` }
      : token ? await collectGa4({ propertyId, token, date, firstDate }) : { status: "unavailable", propertyId, date, reason: tokenError };
  }
  const environments = {
    production: { ...DEFAULT_ENVS.production, zoneId: env.CF_ZONE_PROD_ID || "" },
    development: { ...DEFAULT_ENVS.development, zoneId: env.CF_ZONE_DEV_ID || "" }
  };
  const [cloudflare, github] = await Promise.all([
    collectCloudflare({ environments: {
      production: { ...environments.production, pagesProject: env.CF_PAGES_PROJECT_PROD || "", pagesEnvironment: env.CF_PAGES_ENV_PROD || "" },
      development: { ...environments.development, pagesProject: env.CF_PAGES_PROJECT_DEV || "", pagesEnvironment: env.CF_PAGES_ENV_DEV || "" }
    }, date, token: env.CLOUDFLARE_API_TOKEN || "", accountId: env.CLOUDFLARE_ACCOUNT_ID || "", fetcher: options.fetcher || fetch }),
    collectGitHub({ repository: env.GITHUB_REPOSITORY || "fitzgr/BrushBeats", token: env.GITHUB_TOKEN || "", date, fetcher: options.fetcher || fetch })
  ]);
  const model = { generatedAt: now.toISOString(), date, analytics, cloudflare, github, links: { production: environments.production.url, development: environments.development.url } };
  return { model, ...renderReport(model) };
}

async function authorized(request, secret) {
  if (!secret) return false;
  const supplied = request.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  if (supplied.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < supplied.length; i++) mismatch |= supplied.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

export async function claimDailyReport(db, date) {
  const inserted = await db.prepare("INSERT INTO report_claims (report_date, state, claimed_at) VALUES (?, 'claimed', CURRENT_TIMESTAMP) ON CONFLICT(report_date) DO NOTHING RETURNING report_date").bind(date).first();
  return Boolean(inserted);
}

async function deliverDaily(env, now) {
  const date = previousLocalDate(now, env.REPORT_TIME_ZONE || "America/Toronto");
  if (!env.REPORT_DB) throw new Error("D1 report database is not configured");
  if (!await claimDailyReport(env.REPORT_DB, date)) return { sent: false, reason: "already_claimed", date };
  const report = await buildReport(env, now, { date });
  if (!env.EMAIL || !env.REPORT_FROM || !env.REPORT_TO) throw new Error("Email binding or sender/recipient configuration is missing");
  await env.EMAIL.send({ from: env.REPORT_FROM, to: env.REPORT_TO, subject: report.subject, html: report.html, text: report.text });
  await env.REPORT_DB.prepare("UPDATE report_claims SET state = 'sent', sent_at = CURRENT_TIMESTAMP WHERE report_date = ?").bind(date).run();
  return { sent: true, date };
}

export default {
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime);
    if (!isLocalSixAm(now, env.REPORT_TIME_ZONE || "America/Toronto")) return;
    ctx.waitUntil(deliverDaily(env, now));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ service: "brushbeats-daily-report", status: "ok" });
    if (url.pathname === "/__test" && request.method === "POST") {
      if (!await authorized(request, env.REPORT_TEST_TOKEN)) return json({ error: "unauthorized" }, 401);
      const report = await buildReport(env, new Date(), { date: url.searchParams.get("date") || undefined });
      return new Response(report.html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-report-subject": report.subject } });
    }
    return json({ error: "not_found" }, 404);
  }
};
