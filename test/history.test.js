import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildHistory, isNoise, languageOf, readCommits } from '../src/history.js';
import { renderPage } from '../src/render.js';

/** Replays a history and returns { path: lines } as it stands at the end. */
export function finalState(h) {
  const files = new Map();
  for (const [, , , ops] of h.commits) {
    for (let k = 0; k < ops.length; k += 3) {
      const [id, lines, p] = [ops[k], ops[k + 1], ops[k + 2]];
      if (lines < 0) { files.delete(id); continue; }
      files.set(id, { path: p >= 0 ? h.paths[p] : files.get(id).path, lines });
    }
  }
  return Object.fromEntries([...files.values()].map((f) => [f.path, f.lines]));
}

test('replays adds, edits, renames, swaps, deletes and merges', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'gtm-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Ada', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  const write = (f, n, tag = f) => { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), Array.from({ length: n }, (_, i) => `${tag} ${i}\n`).join('')); };
  const commit = (m) => { git('add', '-A'); git('commit', '-qm', m); };
  git('init', '-q', '-b', 'main');
  write('a.js', 10); write('src/b c.py', 20); write('empty.txt', 0); write('yarn.lock', 500); commit('first');
  write('a.js', 15); write('ünï.md', 3); commit('grow "quotes" </script>');
  mkdirSync(path.join(dir, 'lib')); renameSync(path.join(dir, 'src/b c.py'), path.join(dir, 'lib/b.py')); commit('move');
  git('checkout', '-qb', 'side'); write('side.go', 7); commit('side work');
  git('checkout', '-q', 'main'); rmSync(path.join(dir, 'ünï.md')); commit('remove');
  git('merge', '-q', '--no-ff', '-m', 'merge side', 'side');

  const h = await buildHistory(readCommits(dir));
  assert.deepEqual(finalState(h), { 'a.js': 15, 'lib/b.py': 20, 'empty.txt': 0, 'side.go': 7 });
  assert.equal(h.commits.length, 5); // side branch arrives as its merge
  assert.equal(h.fileCount, 5); // the moved file is still the same file
  assert.deepEqual(h.authors, ['Ada']);

  const page = renderPage('<b>', h);
  assert.ok(page.includes('&lt;b&gt;') && !page.includes('<b>') && !page.includes('{{'));
});

test('caps the number of files, keeping the biggest', async () => {
  const change = (p, added) => ({ status: 'A', from: p, path: p, added, removed: 0, binary: false });
  const h = await buildHistory([{ time: 1, author: 'A', subject: 's', changes: [change('s', 1), change('l', 99), change('m', 50)] }], { maxFiles: 2 });
  assert.deepEqual(finalState(h), { l: 99, m: 50 });
  assert.equal(h.dropped, 1);
});

test('knows languages and noise', () => {
  assert.equal(languageOf('x/y.tsx'), 'TypeScript');
  assert.equal(languageOf('x.constructor'), 'Other');
  assert.ok(isNoise('a/node_modules/x.js') && isNoise('package-lock.json'));
  assert.ok(!isNoise('src/distance.js'));
});
