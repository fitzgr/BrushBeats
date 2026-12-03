#!/usr/bin/env node
/* global process */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const historyPath = path.join(__dirname, '../src/generated/versionHistory.json');
const legacyHistoryPath = path.join(__dirname, '../src/generated/legacyDevelopmentHistory.json');
const legacySource = 'legacy-development-git-history';

function runGit(command, fallback = '') {
  try {
    return execSync(command, { encoding: 'utf-8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return fallback;
  }
}

function getTagsByCommitSha() {
  const raw = runGit('git show-ref --tags -d', '');
  if (!raw) {
    return new Map();
  }

  const tagToSha = new Map();

  raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line) => {
      const [sha, refName] = line.split(' ');
      if (!sha || !refName || !refName.startsWith('refs/tags/')) {
        return;
      }

      const isPeeledTagRef = refName.endsWith('^{}');
      const normalizedRefName = isPeeledTagRef ? refName.slice(0, -3) : refName;
      const tagName = normalizedRefName.replace('refs/tags/', '').trim();
      if (!tagName) {
        return;
      }

      const existingTagMeta = tagToSha.get(tagName) || {};
      if (isPeeledTagRef) {
        existingTagMeta.peeledSha = sha;
      } else {
        existingTagMeta.directSha = sha;
      }

      tagToSha.set(tagName, existingTagMeta);
    });

  const commitToTags = new Map();
  for (const [tagName, shaMeta] of tagToSha.entries()) {
    const commitSha = shaMeta.peeledSha || shaMeta.directSha;
    if (!commitSha) {
      continue;
    }

    if (!commitToTags.has(commitSha)) {
      commitToTags.set(commitSha, []);
    }

    commitToTags.get(commitSha).push(tagName);
  }

  for (const tags of commitToTags.values()) {
    tags.sort((left, right) => left.localeCompare(right));
  }

  return commitToTags;
}

function getGitCommitHistory() {
  const tagsByCommitSha = getTagsByCommitSha();
  const raw = runGit(
    // Follow the deployed revision, including detached HEAD checkouts.
    `git log HEAD --date=iso-strict --pretty=format:"%H%x1f%h%x1f%ad%x1f%an%x1f%s%x1f%b%x1e"`,
    ''
  );

  if (!raw) {
    return [];
  }

  return raw
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha, shortSha, timestamp, author, subject, body] = entry
        .split('\x1f')
        .map((value) => String(value || '').trim());

      if (!sha || !timestamp || !subject) {
        return null;
      }

      return {
        id: `commit-${sha}`,
        kind: 'commit',
        source: 'git-history',
        sha,
        shortSha,
        timestamp,
        date: String(timestamp || '').slice(0, 10),
        author: author || 'BrushBeats',
        subject,
        body: String(body || '').trim(),
        tags: tagsByCommitSha.get(sha) || []
      };
    })
    .filter(Boolean);
}

function readHistory(file) {
  try {
    const entries = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

function isDevelopmentHistory() {
  const branch = process.env.CF_PAGES_BRANCH || process.env.GITHUB_HEAD_REF ||
    process.env.GITHUB_REF_NAME || runGit('git symbolic-ref --short -q HEAD');
  return branch ? branch !== 'main' : process.env.VITE_APP_ENVIRONMENT !== 'production';
}

function buildVersionHistory() {
  // Cloud builds can use shallow checkouts. Attempt to recover the full ancestry,
  // but keep the checked-in history when the remote cannot be reached.
  if (runGit('git rev-parse --is-shallow-repository') === 'true') {
    try {
      execSync('git fetch --unshallow --tags origin', { stdio: 'ignore', timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    } catch {
      console.warn('Using the saved history with the available Git commits.');
    }
  }
  const development = isDevelopmentHistory();
  const saved = readHistory(historyPath).filter(entry => development || entry.source !== legacySource);
  const archived = development ? readHistory(legacyHistoryPath) : [];
  const live = getGitCommitHistory();
  const shallow = runGit('git rev-parse --is-shallow-repository') === 'true';
  // Legacy development commits remain traceable even after migrating repositories.
  // Production continues to use its own reachable Git history.
  const fallback = live.length && !shallow ? [] : saved;
  if (!development && live.length && !shallow) return live;
  const bySha = new Map();
  for (const entry of [...live, ...archived, ...fallback]) {
    if (!entry?.sha || !entry.timestamp || !entry.subject) continue;
    const previous = bySha.get(entry.sha);
    if (!previous) bySha.set(entry.sha, entry);
    else bySha.set(entry.sha, { ...previous, tags: [...new Set([...(previous.tags || []), ...(entry.tags || [])])] });
  }
  return [...bySha.values()].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function updateLocalGitSha(gitSha) {
  // CI-provided environment values already have priority in Vite.
  if (process.env.VITE_GIT_SHA) return;
  const envPath = path.join(__dirname, '../.env.local');
  let existing = '';
  try {
    existing = fs.readFileSync(envPath, 'utf-8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const newline = existing.includes('\r\n') ? '\r\n' : '\n';
  const assignment = 'VITE_GIT_SHA=' + gitSha;
  const key = /^(?:export[ \t]+)?VITE_GIT_SHA[ \t]*=[^\r\n]*/m;
  const updated = key.test(existing)
    ? existing.replace(/^(?:export[ \t]+)?VITE_GIT_SHA[ \t]*=[^\r\n]*/gm, assignment)
    : existing + (existing && !existing.endsWith('\n') ? newline : '') + assignment + newline;
  if (updated !== existing) fs.writeFileSync(envPath, updated, 'utf-8');
}

async function main() {
  try {
    const gitSha = process.env.VITE_GIT_SHA || runGit('git rev-parse HEAD', 'unknown');
    const versionHistory = buildVersionHistory();
    fs.mkdirSync(path.dirname(historyPath), { recursive: true });
    fs.writeFileSync(historyPath, JSON.stringify(versionHistory, null, 2) + '\n', 'utf-8');
    console.log('History refreshed: ' + versionHistory.length + ' entries');
    // An unwritable local env file must not prevent the history from being refreshed.
    try {
      updateLocalGitSha(gitSha);
      console.log('Version injected: ' + String(gitSha).substring(0, 7));
    } catch (error) {
      console.warn('Could not update VITE_GIT_SHA in .env.local: ' + (error.code || 'write error'));
    }
  } catch (error) {
    console.warn('Could not inject git version: ' + error.message);
  }
}

main();
