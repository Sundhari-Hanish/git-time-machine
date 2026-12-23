'use strict';
/* The repository as a culture under a microscope.
   Each file is a cell, each folder a membrane. Physics runs per folder, in the folder's own
   coordinates, so cells jostle their neighbours and whole folders drift as one body. */
(async () => {
const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- data ----------
const packed = Uint8Array.from(atob($('data').textContent.trim()), (c) => c.charCodeAt(0));
const data = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).json();
const { commits, paths, authors } = data;
const N = commits.length;

// Stains: [fluorescent, brightfield]
const STAINS = [
  ['#3fd6ee', '#0b78b4'], ['#ff5fa2', '#d92f73'], ['#ffb545', '#e07b12'], ['#a08bff', '#4a35a8'],
  ['#5ee6a0', '#138a68'], ['#ff7a5c', '#c93f24'], ['#e07bff', '#8d1f86'], ['#9aa3d6', '#737b9e'],
];
const OTHER = STAINS.length - 1;

// Playback axis: half commit count, half calendar time with long silences shortened,
// so busy weeks get room and quiet years don't stall the film.
const warp = new Float64Array(N);
{
  const gaps = commits.map((c, i) => (i ? c[0] - commits[i - 1][0] : 0));
  const cap = Math.max(1, (commits[N - 1][0] - commits[0][0]) / 40);
  const total = gaps.reduce((s, g) => s + Math.min(g, cap), 0) || 1;
  let acc = 0;
  for (let i = 0; i < N; i++) {
    acc += Math.min(gaps[i], cap) / total;
    warp[i] = N === 1 ? 0 : 0.5 * (i / (N - 1)) + 0.5 * acc;
  }
}
const DURATION = clamp(12 + N / 30, 14, 75); // seconds at 1x
function commitAt(p) { // last commit at or before p
  let lo = 0, hi = N - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (warp[m] <= p + 1e-9) lo = m; else hi = m - 1; }
  return lo;
}

// Languages ranked by the most lines they ever held; one quick replay also fills the river.
const BINS = 480;
const langNames = [...new Set(data.langs)];
const langOf = data.langs.map((l) => langNames.indexOf(l));
const riverRaw = langNames.map(() => new Float64Array(BINS));
{
  const lines = new Float64Array(data.fileCount), lang = new Int16Array(data.fileCount);
  const sum = new Float64Array(langNames.length);
  let bin = 0;
  const flush = (to) => { for (; bin < to; bin++) sum.forEach((v, l) => { riverRaw[l][bin] = v; }); };
  for (let i = 0; i < N; i++) {
    flush(Math.min(BINS, Math.ceil(warp[i] * (BINS - 1))));
    const ops = commits[i][3];
    for (let k = 0; k < ops.length; k += 3) {
      const f = ops[k];
      sum[lang[f]] -= lines[f];
      if (ops[k + 2] >= 0) lang[f] = langOf[ops[k + 2]];
      lines[f] = Math.max(0, ops[k + 1]);
      sum[lang[f]] += lines[f];
    }
  }
  flush(BINS);
}
const ranked = langNames.map((name, i) => ({ name, i, peak: Math.max(...riverRaw[i]) }))
  .filter((l) => l.name !== 'Other').sort((a, b) => b.peak - a.peak);
const colorOfLang = new Uint8Array(langNames.length).fill(OTHER);
const legend = ranked.slice(0, OTHER).map((l, c) => { colorOfLang[l.i] = c; return { name: l.name, c }; });
const river = STAINS.map(() => new Float64Array(BINS));
langNames.forEach((_, l) => riverRaw[l].forEach((v, b) => { river[colorOfLang[l]][b] += v; }));
if (colorOfLang.includes(OTHER)) legend.push({ name: 'Other', c: OTHER });
const riverMax = Math.max(1, ...Array.from({ length: BINS }, (_, b) => river.reduce((s, r) => s + r[b], 0)));

// ---------- world ----------
let files, dirs, root, bursts, at, seenAuthors, lineTotals;
const hash = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const sizeOf = (lines) => 2.6 + Math.pow(lines, 0.43) * 0.95;

