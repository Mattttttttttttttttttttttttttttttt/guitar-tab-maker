import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve, sep } from 'node:path';

/*
 * Writes one page per published tab to tab/<url>/index.html, each a copy of the viewer
 * (tab/index.html) that opens its own tab, so the real renderer draws it, and the
 * list of tabs (tabs/index.json) the home page links from.
 *
 *   node build/build.mjs            build in place
 *   node build/build.mjs <out-dir>  copy the deployable site to <out-dir>, then build there
 */

/*
 * What each page says about its tab. `tab` has: id, title, artist, key, bpm, capo, tuning, timeSignature, slug.
 * Return plain text; it is escaped when written. An empty description or image leaves that tag out.
 */
const TEMPLATE = {
  title: tab => `${tab.title || 'Untitled'}${tab.artist ? ` - ${tab.artist}` : ''} · Guitar Tab`,
  description: tab => {
    return `Complete guitar tab for: ${tab.title || 'an untitled song'}${tab.artist ? ` by ${tab.artist}` : ''}.\nCreate your own tabs on Guitar Tab Maker`;
  },
  siteName: 'Guitar Tab Maker',
  themeColor: '#ffffff',
  image: '',
  baseUrl: 'matt-meow.web.app/guitar/',
};

const root = fileURLToPath(new URL('../', import.meta.url));
const SITE = ['index.html', 'css', 'js', 'edit', 'tab', 'library', 'licenses', 'tabs', 'icons'];
const GENERATOR = '<meta name="generator" content="gtm-build">';

const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* Letters and digits only, words joined by dashes: "Don't Stop (Live)" becomes "dont-stop-live" */
function slugify(text) {
  const slug = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join('-');
  return slug || 'untitled';
}

const initialsOf = artist => artist.split(/\s+/)
  .map(word => word.match(/[\p{L}\p{N}]/u)?.[0] ?? '')
  .join('')
  .toLowerCase();

/* The first tab to ask for a url keeps it; a later one gets the artist's initials, then a number if that is taken too */
function assignUrls(tabs) {
  const taken = new Set();
  return tabs.map(tab => {
    const base = slugify(tab.title ?? '');
    const initials = initialsOf(tab.artist ?? '');
    let slug = base;
    if (taken.has(slug) && initials) slug = `${base}-${initials}`;
    for (let n = 2; taken.has(slug); n++) slug = `${base}${initials ? `-${initials}` : ''}-${n}`;
    taken.add(slug);
    return { ...tab, slug };
  });
}

async function readTabs(tabsDir) {
  const files = (await readdir(tabsDir)).filter(f => f.endsWith('.json') && f !== 'index.json');
  files.sort((a, b) => (a.slice(0, -5) < b.slice(0, -5) ? -1 : 1));
  const tabs = [];
  for (const file of files) {
    let tab;
    try {
      tab = JSON.parse(await readFile(join(tabsDir, file), 'utf8'));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
    tabs.push({ ...tab, id: file.slice(0, -'.json'.length) });
  }
  return tabs;
}

/* Removes the pages an earlier build wrote, and only those */
async function clean(tabDir) {
  for (const entry of await readdir(tabDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const page = join(tabDir, entry.name, 'index.html');
    const html = await readFile(page, 'utf8').catch(() => '');
    if (html.includes(GENERATOR)) await rm(join(tabDir, entry.name), { recursive: true, force: true });
  }
}

function pageFor(viewer, tab) {
  const title = TEMPLATE.title(tab);
  const description = TEMPLATE.description(tab);
  const url = TEMPLATE.baseUrl && `${TEMPLATE.baseUrl.replace(/\/$/, '')}/tab/${tab.slug}/`;
  const head = [
    GENERATOR,
    description && `<meta name="description" content="${escape(description)}">`,
    url && `<link rel="canonical" href="${escape(url)}">`,
    '<meta property="og:type" content="article">',
    TEMPLATE.siteName && `<meta property="og:site_name" content="${escape(TEMPLATE.siteName)}">`,
    `<meta property="og:title" content="${escape(title)}">`,
    description && `<meta property="og:description" content="${escape(description)}">`,
    url && `<meta property="og:url" content="${escape(url)}">`,
    TEMPLATE.image && `<meta property="og:image" content="${escape(TEMPLATE.image)}">`,
  ].filter(Boolean).join('\n  ');

  let html = viewer
    .replace(/(href|src)="\.\.\//g, '$1="../../')
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>\n  ${head}`)
    .replace(/<body>/, `<body data-tab="${escape(tab.id)}">`);
  if (TEMPLATE.themeColor) html = html.replace(/(<meta name="theme-color" content=")[^"]*"/, `$1${escape(TEMPLATE.themeColor)}"`);
  return html;
}

async function buildTabs(siteDir) {
  const tabDir = join(siteDir, 'tab');
  const viewer = await readFile(join(tabDir, 'index.html'), 'utf8');
  if (!viewer.includes('<title>') || !viewer.includes('<body>')) throw new Error('tab/index.html has no <title> or <body> to build from.');

  await clean(tabDir);
  const tabs = assignUrls(await readTabs(join(siteDir, 'tabs')));
  for (const tab of tabs) {
    await mkdir(join(tabDir, tab.slug), { recursive: true });
    await writeFile(join(tabDir, tab.slug, 'index.html'), pageFor(viewer, tab));
    console.log(`tab/${tab.slug}/  ←  tabs/${tab.id}.json`);
  }
  const list = tabs
    .map(({ id, title, artist, slug }) => ({ id, title: title || '', artist: artist || '', slug }))
    .sort((a, b) => a.title.localeCompare(b.title));
  await writeFile(join(siteDir, 'tabs', 'index.json'), `${JSON.stringify(list, null, 2)}\n`);
  return tabs.length;
}

const target = process.argv[2] && resolve(process.argv[2]);

if (!target) {
  console.log(`${await buildTabs(root)} tab pages and tabs/index.json written in place`);
} else {
  const source = root.replace(/[\\/]$/, '');
  if (target === source || `${source}${sep}`.startsWith(`${target}${sep}`)) {
    throw new Error('The output directory must not be the source directory or contain it.');
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const name of SITE) {
    if (await stat(join(root, name)).catch(() => null)) await cp(join(root, name), join(target, name), { recursive: true });
  }
  console.log(`${await buildTabs(target)} tab pages written to ${target}`);
}
