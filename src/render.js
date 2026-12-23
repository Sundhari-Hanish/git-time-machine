// Packs the history and the page into a single HTML file that works offline.
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const read = (name, enc = 'utf8') => readFileSync(new URL(`./page/${name}`, import.meta.url), enc);
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function renderPage(name, history) {
  const slots = {
    title: escapeHtml(name),
    css: read('style.css').replace('{{font}}', () => read('font.woff2', 'base64')),
    js: read('app.js'),
    data: deflateSync(JSON.stringify({ name, ...history }), { level: 9 }).toString('base64'),
  };
  return read('index.html').replace(/\{\{(\w+)\}\}/g, (_, key) => slots[key]);
}
