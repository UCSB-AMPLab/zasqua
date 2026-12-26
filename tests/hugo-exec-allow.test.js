/**
 * Hugo Exec Allow-List Tests
 *
 * Hugo 0.165 and later run no external tool unless `security.exec.allow`
 * names it, and the default list leaves out tailwindcss, which the base
 * theme's css.TailwindCSS call needs. Security settings are read only from
 * a site's own configuration, so the engine passes its list through the
 * HUGO_SECURITY_EXEC_ALLOW environment override: build.sh for `zasqua build`
 * and lib/pipeline.js for `zasqua dev`, both deciding through
 * lib/hugo-exec-allow.js. These tests check that the list names tailwindcss,
 * that build.sh exports it to the processes it starts and `zasqua dev` puts
 * it in Hugo's environment, that a value already in the environment wins
 * even when it is empty, and that a site whose own Hugo configuration (TOML,
 * YAML, JSON, or config/_default/) sets security.exec.allow keeps its list,
 * with a warning when the list leaves out tailwindcss.
 *
 * @version v1.7.0
 */

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { devEnv } = require('../lib/pipeline.js');
const { HUGO_EXEC_ALLOW, siteExecAllow, execAllowFor } = require('../lib/hugo-exec-allow.js');
const { linkHookFor } = require('../lib/hugo-link-hook.js');
const ENGINE_ROOT = path.join(__dirname, '..');
const BUILD_SH = fs.readFileSync(path.join(ENGINE_ROOT, 'build.sh'), 'utf8');

