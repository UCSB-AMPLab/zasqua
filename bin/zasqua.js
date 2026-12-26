#!/usr/bin/env node
/**
 * Zasqua CLI
 *
 * This is the command-line entry point for the @ucsb-ampl/zasqua
 * engine. It exposes eight commands — `build`, `dev`, `mets`, `eac`, `places`,
 * `init`, `validate`, and `import` — that wrap the build pipeline, setup helpers,
 * and data importers through the engine + instance directory structure.
 * The CLI is invoked from the instance directory; it reads the instance
 * root from `process.cwd()`, copies `themes/base` from the engine's
 * directory into the instance's `themes/` directory, then delegates to
 * `pipeline.js` or the appropriate `lib/` helper.
 *
 * Commands:
 *   zasqua build    — validate manifest, copy base theme, run the full pipeline
 *   zasqua dev      — copy base theme and start `hugo server`
 *   zasqua mets     — generate one METS XML per description into METS_DIR
 *                     (default public/mets); independent of the Hugo build
 *   zasqua eac      — generate one EAC-CPF XML per entity into EAC_DIR
 *                     (default public/eac); independent of the Hugo build
 *   zasqua places   — generate one Linked Places record per place, plus
 *                     index.json, into PLACES_DIR (default public/places);
 *                     independent of the Hugo build
 *   zasqua init     — scan data dir, scaffold a commented zasqua.manifest.toml
 *   zasqua validate — validate the manifest + data inputs standalone
 *   zasqua import   — convert a source dataset into the six-file contract
 *                     format; usage: zasqua import <format> <src>
 *                     [--out <dir>] [--standard <std>]
 *                     [--entity-prefix <p>] [--place-prefix <p>]
 *
 * Flags:
 *   --skip-validate  bypass the build-time manifest + input validation step
 *   --force          for `init`: overwrite an existing manifest
 *   --strict         for `validate`: enable full JSON Schema validation
 *                    (ajv draft-07, run after the key + type pre-pass)
 *   --out <dir>      for `import`: staging directory to write output into
 *                    (default: import-out/)
 *   --standard <std> for `import`: descriptive standard key passed to the
 *                    adapter (default: isadg)
 *   --trusted        for `import`: skip HTML sanitisation (default for fisqua)
 *   --sanitize       for `import`: strip HTML from text fields (default for
 *                    every other format)
 *   --entity-prefix <p>  for `import collectiveaccess`: prefix of entity codes
 *                    (for example `ne-`); without it the importer uses `ne-`
 *                    and prints a deprecation notice
 *   --place-prefix <p>   for `import collectiveaccess`: prefix of place codes
 *                    (for example `nl-`); same default and notice
 *
 * Env flags forwarded to build.sh:
 *   DEV_LIMIT      — integer cap on records in generate-content.js
 *
 * Single-pin mechanism:
 *   The CLI copies the engine's `themes/base` into the instance's
 *   `themes/base` before any Hugo invocation. The instance `hugo.toml`
 *   sets `theme = ["neogranadina", "base"]` so Hugo's component
 *   composition applies identity-specific overrides on top of the neutral
 *   base. No symlinks, no Hugo Modules, no Go required.
 *
 * Design constraint:
 *   The CLI contains no pipeline stage logic — it only dispatches to
 *   `lib/pipeline.js`, `lib/init.js`, `lib/validator.js`, and
 *   `lib/importers/dispatch.js`.
 *
 * @version v1.6.0
 */

'use strict';

const { runBuild, runDev, runMets, runEac, runPlaces } = require('../lib/pipeline');
const { runInit } = require('../lib/init');
const { runValidate } = require('../lib/validator');

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

const COMMAND = process.argv[2];

/**
 * Parse flag arguments from process.argv[3..].
 *
 * @returns {{ force: boolean, strict: boolean, skipValidate: boolean }}
 */
