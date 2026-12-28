/**
 * Import Dispatch Unit Tests
 *
 * Tests for `runImport` and `KNOWN_FORMATS` from
 * `lib/importers/dispatch.js`. The dispatch module is the backbone that every
 * adapter plugs into — it maintains the explicit format name registry,
 * validates format requests before loading any adapter, and gates output
 * through validateInputs.
 *
 * Five behaviors covered:
 *
 *   1. Registry contents — KNOWN_FORMATS contains exactly the four registered
 *      names (csv, ead3, collectiveaccess, fisqua) and no others.
 *
 *   2. Valid format acceptance — the four registered names are each recognised
 *      as valid; no false rejections on known formats.
 *
 *   3. Unknown format rejection — a name outside the registry ('xml', 'json',
 *      any arbitrary string) is not accepted as a valid format name.
 *
 *   4. runImport throws on unknown format — calling runImport with an
 *      unregistered format name must throw an Error (not call process.exit()),
 *      making the failure catchable and testable.
 *
 *   5. runImport throws on conformance failure — calling runImport with a
 *      valid format but a staging directory that would fail validateInputs
 *      must throw an Error beginning with '[import validate]'.
 *
 *   6. A failed import leaves the files of the output folder as they were:
 *      they are replaced only after the new ones pass the conformance check.
 *
 * These are fast unit tests against the registry and error paths. Each
 * adapter's own test file covers its conformance.
 *
 * @version v1.8.1
 */

