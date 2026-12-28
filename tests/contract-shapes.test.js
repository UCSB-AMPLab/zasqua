/**
 * Data the Contract Allows, as the Site Reads It
 *
 * The contract and the CSV data dictionary allow forms of a field that the
 * pages do not read directly. These tests build the smoke instance with them
 * and check what the page or the imported file has:
 *
 *   - `root_descriptions` on a repository as a list of reference codes, the
 *     form the contract gives. The collection tree reads objects, so the
 *     build looks each code up; one no description has is left out;
 *   - `country_code` on a place as a two-letter code;
 *   - in a CSV, `name_variants` and `language` with several values separated
 *     by `|`, and an `id` that is not a whole number, which stops the import.
 *
 * @version v1.8.1
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const { run: importCsv } = require('../lib/importers/csv.js');

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));

describe('a built site', () => {
  let dir;
  let root;
  beforeAll(() => {
    dir = buildSmokeInstance(null, {
      prefix: 'zasqua-contract-shapes-',
      prepare(d) {
        const edit = (file, change) => {
          const p = path.join(d, 'exports', file);
          const rows = JSON.parse(fs.readFileSync(p, 'utf8'));
          change(rows);
          fs.writeFileSync(p, JSON.stringify(rows));
        };
        root = readJson(d, 'exports', 'descriptions.json').find(r => !r.parent_reference_code);
        edit('repositories.json', rows => { rows[0].root_descriptions = [root.reference_code, 'no-such-code']; });
        edit('places.json', rows => { rows.find(r => r.place_code === 'nl-smoke-p1').country_code = 'CO'; });
      },
    });
  }, BUILD_TIMEOUT_MS);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('gives the tree a record for each reference code of a repository', () => {
    const [repo] = readJson(dir, 'assets', 'hugo-data', 'repositories.json');
    expect(repo.root_descriptions).toHaveLength(1);
    expect(repo.root_descriptions[0]).toMatchObject({ reference_code: root.reference_code, title: root.title, id: root.id });
  });

  it('names the country of a two-letter code', () => {
    expect(readPage(dir, 'nl-smoke-p1')).toContain('Colombia');
  });
});

describe('a CSV import', () => {
  async function run(sheets) {
    const csvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-shapes-csv-'));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-shapes-out-'));
    for (const [name, text] of Object.entries(sheets)) fs.writeFileSync(path.join(csvDir, name), text);
    await importCsv({ src: csvDir, stagingDir: out });
    const read = f => readJson(out, f);
    const result = { descriptions: read('descriptions.json'), entities: read('entities.json'), places: read('places.json') };
    fs.rmSync(csvDir, { recursive: true });
    fs.rmSync(out, { recursive: true });
    return result;
  }
  const HEAD = 'reference_code,title,description_level,parent_reference_code,repository_code';

  it('writes name variants as a list and several languages with commas', async () => {
    const { descriptions, entities, places } = await run({
      'descriptions.csv': `${HEAD},language\na,A,fonds,,r,español|latín\n`,
      'entities.csv': 'entity_code,display_name,entity_type,name_variants\ne1,Juan,person,Juan López | Juan Herrera\ne2,Ana,person,\n',
      'places.csv': 'place_code,label,name_variants\np1,Cali,Santiago de Cali\n',
    });
    expect(descriptions[0].language).toBe('español, latín');
    expect(entities.map(e => e.name_variants)).toEqual([['Juan López', 'Juan Herrera'], []]);
    expect(places[0].name_variants).toEqual(['Santiago de Cali']);
  });

  it('generates no id that another row has', async () => {
    const { descriptions } = await run({ 'descriptions.csv': `id,${HEAD}\n2,a,A,fonds,,r\n,b,B,fonds,,r\n,c,C,fonds,,r\n4,d,D,fonds,,r\n` });
    expect(descriptions.map(d => d.id)).toEqual([2, 5, 3, 4]);
  });

  it('gives parent_id in the type of id', async () => {
    const { descriptions } = await run({ 'descriptions.csv': `id,parent_id,${HEAD}\n1,,a,A,fonds,,r\n2,1,b,B,series,a,r\n` });
    expect(descriptions.map(d => d.parent_id)).toEqual([null, 1]);
  });

  it('stops at an id that is not a whole number', async () => {
    for (const id of ['abc', '1.5', '1e3']) {
      await expect(run({ 'descriptions.csv': `id,${HEAD}\n,a,A,fonds,,r\n${id},b,B,fonds,,r\n` }))
        .rejects.toThrow(`descriptions.csv: the id "${id}" of record 1`);
    }
  });
});

// Version: v1.8.1