function parseFlags() {
  const flags = { force: false, strict: false, skipValidate: false };
  for (const arg of process.argv.slice(3)) {
    if (arg === '--force') flags.force = true;
    else if (arg === '--strict') flags.strict = true;
    else if (arg === '--skip-validate') flags.skipValidate = true;
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

function usage() {
  process.stderr.write(
    'Usage: zasqua <command> [flags]\n\n' +
    'Commands:\n' +
    '  build    Validate manifest, copy base theme, run the full 7-stage pipeline\n' +
    '  dev      Copy base theme and start hugo server (127.0.0.1:1313)\n' +
    '  mets     Generate one METS XML per description into METS_DIR (default public/mets)\n' +
    '  eac      Generate one EAC-CPF XML per entity with a page into EAC_DIR (default public/eac)\n' +
    '  places   Generate one Linked Places record per place, plus index.json, into PLACES_DIR (default public/places)\n' +
    '  init     Scan data dir and scaffold a commented zasqua.manifest.toml\n' +
    '  validate Validate manifest + data inputs (standalone)\n' +
    '  import   Convert a source dataset into the six-file contract format\n' +
    '           Usage: zasqua import <format> <src> [--out <dir>] [--standard <std>]\n' +
    '           Formats: csv, ead3, collectiveaccess, fisqua\n\n' +
    'Flags:\n' +
    '  --skip-validate  Skip the build-time manifest + input validation step\n' +
    '  --force          For init: overwrite an existing manifest\n' +
    '  --strict         For validate: enable full JSON Schema validation\n' +
    '  --out <dir>      For import: staging directory (default: import-out/)\n' +
    '  --standard <std> For import: descriptive standard key (default: isadg)\n' +
    '  --trusted        For import: skip HTML sanitisation (default for fisqua)\n' +
    '  --sanitize       For import: strip HTML from text fields (default for other formats)\n' +
    '  --entity-prefix <p>  For import collectiveaccess: entity code prefix (default: ne-, deprecated)\n' +
    '  --place-prefix <p>   For import collectiveaccess: place code prefix (default: nl-, deprecated)\n'
  );
}

// ---------------------------------------------------------------------------
// Command dispatch
// ---------------------------------------------------------------------------

async function main() {
  const flags = parseFlags();

  switch (COMMAND) {
    case 'build':
      await runBuild({ skipValidate: flags.skipValidate });
      break;

    case 'dev':
      await runDev();
      break;

    case 'mets':
      await runMets();
      break;

    case 'eac':
      await runEac();
      break;

    case 'places':
      await runPlaces();
      break;

    case 'init':
      runInit(process.cwd(), { force: flags.force });
      break;

    case 'validate': {
      const errors = runValidate({ instanceRoot: process.cwd(), strict: flags.strict });
      if (errors.length > 0) {
        errors.forEach(e => console.error('[validate]', e));
        process.exit(1);
      }
      console.log('[validate] All checks passed.');
      break;
    }

    case 'import': {
      const { runImport } = require('../lib/importers/dispatch');
      const format = process.argv[3];
      const src    = process.argv[4];
      if (!format || !src) { usage(); process.exit(1); }
      const outIdx     = process.argv.indexOf('--out');
      const stdIdx     = process.argv.indexOf('--standard');
      const stagingDir = outIdx !== -1 ? process.argv[outIdx + 1] : 'import-out';
      const standard   = stdIdx !== -1 ? process.argv[stdIdx + 1] : 'isadg';
      const flagValue  = (name) => {
        const i = process.argv.indexOf(name);
        return i !== -1 ? process.argv[i + 1] : undefined;
      };
      // runImport throws on unknown format or conformance failure.
      // Catch here to print a clean error message (no stack trace) and exit 1.
      try {
        await runImport({
          format, src, stagingDir, standard, instanceRoot: process.cwd(),
          entityPrefix: flagValue('--entity-prefix'),
          placePrefix:  flagValue('--place-prefix'),
          // --trusted skips HTML sanitisation, --sanitize applies it; without
          // either, the format decides (fisqua unsanitised, all others sanitised).
          trusted: process.argv.includes('--trusted') ? true
                 : process.argv.includes('--sanitize') ? false : undefined,
        });
      } catch (err) {
        process.stderr.write((err && err.message ? err.message : String(err)) + '\n');
        process.exit(1);
      }
      break;
    }

    default:
      usage();
      process.exit(1);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('[zasqua] Fatal error:', (err && err.stack) || err);
    process.exit(1);
  });
}

module.exports = { main };

// Version: v1.8.0