// The exec allow-list lines of Stage 6, up to the Hugo call.
const BLOCK = BUILD_SH.match(/^EXEC_ALLOW=\$\(node [\s\S]*?^fi$/m);

let dir;
afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

function site(files = {}) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-exec-allow-'));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

// Run the build.sh block in `root`, then report what a child process sees.
function runBlock(root, extraEnv = {}) {
  const script = `${BLOCK[0]}\nbash -c 'if [ -z "\${HUGO_SECURITY_EXEC_ALLOW+set}" ]; then printf UNSET; else printf "[%s]" "$HUGO_SECURITY_EXEC_ALLOW"; fi'`;
  const r = spawnSync('bash', ['-c', script], {
    cwd: root,
    env: { PATH: process.env.PATH, ENGINE_ROOT, INSTANCE_ROOT: root, ...extraEnv },
    encoding: 'utf8',
  });
  return { out: r.stdout, err: r.stderr };
}

describe('Hugo exec allow-list', () => {
  it('allows tailwindcss and the tools Hugo allows by default', () => {
    const re = new RegExp(HUGO_EXEC_ALLOW);
    for (const tool of ['tailwindcss', 'node', 'postcss', 'sass', 'dart-sass', 'git', 'go']) {
      expect(re.test(tool), tool).toBe(true);
    }
    expect(re.test('tailwindcss-evil')).toBe(false);
    expect(re.test('bash')).toBe(false);
  });

  it('build.sh exports the engine list when neither the environment nor the site sets one', () => {
    expect(BLOCK).not.toBeNull();
    expect(runBlock(site({ 'hugo.toml': 'title = "x"\n' })).out).toBe(`[${HUGO_EXEC_ALLOW}]`);
  });

  it('build.sh keeps a value the environment sets, even an empty one', () => {
    expect(runBlock(site(), { HUGO_SECURITY_EXEC_ALLOW: '^site$' }).out).toBe('[^site$]');
    expect(runBlock(site(), { HUGO_SECURITY_EXEC_ALLOW: '' }).out).toBe('[]');
  });

  it('build.sh sets nothing when the site hugo.toml sets security.exec.allow', () => {
    const root = site({ 'hugo.toml': '[security.exec]\nallow = ["^tailwindcss$"]\n' });
    const r = runBlock(root);
    expect(r.out).toBe('UNSET');
    expect(r.err).toBe('');
  });

  it('build.sh warns, naming the setting, when the site list leaves out tailwindcss', () => {
    const r = runBlock(site({ 'hugo.toml': '[security.exec]\nallow = ["^node$"]\n' }));
    expect(r.out).toBe('UNSET');
    expect(r.err).toMatch(/security\.exec\.allow/);
    expect(r.err).toMatch(/tailwindcss/);
  });

  it('zasqua dev passes the engine list to Hugo unless the environment or the site sets one', () => {
    const root = site();
    expect(devEnv({ PATH: '/bin' }, root).HUGO_SECURITY_EXEC_ALLOW).toBe(HUGO_EXEC_ALLOW);
    expect(devEnv({ HUGO_SECURITY_EXEC_ALLOW: '^site$' }, root).HUGO_SECURITY_EXEC_ALLOW).toBe('^site$');
    expect(devEnv({ HUGO_SECURITY_EXEC_ALLOW: '' }, root).HUGO_SECURITY_EXEC_ALLOW).toBe('');
    fs.writeFileSync(path.join(root, 'hugo.toml'), '[security.exec]\nallow = ["^tailwindcss$"]\n');
    expect('HUGO_SECURITY_EXEC_ALLOW' in devEnv({ PATH: '/bin' }, root)).toBe(false);
  });

  it("zasqua dev turns off Hugo's built-in link hook unless the environment or the site sets it", () => {
    const root = site();
    const key = 'HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED';
    expect(devEnv({ PATH: '/bin' }, root)[key]).toBe('never');
    expect(devEnv({ [key]: 'fallback' }, root)[key]).toBe('fallback');
    fs.writeFileSync(path.join(root, 'hugo.toml'), '[markup.goldmark.renderHooks.link]\nuseEmbedded = "always"\n');
    expect(key in devEnv({ PATH: '/bin' }, root)).toBe(false);
  });

  it('reads security.exec.allow from wrapped section files and config subdirectories', () => {
    expect(siteExecAllow(site({ 'config/_default/security.toml': '[security.exec]\nallow = ["^a$"]\n' }))).toEqual(['^a$']);
    expect(siteExecAllow(site({ 'config/_default/sub/security.toml': '[exec]\nallow = ["^b$"]\n' }))).toEqual(['^b$']);
  });

  it('reads the configuration in Hugo order, with Hugo file rules', () => {
    // A later file overrides an earlier one: root, then config/_default/, then the environment.
    expect(siteExecAllow(site({ 'hugo.toml': '[security.exec]\nallow = ["^root$"]\n',
      'config/_default/security.toml': '[exec]\nallow = ["^dflt$"]\n' }))).toEqual(['^dflt$']);
    expect(siteExecAllow(site({ 'config/_default/hugo.toml': '[security.exec]\nallow = ["^whole$"]\n',
      'config/_default/security.toml': '[exec]\nallow = ["^table$"]\n' }))).toEqual(['^table$']);
    // Extensions in any case.
    expect(siteExecAllow(site({ 'config/_default/security.TOML': '[exec]\nallow = []\n' }))).toEqual([]);
    // A [security] key beside other top-level keys is not a wrapper.
    expect(siteExecAllow(site({ 'config/_default/security.toml': 'enableInlineShortcodes = false\n[security.exec]\nallow = ["^x$"]\n' }))).toBeUndefined();
    // A section file name in any case; hugo and config only in lower case.
    expect(siteExecAllow(site({ 'config/_default/Security.toml': '[exec]\nallow = []\n' }))).toEqual([]);
    expect(siteExecAllow(site({ 'config/_default/Security.toml': '[Security.Exec]\nAllow = []\n' }))).toEqual([]);
    expect(siteExecAllow(site({ 'config/_default/Hugo.toml': '[security.exec]\nallow = ["^x$"]\n' }))).toBeUndefined();
    // Symbolic links are followed.
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-shared-'));
    try {
      fs.writeFileSync(path.join(shared, 'security.toml'), '[exec]\nallow = ["^linked$"]\n');
      const root = site({ 'config/_default/.keep': '' });
      fs.symlinkSync(path.join(shared, 'security.toml'), path.join(root, 'config', '_default', 'security.toml'));
      expect(siteExecAllow(root)).toEqual(['^linked$']);
    } finally {
      fs.rmSync(shared, { recursive: true, force: true });
    }
  });

  it('build.sh turns off the built-in link hook unless the environment or the site sets it', () => {
    const block = BUILD_SH.match(/^LINK_HOOK=\$\(node [\s\S]*?^fi$/m);
    expect(block).not.toBeNull();
    const run = (root, extraEnv = {}) => spawnSync('bash', ['-c',
      `${block[0]}\nbash -c 'printf "[%s]" "\${HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED-UNSET}"'`], {
      cwd: root,
      env: { PATH: process.env.PATH, ENGINE_ROOT, INSTANCE_ROOT: root, ...extraEnv },
      encoding: 'utf8',
    }).stdout;
    expect(run(site())).toBe('[never]');
    expect(run(site(), { HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED: 'always' })).toBe('[always]');
    expect(run(site({ 'hugo.toml': '[markup.goldmark.renderHooks.link]\nuseEmbedded = "fallback"\n' }))).toBe('[UNSET]');
  });

  it('the link-hook decision reads the site configuration as Hugo does', () => {
    const key = 'HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED';
    // Each check gets its own site directory, removed after the check.
    const linkHookIn = (env, files = {}) => {
      const root = site(files);
      try { return linkHookFor(env, root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
    };
    expect(linkHookIn({})).toBe('never');
    expect(linkHookIn({ [key]: '' })).toBeNull();
    expect(linkHookIn({}, { 'hugo.yaml': 'markup:\n  goldmark:\n    renderhooks:\n      link:\n        useembedded: fallback\n' })).toBeNull();
    expect(linkHookIn({}, { 'config/_default/markup.toml': '[goldmark.renderHooks.link]\nuseEmbedded = "fallback"\n' })).toBeNull();
    expect(linkHookIn({}, { 'config/_default/markup.toml': '[markup.goldmark.renderHooks.link]\nuseEmbedded = "fallback"\n' })).toBeNull();
    expect(linkHookIn({}, { 'config/_default/rendering/markup.toml': '[goldmark.renderHooks.link]\nuseEmbedded = "fallback"\n' })).toBeNull();
    expect(linkHookIn({}, { 'config/_default/rendering/params.toml': 'useEmbedded = "fallback"\n' })).toBe('never');
    expect(linkHookIn({}, { 'config/production/hugo.toml': '[markup.goldmark.renderHooks.link]\nuseEmbedded = "always"\n' })).toBeNull();
    expect(linkHookIn({}, { 'config/development/hugo.toml': '[markup.goldmark.renderHooks.link]\nuseEmbedded = "always"\n' })).toBe('never');
    expect(linkHookIn({}, { 'hugo.toml': '[markup.goldmark]\n[markup.goldmark.renderer]\nunsafe = true\n' })).toBe('never');
  });
});

describe('the environment directory', () => {
  const tailwindOnly = '[exec]\nallow = ["^tailwindcss$"]\n';

  it('build.sh sets nothing when config/production/security.toml sets the list', () => {
    const r = runBlock(site({ 'config/production/security.toml': tailwindOnly }));
    expect(r.out).toBe('UNSET');
    expect(r.err).toBe('');
  });

  it('build.sh reads config/<HUGO_ENVIRONMENT>/ instead of production', () => {
    const root = site({ 'config/staging/security.toml': tailwindOnly });
    expect(runBlock(root).out).toBe(`[${HUGO_EXEC_ALLOW}]`);
    expect(runBlock(root, { HUGO_ENVIRONMENT: 'staging' }).out).toBe('UNSET');
    expect(runBlock(root, { HUGO_ENV: 'staging' }).out).toBe('UNSET');
  });

  it('zasqua dev reads config/development/, and config/production/ does not count', () => {
    const dev = site({ 'config/development/hugo.toml': '[security.exec]\nallow = ["^tailwindcss$"]\n' });
    expect('HUGO_SECURITY_EXEC_ALLOW' in devEnv({ PATH: '/bin' }, dev)).toBe(false);
    const prod = site({ 'config/production/security.toml': tailwindOnly });
    expect(devEnv({ PATH: '/bin' }, prod).HUGO_SECURITY_EXEC_ALLOW).toBe(HUGO_EXEC_ALLOW);
  });

  it('the environment directory overrides config/_default/', () => {
    const root = site({
      'config/_default/security.toml': '[exec]\nallow = ["^node$"]\n',
      'config/production/security.toml': tailwindOnly,
    });
    expect(siteExecAllow(root, () => {}, 'production')).toEqual(['^tailwindcss$']);
    expect(siteExecAllow(root, () => {}, 'staging')).toEqual(['^node$']);
  });
});

describe('siteExecAllow', () => {
  it('reads security.exec.allow from hugo.yaml, hugo.json and config.toml', () => {
    expect(siteExecAllow(site({ 'hugo.yaml': 'security:\n  exec:\n    allow: ["^a$"]\n' }))).toEqual(['^a$']);
    expect(siteExecAllow(site({ 'hugo.json': '{"security":{"exec":{"allow":"^b$"}}}' }))).toBe('^b$');
    expect(siteExecAllow(site({ 'config.toml': '[security.exec]\nallow = ["^c$"]\n' }))).toEqual(['^c$']);
  });

  it('reads config/_default/hugo.toml and config/_default/security.toml', () => {
    expect(siteExecAllow(site({ 'config/_default/hugo.toml': '[security.exec]\nallow = ["^d$"]\n' }))).toEqual(['^d$']);
    expect(siteExecAllow(site({ 'config/_default/security.toml': '[exec]\nallow = ["^e$"]\n' }))).toEqual(['^e$']);
  });

  it('matches keys without regard to case, as Hugo does', () => {
    expect(siteExecAllow(site({ 'hugo.toml': '[Security.Exec]\nAllow = ["^f$"]\n' }))).toEqual(['^f$']);
  });

  it('returns undefined when the configuration sets no list', () => {
    expect(siteExecAllow(site({ 'hugo.toml': '[security]\nenableInlineShortcodes = true\n' }))).toBeUndefined();
    expect(siteExecAllow(site())).toBeUndefined();
  });

  it('accepts a site list that allows tailwindcss without a warning', () => {
    const warnings = [];
    const root = site({ 'hugo.toml': '[security.exec]\nallow = ["^(node|tailwindcss)$"]\n' });
    expect(execAllowFor({}, root, (m) => warnings.push(m))).toBeNull();
    expect(warnings).toEqual([]);
  });
});