import { describe, it, expect, afterAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { runImport, KNOWN_FORMATS } = require('../../lib/importers/dispatch.js');

// ---------------------------------------------------------------------------
// Registry contents
// ---------------------------------------------------------------------------

describe('dispatch — KNOWN_FORMATS registry', () => {
  it('exports KNOWN_FORMATS as an array', () => {
    expect(Array.isArray(KNOWN_FORMATS)).toBe(true);
  });

  it('contains exactly four entries', () => {
    expect(KNOWN_FORMATS).toHaveLength(4);
  });

  it('includes csv', () => {
    expect(KNOWN_FORMATS).toContain('csv');
  });

  it('includes ead3', () => {
    expect(KNOWN_FORMATS).toContain('ead3');
  });

  it('includes collectiveaccess', () => {
    expect(KNOWN_FORMATS).toContain('collectiveaccess');
  });

  it('includes fisqua', () => {
    expect(KNOWN_FORMATS).toContain('fisqua');
  });
});

// ---------------------------------------------------------------------------
// Format validation helpers (derived from registry)
// ---------------------------------------------------------------------------

describe('dispatch — format name validation (explicit-name registry)', () => {
  it('recognises all four valid format names', () => {
    for (const name of KNOWN_FORMATS) {
      expect(KNOWN_FORMATS.includes(name)).toBe(true);
    }
  });

  it('rejects "xml" — not a registered format name', () => {
    expect(KNOWN_FORMATS.includes('xml')).toBe(false);
  });

  it('rejects "json" — not a registered format name', () => {
    expect(KNOWN_FORMATS.includes('json')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(KNOWN_FORMATS.includes('')).toBe(false);
  });

  it('rejects undefined (treated as string)', () => {
    expect(KNOWN_FORMATS.includes(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// runImport is a function
// ---------------------------------------------------------------------------

describe('dispatch — runImport entry point', () => {
  it('exports runImport as a function', () => {
    expect(typeof runImport).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// runImport throws on unknown format (not process.exit)
// ---------------------------------------------------------------------------

describe('dispatch — runImport throws on unknown format', () => {
  it('throws an Error for an unregistered format name', async () => {
    await expect(
      runImport({ format: 'xml', src: '/dev/null', stagingDir: '/tmp', standard: 'isadg', instanceRoot: '/tmp' })
    ).rejects.toThrow(/Unknown format/i);
  });

  it('thrown error message includes the unrecognised format name', async () => {
    await expect(
      runImport({ format: 'notaformat', src: '/dev/null', stagingDir: '/tmp', standard: 'isadg', instanceRoot: '/tmp' })
    ).rejects.toThrow('notaformat');
  });

  it('thrown error message lists available formats', async () => {
    await expect(
      runImport({ format: 'json', src: '/dev/null', stagingDir: '/tmp', standard: 'isadg', instanceRoot: '/tmp' })
    ).rejects.toThrow(/csv.*ead3.*collectiveaccess.*fisqua/);
  });
});

// ---------------------------------------------------------------------------
// runImport throws on conformance failure (not process.exit)
// An empty source directory has no descriptions.csv, so the csv adapter
// throws before the conformance gate. What matters is that the failure path
// produces a thrown Error (not a silent process.exit()), making it catchable
// by the CLI and testable here. The specific message confirms the error comes
// from the adapter layer (descriptions.csv not found).
// ---------------------------------------------------------------------------

import os from 'os';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('dispatch — runImport throws on adapter/conformance failure', () => {
  it('throws a catchable Error when the adapter cannot find required source files', async () => {
    const emptyDir   = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-dispatch-test-'));
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-staging-test-'));
    try {
      await expect(
        runImport({ format: 'csv', src: emptyDir, stagingDir, standard: 'isadg', instanceRoot: emptyDir })
      ).rejects.toBeInstanceOf(Error);
    } finally {
      fs.rmSync(emptyDir,   { recursive: true, force: true });
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  });

  it('the thrown Error is catchable (not a process.exit call)', async () => {
    let caught = null;
    const emptyDir   = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-dispatch-catch-'));
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-staging-catch-'));
    try {
      await runImport({ format: 'csv', src: emptyDir, stagingDir, standard: 'isadg', instanceRoot: emptyDir });
    } catch (err) {
      caught = err;
    } finally {
      fs.rmSync(emptyDir,   { recursive: true, force: true });
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.message).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// A failed import changes nothing
// ---------------------------------------------------------------------------

describe('dispatch — the output folder is replaced only by an import that passes', () => {
  const FIXTURE = path.join(__dirname, '../fixtures/csv-import');
  const made = [];
  const tmp = (name) => {
    made.push(fs.mkdtempSync(path.join(os.tmpdir(), name)));
    return made[made.length - 1];
  };
  afterAll(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
  const sheets = () => {
    const src = tmp('zasqua-import-src-');
    for (const f of fs.readdirSync(FIXTURE)) {
      if (f.endsWith('.csv') || f.endsWith('.toml')) fs.copyFileSync(path.join(FIXTURE, f), path.join(src, f));
    }
    return src;
  };
  const filled = () => {
    const out = tmp('zasqua-import-out-');
    for (const f of ['descriptions.json', 'entities.json', 'vocabulary.json', 'notes.txt']) {
      fs.writeFileSync(path.join(out, f), `old ${f}`);
    }
    return out;
  };
  const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const csv = (src, out) => runImport({ format: 'csv', src, stagingDir: out, standard: 'isadg', instanceRoot: src });

  it('keeps every file when the source cannot be read', async () => {
    const [src, out] = [sheets(), filled()];
    fs.unlinkSync(path.join(src, 'descriptions.csv'));
    await expect(csv(src, out)).rejects.toThrow(/descriptions\.csv not found[\s\S]*were not changed/);
    expect(fs.readdirSync(out).sort()).toEqual(['descriptions.json', 'entities.json', 'notes.txt', 'vocabulary.json']);
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
  });

  it('keeps every file when the new ones fail the check, and puts those in import-failed', async () => {
    const [src, out] = [sheets(), filled()];
    // A description without a reference code fails the conformance check.
    fs.writeFileSync(path.join(src, 'descriptions.csv'), 'title\nWithout a code\n');
    await expect(csv(src, out)).rejects.toThrow(/^\[import validate\][\s\S]*import-failed/);
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
    expect(read(out, 'vocabulary.json')).toBe('old vocabulary.json');
    expect(read(out, 'import-failed/descriptions.json')).toContain('Without a code');

    // An import that passes replaces the old files and clears the failed ones.
    await csv(sheets(), out);
    expect(fs.existsSync(path.join(out, 'import-failed'))).toBe(false);
    expect(JSON.parse(read(out, 'descriptions.json')).length).toBeGreaterThan(0);
  });

  it('replaces the contract files, removes those the source does not have and leaves the rest', async () => {
    const [src, out] = [sheets(), filled()];
    const lines = [];
    const log = console.log;
    console.log = (line) => lines.push(line);
    try { await csv(src, out); } finally { console.log = log; }
    expect(fs.readdirSync(out).sort()).toEqual([
      'descriptions.json', 'entities.json', 'entity_links.json', 'notes.txt',
      'place_links.json', 'places.json', 'repositories.json',
    ]);
    expect(lines.join('\n')).toMatch(/removed.*vocabulary\.json/);
  });

  it('changes nothing when a directory has the name of a contract file', async () => {
    const [src, out] = [sheets(), filled()];
    fs.unlinkSync(path.join(out, 'vocabulary.json'));
    fs.mkdirSync(path.join(out, 'vocabulary.json'));
    await expect(csv(src, out)).rejects.toThrow(/vocabulary\.json is a directory/);
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
  });

  it('puts every old file back when one cannot be replaced', async () => {
    const [src, out] = [sheets(), filled()];
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from.includes(`${path.sep}new${path.sep}`) && to.endsWith('places.json')) throw new Error('EPERM');
      return rename(from, to);
    };
    try { await expect(csv(src, out)).rejects.toThrow(/EPERM[\s\S]*were not changed/); } finally { fs.renameSync = rename; }
    expect(fs.readdirSync(out).sort()).toEqual(['descriptions.json', 'entities.json', 'notes.txt', 'vocabulary.json']);
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
  });

  it('keeps the old files that cannot be put back, and says where they are', async () => {
    const [src, out] = [sheets(), filled()];
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === path.join(out, 'entities.json')) throw new Error('EPERM');
      return rename(from, to);
    };
    let message;
    try { await csv(src, out); } catch (err) { message = err.message; } finally { fs.renameSync = rename; }
    const backup = message.match(/They are in (.*); move/)[1];
    expect(read(backup, 'entities.json')).toBe('old entities.json');
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
    expect(read(out, 'vocabulary.json')).toBe('old vocabulary.json');
  });

  it('puts the old files back also when a new one cannot be removed', async () => {
    const [src, out] = [sheets(), filled()];
    const { renameSync: rename, rmSync: rm } = fs;
    fs.renameSync = (from, to) => {
      if (from.includes(`${path.sep}new${path.sep}`) && to.endsWith('repositories.json')) throw new Error('EPERM');
      return rename(from, to);
    };
    fs.rmSync = (file, options) => {
      if (path.dirname(file) === out && file.endsWith('.json')) throw new Error('EBUSY');
      return rm(file, options);
    };
    try { await expect(csv(src, out)).rejects.toThrow(/EPERM/); } finally { Object.assign(fs, { renameSync: rename, rmSync: rm }); }
    for (const f of ['descriptions.json', 'entities.json', 'vocabulary.json']) expect(read(out, f)).toBe(`old ${f}`);
  });

  it('deletes nothing through a link named import-failed', async () => {
    const [src, out, other] = [sheets(), filled(), filled()];
    fs.symlinkSync(other, path.join(out, 'import-failed'));
    await expect(csv(src, out)).rejects.toThrow(/import-failed is not a directory/);
    expect(read(other, 'descriptions.json')).toBe('old descriptions.json');
    expect(read(out, 'descriptions.json')).toBe('old descriptions.json');
  });

  it('can read from the folder it writes to', async () => {
    const root = sheets();
    const dir = path.join(root, 'exports');
    await csv(root, dir);
    const before = read(dir, 'descriptions.json');
    await runImport({ format: 'fisqua', src: dir, stagingDir: dir, standard: 'isadg', instanceRoot: root });
    expect(read(dir, 'descriptions.json')).toBe(before);
  });
});

// Version: v1.8.1
