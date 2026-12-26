/**
 * Pipeline Wrappers — CLI-to-build.sh Bridge
 *
 * Provides the five pipeline entry points that the Zasqua CLI dispatches
 * to: `runBuild`, `runDev`, `runMets`, `runEac` and `runPlaces`. Each
 * wrapper sets the correct INSTANCE_ROOT / ENGINE_ROOT environment
 * variables and spawns the appropriate subprocess, streaming its stdio to
 * the terminal.
 *
 * Design principle — wrap, don't rewrite:
 *   This module does NOT reimplement pipeline stage logic. It delegates
 *   to build.sh, which carries the authoritative 7-stage pipeline.
 *   Reimplementing stages here would risk parity regressions and is
 *   deliberately avoided.
 *
 * Commands:
 *
 *   runBuild(opts)
 *     Step 0 — validation: loads the manifest and runs `runValidate`
 *     before any other work. If validation fails, errors are printed with a
 *     `[validate]` prefix and the build is aborted. Pass `opts.skipValidate`
 *     to bypass this step (the `--skip-validate` CLI flag sets this).
 *     Step 0.5 — language config: derives Hugo language config from manifest
 *     [ui].language — base language (e.g. "es" from "es-CO") and full
 *     BCP-47 locale (e.g. "es-CO"). Injects HUGO_DEFAULTCONTENTLANGUAGE
 *     and HUGO_LOCALE as env vars so Hugo picks up the correct i18n
 *     bundle and renders <html lang="es-CO"> without mutating hugo.toml.
 *     Then copies engine themes/base into the instance (single-pin),
 *     then spawns bash build.sh with INSTANCE_ROOT=process.cwd() and
 *     ENGINE_ROOT pointing at the engine package. Forwards DEV_LIMIT from
 *     the caller's environment; build.sh honours it. Resolves when the
 *     child exits 0; rejects on nonzero.
 *
 *   runDev(opts)
 *     Copies engine themes/base into the instance (single-pin),
 *     then starts `hugo server --bind 127.0.0.1 --port 1313` from the
 *     instance root. Hugo is resolved from the instance's own
 *     node_modules/.bin so the instance controls its pinned version.
 *
 *     Known limitation: because base is copied (not symlinked), engine
 *     source edits to themes/base do not hot-reload. Re-run `zasqua dev`
 *     to pick up engine changes (a limitation of copying the theme rather
 *     than symlinking it).
 *
 *   runMets()
 *     Runs scripts/generate-mets.js: one METS document per description into
 *     METS_DIR (default public/mets). Independent of the Hugo build.
 *
 *   runEac()
 *     Runs scripts/generate-eac.js: one EAC-CPF record per entity into
 *     EAC_DIR (default public/eac). Independent of the Hugo build.
 *
 *   runPlaces()
 *     Runs scripts/generate-places.js: one Linked Places record per place,
 *     plus index.json, into PLACES_DIR (default public/places). Independent
 *     of the Hugo build.
 *
 * Env flags forwarded to build.sh:
 *   DEV_LIMIT      — integer cap on records in generate-content.js
 *   HUGO_DEFAULTCONTENTLANGUAGE — derived from manifest [ui].language base
 *   HUGO_LOCALE                 — derived from manifest [ui].language full
 *
 * @version v1.7.0
 */

'use strict';

const path = require('path');
const { spawn } = require('child_process');

// The tools Hugo may run (security.exec.allow). Hugo 0.165 and later leave
// tailwindcss off the default list, and security settings cannot come from a
// theme, so `zasqua dev` passes the engine's list through Hugo's environment
// override, as build.sh does for `zasqua build`. lib/hugo-exec-allow.js
// decides when: never when the environment already sets
// HUGO_SECURITY_EXEC_ALLOW (even to an empty string), nor when the site's
// own Hugo configuration sets security.exec.allow.
const { HUGO_EXEC_ALLOW, execAllowFor } = require('./hugo-exec-allow');

// Hugo's built-in Markdown link hook (the default from Hugo 0.171) is turned
// off unless the environment or the site's own configuration sets
// markup.goldmark.renderHooks.link.useEmbedded; lib/hugo-link-hook.js decides.
const { LINK_HOOK_VAR, linkHookFor } = require('./hugo-link-hook');

/**
 * The environment `zasqua dev` gives Hugo: the caller's environment, with
 * the engine's exec allow-list added when neither that environment nor the
 * site's configuration sets one, and Hugo's built-in Markdown link
 * hook turned off unless that environment or the site's configuration
 * sets it.
 *
 * @param {object} base - the environment to extend (process.env and the
 *   engine's own variables)
 * @param {string} [root] - the site root whose Hugo configuration is read
 *   (default: the current directory); `hugo server` runs in the
 *   development environment unless HUGO_ENVIRONMENT or HUGO_ENV says
 *   otherwise, so config/development/ is read
 * @returns {object}
 */
