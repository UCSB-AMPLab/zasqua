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

import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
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

describe("dispatch — an EAD3 import keeps the site's people and places", () => {
  const FIXTURE = path.join(__dirname, '../fixtures/ead3-atom');
  const src = path.join(FIXTURE, 'export.xml');
  const NAMES = ['López Gutiérrez, Juan', 'Rionegro (Antioquia)'];
  const made = [];
  beforeEach(() => vi.stubEnv('DATA_DIR', ''));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })));
  // A site with its people and places in `exports/`, as they are published
  const site = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-import-site-'));
    made.push(root);
    fs.mkdirSync(path.join(root, 'exports'));
    fs.copyFileSync(path.join(FIXTURE, 'zasqua.manifest.toml'), path.join(root, 'zasqua.manifest.toml'));
    for (const f of ['entities.json', 'places.json']) fs.copyFileSync(path.join(FIXTURE, f), path.join(root, 'exports', f));
    return root;
  };
  const ead3 = (root, out) => runImport({ format: 'ead3', src, stagingDir: path.join(root, out), standard: 'isadg', instanceRoot: root });
  const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

  it.each(['exports', 'import-out'])('writes them unchanged to %s and links to them', async (out) => {
    const root = site();
    await ead3(root, out);
    for (const f of ['entities.json', 'places.json']) expect(read(root, out, f)).toBe(read(FIXTURE, f));
    expect(JSON.parse(read(root, out, 'entity_links.json')).map(l => l.entity_code)).toContain('ne-abc12');
    expect(JSON.parse(read(root, out, 'place_links.json')).map(l => l.place_code)).toContain('nl-qfsbu');
  });

  it('takes the people of the site and not those of an earlier import', async () => {
    const root = site();
    await ead3(root, 'import-out');
    const file = path.join(root, 'exports', 'entities.json');
    const people = JSON.parse(fs.readFileSync(file, 'utf8'));
    people[0].display_name = 'Corregido';
    fs.writeFileSync(file, JSON.stringify(people));
    await ead3(root, 'import-out');
    expect(read(root, 'import-out', 'entities.json')).toBe(JSON.stringify(people));
  });

  it('keeps the names as the finding aid writes them', async () => {
    const root = site();
    await ead3(root, 'exports');
    const [person] = JSON.parse(read(root, 'exports', 'entity_links.json')).filter(l => l.entity_code === 'ne-abc12');
    expect(person.name_as_recorded).toBe(NAMES[0]);
    const { carried_list } = JSON.parse(read(root, 'exports', 'import-report.json')).access_points;
    expect(carried_list.map(c => c.text)).toEqual(NAMES);
  });

  it('reads a name written in <part> elements', async () => {
    const root = site();
    const xml = fs.readFileSync(src, 'utf8')
      .replace(NAMES[0], '<part>López <emph>Gutiérrez</emph>, Juan</part><part audience="internal">donante</part><part>1601-1660</part>')
      .replace(/(<repository>\s*<corpname[^>]*>)([^<]*)/, '$1<part>$2</part>');
    expect(xml).toMatch(/<repository>\s*<corpname[^>]*><part>/);
    const file = path.join(root, 'parts.xml');
    fs.writeFileSync(file, xml);
    const names = JSON.parse(read(FIXTURE, 'expected/repositories.json')).map(r => r.name);
    await runImport({ format: 'ead3', src: file, stagingDir: path.join(root, 'exports'), standard: 'isadg', instanceRoot: root });
    expect(JSON.parse(read(root, 'exports', 'entity_links.json'))[0].name_as_recorded).toBe('López Gutiérrez, Juan, 1601-1660');
    expect(JSON.parse(read(root, 'exports', 'repositories.json')).map(r => r.name)).toEqual(names);
  });

  it('leaves out what is marked as internal, with all it contains', async () => {
    const root = site();
    const head = fs.readFileSync(src, 'utf8').replace(/<eadheader/, '<eadheader audience="internal"');
    const extra = '<c01 level="file" audience="internal"><did><unitid>INT-1</unitid><unittitle>Reservado</unittitle></did><c02 level="item"><did><unitid>INT-2</unitid></did></c02></c01>'
      + '<!-- <c01 audience="internal"> --><c01 level="file"><did><unitid>PUB-1</unitid><unittitle>Abierto</unittitle><note audience="internal "/></did>'
      + '<odd label="Sobre audience=\'internal\' en EAD"><p>Se queda</p></odd>'
      + '<odd audience=\'internal\'><p>Para el personal</p></odd><odd><p>Para todos</p></odd></c01>';
    const xml = head.replace('</dsc>', `${extra}</dsc>`);
    expect(xml).toContain('INT-1');
    const from = path.join(root, 'internal.xml');
    fs.writeFileSync(from, xml);
    await runImport({ format: 'ead3', src: from, stagingDir: path.join(root, 'exports'), standard: 'isadg', instanceRoot: root });
    const text = read(root, 'exports', 'descriptions.json');
    for (const gone of ['INT-1', 'INT-2', 'Reservado', 'personal']) expect(text).not.toContain(gone);
    expect(JSON.parse(text).find(d => d.reference_code === 'PUB-1')).toMatchObject({ title: 'Abierto', notes: 'Se queda|Para todos' });
    expect(JSON.parse(read(root, 'exports', 'repositories.json'))[0].code).toBe('co-test-ahr');
    expect(JSON.parse(read(root, 'exports', 'import-report.json')).internal_elements).toBe(3);
  });

  it('does not import a finding aid that is internal as a whole', async () => {
    const root = site();
    const from = path.join(root, 'internal.xml');
    fs.writeFileSync(from, fs.readFileSync(src, 'utf8').replace('\n  <archdesc', '\n  <archdesc audience="internal"'));
    await expect(runImport({ format: 'ead3', src: from, stagingDir: path.join(root, 'exports'), standard: 'isadg', instanceRoot: root }))
      .rejects.toThrow(/marked as internal/);
  });

  it('gives each link the title, dates and repository of its description', async () => {
    const root = site();
    await ead3(root, 'exports');
    const all = f => JSON.parse(read(root, 'exports', f));
    const links = [...all('entity_links.json'), ...all('place_links.json')];
    expect(links.length).toBeGreaterThan(1);
    for (const link of links) {
      const d = all('descriptions.json').find(x => x.reference_code === link.reference_code);
      expect(link.title).toBeTruthy();
      for (const key of ['title', 'date_expression', 'date_start', 'repository_code']) expect(link[key]).toBe(d[key]);
    }
  });

  it('leaves the names in the notes when the modules are off, and keeps the files', async () => {
    const root = site();
    const manifest = path.join(root, 'zasqua.manifest.toml');
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace(/^(entities|places)( +)= true$/gm, '$1$2= false'));
    await ead3(root, 'exports');
    expect(read(root, 'exports', 'entity_links.json')).toBe('[]');
    const notes = JSON.parse(read(root, 'exports', 'descriptions.json')).map(d => d.notes || '').join(' ');
    for (const name of NAMES) expect(notes).toContain(name);
    expect(read(root, 'exports', 'entities.json')).toBe(read(FIXTURE, 'entities.json'));
  });

  it('stops and changes nothing when one of the files cannot be read', async () => {
    const root = site();
    fs.writeFileSync(path.join(root, 'exports', 'entities.json'), '[{"entity_code": ');
    await expect(ead3(root, 'exports')).rejects.toThrow(/entities\.json could not be read[\s\S]*were not changed/);
    expect(read(root, 'exports', 'entities.json')).toBe('[{"entity_code": ');
  });

  it('writes empty lists for a site without people and places', async () => {
    const root = site();
    for (const f of ['entities.json', 'places.json']) fs.unlinkSync(path.join(root, 'exports', f));
    await ead3(root, 'exports');
    expect(read(root, 'exports', 'entities.json')).toBe('[]');
    expect(read(root, 'exports', 'entity_links.json')).toBe('[]');
  });

  it('names a file that had records and is empty after an import from spreadsheets', async () => {
    const root = site();
    const sheets = path.join(root, 'sheets');
    fs.mkdirSync(sheets);
    fs.writeFileSync(path.join(sheets, 'descriptions.csv'), 'reference_code,title,description_level,repository_code\nA-1,One,fonds,A\n');
    const lines = [];
    const warn = console.warn;
    console.warn = line => lines.push(line);
    try {
      await runImport({ format: 'csv', src: sheets, stagingDir: path.join(root, 'exports'), standard: 'isadg', instanceRoot: root });
    } finally { console.warn = warn; }
    expect(lines.join('\n')).toMatch(/now empty.*entities\.json/);
  });
});

// Version: v1.8.1
