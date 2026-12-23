// Reads a repository's history with `git log` and turns it into a compact
// list of "what changed in each commit" that the page can replay.
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';

const NOISE = [
  /(^|\/)(node_modules|vendor|third_party|bower_components|dist|\.yarn)\//,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/,
  /\.(min\.(js|css)|map|snap)$/,
];

const LANGUAGES = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript',
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  py: 'Python', pyi: 'Python', ipynb: 'Notebooks', rb: 'Ruby', erb: 'Ruby', go: 'Go', rs: 'Rust',
  java: 'Java', kt: 'Kotlin', kts: 'Kotlin', swift: 'Swift', m: 'Objective-C',
  c: 'C', h: 'C', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++', cs: 'C#',
  php: 'PHP', scala: 'Scala', ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', hs: 'Haskell',
  clj: 'Clojure', lua: 'Lua', dart: 'Dart', r: 'R', jl: 'Julia', zig: 'Zig',
  sh: 'Shell', bash: 'Shell', zsh: 'Shell', fish: 'Shell', ps1: 'PowerShell',
  html: 'HTML', htm: 'HTML', ejs: 'HTML', vue: 'Vue', svelte: 'Svelte',
  css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS', styl: 'CSS', sql: 'SQL',
  md: 'Docs', mdx: 'Docs', rst: 'Docs', txt: 'Docs', adoc: 'Docs',
  json: 'Config', yml: 'Config', yaml: 'Config', toml: 'Config', ini: 'Config', cfg: 'Config', xml: 'Config',
};
const BINARY_LINES = 12; // git reports no line counts for binaries, so draw them small

export const languageOf = (file) => {
  const ext = path.posix.extname(file).slice(1).toLowerCase();
  return (Object.hasOwn(LANGUAGES, ext) && LANGUAGES[ext]) || 'Other';
};
export const isNoise = (file) => NOISE.some((re) => re.test(file));

export function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  if (r.error) throw new Error('Could not run git. Is it installed and on your PATH?');
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Yields NUL-separated tokens from a stream without holding it all in memory. */
async function* tokens(stream) {
  const decoder = new StringDecoder('utf8');
  let rest = '';
  for await (const chunk of stream) {
    const parts = (rest + decoder.write(chunk)).split('\0');
    rest = parts.pop();
    yield* parts;
  }
  rest += decoder.end();
  if (rest) yield rest;
}

/** Yields { time, author, subject, changes: [{ status, from, path, added, removed }] }, oldest first. */
export async function* readCommits(repo) {
  // First-parent history keeps the replay exact: every step is a state the main branch really had.
  const child = spawn('git', ['-C', repo, '-c', 'diff.renameLimit=2000', 'log', '--reverse', '--first-parent', '-m',
    '--root', '--raw', '--numstat', '-M', '-z', '--format=%x01%ct%x02%aN%x02%s', 'HEAD', '--'],
  { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const done = new Promise((resolve, reject) => { child.on('close', resolve); child.on('error', reject); });

  const it = tokens(child.stdout);
  const next = async () => (await it.next()).value ?? '';
  let commit = null;
  let byPath = null;
  for await (const raw of { [Symbol.asyncIterator]: () => ({ next: () => it.next() }) }) {
    const token = raw.replace(/^\n+/, '');
    if (!token) continue;
    if (token[0] === '\x01') {
      if (commit) yield commit;
      const [time, author, subject] = token.slice(1).split('\x02');
      commit = { time: +time, author, subject: (subject ?? '').trim(), changes: [] };
      byPath = new Map();
    } else if (token[0] === ':') {
      const [oldMode, newMode, , , code] = token.slice(1).split(' ');
      const status = code[0];
      let from = await next();
      let to = from;
      if (status === 'R' || status === 'C') to = await next();
      if (oldMode === '160000' || newMode === '160000') continue; // submodules
      const change = { status, from, path: to, added: 0, removed: 0, binary: false };
      commit.changes.push(change);
      byPath.set(to, change);
    } else {
      const [added, removed, inline] = token.split('\t');
      let file = inline;
      if (token.endsWith('\t')) { await next(); file = await next(); }
      const change = byPath?.get(file);
      if (!change) continue;
      change.binary = added === '-';
      if (!change.binary) { change.added = +added; change.removed = +removed; }
    }
  }
  if (commit) yield commit;
  if ((await done) !== 0) throw new Error(stderr.trim() || 'git log failed');
}

/** Folds commits into the data the page replays. */
export async function buildHistory(commits, { maxFiles = 5000, keepNoise = false, onProgress } = {}) {
  const live = new Map(); // path -> file
  const files = [];
  const out = [];
  const authors = new Map();
  let clock = 0;

  const create = (p) => {
    const file = { id: files.length, path: p, lines: 0, peak: 0 };
    files.push(file);
    live.set(p, file);
    return file;
  };

  for await (const c of commits) {
    clock = Math.max(clock, c.time); // clocks lie; never step backwards
    const ops = []; // [file, lines (-1 = deleted), path if new or moved]
    const set = (file, lines, movedTo) => {
      file.lines = Math.max(0, lines);
      file.peak = Math.max(file.peak, file.lines);
      ops.push([file, file.lines, movedTo]);
    };
    const wanted = (p) => keepNoise || !isNoise(p);
    // Take every departing path out first, so swaps like a->b, b->a work.
    const moving = new Map();
    for (const ch of c.changes) {
      if (ch.status !== 'R' && ch.status !== 'D') continue;
      const file = live.get(ch.from);
      if (!file) continue;
      live.delete(ch.from);
      if (ch.status === 'D' || !wanted(ch.path)) ops.push([file, -1, null]);
      else moving.set(ch, file);
    }
    for (const ch of c.changes) {
      if (ch.status === 'D' || !wanted(ch.path)) continue;
      const moved = moving.get(ch);
      if (moved) live.set(ch.path, moved);
      const known = live.get(ch.path);
      const file = known ?? create(ch.path);
      if (ch.binary) set(file, BINARY_LINES, moved || !known ? ch.path : null);
      else {
        const before = ch.status === 'A' ? 0 : file.lines;
        set(file, before + ch.added - ch.removed, moved || !known ? ch.path : null);
      }
    }
    if (!authors.has(c.author)) authors.set(c.author, authors.size);
    out.push({ t: clock, a: authors.get(c.author), s: c.subject.slice(0, 140), ops });
    if (onProgress && out.length % 500 === 0) onProgress(out.length);
  }

  // Very large repos: keep the files that grew biggest.
  let kept = files;
  if (files.length > maxFiles) kept = [...files].sort((a, b) => b.peak - a.peak).slice(0, maxFiles).sort((a, b) => a.id - b.id);
  const newId = new Map(kept.map((f, i) => [f, i]));
  const paths = [];
  const pathId = new Map();
  const idOf = (p) => {
    if (!pathId.has(p)) { pathId.set(p, paths.length); paths.push(p); }
    return pathId.get(p);
  };
  return {
    authors: [...authors.keys()],
    fileCount: kept.length,
    dropped: files.length - kept.length,
    commits: out.map((c) => [c.t, c.a, c.s,
      c.ops.filter((o) => newId.has(o[0])).flatMap(([f, lines, p]) => [newId.get(f), lines, p == null ? -1 : idOf(p)])]),
    paths,
    langs: paths.map(languageOf),
  };
}
