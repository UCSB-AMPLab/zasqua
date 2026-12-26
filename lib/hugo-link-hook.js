/**
 * Hugo Link Hook — Rendering Markdown Links As Goldmark Does
 *
 * This module deals with the value the engine gives Hugo's
 * markup.goldmark.renderHooks.link.useEmbedded setting. Since Hugo 0.171
 * the setting defaults to "fallback" for every site, so Hugo renders a
 * Markdown link through its built-in hook unless the site has its own.
 * That hook resolves each destination against a page; markdownify, which
 * the prose fields and the citation use, gives it the home page, so
 * "[Engine](#zasqua)" in a colophon field points at "/#zasqua", and the
 * hook leaves character references such as "&amp;" undecoded. With
 * "never", goldmark renders links itself, as the engine's pages expect, and
 * a site's own layouts/_markup/render-link.html is still used.
 *
 * The engine passes "never" through Hugo's environment override,
 * HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED, only when neither the
 * environment nor the site's own Hugo configuration sets the value: a site
 * that chooses "fallback" or "always" keeps its choice. build.sh calls this
 * file for `zasqua build`; lib/pipeline.js calls it for `zasqua dev`.
 *
 * `linkHookFor(env, root, warn, defaultEnvironment)` returns "never", or
 * null when the engine should set nothing. The environment is
 * HUGO_ENVIRONMENT, else HUGO_ENV, else the default the caller names.
 *
 * Run as a script (`node lib/hugo-link-hook.js <site root> [environment]`),
 * it prints the value to set, or nothing, and writes warnings to stderr.
 *
 * @version v1.8.0
 */

'use strict';

const { siteSetting } = require('./hugo-config');

const LINK_HOOK_VAR = 'HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED';
const LINK_HOOK_VALUE = 'never';

/**
 * The value the engine should give the link-hook variable, or null when
 * the environment or the site's configuration already decides it.
 *
 * @param {object} env — the environment Hugo will run with
 * @param {string} root — the site root
 * @param {function} [warn] — receives each warning
 * @param {string} [defaultEnvironment] — Hugo's environment when env sets
 *   neither HUGO_ENVIRONMENT nor HUGO_ENV (default: production)
 * @returns {string|null}
 */
function linkHookFor(env, root, warn = () => {}, defaultEnvironment = 'production') {
  if (Object.prototype.hasOwnProperty.call(env, LINK_HOOK_VAR) && env[LINK_HOOK_VAR] !== undefined) return null;
  const environment = env.HUGO_ENVIRONMENT || env.HUGO_ENV || defaultEnvironment;
  const site = siteSetting(root, 'markup', ['goldmark', 'renderHooks', 'link', 'useEmbedded'], warn, environment);
  return site === undefined ? LINK_HOOK_VALUE : null;
}

module.exports = { LINK_HOOK_VAR, LINK_HOOK_VALUE, linkHookFor };

if (require.main === module) {
  const root = process.argv[2] || process.cwd();
  const value = linkHookFor(process.env, root, (m) => console.warn(`[hugo-link-hook] WARN: ${m}`),
    process.argv[3] || 'production');
  if (value !== null) process.stdout.write(value);
}

// Version: v1.8.0
