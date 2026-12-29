/**
 * Import Dispatch — Format Registry and Library Entry Point
 *
 * This module deals with routing `zasqua import <format>` calls to the
 * correct adapter module. It maintains an explicit registry of the four
 * known format names — csv, ead3, collectiveaccess, fisqua — validates
 * the requested format against that registry, creates the staging
 * directory, delegates to the named adapter, and then runs the
 * conformance gate.
 *
 * Two design choices govern this module:
 *
 *   Explicit name registry — adapters register by format name only. There
 *   is no extension sniffing, no MIME-type detection, and no content-based
 *   dispatch. An archivist must spell out the format explicitly:
 *   `zasqua import csv ./my-data/`. This keeps the dispatch path
 *   deterministic and auditable.
 *
 *   Staging-first — import writes to a staging directory, `import-out/`
 *   unless `--out` names another. The archivist inspects the output, then
 *   promotes it manually. `--out exports/` skips that step, so the files
 *   already in the output directory are replaced only once the new ones are
 *   complete and pass the conformance gate.
 *
 * The adapter is resolved lazily — `require('./' + format)` runs inside
 * `runImport()` after the format name has been validated. This means the
 * four adapter files (`csv.js`, `ead3.js`, `collectiveaccess.js`,
 * `fisqua.js`) are decoupled from this file and can be maintained
 * independently.
 *
 * The adapter writes to a temporary directory inside the staging directory.
 * When its files pass the gate they are moved into place, and any contract
 * file that this source does not have is removed, so a file from an earlier
 * import does not survive into the next one. A file that had records and is
 * now an empty list is named. When the adapter throws,
 * nothing changes. When the gate fails, the rejected files are kept in
 * `import-failed/` for inspection and the earlier ones stay as they were.
 *
 * Error handling: `runImport` throws an Error for unknown formats and for
 * conformance-gate failures, rather than calling process.exit() directly.
 * This makes both failure paths fully unit-testable and allows programmatic
 * callers to catch and handle import errors. The CLI (`bin/zasqua.js`)
 * catches these errors and exits with code 1.
 *
 * Public API:
 *
 *   runImport({ format, src, stagingDir, standard, instanceRoot, ...options })
 *     Validate the format name, call the adapter, run validateInputs on
 *     what it wrote, then replace the files in the staging dir. Throws an
 *     Error on unknown format, adapter or conformance failure; prints a
 *     summary on success.
 *
 *   KNOWN_FORMATS
 *     Exported string array of the four registered format names. Used
 *     by tests to assert the registry contents without invoking runImport.
 *
 * @version v1.8.1
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { validateInputs } = require('../validator');
const { loadManifest }   = require('../manifest');
const { withSanitizing } = require('../sanitize');

// ---------------------------------------------------------------------------
// Format registry — explicit name registry, no content sniffing
// ---------------------------------------------------------------------------

/**
 * The four registered format names. Adapters live at
 * `lib/importers/<name>.js` and are required lazily inside runImport() so
 * each adapter file stays decoupled from this registry.
 */
const KNOWN_FORMATS = ['csv', 'ead3', 'collectiveaccess', 'fisqua'];

// The contract filenames an import replaces: the six record files and the
// optional description_links.json, publisher.json and vocabulary.json.
const CONTRACT_FILES = [
  'descriptions.json',
  'repositories.json',
  'entities.json',
  'entity_links.json',
  'places.json',
  'place_links.json',
  'description_links.json',
  'publisher.json',
  'vocabulary.json',
];

// Where the files of an import that failed the conformance gate are kept.
const FAILED_DIR = 'import-failed';

/** Whether a contract file is a list with records in it. */
function hasRecords(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

/** Move every file of `from` into `to`, replacing files of the same name. */
function moveFiles(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const file of fs.readdirSync(from)) {
    fs.renameSync(path.join(from, file), path.join(to, file));
  }
}

/**
 * Put the files of `from` in `to` and take out those named in `removed`. The
 * old files are set aside in `backup` first; if any step fails they are all
 * put back, so `to` never has some files of each import.
 */
function replaceFiles(from, to, removed, backup) {
  const names = [...fs.readdirSync(from), ...removed];
  const setAside = [];
  const placed = [];
  fs.mkdirSync(backup);
  try {
    for (const file of names) {
      if (!fs.lstatSync(path.join(to, file), { throwIfNoEntry: false })) continue;
      fs.renameSync(path.join(to, file), path.join(backup, file));
      setAside.push(file);
    }
    for (const file of fs.readdirSync(from)) {
      fs.renameSync(path.join(from, file), path.join(to, file));
      placed.push(file);
    }
  } catch (err) {
    const stuck = [];
    for (const file of placed) {
      if (setAside.includes(file)) continue;
      // A new file that cannot be removed must not stop the old ones
      try { fs.rmSync(path.join(to, file), { force: true }); } catch { console.warn(`[import] ${path.join(to, file)} is from the failed import and could not be removed`); }
    }
    for (const file of setAside) {
      try {
        fs.renameSync(path.join(backup, file), path.join(to, file));
      } catch {
        stuck.push(file);
      }
    }
    if (stuck.length > 0) {
      const failure = new Error(`${err.message}\n[import] These files could not be put back in ${to}: ${stuck.join(', ')}. They are in ${backup}; move them back by hand.`, { cause: err });
      failure.keepBackup = true;
      throw failure;
    }
    throw new Error(`${err.message}\n[import] The files in ${to} were not changed.`, { cause: err });
  }
}

/**
 * Refuse an output directory in which the files could be only partly
 * replaced, or in which `import-failed` leads somewhere else.
 */
