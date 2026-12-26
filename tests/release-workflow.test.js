/**
 * Publish Workflow Test
 *
 * Runs the shell code of two steps of `.github/workflows/release.yml` with a
 * stand-in for npm: the check of the tag against package.json, and the
 * publish. A release candidate (v1.8.0-rc.1) has to go to npm under the
 * label `next`: under `latest`, every new install would get it.
 *
 * Version: v1.8.0
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8');

function runStep(name, tag, version) {
  const step = WORKFLOW.split(`      - name: ${name}\n`)[1].split(/\n(?: {6}- |# )/)[0];
  const code = step.split('        run: |\n')[1].split('\n').map(l => l.slice(10)).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-release-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version }));
    fs.writeFileSync(path.join(dir, 'npm'), '#!/bin/sh\necho "npm $*"\n', { mode: 0o755 });
    const { status, stdout } = spawnSync('bash', ['-e', '-c', code], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REF_NAME: tag },
    });
    return { status, stdout: stdout.trim() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('the publish workflow', () => {
  it('publishes a candidate as next and a final version as latest', () => {
    const publish = 'npm publish --provenance --access public';
    expect(runStep('Publish to npm', 'v1.8.0-rc.1', '1.8.0-rc.1')).toEqual({ status: 0, stdout: `${publish} --tag next` });
    // npm's own default, which is `latest`
    expect(runStep('Publish to npm', 'v1.8.0', '1.8.0')).toEqual({ status: 0, stdout: publish });
  });

  it('stops when the tag is not the version in package.json', () => {
    const check = 'Check the tag against package.json';
    expect(runStep(check, 'v1.8.0-rc.1', '1.8.0-rc.1').status).toBe(0);
    expect(runStep(check, 'v1.8.0', '1.8.0-rc.1').status).toBe(1);
  });
});

// Version: v1.8.0
