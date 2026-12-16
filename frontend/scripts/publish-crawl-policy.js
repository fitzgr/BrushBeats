import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// The build artifacts describe the code in this checkout, not another branch.
// Unknown branches and local builds fail closed.
const branch = process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME;
const isProduction = branch === 'main' && process.env.VITE_APP_ENVIRONMENT !== 'development';
const origin = isProduction ? 'https://brushbeats.ca' : 'https://dev.brushbeats.ca';
const dist = new URL('../dist/', import.meta.url);
const file = name => new URL(name, dist);
const write = (name, contents) => writeFileSync(file(name), contents, 'utf8');
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

const features = [
  'Calculate a music tempo (BPM) using brushing timing and tooth counts.',
  'Find songs near the calculated tempo and select matching YouTube videos for playback.',
  'Follow a timed visual brushing guide, with configurable routines and rotating starting positions.',
];
if (app.includes('buildFlossingSegments') && app.includes('flossSecondsPerEdge')) {
  features.push('Follow a guided flossing routine with adjustable time per tooth edge and focus-area timing.');
}
if (app.includes('createLocalMetronome') && app.includes('offlineModeEnabled')) {
  features.push('Use a local metronome for guided brushing or flossing without streaming music; silent mode is also available.');
}
if (app.includes('getRoutineReminderEntries') && app.includes('routineReminders')) {
  features.push('Configure reminders to display after a routine.');
}

const userInitiatedAgents = ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'Meta-ExternalFetcher'];
const trainingCrawlers = [
  'Amazonbot', 'Applebot-Extended', 'Bytespider', 'CCBot', 'ClaudeBot',
  'Google-Extended', 'GPTBot', 'Meta-ExternalAgent',
];
const robotsGroup = (agents, directive) => [
  ...agents.map(agent => 'User-agent: ' + agent),
  directive + ': /',
].join('\n');

// A named group takes precedence over the wildcard. Keep unknown crawlers
// opted out on development and explicitly allow known user-initiated agents.
const robots = [
  robotsGroup(['*'], isProduction ? 'Allow' : 'Disallow'),
  robotsGroup(userInitiatedAgents, 'Allow'),
  ...(isProduction ? [
    robotsGroup(trainingCrawlers, 'Disallow'),
    'Sitemap: ' + origin + '/sitemap.xml',
  ] : []),
].join('\n\n') + '\n';
write('robots.txt', robots);

// The app and standalone policy pages are public entry points. Do not invent separate URLs for
// tabs, private screens, or planned features. The dev sitemap is for QA only;
// it is not advertised in robots.txt or submitted to search engines.
write('sitemap.xml', [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  '  <url><loc>' + origin + '/</loc></url>',
  '  <url><loc>' + origin + '/privacy</loc></url>',
  '  <url><loc>' + origin + '/terms</loc></url>',
  '</urlset>', '',
].join('\n'));

const llms = [
  '# BrushBeats' + (isProduction ? '' : ' (development preview)'),
  '',
  '> BrushBeats is a web app that helps people follow a consistent toothbrushing routine by matching music to a personalized brushing tempo.',
  '',
  ...(isProduction ? [] : [
    'This is a non-production test environment. Features may change or be unavailable in the public release. Use https://brushbeats.ca/ for the official public product.',
    '',
  ]),
  '## Current build capabilities',
  '',
  ...features.map(feature => '- ' + feature),
  '',
  '## Important context',
  '',
  '- BrushBeats is a routine and timing aid, not a dental diagnosis or treatment service. It does not replace advice from a dental professional.',
  '- Music playback depends on third-party availability. The app does not own the songs or videos.',
  '',
  '## Main resources',
  '',
  '- [BrushBeats web app](' + origin + '/): Launch the app and configure a routine.',
  '- [Privacy Policy](' + origin + '/privacy): How BrushBeats handles information.',
  '- [Terms of Service](' + origin + '/terms): Conditions of use.',
  ...(app.includes('mode === "history"') ? ['- [Version history](' + origin + '/?mode=history): Release information for this build.'] : []),
  '',
  ...(existsSync(file('roadmap.md')) ? [
    '## Optional', '',
    '- [Roadmap](' + origin + '/roadmap.md): Product plans and development context; roadmap entries are not necessarily released features.',
    '',
  ] : []),
];
write('llms.txt', llms.join('\n'));

// Preserve any unrelated host headers. The HTML tag also covers static hosts
// which do not support Cloudflare Pages _headers.
if (!isProduction) {
  const headers = existsSync(file('_headers')) ? readFileSync(file('_headers'), 'utf8').trimEnd() + '\n\n' : '';
  if (!/X-Robots-Tag:\s*noindex/i.test(headers)) {
    write('_headers', headers + '/*\n  X-Robots-Tag: noindex\n');
  }
  const html = readFileSync(file('index.html'), 'utf8');
  if (!/<meta\s+name=["']robots["']/i.test(html)) {
    write('index.html', html.replace('</head>', '  <meta name="robots" content="noindex" />\n</head>'));
  }
}

console.log('Published robots.txt, sitemap.xml and llms.txt for ' + origin);
