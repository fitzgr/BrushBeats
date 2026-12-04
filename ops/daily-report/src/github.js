import { previousDayUtcBounds } from "./dates.js";
const API = "https://api.github.com";
const headersFor = (token) => ({ accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) });

async function getJson(url, token, fetcher = fetch) {
  const response = await fetcher(url, { headers: headersFor(token) });
  if (!response.ok) throw new Error(`GitHub request failed (${response.status})`);
  return response.json();
}

async function latestVersionHistory(repository, branch, token, fetcher) {
  try {
    const file = await getJson(`${API}/repos/${repository}/contents/frontend/src/generated/versionHistory.json?ref=${branch}`, token, fetcher);
    let source;
    if (file.content) {
      const binary = atob(file.content.replace(/\s/g, ""));
      source = new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
    } else if (file.download_url) {
      const response = await fetcher(file.download_url, { headers: headersFor(token) });
      if (!response.ok) return null;
      source = await response.text();
    } else return null;
    const json = JSON.parse(source);
    const latest = Array.isArray(json) ? json[0] : null;
    return latest ? { sha: latest.sha, shortSha: latest.shortSha, subject: latest.subject, date: latest.date } : null;
  } catch { return null; }
}

export async function collectGitHub({ repository = "fitzgr/BrushBeats", token = "", date, fetcher = fetch }) {
  try {
    const [prod, dev, prodRuns, devRuns, releases, prodHistory, devHistory] = await Promise.all([
      getJson(`${API}/repos/${repository}/commits?sha=main&per_page=1`, token, fetcher),
      getJson(`${API}/repos/${repository}/commits?sha=develop&per_page=1`, token, fetcher),
      getJson(`${API}/repos/${repository}/actions/runs?branch=main&per_page=10`, token, fetcher),
      getJson(`${API}/repos/${repository}/actions/runs?branch=develop&per_page=10`, token, fetcher),
      getJson(`${API}/repos/${repository}/releases?per_page=10`, token, fetcher),
      latestVersionHistory(repository, "main", token, fetcher),
      latestVersionHistory(repository, "develop", token, fetcher)
    ]);
    const [compare, reverseCompare] = await Promise.all([
      getJson(`${API}/repos/${repository}/compare/main...develop`, token, fetcher),
      getJson(`${API}/repos/${repository}/compare/develop...main`, token, fetcher)
    ]);
    const bounds = previousDayUtcBounds(date);
    const day = await getJson(`${API}/repos/${repository}/commits?sha=develop&since=${encodeURIComponent(bounds.start)}&until=${encodeURIComponent(bounds.end)}&per_page=50`, token, fetcher);
    const latestRun = runs => runs.workflow_runs?.[0] || null;
    const recentRuns = runs => (runs.workflow_runs || []).map(run => ({ name: run.name, status: run.status, conclusion: run.conclusion, htmlUrl: run.html_url, updatedAt: run.updated_at }));
    return {
      status: "available", repository,
      branches: {
        production: prod[0] ? commitInfo(prod[0]) : null,
        development: dev[0] ? commitInfo(dev[0]) : null,
        versionHistory: { production: prodHistory, development: devHistory },
        devAheadBy: compare.ahead_by, devBehindBy: compare.behind_by,
        devCommitsNotInProd: (compare.commits || []).map(commitInfo),
        prodCommitsNotInDev: (reverseCompare.commits || []).map(commitInfo),
        previousDay: day.map(commitInfo)
      },
      releases: releases.map(release => ({ name: release.name || release.tag_name, tag: release.tag_name, url: release.html_url, publishedAt: release.published_at })).slice(0, 6),
      builds: { production: recentRuns(prodRuns), development: recentRuns(devRuns), latestProduction: latestRun(prodRuns), latestDevelopment: latestRun(devRuns) }
    };
  } catch (error) { return { status: "unavailable", reason: error.message, repository }; }
}

function commitInfo(commit) {
  const c = commit.commit || {};
  return { sha: commit.sha, shortSha: commit.sha?.slice(0, 7), subject: c.message?.split("\n")[0] || "", message: c.message || "", url: commit.html_url, committedAt: c.committer?.date || c.author?.date || "" };
}
