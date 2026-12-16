import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

// Cloudflare sets the branch for Git deployments. Production and local builds
// leave the verification file outside Vite's public directory.
if (process.env.CF_PAGES_BRANCH === 'develop') {
  const filename = 'google340df853e0348dca.html';
  const dist = new URL('../dist/', import.meta.url);

  copyFileSync(new URL(`../dev-static/${filename}`, import.meta.url), new URL(filename, dist));
  writeFileSync(new URL('_routes.json', dist), JSON.stringify({
    version: 1,
    include: [`/${filename}`, "/api/calendar/*"],
    exclude: [],
  }));

  // Serve the asset through its extensionless path internally so Google
  // receives a direct response at the original .html URL.
  const calendar = readFileSync(new URL('../functions/api/calendar/[action].js', import.meta.url), 'utf8').replace('export async function onRequest', 'async function onRequest');
  writeFileSync(new URL('_worker.js', dist), `
${calendar}
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/calendar/')) {
      return onRequest({ request, env, params: { action: url.pathname.slice('/api/calendar/'.length) } });
    }
    if (url.hostname !== 'dev.brushbeats.ca') return env.ASSETS.fetch(request);
    url.pathname = '/${filename.slice(0, -5)}';
    return env.ASSETS.fetch(new Request(url, request));
  },
};
`);
}
