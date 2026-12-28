/**
 * People known only from a relation
 *
 * lib/thin-records.js decides which entities marked
 * `known_only_from_relation` get no page: those linked to fewer distinct
 * descriptions than the site's `thin_record_min_descriptions`. The first
 * tests cover that decision and the setting. The rest build the smoke
 * instance with three such people, one in a single description, one in
 * two and one linked twice to the same description, and check that the
 * first and the last are named in plain text everywhere and are left out
 * of the pages, the shards, the index, the graph files, the search filter
 * and the EAC-CPF files, while the second has all of them.
 *
 * @version v1.8.1
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const { codesWithoutPage, thinRecordMinimum, loadCodesWithoutPage } = require('../lib/thin-records.js');
const { removeOldPages, removeOldShards } = require('../scripts/remove-old-output.js');
const { FIELD_MAP } = require('../scripts/generate-pagefind-indices.js');

const EAC = path.join(__dirname, '..', 'scripts', 'generate-eac.js');

describe('codesWithoutPage', () => {
  const thin = code => ({ entity_code: code, known_only_from_relation: true });
  const at = (entity_code, reference_code) => ({ entity_code, reference_code });
  const entities = [thin('one'), thin('twice'), thin('two'), thin('none'), { entity_code: 'full' }, { entity_code: 'false', known_only_from_relation: false }];
  const links = [at('one', 'd1'), at('twice', 'd1'), at('twice', 'd1'), at('two', 'd1'), at('two', 'd2'), at('full', 'd1')];

  it('counts distinct descriptions, and never leaves out an unmarked record', () => {
    expect([...codesWithoutPage(entities, links, 2)].sort()).toEqual(['none', 'one', 'twice']);
    expect([...codesWithoutPage(entities, links, 3)].sort()).toEqual(['none', 'one', 'twice', 'two']);
    expect([...codesWithoutPage(entities, links, 0)]).toEqual([]);
  });

  it('reads no links when no record is marked', () => {
    expect(loadCodesWithoutPage({ dataDir: '/nowhere', instanceRoot: '/nowhere', entities: [{ entity_code: 'full' }] }).size).toBe(0);
  });

  it('fails without the links when a record is marked', () => {
    expect(() => loadCodesWithoutPage({ dataDir: '/nowhere', instanceRoot: '/nowhere', entities })).toThrow(/entity_links\.json not found/);
  });

  it('fails when the links are not an array', () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-thin-'));
    fs.writeFileSync(path.join(data, 'entity_links.json'), 'null');
    expect(() => loadCodesWithoutPage({ dataDir: data, instanceRoot: data, entities })).toThrow(/not an array/);
    fs.rmSync(data, { recursive: true });
  });

  it('deletes the old pages of the given codes, keeps other files, and ignores a code that is a path', () => {
    const pub = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-thin-'));
    for (const d of ['ne-peña', 'ne-1.a', 'ne-scan', 'ne-2']) { fs.mkdirSync(path.join(pub, d)); fs.writeFileSync(path.join(pub, d, 'index.html'), `<p data-entity-code=${d}>`); }
    // A description at the same address, and a link to a directory elsewhere
    fs.mkdirSync(path.join(pub, 'co-1')); fs.writeFileSync(path.join(pub, 'co-1', 'index.html'), '<p data-entity-code=ne-9>');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-thin-'));
    fs.writeFileSync(path.join(outside, 'index.html'), '<p data-entity-code=ne-link>'); fs.symlinkSync(outside, path.join(pub, 'ne-link'));
    fs.writeFileSync(path.join(pub, 'ne-scan', 'scan.pdf'), '');
    fs.writeFileSync(path.join(pub, 'index.html'), '');
    // A redirect the site supplies itself for a person who lost their page
    const stat = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-thin-'));
    for (const root of [pub, stat]) { fs.mkdirSync(path.join(root, 'ne-moved')); fs.writeFileSync(path.join(root, 'ne-moved', 'index.html'), ''); }
    expect(removeOldPages(pub, ['ne-peña', 'ne-1.a', 'ne-scan', 'ne-moved', 'co-1', 'ne-link', 'ne-3', '', '.', '..', '../x'], stat)).toBe(3);
    expect(fs.readdirSync(pub).sort()).toEqual(['co-1', 'index.html', 'ne-2', 'ne-link', 'ne-moved', 'ne-scan']);
    expect(fs.readdirSync(outside)).toEqual(['index.html']);
    fs.rmSync(outside, { recursive: true });
    fs.rmSync(stat, { recursive: true });
    expect(fs.readdirSync(path.join(pub, 'ne-scan'))).toEqual(['scan.pdf']);
    fs.rmSync(pub, { recursive: true });
  });
});

describe('removeOldShards', () => {
  it('deletes the index and the relations once the site has none', () => {
    const [pub, stat] = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-old-')));
    for (const root of [pub, stat]) fs.mkdirSync(path.join(root, 'data'));
    for (const f of ['document-relations.json', 'entity-index.json', 'place-index.json']) fs.writeFileSync(path.join(pub, 'data', f), '[]');
    fs.writeFileSync(path.join(stat, 'data', 'entity-index.json'), '[]');
    expect(removeOldShards(pub, stat)).toBe(1);
    expect(fs.readdirSync(path.join(pub, 'data')).sort()).toEqual(['entity-index.json', 'place-index.json']);
    for (const root of [pub, stat]) fs.rmSync(root, { recursive: true });
  });

  it('deletes the children and place links that the site no longer has', () => {
    const [pub, stat] = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-old-')));
    const ignoresCase = fs.existsSync(pub.toUpperCase());
    for (const kind of ['children', 'place-links']) {
      for (const root of [pub, stat]) fs.mkdirSync(path.join(root, 'data', kind), { recursive: true });
      for (const f of ['1.json', '2.json']) fs.writeFileSync(path.join(pub, 'data', kind, f), '[]');
      fs.writeFileSync(path.join(stat, 'data', kind, '2.json'), '[]');
    }
    // The same code in another case: one file where the disk ignores case
    fs.writeFileSync(path.join(pub, 'data', 'children', 'A.json'), '[]');
    fs.writeFileSync(path.join(stat, 'data', 'children', 'a.json'), '[]');
    expect(removeOldShards(pub, stat)).toBe(ignoresCase ? 2 : 3);
    if (ignoresCase) fs.unlinkSync(path.join(pub, 'data', 'children', 'A.json'));
    for (const kind of ['children', 'place-links']) expect(fs.readdirSync(path.join(pub, 'data', kind))).toEqual(['2.json']);
    for (const root of [pub, stat]) fs.rmSync(root, { recursive: true });
  });
});

describe('thin_record_min_descriptions', () => {
  let dir;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-thin-')); });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = (toml) => {
    fs.writeFileSync(path.join(dir, 'hugo.toml'), toml);
    const warnings = [];
    return { value: thinRecordMinimum(dir, m => warnings.push(m)), warnings };
  };

  it('is 2 unless the site sets a whole number from 0 up', () => {
    expect(read('title = "x"')).toEqual({ value: 2, warnings: [] });
    expect(read('[params]\nthin_record_min_descriptions = 3')).toEqual({ value: 3, warnings: [] });
    expect(read('[params]\nthin_record_min_descriptions = 0')).toEqual({ value: 0, warnings: [] });
    for (const bad of ['-1', '1.5', '"3"']) {
      const { value, warnings } = read(`[params]\nthin_record_min_descriptions = ${bad}`);
      expect(value).toBe(2);
      expect(warnings).toHaveLength(1);
    }
  });
});

const SLUG = 'co-smoke-f001';
const link = (entity_code, role, extra = {}) => ({
  reference_code: SLUG, title: 'Smoke', repository_code: 'co-smoke', entity_code, role, date_start: '1800-01-01', ...extra,
});

function prepare(dir) {
  const exp = path.join(dir, 'exports');
  const entities = JSON.parse(fs.readFileSync(path.join(exp, 'entities.json'), 'utf8'));
  entities.push(
    { entity_code: 'ne-smoke-k1', display_name: 'Pedro Gil', qualified_name: '  ', entity_type: 'person' },
    { entity_code: 'ne-smoke-t1', display_name: 'Juana', entity_type: 'person', known_only_from_relation: true },
    { entity_code: 'ne-smoke-t2', display_name: 'Francisco', qualified_name: 'Francisco, hijo de Pedro Gil', entity_type: 'person', known_only_from_relation: true },
    { entity_code: 'ne-smoke-t5', display_name: 'Leonor Vela', entity_type: 'person', known_only_from_relation: true },
    { entity_code: 'ne-smoke-t3', display_name: 'Mayor García', entity_type: 'person', known_only_from_relation: true },
  );
  fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify(entities));
  const descs = JSON.parse(fs.readFileSync(path.join(exp, 'descriptions.json'), 'utf8'));
  descs.push({ ...descs.find(d => d.reference_code === SLUG), reference_code: 'co-smoke-x001', title: 'Second' });
  fs.writeFileSync(path.join(exp, 'descriptions.json'), JSON.stringify(descs));
  // Shards an earlier build of this exports/ left behind
  for (const kind of ['entity-links', 'doc-entities']) {
    fs.mkdirSync(path.join(exp, kind), { recursive: true });
    fs.writeFileSync(path.join(exp, kind, 'ne-smoke-t1.json'), '[]');
    // An entity that has lost its last link
    fs.writeFileSync(path.join(exp, kind, 'ne-smoke-gone.json'), '[]');
    fs.mkdirSync(path.join(dir, 'public', 'data', kind), { recursive: true });
    fs.writeFileSync(path.join(dir, 'public', 'data', kind, 'ne-smoke-t1.json'), '[]');
  }
  fs.mkdirSync(path.join(dir, 'public', 'ne-smoke-t1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'public', 'ne-smoke-t1', 'index.html'), '<p data-entity-code="ne-smoke-t1">');
  fs.mkdirSync(path.join(dir, 'assets', 'hugo-data', 'descriptions'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'hugo-data', 'descriptions', '001.json'), '[]');
  fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify([
    link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-t1' }),
    link('ne-smoke-k1', 'parent', { related_to: 'ne-smoke-t2' }),
    link('ne-smoke-t1', 'spouse', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-t2', 'child', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-t2', 'child', { related_to: 'ne-smoke-k1', reference_code: 'co-smoke-x001', title: 'Second' }),
    // Two relations in two descriptions
    link('ne-smoke-t5', 'spouse', { related_to: 'ne-smoke-t2' }),
    link('ne-smoke-t5', 'child', { related_to: 'ne-smoke-t1', reference_code: 'co-smoke-x001', title: 'Second' }),
    link('ne-smoke-t3', 'creator'),
    // A link whose entity has no record
    link('ne-smoke-none', 'creator'),
    link('ne-smoke-t3', 'mentioned'),
    // More than twelve bare rows with one role are folded; one is thin
    ...Array.from({ length: 13 }, (_, i) => link(i ? `ne-smoke-w${i}` : 'ne-smoke-t4', 'witness')),
  ]));
  const withWitnesses = JSON.parse(fs.readFileSync(path.join(exp, 'entities.json'), 'utf8'));
  withWitnesses.push({ entity_code: 'ne-smoke-t4', display_name: 'Testigo Breve', entity_type: 'person', known_only_from_relation: true });
  for (let i = 1; i < 13; i++) withWitnesses.push({ entity_code: `ne-smoke-w${i}`, display_name: `Testigo ${i}`, entity_type: 'person' });
  fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify(withWitnesses));
  const role = (code, inverse, es) => ({ code, inverse, group: 'kinship', connector: { es: 'de', en: 'of' }, label: { es: { unrecorded: es }, en: { unrecorded: code } } });
  fs.writeFileSync(path.join(exp, 'vocabulary.json'), JSON.stringify({
    role_groups: [{ code: 'kinship', label: { es: 'Parentesco', en: 'Kinship' }, order: 1 }],
    relation_roles: [role('spouse', 'spouse', 'cónyuge'), role('parent', 'child', 'madre o padre'), role('child', 'parent', 'hija o hijo')],
  }));
}

describe('a site with people known only from a relation', () => {
  let dir;
  const has = (...p) => fs.existsSync(path.join(dir, ...p));
  const json = (...p) => JSON.parse(fs.readFileSync(path.join(dir, ...p), 'utf8'));
  beforeAll(() => { dir = buildSmokeInstance(null, { prefix: 'zasqua-thin-records-', prepare }); }, BUILD_TIMEOUT_MS);
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('builds a page and shards only for the one in two descriptions', () => {
    expect(['t1', 't2', 't3', 't4'].map(t => has('public', `ne-smoke-${t}`, 'index.html'))).toEqual([false, true, false, false]);
    for (const kind of ['entity-links', 'doc-entities']) {
      expect(['t1', 't2', 't3', 't4'].map(t => has('public', 'data', kind, `ne-smoke-${t}.json`))).toEqual([false, true, false, false]);
    }
  });

  it('keeps no shard of an earlier build', () => {
    for (const kind of ['entity-links', 'doc-entities']) {
      expect(has('exports', kind, 'ne-smoke-gone.json')).toBe(false);
      expect(has('public', 'data', kind, 'ne-smoke-gone.json')).toBe(false);
    }
    expect(fs.readdirSync(path.join(dir, 'assets', 'hugo-data', 'descriptions'))).toEqual(['000.json']);
  });

  it('leaves the others out of the index, the graph files and the search filter', () => {
    const codes = json('public', 'data', 'entity-index.json').map(e => e.entity_code);
    expect(codes).toContain('ne-smoke-t2');
    expect(codes.filter(c => /t[134]$/.test(c))).toEqual([]);
    expect(json('public', 'data', 'doc-entities', 'ne-smoke-k1.json')[SLUG]).not.toContain('ne-smoke-none');
    expect(json('public', 'data', 'doc-entities', 'ne-smoke-k1.json')[SLUG].filter(c => /-t\d$/.test(c))).toEqual(['ne-smoke-t2', 'ne-smoke-t5']);
    const relations = json('public', 'data', 'document-relations.json');
    const pairs = new Set(Object.values(relations.documents).flat().map(r => [r.from, r.to].sort().join(' ')));
    expect(pairs).toContain('ne-smoke-k1 ne-smoke-t2');
    expect(pairs).toContain('ne-smoke-t2 ne-smoke-t5');
    // The people without a page are named, and marked
    const marked = Object.keys(relations.people).filter(c => relations.people[c].no_page).sort();
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.filter(c => codes.includes(c))).toEqual([]);
    // Phrases take the bare name
    expect(relations.people['ne-smoke-t2'].name).toBe('Francisco');
    const shard = json('assets', 'hugo-data', json('assets', 'hugo-data', 'descriptions-index.json')[SLUG].replace(/^/, 'descriptions/'));
    const filter = FIELD_MAP.descriptions.filters(shard.find(d => d.reference_code === SLUG)).entidad;
    expect(filter).toContain('ne-smoke-k1');
    expect(filter.filter(c => /-t\d$/.test(c))).toEqual(['ne-smoke-t2', 'ne-smoke-t5']);
  });

  it('names them without a link on the description page, in rows, phrases and folds', () => {
    const html = readPage(dir, SLUG);
    for (const t of ['t1', 't3', 't4']) expect(html).not.toContain(`/ne-smoke-${t}/`);
    expect(html).toMatch(/<span class="?entity-link-name"?>Juana<\/span>/);
    expect(html).toMatch(/<span class="?entity-link-name"?>Mayor García<\/span>/);
    expect(html).toMatch(/<span class="?entity-link-relation"?>spouse of Juana<\/span>/);
    expect(html).toMatch(/parent of <a href="?\/ne-smoke-t2\/"?>Francisco<\/a>/);
    expect(html).toContain('Testigo Breve');
    expect(html).toMatch(/<a href="?\/ne-smoke-w1\/"?>Testigo 1<\/a>/);
  });

  it('names them without a link on another person\'s page and marks them in the shard', () => {
    const html = readPage(dir, 'ne-smoke-k1');
    expect(html).toContain('Spouse of Juana');
    expect(html).not.toContain('/ne-smoke-t1/');
    const rows = json('public', 'data', 'entity-links', 'ne-smoke-k1.json');
    expect(rows.map(r => [r.related_to, r.related_no_page])).toEqual([['ne-smoke-t1', true], ['ne-smoke-t2', undefined]]);
  });

  it('opens the page of the one with a single relation with that relation', () => {
    const html = readPage(dir, 'ne-smoke-t2');
    expect(html).toMatch(/In the archive, this person is known only as <span>child of <a href="?\/ne-smoke-k1\/"?>Pedro Gil<\/a><\/span>\./);
    // The qualified name where the person stands alone, the bare one as the name field
    expect(html).toMatch(/<title>Francisco, hijo de Pedro Gil \|/);
    expect(html).toMatch(/<h1[^>]*>Francisco, hijo de Pedro Gil<\/h1>/);
    expect(html).toMatch(/<span>Francisco, hijo de Pedro Gil<\/span>/);
    expect(html).toMatch(/<span class="?detail-value"?>Francisco<\/span>/);
  });

  it('refers to the relations when there are several, and says nothing on other pages', () => {
    expect(readPage(dir, 'ne-smoke-t5')).toContain('In the archive, this person is known only through the relations listed on this page.');
    expect(readPage(dir, 'ne-smoke-k1')).not.toContain('entity-thin-notice');
  });

  it('marks the record and its name in the index and the entity search', () => {
    const index = json('public', 'data', 'entity-index.json');
    expect(index.find(e => e.entity_code === 'ne-smoke-t2')).toMatchObject({ thin: true, display_name: 'Francisco', qualified_name: 'Francisco, hijo de Pedro Gil' });
    expect(index.find(e => e.entity_code === 'ne-smoke-k1')).not.toHaveProperty('thin');
    const records = json('assets', 'hugo-data', 'entities.json');
    const t2 = records.find(e => e.entity_code === 'ne-smoke-t2');
    expect(FIELD_MAP.entities.meta(t2)).toMatchObject({ title: 'Francisco, hijo de Pedro Gil', thin: 'true' });
    expect(FIELD_MAP.entities.content(t2)).toBe('Francisco Francisco, hijo de Pedro Gil');
    expect(FIELD_MAP.entities.meta(records.find(e => e.entity_code === 'ne-smoke-k1'))).not.toHaveProperty('thin');
  });

  it('sorts the entity search by the name it shows, and reads a blank qualified name as none', () => {
    const records = json('assets', 'hugo-data', 'entities.json');
    const t2 = records.find(e => e.entity_code === 'ne-smoke-t2');
    expect(FIELD_MAP.entities.sort(t2).name).toBe('Francisco, hijo de Pedro Gil');
    const k1 = records.find(e => e.entity_code === 'ne-smoke-k1');
    expect(k1).not.toHaveProperty('qualified_name');
    expect(FIELD_MAP.entities.meta(k1).title).toBe('Pedro Gil');
    expect(readPage(dir, 'ne-smoke-k1')).toMatch(/<h1[^>]*>\s*Pedro Gil/);
  });

  it('finds them by name in the description search', () => {
    const shard = json('assets', 'hugo-data', 'descriptions', '000.json');
    const content = FIELD_MAP.descriptions.content(shard.find(d => d.reference_code === SLUG));
    expect(content).toContain('Pedro Gil; Juana; ');
    expect(content).toContain('Mayor García');
  });

  it('writes no EAC-CPF file for them', () => {
    const out = path.join(dir, 'eac');
    execFileSync('node', [EAC], { env: { ...process.env, INSTANCE_ROOT: dir, EAC_DIR: out }, stdio: 'pipe' });
    expect(['k1', 't1', 't2', 't3', 't4'].map(c => fs.existsSync(path.join(out, `ne-smoke-${c}.xml`)))).toEqual([true, false, true, false, false]);

    // A run that cannot read the links leaves that output in place
    const data = path.join(dir, 'broken');
    fs.mkdirSync(data);
    fs.copyFileSync(path.join(dir, 'exports', 'entities.json'), path.join(data, 'entities.json'));
    const before = fs.readdirSync(out);
    const run = () => execFileSync('node', [EAC], { env: { ...process.env, INSTANCE_ROOT: dir, EAC_DIR: out, DATA_DIR: data }, stdio: 'pipe' });
    expect(run).toThrow(/entity_links\.json not found/);
    fs.writeFileSync(path.join(data, 'entity_links.json'), '[');
    expect(run).toThrow();
    expect(fs.readdirSync(out)).toEqual(before);
  });
});

// Version: v1.8.1