function reset() {
  files = new Map(); dirs = new Map(); bursts = []; at = -1;
  seenAuthors = new Set(); lineTotals = new Float64Array(STAINS.length);
  root = { path: '', name: '', parent: null, depth: 0, x: 0, y: 0, r: 10, wx: 0, wy: 0, files: [], subs: [], seed: 1 };
  dirs.set('', root);
}
function dirFor(p) {
  const known = dirs.get(p);
  if (known) return known;
  const cut = p.lastIndexOf('/');
  const parent = dirFor(cut < 0 ? '' : p.slice(0, cut));
  const seed = [...p].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 99991, 7);
  const ang = hash(seed) * TAU;
  const d = { path: p, name: p.slice(cut + 1), parent, depth: parent.depth + 1, seed,
    x: Math.cos(ang) * parent.r * 0.7, y: Math.sin(ang) * parent.r * 0.7, r: 5, wx: 0, wy: 0, files: [], subs: [] };
  d.wx = parent.wx + d.x; d.wy = parent.wy + d.y;
  parent.subs.push(d); dirs.set(p, d);
  return d;
}
function place(f, pathId, live) {
  const p = paths[pathId];
  const cut = p.lastIndexOf('/');
  const dir = dirFor(cut < 0 ? '' : p.slice(0, cut));
  const old = f.dir;
  if (old) old.files.splice(old.files.indexOf(f), 1);
  f.path = p; f.name = p.slice(cut + 1); f.color = colorOfLang[langOf[pathId]];
  if (old !== dir) {
    const ang = hash(f.id + pathId) * TAU;
    // A new cell buds from the most recently active neighbour, as if it had divided.
    let mother = null;
    for (const s of dir.files) if (!s.dying && (!mother || s.heat > mother.heat)) mother = s;
    const reach = mother && live ? mother.r : dir.r * 0.85 * Math.sqrt(hash(f.id * 3 + 1));
    f.x = (mother && live ? mother.x : 0) + Math.cos(ang) * reach;
    f.y = (mother && live ? mother.y : 0) + Math.sin(ang) * reach;
    if (old && live) { f.ox = f.wx - (dir.wx + f.x); f.oy = f.wy - (dir.wy + f.y); f.fly = 1; }
    f.dir = dir;
  }
  dir.files.push(f);
}
function apply(i, live) {
  const [, author, , ops] = commits[i];
  seenAuthors.add(author);
  const big = ops.length > 900;
  for (let k = 0; k < ops.length; k += 3) {
    const id = ops[k], lines = ops[k + 1], pid = ops[k + 2];
    let f = files.get(id);
    if (lines < 0) {
      if (!f) continue;
      lineTotals[f.color] -= f.lines;
      files.delete(id);
      if (live) {
        f.dying = true; f.target = 0; f.lines = 0;
        if (bursts.length < 260) bursts.push({ x: f.wx, y: f.wy, r: Math.max(f.r, 3), color: f.color, t: 0, seed: id });
      } else f.dir.files.splice(f.dir.files.indexOf(f), 1);
      continue;
    }
    if (!f) {
      f = { id, x: 0, y: 0, wx: 0, wy: 0, ox: 0, oy: 0, fly: 0, r: 0, lines: 0, heat: 0, born: i, touches: 0, dir: null, dying: false, color: 0 };
      files.set(id, f);
    } else lineTotals[f.color] -= f.lines;
    if (pid >= 0) place(f, pid, live);
    f.lines = lines; lineTotals[f.color] += lines;
    f.target = sizeOf(lines); f.touches++; f.last = i;
    if (live) f.heat = big ? 0.45 : 1; else f.r = f.target;
  }
  at = i;
}

// ---------- physics ----------
function relax(d, passes) {
  const nodes = d.nodes;
  const n = nodes.length;
  if (!n) return;
  for (let pass = 0; pass < passes; pass++) {
    let maxR = 0;
    for (const a of nodes) {
      if (!pass) { // one gentle pull inward, then every pass pushes overlaps apart
        const k = 1 - 0.03 * Math.min(1, 30 / (Math.hypot(a.x, a.y) + 1));
        a.x *= k; a.y *= k;
      }
      if (a.pr > maxR) maxR = a.pr;
    }
    nodes.sort((a, b) => a.x - b.x); // sweep along x: only near neighbours get compared
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        if (dx > a.pr + maxR) break;
        const need = a.pr + b.pr;
        let dy = b.y - a.y;
        if (dy > need || dy < -need) continue;
        let q = dx * dx + dy * dy;
        if (q >= need * need) continue;
        if (q < 1e-4) { dx = 0.01 + hash(i + j * 7) * 0.02; dy = 0.01; q = dx * dx + dy * dy; }
        const dist = Math.sqrt(q), push = ((need - dist) / dist) * 0.62;
        const share = (b.pr * b.pr) / (a.pr * a.pr + b.pr * b.pr);
        a.x -= dx * push * share; a.y -= dy * push * share;
        b.x += dx * push * (1 - share); b.y += dy * push * (1 - share);
      }
    }
  }
}
function step(d, dt, passes, snap) {
  for (let i = d.subs.length - 1; i >= 0; i--) {
    const s = d.subs[i];
    step(s, dt, passes, snap);
    if (!s.subs.length && !s.files.length) { d.subs.splice(i, 1); dirs.delete(s.path); }
  }
  const grow = snap ? 1 : 1 - Math.exp(-dt * 7);
  for (let i = d.files.length - 1; i >= 0; i--) {
    const f = d.files[i];
    f.r += (f.target - f.r) * grow;
    if (f.dying && f.r < 0.4) { d.files.splice(i, 1); continue; }
    f.pr = f.r * (1 + f.heat * 0.12) + 0.9;
    f.heat *= Math.exp(-dt * 1.9);
    if (f.fly > 0) f.fly = Math.max(0, f.fly - dt * 1.1);
  }
  for (const s of d.subs) s.pr = s.r + 2.2;
  d.nodes = d.files.concat(d.subs);
  relax(d, passes);
  // Tightest circle around everything inside, found by walking towards the farthest child.
  let cx = 0, cy = 0, far = 0;
  for (let k = 0; k < 14; k++) {
    far = 0; let fx = 0, fy = 0;
    for (const a of d.nodes) {
      const l = Math.hypot(a.x - cx, a.y - cy) + 1e-6, e = l + a.pr;
      if (e > far) { far = e; fx = (a.x - cx) / l * e; fy = (a.y - cy) / l * e; }
    }
    const w = 0.5 / (k + 2); cx += fx * w; cy += fy * w;
  }
  const ease = snap ? 1 : 0.12;
  cx *= ease; cy *= ease;
  for (const a of d.nodes) { a.x -= cx; a.y -= cy; }
  if (d.parent) { d.x += cx; d.y += cy; }
  const want = d.nodes.length ? far + (d.parent ? 2.4 : 6) : 0;
  d.r += (want - d.r) * (snap ? 1 : 1 - Math.exp(-dt * 6));
}
function locate(d) {
  for (const f of d.files) {
    const e = f.fly * f.fly * (3 - 2 * f.fly);
    f.wx = d.wx + f.x + f.ox * e; f.wy = d.wy + f.y + f.oy * e;
  }
  for (const s of d.subs) { s.wx = d.wx + s.x; s.wy = d.wy + s.y; locate(s); }
}
function simulate(dt) {
  const n = files.size;
  step(root, dt, n > 2500 ? 3 : n > 900 ? 6 : 10, false);
  locate(root);
  for (const b of bursts) b.t += dt * 1.25;
  bursts = bursts.filter((b) => b.t < 1);
}
function settle(budget) {
  const t0 = performance.now();
  let k = 0;
  do step(root, 0.05, 8, true); while (++k < 60 && performance.now() - t0 < budget);
  locate(root);
}

