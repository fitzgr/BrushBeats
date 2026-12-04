import test from "node:test";
import assert from "node:assert/strict";
import { renderReport } from "../src/report.js";
import worker, { claimDailyReport } from "../src/worker.js";

const model = {
  date: "2026-12-02", analytics: { production: { status: "available", provisional: true, metrics: { totalUsers: 0, activeUsers: 0, newUsers: 0, returningUsers: 0, sessions: 0, pageViews: 0, averageEngagementTimePerSession: 0 }, activity: { brushing: { started: 0, completed: 0, completionRate: null }, flossing: { started: 0, completed: 0, completionRate: null } }, events: [], countries: [], devices: [], browsers: [], operatingSystems: [], sources: [], trend: [] }, development: { status: "unavailable", reason: "No service account" } },
  cloudflare: { production: { availability: { status: "available", httpStatus: 200 }, traffic: { status: "unavailable", reason: "No token" } }, development: { availability: { status: "unavailable", reason: "timeout" } } },
  github: { status: "available", branches: { production: { sha: "abc1234", shortSha: "abc1234", url: "https://github.com/fitzgr/BrushBeats/commit/abc1234" }, development: { sha: "def5678", shortSha: "def5678", url: "https://github.com/fitzgr/BrushBeats/commit/def5678" }, devAheadBy: 1, devBehindBy: 0, devCommitsNotInProd: [], previousDay: [] }, builds: {}, releases: [] }
};

test("HTML report contains requested sections and distinguishes zero from unavailable", () => {
  const report = renderReport(model);
  for (const heading of ["Executive summary", "Production environment", "Development environment", "DEV versus PROD comparison", "Seven-day usage trends", "Development activity", "Errors and alerts", "Outstanding release items"]) assert.ok(report.html.includes(heading));
  assert.ok(report.html.includes("0"));
  assert.ok(report.html.includes("Unavailable"));
  assert.ok(report.html.includes("provisional GA4 data"));
  assert.ok(report.html.includes("BrushBeats Daily Report | 2026-12-02"));
});

test("report escapes untrusted commit text before embedding it in HTML", () => {
  const changed = structuredClone(model);
  changed.github.branches.development.subject = "<img src=x onerror=alert(1)>";
  changed.github.branches.devCommitsNotInProd = [{ shortSha: "1234567", subject: "<script>alert(1)</script>", url: "https://github.com/example/commit/123" }];
  const html = renderReport(changed).html;
  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.ok(html.includes("&lt;script&gt;"));
});

test("test endpoint is authenticated and never sends email", async () => {
  const unauth = await worker.fetch(new Request("https://report.example/__test", { method: "POST" }), {});
  assert.equal(unauth.status, 401);
  let sent = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).startsWith("https://api.github.com/")) {
      const body = String(url).includes("compare") ? { ahead_by: 0, behind_by: 0, commits: [] }
        : String(url).includes("actions/runs") ? { workflow_runs: [] }
          : String(url).includes("releases") ? [] : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }
    return new Response("", { status: 200 });
  };
  let auth;
  try {
    auth = await worker.fetch(new Request("https://report.example/__test", { method: "POST", headers: { authorization: "Bearer test-secret" } }), {
      REPORT_TEST_TOKEN: "test-secret", REPORT_TIME_ZONE: "America/Toronto",
      EMAIL: { send: async () => { sent = true; } }
    });
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(auth.status, 200);
  assert.match(auth.headers.get("content-type"), /text\/html/);
  assert.equal(sent, false);
});

test("D1 primary key allows one daily report claim", async () => {
  let claimed = false;
  const db = { prepare: sql => ({ bind: date => ({ first: async () => {
    assert.match(sql, /ON CONFLICT\(report_date\) DO NOTHING RETURNING/);
    assert.equal(date, "2026-12-02");
    if (claimed) return null;
    claimed = true;
    return { report_date: date };
  } }) }) };
  const [one, two] = await Promise.all([claimDailyReport(db, "2026-12-02"), claimDailyReport(db, "2026-12-02")]);
  assert.deepEqual([one, two].sort(), [false, true]);
});
