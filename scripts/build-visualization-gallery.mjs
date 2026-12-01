import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The homepage is the single source of truth for the static gallery.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const gallery = html.split('id="visualGallery"')[1]?.split('</div>')[0];
if (!gallery) throw new Error('Homepage visualisation gallery not found');
const decode = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const prefix = 'demos/atmosferi-viz/';
const items = [...gallery.matchAll(/<button\b([^>]*data-full="[^"]+"[^>]*)>/g)].map(([, attrs]) => {
  const get = key => decode(attrs.match(new RegExp(`${key}="([^"]*)"`))?.[1] || '');
  const full = get('data-full');
  const stablePath = full.startsWith(prefix) ? full.slice(prefix.length) : full;
  return { key: `static:${stablePath}`, src: '/' + full, title: get('data-project-title') || get('data-cap'), caption: get('data-cap') };
});
if (!items.length || new Set(items.map(x => x.key)).size !== items.length) throw new Error('Invalid homepage gallery inventory');
fs.mkdirSync(path.join(root, 'admin/src/data'), { recursive: true });
fs.writeFileSync(path.join(root, 'admin/src/data/visualization-gallery.ts'), 'export default ' + JSON.stringify(items, null, 2) + ';\n');
console.log(`Homepage gallery inventory: ${items.length} images`);