// ---------- drawing ----------
const dish = $('dish'), ctx = dish.getContext('2d');
let bright = false, W = 0, H = 0, dpr = 1, field = null, sprites = [], glows = [];
let picked = -1, hover = null, pinned = null;
const cam = { x: 0, y: 0, z: 1, zoom: 1, px: 0, py: 0 };
const stain = (c) => STAINS[c][bright ? 1 : 0];
const alpha = (hex, a) => hex + Math.round(clamp(a, 0, 1) * 255).toString(16).padStart(2, '0');
const makeCanvas = (w, h = w) => { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };

function cellSprite(color, variant) {
  const S = 192, R = 84, c = makeCanvas(S), g = c.getContext('2d'), m = S / 2;
  g.translate(m, m);
  const outline = () => {
    g.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * TAU;
      const r = R * (1 + 0.022 * Math.sin(a * 2 + variant * 2.1) + 0.016 * Math.sin(a * 3 + variant * 4.7));
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
  };
  outline();
  const body = g.createRadialGradient(-R * 0.25, -R * 0.3, R * 0.05, 0, 0, R * 1.04);
  if (bright) { body.addColorStop(0, alpha(color, 0.16)); body.addColorStop(0.65, alpha(color, 0.34)); body.addColorStop(1, alpha(color, 0.66)); }
  else { body.addColorStop(0, alpha(color, 0.2)); body.addColorStop(0.6, alpha(color, 0.32)); body.addColorStop(1, alpha(color, 0.78)); }
  g.fillStyle = body; g.fill();
  g.save(); g.clip();
  for (let i = 0; i < 26; i++) { // granules
    const a = hash(i + variant * 40) * TAU, q = R * (0.4 + 0.5 * hash(i * 3 + variant * 9));
    g.fillStyle = alpha(color, 0.14 + 0.25 * hash(i * 5 + variant));
    g.beginPath(); g.arc(Math.cos(a) * q, Math.sin(a) * q, 1.5 + 4.5 * hash(i * 7 + variant), 0, TAU); g.fill();
  }
  g.restore();
  outline(); g.lineWidth = 5; g.strokeStyle = alpha(color, 0.95); g.stroke();
  const nx = R * (hash(variant + 3) - 0.5) * 0.4, ny = R * (hash(variant + 5) - 0.5) * 0.4;
  const nuc = g.createRadialGradient(nx - 6, ny - 8, 2, nx, ny, R * 0.36);
  nuc.addColorStop(0, alpha(color, bright ? 0.72 : 1)); nuc.addColorStop(0.8, alpha(color, bright ? 0.88 : 0.8)); nuc.addColorStop(1, alpha(color, 0));
  g.fillStyle = nuc; g.beginPath(); g.ellipse(nx, ny, R * 0.36, R * 0.31, variant, 0, TAU); g.fill();
  g.fillStyle = bright ? '#ffffff66' : '#ffffffaa'; // nucleolus
  g.beginPath(); g.arc(nx - R * 0.07, ny - R * 0.07, R * 0.065, 0, TAU); g.fill();
  return c;
}
function glowSprite(color) {
  const c = makeCanvas(128), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 12, 64, 64, 64);
  r.addColorStop(0, alpha(color, bright ? 0.6 : 0.85)); r.addColorStop(0.45, alpha(color, bright ? 0.24 : 0.3)); r.addColorStop(1, alpha(color, 0));
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  return c;
}
function paintField(w, h) { // the lit field of the microscope
  const c = makeCanvas(w, h), g = c.getContext('2d');
  const r = g.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.hypot(w, h) * 0.6);
  if (bright) { r.addColorStop(0, '#fbfbff'); r.addColorStop(0.45, '#eef0f9'); r.addColorStop(1, '#d3d8ea'); }
  else { r.addColorStop(0, '#231a5c'); r.addColorStop(0.5, '#150f3b'); r.addColorStop(1, '#0a0720'); }
  g.fillStyle = r; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) { // dust, out of focus
    const s = (1 + 9 * hash(i * 9) ** 3) * dpr;
    g.fillStyle = bright ? `rgba(60,45,130,${0.02 + 0.04 * hash(i)})` : `rgba(170,160,255,${0.015 + 0.045 * hash(i)})`;
    g.beginPath(); g.arc(hash(i * 3 + 1) * w, hash(i * 5 + 2) * h, s, 0, TAU); g.fill();
  }
  return c;
}
function restain() {
  sprites = STAINS.map((_, c) => [0, 1, 2, 3].map((v) => { // each at 192, 96, 48 and 24 px, so small cells stay smooth
    const sizes = [cellSprite(stain(c), v)];
    for (let s = 96; s >= 24; s /= 2) { const m = makeCanvas(s); m.getContext('2d').drawImage(sizes.at(-1), 0, 0, s, s); sizes.push(m); }
    return sizes;
  }));
  glows = STAINS.map((_, c) => glowSprite(stain(c)));
  field = paintField(dish.width, dish.height);
  document.documentElement.classList.toggle('bright', bright);
  $('light').textContent = bright ? 'Dark' : 'Light';
  buildLegend(); paintRiver();
}
function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  dish.width = W * dpr; dish.height = H * dpr;
  field = paintField(dish.width, dish.height);
  const rv = $('river'), box = rv.getBoundingClientRect();
  rv.width = Math.max(1, box.width * dpr); rv.height = Math.max(1, box.height * dpr);
  paintRiver();
}

