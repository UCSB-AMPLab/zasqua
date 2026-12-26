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
 * lib/hugo-config.js reads the configuration files as Hugo does; the
 * environment is HUGO_ENVIRONMENT, else HUGO_ENV, else the default the
 * caller names: `production` for `zasqua build`, `development` for
 * `zasqua dev`.
 *
 * `execAllowFor(env, root, warn, defaultEnvironment)` returns the value the
 * engine should set, or null when it should set none, and reports a site
 * list without tailwindcss through `warn`.
 *
 * Run as a script (`node lib/hugo-exec-allow.js <site root> [environment]`),
 * it prints the value to set, or nothing, and writes warnings to stderr.
 *
 * @version v1.8.0
 */

'use strict';

const { siteSetting } = require('./hugo-config');

// The tools Hugo may run: Hugo's own default list with tailwindcss added.
const HUGO_EXEC_ALLOW = '^((dart-)?sass|go|git|node|postcss|tailwindcss)$';

const ENV_VAR = 'HUGO_SECURITY_EXEC_ALLOW';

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
  return siteSetting(root, 'security', ['exec', 'allow'], warn, environment);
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

// Version: v1.8.0
