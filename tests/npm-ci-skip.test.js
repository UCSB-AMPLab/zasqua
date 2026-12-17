/**
 * Stage 3 npm ci Skip Tests
 *
 * build.sh runs `npm ci` in the instance only when the installed packages
 * do not satisfy package.json, so a `zasqua build` from an installed
 * instance does not reinstall everything (and re-download Hugo) on every
 * run. These tests run the Stage 3 block of the real build.sh against a
 * stub `npm` that records its calls. npm ci is skipped only when npm's own
 * record of the last install (node_modules/.package-lock.json) is at least
 * as new as package-lock.json, `npm ls --all` succeeds, and the installed
 * hugo, tailwindcss and pagefind executables (stubs in node_modules/.bin)
 * run; it runs when the lockfile changed after the install, when npm ls
 * fails, when any executable is missing or fails, and when there is no
 * record of an install.
 *
 * @version v1.7.0
 */

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const BUILD_SH = fs.readFileSync(path.join(__dirname, '..', 'build.sh'), 'utf8');
const STAGE3 = BUILD_SH.match(/# ---- Stage 3: npm dependencies ----\n([\s\S]*?)\n# ---- Stage 4/)[1];

let dir;
afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

// Run Stage 3 in a temp instance with a stub npm whose `ls` exits lsCode,
// and, in node_modules/.bin, stub hugo, tailwindcss and pagefind executables
// that exit hugoCode, tailwindCode and pagefindCode (null leaves the
// executable out).
function runStage3({ lsCode, withNodeModules, lockfileNewer = false, hugoCode = 0, tailwindCode = 0, pagefindCode = 0 }) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-npmci-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'),
    `#!/usr/bin/env bash\necho "$@" >> "${dir}/calls"\n[ "$1" = ls ] && exit ${lsCode}\nexit 0\n`,
    { mode: 0o755 });
  const lock = path.join(dir, 'package-lock.json');
  fs.writeFileSync(lock, '{}');
  if (withNodeModules) {
    fs.mkdirSync(path.join(dir, 'node_modules'));
    const hidden = path.join(dir, 'node_modules', '.package-lock.json');
    fs.writeFileSync(hidden, '{}');
    const nmBin = path.join(dir, 'node_modules', '.bin');
    fs.mkdirSync(nmBin);
    for (const [name, code] of [['hugo', hugoCode], ['tailwindcss', tailwindCode], ['pagefind', pagefindCode]]) {
      if (code === null) continue;
      fs.writeFileSync(path.join(nmBin, name),
        `#!/usr/bin/env bash\necho "${name} $@" >> "${dir}/calls"\nexit ${code}\n`, { mode: 0o755 });
    }
    const t = Date.now() / 1000;
    fs.utimesSync(hidden, t - 60, t - 60);
    fs.utimesSync(lock, lockfileNewer ? t : t - 120, lockfileNewer ? t : t - 120);
  }
  execFileSync('bash', ['-c', `set -e\n${STAGE3}`], {
    cwd: dir, env: { PATH: `${bin}:${process.env.PATH}` }, stdio: 'pipe',
  });
  const calls = path.join(dir, 'calls');
  return fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : [];
}

describe('build.sh Stage 3', () => {
  it('skips npm ci when the install matches the lockfile and npm ls passes', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true })).toEqual(['ls --all', 'hugo version', 'tailwindcss --help', 'pagefind --version']);
  });

  it('runs npm ci when the installed hugo does not run (a failed binary download)', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true, hugoCode: 1 })).toEqual(['ls --all', 'hugo version', 'ci']);
  });

  it('runs npm ci when the installed hugo or tailwindcss executable is missing', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true, hugoCode: null })).toEqual(['ls --all', 'ci']);
    expect(runStage3({ lsCode: 0, withNodeModules: true, tailwindCode: null })).toEqual(['ls --all', 'hugo version', 'ci']);
    expect(runStage3({ lsCode: 0, withNodeModules: true, pagefindCode: null }))
      .toEqual(['ls --all', 'hugo version', 'tailwindcss --help', 'ci']);
  });

  it('runs npm ci when the installed pagefind does not run (a missing platform package)', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true, pagefindCode: 1 }))
      .toEqual(['ls --all', 'hugo version', 'tailwindcss --help', 'pagefind --version', 'ci']);
  });

  it('runs npm ci when the installed tailwindcss does not run (a missing native module)', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true, tailwindCode: 1 }))
      .toEqual(['ls --all', 'hugo version', 'tailwindcss --help', 'ci']);
  });

  it('runs npm ci when npm ls finds a missing or invalid package', () => {
    expect(runStage3({ lsCode: 1, withNodeModules: true })).toEqual(['ls --all', 'ci']);
  });

  it('runs npm ci when package-lock.json changed after the last install', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: true, lockfileNewer: true })).toEqual(['ci']);
  });

  it('runs npm ci when node_modules is absent', () => {
    expect(runStage3({ lsCode: 0, withNodeModules: false })).toEqual(['ci']);
  });
});