function membrane(g, d, time) {
  g.beginPath();
  const n = 60, a1 = d.seed % 7, soft = Math.min(1.4, d.r * 0.012);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const r = d.r + soft * (Math.sin(a * 3 + a1 + time * 0.7) + 0.7 * Math.sin(a * 5 - time * 0.5 + a1 * 2));
    g.lineTo(d.wx + Math.cos(a) * r, d.wy + Math.sin(a) * r);
  }
  g.closePath();
}
function curvedText(g, text, x, y, r, size) {
  g.font = `600 ${size}px "Familjen Grotesk", sans-serif`;
  const widths = [...text].map((ch) => g.measureText(ch).width + size * 0.03);
  const total = widths.reduce((a, b) => a + b, 0);
  for (const mode of ['strokeText', 'fillText']) { // all outlines first, so none cuts into a letter
    let ang = -Math.PI / 2 - total / r / 2;
    [...text].forEach((ch, i) => {
      ang += widths[i] / r / 2;
      g.save();
      g.translate(x + Math.cos(ang) * r, y + Math.sin(ang) * r); g.rotate(ang + Math.PI / 2);
      g[mode](ch, 0, 0);
      g.restore();
      ang += widths[i] / r / 2;
    });
  }
}

let labelled = [];
function drawWorld(g, view, time) {
  const { cx, cy, z } = view;
  g.save();
  g.translate(cx, cy); g.scale(z, z); g.translate(-cam.x, -cam.y);
  const ink = bright ? '38,29,85' : '205,196,255';

  // folders
  const all = [];
  (function walk(d) { for (const s of d.subs) { all.push(s); walk(s); } })(root);
  for (const d of all) {
    if (d.r * z < 3) continue;
    membrane(g, d, time);
    g.fillStyle = `rgba(${ink},${bright ? 0.045 : 0.05})`; g.fill();
    g.lineWidth = (d.depth === 1 ? 1.6 : 1) * view.px / z;
    g.strokeStyle = `rgba(${ink},${d.depth === 1 ? 0.5 : 0.26})`; g.stroke();
  }

  // activity glow sits under the cells
  const blend = bright ? 'multiply' : 'lighter';
  g.globalCompositeOperation = blend;
  const dim = (f) => (picked >= 0 && f.color !== picked ? 0.1 : 1);
  const each = (fn) => { const go = (d) => { for (const f of d.files) fn(f); for (const s of d.subs) go(s); }; go(root); };
  each((f) => {
    if (f.heat < 0.04) return;
    const r = f.r * 1.5 + 7 * f.heat + 3;
    g.globalAlpha = f.heat * dim(f) * 0.65;
    g.drawImage(glows[f.color], f.wx - r, f.wy - r, r * 2, r * 2);
  });

  // cells
  g.globalCompositeOperation = bright ? 'multiply' : 'source-over';
  each((f) => {
    const beat = calm ? 0 : 0.018 * Math.sin(time * 1.6 + f.id * 1.7);
    const r = f.r * (1 + f.heat * 0.12), scr = r * z / view.px;
    if (scr < 0.3) return;
    g.globalAlpha = dim(f) * (f.dying ? 0.4 : 1);
    if (scr < 3.2) {
      g.fillStyle = alpha(stain(f.color), 0.85);
      g.beginPath(); g.arc(f.wx, f.wy, r, 0, TAU); g.fill();
      return;
    }
    const k = r * 192 / 168;
    const level = clamp(Math.floor(Math.log2(192 / (2 * k * z))), 0, 3);
    g.drawImage(sprites[f.color][f.id & 3][level], f.wx - k * (1 + beat), f.wy - k * (1 - beat), 2 * k * (1 + beat), 2 * k * (1 - beat));
  });

  // deaths: the membrane lets go and scatters
  g.globalCompositeOperation = blend;
  for (const b of bursts) {
    const out = 1 - (1 - b.t) ** 3, fade = (1 - b.t) ** 1.5;
    if (picked >= 0 && b.color !== picked) continue;
    g.globalAlpha = fade * 0.8; g.strokeStyle = g.fillStyle = stain(b.color);
    g.lineWidth = 1.6 * fade + 0.2;
    g.beginPath(); g.arc(b.x, b.y, b.r * (1 + out * 1.3), 0, TAU); g.stroke();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9 + hash(b.seed + i) * 0.1) * TAU, q = b.r * (0.8 + out * (1.2 + 1.6 * hash(b.seed * 2 + i)));
      g.beginPath(); g.arc(b.x + Math.cos(a) * q, b.y + Math.sin(a) * q, Math.max(0.1, b.r * 0.13 * fade), 0, TAU); g.fill();
    }
  }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';

  for (const f of [hover, pinned]) {
    if (!f || !files.has(f.id)) continue;
    g.lineWidth = 2 * view.px / z; g.strokeStyle = bright ? '#261d55' : '#ffffff';
    g.beginPath(); g.arc(f.wx, f.wy, f.r * 1.1 + 2.5 * view.px / z, 0, TAU); g.stroke();
  }
  g.restore();

  // folder names ride on their membranes, drawn in screen space so they stay crisp
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const boxes = [];
  labelled = all.filter((d) => d.r * z / view.px > 34 && d.depth <= 3).sort((a, b) => a.depth - b.depth || b.r - a.r).slice(0, 26);
  for (const d of labelled) {
    const R = d.r * z, x = cx + (d.wx - cam.x) * z, y = cy + (d.wy - cam.y) * z;
    const size = clamp(R / view.px * 0.13, 12, 22) * view.px * (d.depth === 1 ? 1 : 0.88);
    g.font = `600 ${size}px "Familjen Grotesk", sans-serif`;
    const w = g.measureText(d.name).width;
    if (w > R * 2.1) continue;
    const box = [x - w / 2, y - R - size, x + w / 2, y - R + size];
    if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    g.lineWidth = size * 0.42; g.strokeStyle = bright ? '#eff1f9' : '#191245'; g.fillStyle = bright ? '#261d55' : '#ece9ff';
    curvedText(g, d.name, x, y, R, size);
  }
}
function frameFor(w, h, px) { // where the culture sits on a surface of this size
  const small = w / px < 760;
  const top = (small ? 150 : 34) * px, bottom = (small ? 180 : 176) * px;
  const room = Math.min(w * (small ? 0.94 : 0.6), h - top - bottom);
  return { cx: w / 2, cy: top + (h - top - bottom) / 2, fit: room / 2 / Math.max(root.r, 24), px };
}
function draw(time) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(field, 0, 0);
  const f = frameFor(dish.width, dish.height, dpr);
  drawWorld(ctx, { cx: f.cx + cam.px * dpr, cy: f.cy + cam.py * dpr, z: cam.z * cam.zoom, px: dpr }, time);
}

