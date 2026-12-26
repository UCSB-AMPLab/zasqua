/**
 * CSV Import Adapter — Conformance Fixture Tests
 *
 * Exercises `run` from `lib/importers/csv.js` against two fixtures:
 *
 *   1. csv-import golden fixture: a realistic archivist dataset with
 *      descriptions, repositories, entities, places, and link sheets. Asserts
 *      six-file output, validateInputs passes, and deep equality against
 *      expected/ output.
 *
 *   2. injection fixture: malicious CSV cells with cross-site-scripting
 *      vectors. Asserts output deep-equals injection/expected/descriptions.json
 *      — every vector stripped, {{ / {% syntax preserved intact.
 *
 * Five behaviors covered:
 *
 *   1. run() on csv-import fixture writes six files to stagingDir.
 *   2. validateInputs(manifest, stagingDir) returns zero errors.
 *   3. Output deep-equals expected/ fixture files (golden-file lock).
 *   4. run() on injection fixture produces output deep-equal to injection/expected/.
 *   5. Unrecognised column headers emit a warning to process.stderr (not a
 *      silent pass).
 *   6. Identifier columns (`<key>_id`, for any key the vocabulary accepts,
 *      but never parent_id or a contract field) are written into the
 *      record's `external_ids` map, blank cells left out, and stay on the
 *      record as they are; they draw no unrecognised-column warning. A
 *      `dbe_id` cell is written as an integer, or left out when blank, so
 *      the entities pass strict validation.
 *
 * @version v1.7.0
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { validateInputs, validateSchemas } = require('../../lib/validator.js');
const { run: runCsvImport } = require('../../lib/importers/csv.js');

const FIXTURE_DIR   = path.join(__dirname, '../fixtures/csv-import');
const EXPECTED_DIR  = path.join(FIXTURE_DIR, 'expected');

const INJECTION_DIR      = path.join(__dirname, '../fixtures/injection');
const INJECTION_EXPECTED = path.join(INJECTION_DIR, 'expected');

// ---------------------------------------------------------------------------
// Helper: create a fresh tmp staging dir per test
// ---------------------------------------------------------------------------

function makeStagingDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-test-'));
}

// ---------------------------------------------------------------------------
// csv-import golden fixture — conformance + deep-equal assertions
// ---------------------------------------------------------------------------

describe('csv adapter — csv-import golden fixture', () => {
  it('writes six JSON files to stagingDir', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const expected = [
      'descriptions.json',
      'repositories.json',
      'entities.json',
      'entity_links.json',
      'places.json',
      'place_links.json',
    ];
    for (const file of expected) {
      expect(fs.existsSync(path.join(stagingDir, file)),
        `${file} should exist in stagingDir`).toBe(true);
    }
  });

  it('validateInputs returns zero errors (entities + places enabled)', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const manifest = { modules: { entities: true, places: true } };
    const errors = validateInputs(manifest, stagingDir);
    expect(errors).toHaveLength(0);
  });

  it('output deep-equals expected/descriptions.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'descriptions.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'descriptions.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('output deep-equals expected/repositories.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'repositories.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'repositories.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('output deep-equals expected/entities.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'entities.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'entities.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('output deep-equals expected/entity_links.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'entity_links.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'entity_links.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('output deep-equals expected/places.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'places.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'places.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('output deep-equals expected/place_links.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'place_links.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(EXPECTED_DIR, 'place_links.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('descriptions carry auto-generated integer id starting at 1', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: FIXTURE_DIR, stagingDir, standard: 'isadg' });

    const descs = JSON.parse(fs.readFileSync(path.join(stagingDir, 'descriptions.json'), 'utf8'));
    descs.forEach((rec, i) => {
      expect(typeof rec.id).toBe('number');
      expect(rec.id).toBe(i + 1);
    });
  });
});

// ---------------------------------------------------------------------------
// injection fixture round-trip
// ---------------------------------------------------------------------------

describe('csv adapter — typed columns', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads known_only_from_relation as a boolean and sequence as a whole number', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const input = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-types-'));
    const staging = makeStagingDir();
    fs.writeFileSync(path.join(input, 'descriptions.csv'), 'reference_code,title,description_level,parent_reference_code,repository_code\nd1,Test,fonds,,co-1\n');
    fs.writeFileSync(path.join(input, 'entities.csv'), 'entity_code,display_name,entity_type,known_only_from_relation\n'
      + ['TRUE', 'false', '', 'perhaps'].map((v, i) => `ne-${i},N,person,${v}\n`).join(''));
    fs.writeFileSync(path.join(input, 'entity_links.csv'), 'reference_code,entity_code,role,sequence\n'
      + ['2', '0', '', '1.5', '-1'].map(v => `d1,ne-0,creator,${v}\n`).join(''));
    await runCsvImport({ src: input, stagingDir: staging, standard: 'isadg' });
    const read = name => JSON.parse(fs.readFileSync(path.join(staging, name), 'utf8'));
    expect(read('entities.json').map(e => e.known_only_from_relation)).toEqual([true, false, null, null]);
    expect(read('entity_links.json').map(l => l.sequence)).toEqual([2, 0, null, null, null]);
    expect(stderrSpy.mock.calls.map(args => String(args[0])).filter(m => /known_only|sequence/.test(m))).toEqual([]);
  });
});

describe('csv adapter — injection fixture round-trip', () => {
  it('produces output deep-equal to injection/expected/descriptions.json', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: INJECTION_DIR, stagingDir, standard: 'isadg' });

    const actual   = JSON.parse(fs.readFileSync(path.join(stagingDir, 'descriptions.json'), 'utf8'));
    const expected = JSON.parse(fs.readFileSync(path.join(INJECTION_EXPECTED, 'descriptions.json'), 'utf8'));
    expect(actual).toEqual(expected);
  });

  it('injection fixture passes validateInputs (Core-only)', async () => {
    const stagingDir = makeStagingDir();
    await runCsvImport({ src: INJECTION_DIR, stagingDir, standard: 'isadg' });

    const manifest = { modules: { entities: false, places: false } };
    const errors = validateInputs(manifest, stagingDir);
    expect(errors).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Security: @file: path restriction — block reads outside the source dir
// ---------------------------------------------------------------------------

describe('csv adapter — @file: path restrictions', () => {
  it('rejects absolute @file: paths (leading /)', async () => {
    const stagingDir = makeStagingDir();
    // Write a CSV with an absolute @file: path to a tmp dir
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-sec-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code,ocr_text\n' +
      'co-sec-001,Test Fonds,fonds,,co-sec,@file:/etc/passwd\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'repositories.csv'),
      'id,code,name\n1,co-sec,Security Test Archive\n'
    );

    await expect(
      runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' })
    ).rejects.toThrow(/absolute/i);
  });

  it('rejects @file: paths containing ..', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-sec2-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code,ocr_text\n' +
      'co-sec-001,Test Fonds,fonds,,co-sec,@file:../../etc/passwd\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'repositories.csv'),
      'id,code,name\n1,co-sec,Security Test Archive\n'
    );

    await expect(
      runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' })
    ).rejects.toThrow(/\.\./);
  });
});

// ---------------------------------------------------------------------------
// Warning on unrecognised column headers
// ---------------------------------------------------------------------------

describe('csv adapter — unrecognised column header warning', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits a warning to stderr for unknown column names', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-hdr-'));
    // "Titulo" is a friendly label, not a canonical contract field name
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,Titulo,description_level,parent_reference_code,repository_code\n' +
      'co-hdr-001,Test,fonds,,co-hdr\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'repositories.csv'),
      'id,code,name\n1,co-hdr,Header Test Archive\n'
    );

    const stderrSpy = vi.spyOn(process.stderr, 'write');
    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' }).catch(() => {});
    const warned = stderrSpy.mock.calls.some(
      args => typeof args[0] === 'string' && args[0].toLowerCase().includes('titulo')
    );
    expect(warned).toBe(true);
  });
});

describe('csv adapter — place location', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads uncertainty_m as a number above zero and location_text as text, without a warning', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-location-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code\n' +
      'co-loc-001,Test,fonds,,co-loc\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'places.csv'),
      'place_code,display_name,latitude,longitude,uncertainty_m,location_text\n' +
      'nl-loc1,A,4.6,-74.1,1500,\n' +
      'nl-loc2,B,,,,North of A\n' +
      'nl-loc3,C,4.6,-74.1,0,\n' +
      'nl-loc4,D,4.6,-74.1,about 2 km,\n'
    );
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' });
    const places = JSON.parse(fs.readFileSync(path.join(stagingDir, 'places.json'), 'utf8'));
    expect(places.map(p => p.uncertainty_m)).toEqual([1500, null, null, null]);
    expect(places[1].location_text).toBe('North of A');
    expect(stderrSpy.mock.calls.map(args => String(args[0])).filter(m => /uncertainty_m|location_text/.test(m))).toEqual([]);
  });
});

describe('csv adapter — identifier columns', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes <key>_id columns into external_ids and keeps the columns', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-ids-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code,ark_id\n' +
      'co-ids-001,Test,fonds,,co-ids,ark:/1234/x\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'repositories.csv'),
      'id,code,name,isil_id\n1,co-ids,Identifier Test Archive,CO-Test\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'entities.csv'),
      'entity_code,display_name,entity_type,viaf_id,lcnaf_id\n' +
      'ne-ids1,Juan López,person, 9776644 ,\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'places.csv'),
      'place_code,display_name,tgn_id,whg_id\n' +
      'nl-ids1,Bogotá,1000,\n'
    );

    const stderrSpy = vi.spyOn(process.stderr, 'write');
    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' });
    const read = (f) => JSON.parse(fs.readFileSync(path.join(stagingDir, f), 'utf8'));

    const [entity] = read('entities.json');
    expect(entity.external_ids).toEqual({ viaf: '9776644' });
    expect(entity.viaf_id).toBe('9776644');
    expect(entity.lcnaf_id).toBe('');
    const [place] = read('places.json');
    expect(place.external_ids).toEqual({ tgn: '1000' });
    expect(place.tgn_id).toBe('1000');
    expect(read('descriptions.json')[0].external_ids).toEqual({ ark: 'ark:/1234/x' });
    expect(read('repositories.json')[0].external_ids).toEqual({ isil: 'CO-Test' });

    const warnings = stderrSpy.mock.calls.map((args) => String(args[0])).filter((m) => m.includes('_id'));
    expect(warnings).toEqual([]);
  });

  it('accepts any resource key the vocabulary accepts, still excluding parent_id and contract fields', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-keys-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code,parent_id,local-catalog_id\n' +
      'co-keys-001,Test,fonds,,co-keys,7,LC 12\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'entities.csv'),
      'entity_code,display_name,entity_type,ISNI_id,Fichero.Local_id\n' +
      'ne-keys1,Juan López,person,0000000121032683,F-9\n'
    );

    const stderrSpy = vi.spyOn(process.stderr, 'write');
    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' });
    const read = (f) => JSON.parse(fs.readFileSync(path.join(stagingDir, f), 'utf8'));

    expect(read('descriptions.json')[0].external_ids).toEqual({ 'local-catalog': 'LC 12' });
    expect(read('entities.json')[0].external_ids).toEqual({ ISNI: '0000000121032683', 'Fichero.Local': 'F-9' });
    const warnings = stderrSpy.mock.calls.map((args) => String(args[0])).filter((m) => m.includes('_id'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/"parent_id"/);
  });

  it('writes dbe_id as an integer, or leaves a blank one out, so strict validation passes', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-dbe-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code\n' +
      'co-dbe-001,Test,fonds,,\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'entities.csv'),
      'entity_code,display_name,entity_type,dbe_id\n' +
      'ne-dbe1,Juan López,person,123\n' +
      'ne-dbe2,Ana Pérez,person,\n'
    );

    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' });
    const [first, second] = JSON.parse(fs.readFileSync(path.join(stagingDir, 'entities.json'), 'utf8'));
    expect(first.dbe_id).toBe(123);
    expect(first.external_ids).toEqual({ dbe: '123' });
    expect(second).not.toHaveProperty('dbe_id');
    expect(second).not.toHaveProperty('external_ids');

    const errors = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    validateSchemas(stagingDir, path.resolve(__dirname, '..', '..'), errors);
    logSpy.mockRestore();
    expect(errors.filter((e) => e.includes('entities.schema.json'))).toEqual([]);
  });

  it('leaves out a dbe_id that is not a safe integer and keeps its digits in external_ids', async () => {
    const stagingDir = makeStagingDir();
    const tmpCsvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-csv-dbe-big-'));
    fs.writeFileSync(path.join(tmpCsvDir, 'descriptions.csv'),
      'reference_code,title,description_level,parent_reference_code,repository_code\n' +
      'co-dbe-001,Test,fonds,,\n'
    );
    fs.writeFileSync(path.join(tmpCsvDir, 'entities.csv'),
      'entity_code,display_name,entity_type,dbe_id\n' +
      'ne-dbe1,Juan López,person,9007199254740993\n'
    );

    await runCsvImport({ src: tmpCsvDir, stagingDir, standard: 'isadg' });
    const [entity] = JSON.parse(fs.readFileSync(path.join(stagingDir, 'entities.json'), 'utf8'));
    expect(entity).not.toHaveProperty('dbe_id');
    expect(entity.external_ids).toEqual({ dbe: '9007199254740993' });

    const errors = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    validateSchemas(stagingDir, path.resolve(__dirname, '..', '..'), errors);
    logSpy.mockRestore();
    expect(errors.filter((e) => e.includes('entities.schema.json'))).toEqual([]);
  });
});

// Version: v1.7.0
