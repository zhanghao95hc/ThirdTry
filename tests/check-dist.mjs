import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

// Vite can produce a perfectly valid HTTP build that cannot load from file://.
const root = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', root), 'utf8');
const assets = [...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+)"/gi)].map(match => match[1]);
assert.ok(assets.some(path => path.endsWith('.js')) && assets.some(path => path.endsWith('.css')), 'Missing app bundle');
const checked = new Set();
async function check(path, from) {
  if (path.startsWith('data:') || path.startsWith('#')) return;
  const file = new URL(path, from);
  assert.ok(file.href.startsWith(root.href), 'Asset must load relative to dist/ in Electron: ' + path);
  if (checked.has(file.href)) return;
  checked.add(file.href);
  const info = await stat(file);
  assert.ok(info.isFile() && info.size, 'Missing or empty asset: ' + path);
  if (file.pathname.endsWith('.css')) {
    const css = await readFile(file, 'utf8');
    for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) await check(match[1], file);
  }
}
for (const asset of assets) await check(asset, root);
console.log('Verified ' + checked.size + ' local assets for HTTP and file://.');