// ---------- river: lines of code per language over the whole history ----------
let riverFull = null, ticks = [];
{
  let last = null, lastP = -1;
  const span = commits[N - 1][0] - commits[0][0];
  const monthly = span < 86400 * 500;
  commits.forEach((c, i) => {
    const d = new Date(c[0] * 1000);
    const key = monthly ? d.toLocaleDateString('en', { month: 'short' }) : String(d.getFullYear());
    if (key !== last) { if (warp[i] - lastP > 0.045 && warp[i] < 0.97) { ticks.push([warp[i], key]); lastP = warp[i]; } last = key; }
  });
}
function riverImage(w, h, px) {
  const c = makeCanvas(w, h), g = c.getContext('2d'), base = h - 20 * px;
  const low = new Float64Array(BINS);
  for (let s = 0; s < river.length; s++) {
    g.beginPath();
    for (let b = 0; b < BINS; b++) g.lineTo(b / (BINS - 1) * w, base - low[b] / riverMax * (base - 2));
    for (let b = BINS - 1; b >= 0; b--) { low[b] += river[s][b]; g.lineTo(b / (BINS - 1) * w, base - low[b] / riverMax * (base - 2)); }
    g.closePath(); g.fillStyle = stain(s); g.globalAlpha = picked >= 0 && picked !== s ? 0.18 : 0.92; g.fill();
  }
  return c;
}
function drawRiver(g, img, x, y, w, h, px) {
  const base = h - 20 * px, X = pos * w;
  g.globalAlpha = 0.24; g.drawImage(img, x, y);
  g.globalAlpha = 1;
  if (X >= 1) g.drawImage(img, 0, 0, X, h, x, y, X, h);
  g.fillStyle = bright ? '#261d55' : '#ffffff';
  g.fillRect(x + clamp(X - px, 0, w - 2 * px), y, 2 * px, base);
  g.fillStyle = bright ? '#5f5889' : '#a39dce';
  g.font = `400 ${13 * px}px "Familjen Grotesk", sans-serif`; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  let free = -1;
  for (const [p, label] of ticks) {
    const tx = p * w, tw = g.measureText(label).width;
    if (tx < free || tx + tw > w) continue;
    g.fillText(label, x + tx, y + h - 3 * px); free = tx + tw + 12 * px;
  }
}
function paintRiver() { const c = $('river'); riverFull = riverImage(c.width, c.height, dpr); }

