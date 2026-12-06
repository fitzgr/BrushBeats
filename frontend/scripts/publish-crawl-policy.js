import { writeFileSync } from 'node:fs';

// Run after Vite so robots.txt is a physical asset on all static hosts.
const branch = process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME;
const isProduction = branch === 'main';
const dist = new URL('../dist/', import.meta.url);

writeFileSync(new URL('robots.txt', dist), isProduction
  ? 'User-agent: *\nAllow: /\n'
  : 'User-agent: *\nDisallow: /\n');

if (!isProduction) {
  writeFileSync(new URL('_headers', dist), '/*\n  X-Robots-Tag: noindex\n');
}
