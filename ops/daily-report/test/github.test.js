import test from "node:test";
import assert from "node:assert/strict";
import { collectGitHub } from "../src/github.js";

const commit = (sha, subject) => ({ sha, html_url: `https://github.com/fitzgr/BrushBeats/commit/${sha}`, commit: { message: subject, committer: { date: "2026-12-03T12:00:00Z" } } });

test("GitHub source-control compare includes commits unique to both branches", async () => {
  const calls = [];
  const fetcher = async input => {
    const url = String(input); calls.push(url);
    if (url.includes("/contents/")) {
      const source = JSON.stringify([{ sha: "history", shortSha: "history", subject: "History", date: "2026-12-03" }]);
      return Response.json({ content: btoa(source) });
    }
    if (url.includes("/compare/main...develop")) return Response.json({ ahead_by: 2, behind_by: 1, commits: [commit("dev-only", "DEV fix")] });
    if (url.includes("/compare/develop...main")) return Response.json({ ahead_by: 1, behind_by: 2, commits: [commit("main-only", "PROD release")] });
    if (url.includes("/actions/runs")) return Response.json({ workflow_runs: [] });
    if (url.includes("/releases")) return Response.json([]);
    if (url.includes("/commits?")) return Response.json([commit(url.includes("sha=main") ? "main-tip" : "dev-tip", "Tip")]);
    return Response.json([]);
  };
  const result = await collectGitHub({ repository: "fitzgr/BrushBeats", date: "2026-12-03", fetcher });
  assert.equal(result.status, "available");
  assert.equal(result.branches.devAheadBy, 2);
  assert.equal(result.branches.devBehindBy, 1);
  assert.equal(result.branches.devCommitsNotInProd[0].sha, "dev-only");
  assert.equal(result.branches.prodCommitsNotInDev[0].sha, "main-only");
  assert.ok(calls.some(url => url.includes("compare/develop...main")));
});