function checkOutputDir(stagingDir) {
  for (const file of [...CONTRACT_FILES, 'import-report.json']) {
    const target = path.join(stagingDir, file);
    if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`[import] ${target} is a directory, and the import writes a file with that name. Nothing was changed.`);
    }
  }
  const failed = path.join(stagingDir, FAILED_DIR);
  const found = fs.lstatSync(failed, { throwIfNoEntry: false });
  if (found && !found.isDirectory()) {
    throw new Error(`[import] ${failed} is not a directory. The import keeps rejected files there. Nothing was changed.`);
  }
}

/**
 * Remove what an earlier failed import left in `import-failed/`. Only the
 * files an import writes are removed, and the directory only when it is
 * empty, so anything else put there stays.
 */
function clearFailed(dir) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })) return;
  for (const file of [...CONTRACT_FILES, 'import-report.json']) {
    fs.rmSync(path.join(dir, file), { force: true });
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

/**
 * Decide whether an import skips HTML sanitisation. The Fisqua format is
 * trusted by default and every other format is sanitised; a `trusted` option
 * (CLI `--trusted` or `--sanitize`) overrides either default.
 *
 * @param {string} format
 * @param {{ trusted?: boolean }} options
 * @returns {boolean} true when sanitisation is skipped
 */
function resolveTrusted(format, options) {
  if (options && typeof options.trusted === 'boolean') return options.trusted;
  return format === 'fisqua';
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Route a `zasqua import` invocation to the named adapter, then run the
 * conformance gate against the staging directory.
 *
 * @param {object} opts
 * @param {string} opts.format       — one of KNOWN_FORMATS
 * @param {string} opts.src          — path to the source data (file or dir)
 * @param {string} opts.stagingDir   — directory to write output into
 * @param {string} opts.standard     — descriptive standard key (e.g. 'isadg')
 * @param {string} opts.instanceRoot — absolute path to the instance root
 * @param {boolean} [opts.trusted]  — skip HTML sanitisation (true) or apply it
 *                                     (false); default: true for fisqua, false
 *                                     for every other format
 * @param {object} [opts....options] — any other option is passed to the adapter
 *                                     unchanged (e.g. `entityPrefix`, `placePrefix`)
 */
async function runImport({ format, src, stagingDir, standard, instanceRoot, ...options }) {
  // Validate the format name against the explicit registry. Throws rather
  // than calling process.exit() so the failure is testable and programmatic
  // callers can catch and handle the error.
  if (!KNOWN_FORMATS.includes(format)) {
    throw new Error(
      `[import] Unknown format: "${format}". Available: ${KNOWN_FORMATS.join(', ')}`
    );
  }

  // The temporary directory is inside the staging dir so that the files are
  // on the same disk and a rename is enough to put them in place.
  fs.mkdirSync(stagingDir, { recursive: true });
  checkOutputDir(stagingDir);
  const failedDir = path.join(stagingDir, FAILED_DIR);
  const workDir = fs.mkdtempSync(path.join(stagingDir, '.import-'));
  const tmpDir = path.join(workDir, 'new');
  fs.mkdirSync(tmpDir);

  let keepBackup = false;
  try {
    // Lazy adapter resolution — require only after format is confirmed valid.
    // This keeps the adapter files decoupled from the registry.
    const adapter = require('./' + format);
    // The Fisqua adapter applies the setting itself. The other adapters
    // sanitise through the shared `sanitizeField`, which is switched off for
    // the run when the import is trusted.
    const trusted = resolveTrusted(format, options);
    try {
      await withSanitizing(!trusted || format === 'fisqua', () =>
        adapter.run({ src, stagingDir: tmpDir, outDir: stagingDir, standard, instanceRoot, ...options, trusted })
      );
    } catch (err) {
      const reason = err && err.message ? err.message : String(err);
      throw new Error(`${reason}\n[import] The files in ${stagingDir} were not changed.`, { cause: err });
    }

    // Conformance gate. Throws rather than calling process.exit() so the
    // failure is testable.
    const errors = validateInputs(loadManifest(instanceRoot), tmpDir);
    clearFailed(failedDir);
    if (errors.length > 0) {
      moveFiles(tmpDir, failedDir);
      throw new Error(
        '[import validate]\n' + errors.join('\n') +
        `\n[import] The rejected files are in ${failedDir}. The other files in ${stagingDir} were not changed.`
      );
    }

    const written = new Set(fs.readdirSync(tmpDir));
    const removed = CONTRACT_FILES.filter(
      f => !written.has(f) && fs.existsSync(path.join(stagingDir, f)));
    const emptied = [...written].filter(
      f => CONTRACT_FILES.includes(f) && hasRecords(path.join(stagingDir, f)) && !hasRecords(path.join(tmpDir, f)));
    replaceFiles(tmpDir, stagingDir, removed, path.join(workDir, 'old'));
    if (emptied.length > 0) {
      console.warn(`[import] ${format}: these files had records and are now empty, because this source has none: ${emptied.join(', ')}`);
    }
    if (removed.length > 0) {
      console.log(`[import] ${format}: removed from ${stagingDir}, because this source does not have them: ${removed.join(', ')}`);
    }
  } catch (err) {
    keepBackup = Boolean(err && err.keepBackup);
    throw err;
  } finally {
    if (!keepBackup) fs.rmSync(workDir, { recursive: true, force: true });
  }
  console.log(`[import] ${format}: conformance check passed. Output in ${stagingDir}`);
}

module.exports = { runImport, KNOWN_FORMATS, resolveTrusted };

// Version: v1.8.1
