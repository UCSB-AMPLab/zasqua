/**
 * Hugo Exec Allow-List — Which External Tools Hugo May Run
 *
 * This module deals with the value the engine gives Hugo's
 * `security.exec.allow` setting. Hugo 0.165 and later run no external tool
 * unless that setting names it, and the default list leaves out
 * tailwindcss, which the base theme's css.TailwindCSS call needs. Security
 * settings are read only from a site's own configuration, never from a
 * theme, so the engine grants the tools it needs through Hugo's environment
 * override, HUGO_SECURITY_EXEC_ALLOW. build.sh calls this file for
 * `zasqua build`; lib/pipeline.js calls it for `zasqua dev`.
 *
 * The engine's list gives way to the site's own choice. When the
 * environment already holds HUGO_SECURITY_EXEC_ALLOW, even as an empty
 * string (which Hugo reads as "run nothing"), it is kept. When the site's
 * Hugo configuration sets security.exec.allow, Hugo uses that list and the
 * engine sets nothing; if no entry of that list matches tailwindcss, a
 * warning names the setting, because the CSS step will then fail, but the
 * list is not changed.
 *
 * `siteExecAllow(root)` returns the site's security.exec.allow (a string or
 * a list of strings), or undefined when its configuration does not set it.
 * It reads, as Hugo does, the first of hugo.toml, hugo.yaml, hugo.yml,
 * hugo.json, config.toml, config.yaml, config.yml and config.json in the
 * site root, and the files in config/_default/ and in the environment
 * directory config/<environment>/: hugo.* and config.*, which hold the
 * whole configuration, and security.*, which holds the security table
 * alone. The environment directory overrides config/_default/, as in Hugo.
 * The environment is HUGO_ENVIRONMENT, else HUGO_ENV, else the default the
 * caller names: `production` for `zasqua build`, `development` for
 * `zasqua dev`. Keys are matched without regard to case, as Hugo matches
 * them. A file that cannot be parsed is skipped with a warning.
 *
 * `execAllowFor(env, root, warn, defaultEnvironment)` returns the value the
 * engine should set, or null when it should set none, and reports a site
 * list without tailwindcss through `warn`.
 *
 * Run as a script (`node lib/hugo-exec-allow.js <site root> [environment]`),
 * it prints the value to set, or nothing, and writes warnings to stderr.
 *
 * @version v1.7.0
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parse: parseToml } = require('smol-toml');
const { loadYaml } = require('./yaml');

// The tools Hugo may run: Hugo's own default list with tailwindcss added.
const HUGO_EXEC_ALLOW = '^((dart-)?sass|go|git|node|postcss|tailwindcss)$';

const ENV_VAR = 'HUGO_SECURITY_EXEC_ALLOW';
const EXTENSIONS = ['toml', 'yaml', 'yml', 'json'];

function parseConfig(file) {
  const text = fs.readFileSync(file, 'utf8');
  const ext = path.extname(file).slice(1);
  if (ext === 'toml') return parseToml(text);
  if (ext === 'json') return JSON.parse(text);
  return loadYaml(text);
}

// The member of `obj` named `name`, matched without regard to case.
function member(obj, name) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const key = Object.keys(obj).find((k) => k.toLowerCase() === name);
  return key === undefined ? undefined : obj[key];
}

function allowIn(security) {
  return member(member(security, 'exec'), 'allow');
}

function readFirst(dir, bases, warn) {
  for (const base of bases) {
    for (const ext of EXTENSIONS) {
      const file = path.join(dir, `${base}.${ext}`);
      if (!fs.existsSync(file)) continue;
      try {
        return { file, data: parseConfig(file) };
      } catch (err) {
        warn(`could not read ${file} (${err.message}); its security.exec.allow is not considered`);
        return null;
      }
    }
  }
  return null;
}

/**
 * The site's own security.exec.allow, or undefined when it sets none.
 *
 * @param {string} root — the site root (the instance directory)
 * @param {function} [warn] — receives a message for each unreadable file
 * @param {string} [environment] — the Hugo environment whose directory is
 *   read besides config/_default/ (default: production)
 * @returns {string|string[]|undefined}
 */
function siteExecAllow(root, warn = () => {}, environment = 'production') {
  const found = [];
  const fromDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const base of ['hugo', 'config']) {
      const cfg = readFirst(dir, [base], warn);
      if (cfg) found.push(allowIn(member(cfg.data, 'security')));
    }
    const security = readFirst(dir, ['security'], warn);
    if (security) found.push(allowIn(security.data));
  };
  // The environment directory overrides config/_default/, so it comes first.
  fromDir(path.join(root, 'config', environment));
  const rootConfig = readFirst(root, ['hugo', 'config'], warn);
  if (rootConfig) found.push(allowIn(member(rootConfig.data, 'security')));
  fromDir(path.join(root, 'config', '_default'));
  return found.find((v) => v !== undefined && v !== null);
}

// Whether any entry of a security.exec.allow value matches tailwindcss.
// An entry JavaScript cannot compile is treated as not matching.
function allowsTailwind(allow) {
  const entries = Array.isArray(allow) ? allow : [allow];
  return entries.some((entry) => {
    if (typeof entry !== 'string') return false;
    try {
      return new RegExp(entry).test('tailwindcss');
    } catch (err) {
      return false;
    }
  });
}

/**
 * The value the engine should give HUGO_SECURITY_EXEC_ALLOW, or null when
 * the environment or the site's configuration already decides it.
 *
 * @param {object} env — the environment Hugo will run with
 * @param {string} root — the site root
 * @param {function} [warn] — receives each warning
 * @param {string} [defaultEnvironment] — Hugo's environment when env sets
 *   neither HUGO_ENVIRONMENT nor HUGO_ENV (default: production)
 * @returns {string|null}
 */
function execAllowFor(env, root, warn = () => {}, defaultEnvironment = 'production') {
  if (Object.prototype.hasOwnProperty.call(env, ENV_VAR) && env[ENV_VAR] !== undefined) return null;
  const environment = env.HUGO_ENVIRONMENT || env.HUGO_ENV || defaultEnvironment;
  const allow = siteExecAllow(root, warn, environment);
  if (allow === undefined) return HUGO_EXEC_ALLOW;
  if (!allowsTailwind(allow)) {
    warn('security.exec.allow in the site configuration does not allow tailwindcss; '
      + 'the CSS step needs it. The engine keeps the site\'s list as it is.');
  }
  return null;
}

module.exports = { HUGO_EXEC_ALLOW, siteExecAllow, execAllowFor };

if (require.main === module) {
  const root = process.argv[2] || process.cwd();
  const value = execAllowFor(process.env, root, (m) => console.warn(`[hugo-exec-allow] WARN: ${m}`),
    process.argv[3] || 'production');
  if (value !== null) process.stdout.write(value);
}

// Version: v1.7.0