// ---------- words ----------
let shown = -1, captionAt = 0, captionFor = -1, textAt = 0;
const dateText = (i) => new Date(commits[i][0] * 1000).toLocaleDateString('en', { month: 'long', year: 'numeric' }).replace(' ', '\n');
const longDate = (i) => new Date(commits[i][0] * 1000).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' });
const statsText = () => `${plural(files.size, 'file')}\n${plural(Math.round(lineTotals.reduce((a, b) => a + b, 0)), 'line')}\n${plural(seenAuthors.size, 'author')}`;
function words(now, force) {
  if ((!force && now - textAt < 90) || (shown === at && !force)) return;
  textAt = now; shown = at;
  $('date').textContent = dateText(at);
  $('stats').textContent = statsText();
  const total = lineTotals.reduce((a, b) => a + b, 0) || 1;
  for (const l of legend) {
    const share = lineTotals[l.c] / total * 100;
    l.pct.textContent = share <= 0 ? '' : share < 1 ? '<1%' : `${Math.round(share)}%`;
  }
  if (force || now - captionAt > 1100) { // hold each message long enough to read
    captionAt = now; captionFor = at;
    $('subject').textContent = commits[at][2] || 'No message'; $('author').textContent = authors[commits[at][1]];
  }
  $('scrub').setAttribute('aria-valuenow', Math.round(pos * 100));
  $('scrub').setAttribute('aria-valuetext', longDate(at));
  if (pinned) fillCard();
}
function buildLegend() {
  $('langs').replaceChildren(...legend.map((l) => {
    const b = document.createElement('button'), dot = document.createElement('i'), name = document.createElement('span');
    l.pct = document.createElement('span'); name.textContent = l.name;
    b.style.setProperty('--c', stain(l.c)); b.setAttribute('aria-pressed', picked === l.c);
    b.append(dot, name, l.pct);
    b.onclick = () => { picked = picked === l.c ? -1 : l.c; buildLegend(); paintRiver(); };
    return b;
  }));
  $('langs').classList.toggle('picking', picked >= 0);
  shown = -1;
}

// ---------- one file's life ----------
let life = null;
function pin(f) {
  pinned = f; $('card').hidden = !f;
  if (!f) return;
  life = [];
  commits.forEach((c, i) => { for (let k = 0; k < c[3].length; k += 3) if (c[3][k] === f.id) life.push([warp[i], c[3][k + 1]]); });
  fillCard();
}
function fillCard() {
  const f = pinned, alive = files.get(f.id);
  if (alive) pinned = alive;
  const cur = alive ?? f;
  $('card-name').textContent = cur.name; $('card-path').textContent = cur.path;
  $('card-facts').textContent = alive
    ? `${plural(cur.lines, 'line')}, changed ${plural(cur.touches, 'time')}\nAdded ${longDate(cur.born)}\nLast touched ${longDate(cur.last)}`
    : 'Not in the repository at this point';
  const c = $('card-chart'); c.width = 250 * dpr; c.height = 56 * dpr;
  const g = c.getContext('2d'), w = c.width, h = c.height, max = Math.max(1, ...life.map((l) => l[1]));
  const trace = () => {
    g.beginPath(); g.moveTo(life[0][0] * w, h);
    life.forEach(([p, v], i) => {
      const y = h - Math.max(0, v) / max * (h - 4);
      g.lineTo(p * w, i ? h - Math.max(0, life[i - 1][1]) / max * (h - 4) : h); g.lineTo(p * w, y);
    });
    g.lineTo(w, h - Math.max(0, life[life.length - 1][1]) / max * (h - 4)); g.lineTo(w, h); g.closePath();
  };
  trace(); g.fillStyle = alpha(stain(cur.color), 0.28); g.fill();
  g.save(); g.beginPath(); g.rect(0, 0, pos * w, h); g.clip(); trace(); g.fillStyle = stain(cur.color); g.fill(); g.restore();
}