function devEnv(base, root = process.cwd()) {
  const value = execAllowFor(base, root, (m) => console.warn(`[zasqua dev] WARN: ${m}`), 'development');
  const env = value === null ? { ...base } : { ...base, HUGO_SECURITY_EXEC_ALLOW: value };
  const hook = linkHookFor(base, root, (m) => console.warn(`[zasqua dev] WARN: ${m}`), 'development');
  if (hook !== null) env[LINK_HOOK_VAR] = hook;
  return env;
}
const { copyBaseTheme } = require('./theme');
const { loadManifest } = require('./manifest');
const { runValidate } = require('./validator');
const { siteLanguage } = require('./site-language');

// ---------------------------------------------------------------------------
// Internal helper — spawn a subprocess and resolve/reject on exit code
// ---------------------------------------------------------------------------

/**
 * Spawn a command with the given args, env, and cwd; stream stdio to the
 * terminal. Returns a Promise that resolves on exit 0, rejects otherwise.
 *
 * @param {string}   cmd  — command to execute
 * @param {string[]} args — arguments
 * @param {object}   opts — { cwd, env }
 * @returns {Promise<void>}
 */
function spawnAsync(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: 'inherit',
    });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${cmd} exited with code ${code}`));
      }
    });

    child.on('error', (err) => {
      reject(err);
    });
  });
}

// ---------------------------------------------------------------------------
// Resolve roots — called at invocation time so cwd is the instance root
// ---------------------------------------------------------------------------

/**
 * Compute INSTANCE_ROOT (caller's cwd) and ENGINE_ROOT (parent of this
 * file's directory, i.e. the engine package root).
 */
function resolveRoots() {
  const INSTANCE_ROOT = process.cwd();
  const ENGINE_ROOT = path.join(__dirname, '..');
  return { INSTANCE_ROOT, ENGINE_ROOT };
}

// ---------------------------------------------------------------------------
// runBuild — copy base theme + full 7-stage pipeline
// ---------------------------------------------------------------------------

/**
 * Copy base theme then run the full build.sh pipeline.
 *
 * Step 0 — validation: runs `runValidate` before any build work unless
 * `opts.skipValidate` is set. If validation finds errors, each is printed
 * with a `[validate]` prefix and the build is aborted with a clear message.
 *
 * Forwards DEV_LIMIT from the environment; build.sh honours it.
 *
 * @param {object}  [opts]
 * @param {boolean} [opts.skipValidate] — bypass the validation step
 * @returns {Promise<void>}
 */
async function runBuild(opts = {}) {
  const { INSTANCE_ROOT, ENGINE_ROOT } = resolveRoots();
  const buildSh = path.join(ENGINE_ROOT, 'build.sh');

  // Always load the manifest — needed for language derivation even when
  // validation is skipped (e.g. --skip-validate flag).
  const manifest = loadManifest(INSTANCE_ROOT);

  // Step 0: validate manifest + inputs before any build work
  if (!opts.skipValidate) {
    const errors = runValidate({ manifest, instanceRoot: INSTANCE_ROOT, engineRoot: ENGINE_ROOT });
    if (errors.length > 0) {
      errors.forEach(e => console.error('[validate]', e));
      throw new Error('Validation failed — fix the above errors before building');
    }
  }

  // Step 0.5: derive Hugo language config from manifest [ui].language.
  // "es-CO" splits into baseLang="es" (i18n bundle key, selects es.toml) and
  // fullLocale="es-CO" (written to <html lang> by Hugo from locale).
  // Injected as HUGO_* env vars — Hugo reads these as config overrides without
  // mutating the committed hugo.toml (no git-dirty state, no [languages] block).
  const { locale: fullLocale, base: baseLang } = siteLanguage(manifest);

  copyBaseTheme(ENGINE_ROOT, INSTANCE_ROOT);

  // Prepend instance node_modules/.bin to PATH so that build.sh can find
  // hugo, pagefind, and other instance-pinned binaries without them being
  // installed globally. This is the standard engine convention used by
  // all local and CI builds.
  const instanceBin = path.join(INSTANCE_ROOT, 'node_modules', '.bin');
  const existingPath = process.env.PATH || '';
  const augmentedPath = `${instanceBin}${existingPath ? `:${existingPath}` : ''}`;

  const env = {
    ...process.env,
    PATH: augmentedPath,
    INSTANCE_ROOT,
    ENGINE_ROOT,
    HUGO_DEFAULTCONTENTLANGUAGE: baseLang,   // "es" → selects es.toml bundle
    HUGO_LOCALE: fullLocale,                 // "es-CO" → <html lang="es-CO">
  };

  await spawnAsync('bash', [buildSh], { cwd: INSTANCE_ROOT, env });
}

// ---------------------------------------------------------------------------
// runDev — copy base theme + start hugo server
// ---------------------------------------------------------------------------

/**
 * Copy base theme then start `hugo server` from the instance root.
 *
 * Hugo is resolved from the instance's node_modules/.bin so the instance
 * controls the pinned version. Binds to 127.0.0.1:1313 by default.
 *
 * Note: engine source edits to themes/base require a re-run of `zasqua dev`
 * to take effect (a limitation of copying the theme rather than symlinking
 * it).
 *
 * @returns {Promise<void>}
 */
async function runDev() {
  const { INSTANCE_ROOT, ENGINE_ROOT } = resolveRoots();
  const hugoBin = path.join(INSTANCE_ROOT, 'node_modules', '.bin', 'hugo');

  copyBaseTheme(ENGINE_ROOT, INSTANCE_ROOT);

  const env = devEnv({
    ...process.env,
    INSTANCE_ROOT,
    ENGINE_ROOT,
  }, INSTANCE_ROOT);

  await spawnAsync(hugoBin, ['server', '--bind', '127.0.0.1', '--port', '1313'], {
    cwd: INSTANCE_ROOT,
    env,
  });
}

// ---------------------------------------------------------------------------
// runMets — generate METS documents (independent of the Hugo build)
// ---------------------------------------------------------------------------

/**
 * Run scripts/generate-mets.js to write one METS document per description to
 * METS_DIR (default INSTANCE_ROOT/public/mets). Independent of `runBuild` — it
 * reads exports/ + hugo.toml, not the rendered site, so it can run on its own
 * step/cadence and target a separate host. No theme copy, no Hugo language
 * derivation. DATA_DIR / METS_DIR pass through from the environment.
 *
 * Deliberately does NOT run the full input validator: METS depends only on
 * descriptions.json + repositories.json (generate-mets.js fails fast and
 * clearly if descriptions.json is absent), and the command is meant to be
 * runnable standalone in a deploy step without re-validating the whole export.
 *
 * @returns {Promise<void>}
 */
async function runMets() {
  const { INSTANCE_ROOT, ENGINE_ROOT } = resolveRoots();
  const script = path.join(ENGINE_ROOT, 'scripts', 'generate-mets.js');
  const env = {
    ...process.env,
    INSTANCE_ROOT,
    ENGINE_ROOT,
  };
  await spawnAsync('node', [script], { cwd: INSTANCE_ROOT, env });
}

// ---------------------------------------------------------------------------
// runEac — generate EAC-CPF records (independent of the Hugo build)
// ---------------------------------------------------------------------------

/**
 * Run scripts/generate-eac.js to write one EAC-CPF record per entity to
 * EAC_DIR (default INSTANCE_ROOT/public/eac). Independent of `runBuild`, as
 * `runMets` is: it reads exports/entities.json + hugo.toml, not the rendered
 * site, so it can run on its own step and target a separate host. DATA_DIR /
 * EAC_DIR pass through from the environment.
 *
 * Does not run the full input validator: the records depend only on
 * entities.json (generate-eac.js fails fast if it is absent, and skips with a
 * warning any record that violates the entity contract).
 *
 * @returns {Promise<void>}
 */
async function runEac() {
  const { INSTANCE_ROOT, ENGINE_ROOT } = resolveRoots();
  const script = path.join(ENGINE_ROOT, 'scripts', 'generate-eac.js');
  const env = {
    ...process.env,
    INSTANCE_ROOT,
    ENGINE_ROOT,
  };
  await spawnAsync('node', [script], { cwd: INSTANCE_ROOT, env });
}

// ---------------------------------------------------------------------------
// runPlaces — generate Linked Places records (independent of the Hugo build)
// ---------------------------------------------------------------------------

/**
 * Run scripts/generate-places.js to write one Linked Places record per place,
 * plus the corpus index.json, to PLACES_DIR (default
 * INSTANCE_ROOT/public/places). Independent of `runBuild`, as `runEac` is: it
 * reads exports/places.json, place_links.json, descriptions.json and
 * hugo.toml, not the rendered site, so it can run on its own step and target
 * a separate host. DATA_DIR / PLACES_DIR pass through from the environment.
 *
 * Does not run the full input validator: the records depend only on
 * places.json (generate-places.js fails fast if it is absent, and skips with
 * a warning any record that violates the place contract), with the link and
 * description files used, when present, for the attested years.
 *
 * @returns {Promise<void>}
 */
async function runPlaces() {
  const { INSTANCE_ROOT, ENGINE_ROOT } = resolveRoots();
  const script = path.join(ENGINE_ROOT, 'scripts', 'generate-places.js');
  const env = {
    ...process.env,
    INSTANCE_ROOT,
    ENGINE_ROOT,
  };
  await spawnAsync('node', [script], { cwd: INSTANCE_ROOT, env });
}

module.exports = {
  HUGO_EXEC_ALLOW, devEnv, runBuild, runDev, runMets, runEac, runPlaces };

// Version: v1.7.0
