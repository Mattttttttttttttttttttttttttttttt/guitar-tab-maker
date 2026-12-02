import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const SITE = ['index.html', 'css', 'js', 'edit', 'tab', 'library', 'licenses', 'tabs'];

async function tabIndex(tabsDir) {
  const files = (await readdir(tabsDir)).filter(f => f.endsWith('.json') && f !== 'index.json');
  const entries = [];
  for (const file of files) {
    const tab = JSON.parse(await readFile(join(tabsDir, file), 'utf8'));
    entries.push({ id: file.slice(0, -'.json'.length), title: tab.title || '', artist: tab.artist || '' });
  }
  entries.sort((a, b) => a.title.localeCompare(b.title));
  return `${JSON.stringify(entries, null, 2)}\n`;
}

/* With an output directory: copy the deployable site there. Without: refresh tabs/index.json in place. */
const target = process.argv[2] && resolve(process.argv[2]);

if (!target) {
  const dir = join(root, 'tabs');
  await writeFile(join(dir, 'index.json'), await tabIndex(dir));
  console.log('tabs/index.json updated');
} else {
  if (target === root.replace(/\/$/, '')) throw new Error('The output directory must not be the source directory.');
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const name of SITE) await cp(join(root, name), join(target, name), { recursive: true });
  await writeFile(join(target, 'tabs', 'index.json'), await tabIndex(join(target, 'tabs')));
  console.log(`site written to ${target}`);
}