// ---------- playback ----------
let pos = 0, playing = !calm, speed = 1, clock = 0, prev = 0, hold = 0;
function setPlaying(v) {
  if (v && pos >= 1) seek(0);
  playing = v; $('play').textContent = v ? 'Pause' : pos >= 1 ? 'Replay' : 'Play';
}
function seek(p) {
  pos = clamp(p, 0, 1);
  const goal = commitAt(pos);
  if (goal < at || goal - at > 60) {
    if (goal < at) { // rebuild from the start, but let surviving cells keep their place
      const was = files, wasDirs = dirs;
      reset();
      while (at < goal) apply(at + 1, false);
      for (const f of files.values()) { const o = was.get(f.id); if (o && o.path === f.path) { f.x = o.x; f.y = o.y; } }
      for (const d of dirs.values()) { const o = wasDirs.get(d.path); if (o) { d.x = o.x; d.y = o.y; d.r = o.r; } }
    } else while (at < goal) apply(at + 1, false);
    settle(45);
  } else while (at < goal) apply(at + 1, true);
  if (pinned) pinned = files.get(pinned.id) ?? pinned;
  hover = null; $('tip').hidden = true;
  if (!playing) $('play').textContent = pos >= 1 ? 'Replay' : 'Play';
  shown = -1; captionAt = 0;
}
function advance(dt) {
  clock += dt;
  if (playing) {
    pos = Math.min(1, pos + (dt * speed) / DURATION);
    const goal = commitAt(pos);
    while (at < goal) apply(at + 1, true);
    if (pos >= 1) { setPlaying(false); captionAt = 0; shown = -1; }
  }
  simulate(dt);
  const f = frameFor(dish.width, dish.height, dpr);
  cam.z += (f.fit - cam.z) * (1 - Math.exp(-dt * 2.5));
}
function paint(now) {
  draw(calm ? 0 : clock);
  const c = $('river'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  drawRiver(g, riverFull, 0, 0, c.width, c.height, dpr);
  words(now);
}
let manual = false;
function loop(now) {
  if (manual) return;
  const dt = Math.min(0.05, (now - prev) / 1000 || 0.016);
  prev = now;
  advance(dt); paint(now);
  if (film) film.frame();
  requestAnimationFrame(loop);
}

// ---------- save video ----------
let film = null;
function startFilm() {
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => window.MediaRecorder?.isTypeSupported(t));
  if (!type) { $('hint').textContent = 'This browser cannot record video. Try Chrome or Edge.'; return; }
  const w = 1920, h = 1080, px = 1.4, c = makeCanvas(w, h), g = c.getContext('2d', { alpha: false });
  const back = paintField(w, h), rw = w - 100, rh = 118, img = riverImage(rw, rh, px);
  const rec = new MediaRecorder(c.captureStream(60), { mimeType: type, videoBitsPerSecond: 14e6 }), chunks = [];
  const line = (text, x, y, font, color, align = 'left') => { g.font = `${font} "Familjen Grotesk", sans-serif`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillText(text, x, y); };
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(chunks, { type })); a.download = `${data.name}-time-machine.${type.includes('mp4') ? 'mp4' : 'webm'}`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    c.width = 1;
  };
  film = {
    tail: 0,
    frame() {
      const ink = bright ? '#261d55' : '#ece9ff', quiet = bright ? '#5f5889' : '#a39dce';
      g.drawImage(back, 0, 0);
      const f = frameFor(w, h, px), own = frameFor(dish.width, dish.height, dpr);
      const keep = [cam.x, cam.y]; cam.x = cam.y = 0;
      drawWorld(g, { cx: f.cx, cy: f.cy, z: cam.z * f.fit / own.fit, px }, clock);
      [cam.x, cam.y] = keep;
      line(data.name, 50, 72, '600 30px', ink);
      dateText(at).split('\n').forEach((t, i) => line(t, 46, 160 + i * 88, '600 94px', ink));
      statsText().split('\n').forEach((t, i) => line(t, 50, 306 + i * 34, '400 24px', quiet));
      legend.forEach((l, i) => { g.fillStyle = stain(l.c); g.beginPath(); g.arc(w - 58, 64 + i * 38, 9, 0, TAU); g.fill(); line(l.name, w - 82, 72 + i * 38, '400 23px', ink, 'right'); });
      const said = commits[Math.max(0, captionFor)];
      line(said[2].length > 90 ? said[2].slice(0, 89) + '…' : said[2], 50, h - rh - 50, '500 26px', ink);
      const sw = g.measureText(said[2].length > 90 ? said[2].slice(0, 89) + '…' : said[2]).width;
      line(authors[said[1]], 50 + sw + 20, h - rh - 50, '400 22px', quiet);
      drawRiver(g, img, 50, h - rh - 24, rw, rh, px);
      if (pos >= 1 && ++this.tail > 120) stopFilm();
    },
  };
  film.rec = rec;
  $('save').textContent = 'Stop and save';
  $('hint').textContent = 'Recording. Keep this tab in front until the film ends.';
  seek(0); setPlaying(true); rec.start(1000);
}
function stopFilm() {
  const f = film; film = null;
  f.rec.stop();
  $('save').textContent = 'Save video'; $('hint').textContent = 'Video saved to your downloads';
}

