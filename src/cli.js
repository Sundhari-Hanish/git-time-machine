#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildHistory, git, readCommits } from './history.js';
import { renderPage } from './render.js';

const HELP = `
  git-time-machine [repo] [options]

  repo               a local folder or a git URL (default: current folder)

  -o, --out FILE     where to write the page (default: <repo>-time-machine.html)
  --all-files        keep lockfiles, vendored and minified files
  --max-files N      keep only the N largest files (default: 5000)
  --no-open          do not open the page when it is ready
  -h, --help         show this help
`;

function openInBrowser(file) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [file]]
    : process.platform === 'win32' ? ['explorer.exe', [file]]
      : ['xdg-open', [file]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // no browser here; the path is printed anyway
  child.unref();
}

async function main() {
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      'all-files': { type: 'boolean' },
      'max-files': { type: 'string', default: '5000' },
      'no-open': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (opt.help) return console.log(HELP);
  const maxFiles = Number(opt['max-files']);
  if (!Number.isInteger(maxFiles) || maxFiles < 1) throw new Error('--max-files needs a whole number above 0.');

  const target = positionals[0] ?? '.';
  const isUrl = /^(https?|ssh|git):\/\/|^[\w.-]+@[\w.-]+:/.test(target);
  let repo = target;
  let temp = null;
  try {
    if (isUrl) {
      temp = mkdtempSync(path.join(os.tmpdir(), 'git-time-machine-'));
      console.log(`Cloning ${target}`);
      const r = spawnSync('git', ['clone', '--bare', '--single-branch', '--', target, temp], { stdio: ['inherit', 'ignore', 'inherit'] });
      if (r.status !== 0) throw new Error('Could not clone that URL.');
      repo = temp;
    } else {
      const root = git(repo, ['rev-parse', '--show-toplevel']);
      if (!root) throw new Error(`"${target}" is not a git repository. Pass a folder that contains one, or a git URL.`);
      repo = root;
    }
    if (!git(repo, ['rev-parse', '--verify', '-q', 'HEAD'])) throw new Error('This repository has no commits yet.');
    if (git(repo, ['rev-parse', '--is-shallow-repository']) === 'true') {
      console.warn('This is a shallow clone, so old history is missing. Run "git fetch --unshallow" to get it all.');
    }

    const name = path.basename((isUrl ? target : repo).replace(/[\\/]+$/, '').replace(/\.git$/, '')).split(':').pop();
    const history = await buildHistory(readCommits(repo), {
      maxFiles,
      keepNoise: opt['all-files'],
      onProgress: (n) => process.stdout.isTTY && process.stdout.write(`\rReading commits: ${n}`),
    });
    if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
    if (!history.fileCount) throw new Error('No files to show. Try --all-files.');

    const out = path.resolve(opt.out ?? `${name}-time-machine.html`);
    writeFileSync(out, renderPage(name, history));
    console.log(`Read ${history.commits.length} commits and ${history.fileCount} files.`);
    if (history.dropped) console.log(`Left out ${history.dropped} smaller files. Raise --max-files to include them.`);
    console.log(`Saved ${out}`);
    if (!opt['no-open']) openInBrowser(out);
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exitCode = 1;
});