// ---------- controls ----------
$('play').onclick = () => setPlaying(!playing);
$('speed').onclick = () => { const s = [0.5, 1, 2, 4]; speed = s[(s.indexOf(speed) + 1) % 4]; $('speed').textContent = `${speed}×`; };
$('light').onclick = () => { bright = !bright; restain(); };
$('save').onclick = () => (film ? stopFilm() : startFilm());
$('card-close').onclick = () => pin(null);
const scrub = $('scrub');
const scrubTo = (e) => { const b = scrub.getBoundingClientRect(); seek((e.clientX - b.left) / b.width); };
let resume = false;
scrub.onpointerdown = (e) => { scrub.setPointerCapture(e.pointerId); resume = playing; setPlaying(false); scrubTo(e); };
scrub.onpointermove = (e) => { if (scrub.hasPointerCapture(e.pointerId)) scrubTo(e); };
scrub.onpointerup = scrub.onpointercancel = () => { if (resume && pos < 1) setPlaying(true); resume = false; };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setPlaying(!playing); }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault(); setPlaying(false);
    seek(warp[clamp(at + (e.key === 'ArrowRight' ? 1 : -1), 0, N - 1)]);
  }
  if (e.key === 'Escape') pin(null);
});
const toWorld = (x, y) => {
  const f = frameFor(dish.width, dish.height, dpr), z = cam.z * cam.zoom;
  return [(x * dpr - f.cx - cam.px * dpr) / z, (y * dpr - f.cy - cam.py * dpr) / z];
};
function pick(x, y) {
  const [wx, wy] = toWorld(x, y), slack = 3 * dpr / (cam.z * cam.zoom);
  let best = null, close = Infinity;
  for (const f of files.values()) { const d = Math.hypot(f.wx - wx, f.wy - wy) - f.r; if (d < slack && d < close) { close = d; best = f; } }
  return best;
}
let drag = null;
dish.onpointerdown = (e) => { dish.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, px: cam.px, py: cam.py, moved: false }; };
dish.onpointermove = (e) => {
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) { cam.px = drag.px + dx; cam.py = drag.py + dy; dish.classList.add('dragging'); }
    return;
  }
  hover = pick(e.clientX, e.clientY);
  dish.classList.toggle('over', !!hover);
  const tip = $('tip'); tip.hidden = !hover;
  if (hover) {
    tip.textContent = `${hover.path}\n${plural(hover.lines, 'line')}`;
    tip.style.left = `${Math.min(e.clientX + 16, W - tip.offsetWidth - 10)}px`; tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 10)}px`;
  }
};
dish.onpointerup = (e) => { if (drag && !drag.moved) pin(pick(e.clientX, e.clientY)); drag = null; dish.classList.remove('dragging'); };
dish.onpointercancel = () => { drag = null; dish.classList.remove('dragging'); };
dish.onpointerleave = () => { if (!drag) { hover = null; $('tip').hidden = true; } };
dish.addEventListener('wheel', (e) => {
  e.preventDefault();
  const [wx, wy] = toWorld(e.clientX, e.clientY);
  const was = cam.zoom;
  cam.zoom = clamp(was * Math.exp(-e.deltaY * 0.0015), 1, 14);
  const k = cam.z * (was - cam.zoom) / dpr;
  cam.px += wx * k; cam.py += wy * k; // keep the point under the cursor still
  if (cam.zoom === 1) cam.px = cam.py = 0;
}, { passive: false });
dish.ondblclick = () => { cam.zoom = 1; cam.px = cam.py = 0; };
addEventListener('resize', resize);
// After a mouse click, let go of the button so Space goes back to play and pause.
addEventListener('click', (e) => { if (e.detail && e.target.closest('button')) document.activeElement.blur(); });

await document.fonts.load('600 20px "Familjen Grotesk"');
reset(); resize(); restain(); seek(calm ? 1 : 0);
settle(30);
cam.z = frameFor(dish.width, dish.height, dpr).fit;
setPlaying(!calm); words(0, true);
// For scripts that film the page frame by frame.
window.timeMachine = { seek, play: () => setPlaying(true), pause: () => setPlaying(false),
  step(dt) { manual = true; advance(dt); paint(clock * 1000); }, get done() { return pos >= 1; } };
requestAnimationFrame(loop);
})();
