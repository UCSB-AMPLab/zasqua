/**
 * Date certainty and the publication note on the site
 *
 * This test builds the smoke instance with descriptions that carry a
 * `date_certainty` and a `publication_note`, and checks:
 *
 *   - the description page marks an approximate date "ca. …" in the
 *     header, the date field and the citation, and an uncertain one
 *     "… [?]"; a free-text date that already carries the sign is not
 *     marked twice;
 *   - a description without a certainty shows its date unmarked;
 *   - every page carries the forms in the `date-certainty-forms` block
 *     and loads date-certainty.js before the page scripts;
 *   - the entity-links, place-links and children shards carry the value,
 *     and a deployer-supplied repository root takes its description's, so
 *     the timelines and the collection tree can mark the date;
 *   - the search index metadata carries it only as a string;
 *   - the publication note is shown, with its ISAD(G) label, after the
 *     related materials.
 *
 * The browser helper is checked in a sandbox: it applies the forms, and
 * leaves the text unchanged for an empty or unknown certainty, a missing
 * block or a form without {date}.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);

const ROOT = path.resolve(__dirname, '..');

function prepare(dir) {
  const exp = path.join(dir, 'exports');
  const file = path.join(exp, 'descriptions.json');
  const records = JSON.parse(fs.readFileSync(file, 'utf8'));
  const f1 = records.find(d => d.reference_code === 'co-smoke-f001');
  Object.assign(f1, {
    date_certainty: 'approximate',
    related_materials: 'Véase el fondo hermano.',
    publication_note: 'Publicado en el Boletín de Historia, 1950.',
    has_children: true,
  });
  records.push({
    ...f1,
    id: 99,
    reference_code: 'co-smoke-f001-001',
    title: 'Expediente de humo',
    description_level: 'file',
    parent_reference_code: 'co-smoke-f001',
    parent_id: f1.id,
    date_expression: '1801-03-12',
    date_certainty: 'uncertain',
    publication_note: null,
    related_materials: '',
    has_children: false,
  });
  records.push({
    ...f1,
    id: 98,
    reference_code: 'co-smoke-f001-002',
    title: 'Expediente con fecha libre',
    description_level: 'file',
    parent_reference_code: 'co-smoke-f001',
    parent_id: f1.id,
    date_expression: 'ca.1750',
    date_certainty: 'approximate',
    publication_note: null,
    related_materials: '',
    has_children: false,
  });
  fs.writeFileSync(file, JSON.stringify(records), 'utf8');
  fs.writeFileSync(path.join(exp, 'place_links.json'), JSON.stringify([
    { place_code: 'nl-smoke-p1', reference_code: 'co-smoke-f001-001', title: 'Expediente de humo',
      date_expression: '1801-03-12', date_start: '1801-03-12', date_certainty: 'uncertain', repository_code: 'co-smoke' },
  ]), 'utf8');
  // The second repository root is given by the deployer, with its date.
  const repos = JSON.parse(fs.readFileSync(path.join(exp, 'repositories.json'), 'utf8'));
  repos[0].root_descriptions = [{ id: f1.id, reference_code: 'co-smoke-f001', title: f1.title, description_level: 'fonds', date_expression: f1.date_expression, child_count: 2 }];
  fs.writeFileSync(path.join(exp, 'repositories.json'), JSON.stringify(repos), 'utf8');
  fs.writeFileSync(path.join(exp, 'publisher.json'), JSON.stringify({
    citation_template: { site: { es: null, en: null }, record: { es: null, en: 'CITE {date} END' } },
  }), 'utf8');
  fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify([
    { entity_code: 'ne-smoke-p1', reference_code: 'co-smoke-f001-001', role: 'creator', title: 'Expediente de humo',
      date_expression: '1801-03-12', date_start: '1801-03-12', date_certainty: 'uncertain', repository_code: 'co-smoke' },
  ]), 'utf8');
}

describe('date certainty and publication note on the site', () => {
  let dir;
  let fonds;
  let file;
  let other;
  let free;
  let home;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-date-certainty-', prepare });
    fonds = readPage(dir, 'co-smoke-f001');
    file = readPage(dir, 'co-smoke-f001-001');
    other = readPage(dir, 'co-smoke-f002');
    free = readPage(dir, 'co-smoke-f001-002');
    home = fs.readFileSync(path.join(dir, 'public', 'index.html'), 'utf8');
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&#183;|·/g, '·').replace(/\s+/g, ' ').trim();
  // The date in the header line: between the level badge and the code.
  const headerDate = html => text(html.match(/class="?detail-meta[^>]*>([\s\S]*?)<\/div>/)[1]).split('·')[1].trim();
  const dateField = html => {
    const rest = html.slice(html.indexOf('>Date</span>') + '>Date</span>'.length);
    return text(rest.slice(0, rest.indexOf('</div>')));
  };
  const citation = html => text(html.match(/CITE[\s\S]*?END/)[0]);

  it('marks an approximate date with ca. in the header, the date field and the citation', () => {
    expect(headerDate(fonds)).toBe('ca. 1800 – 1900');
    expect(dateField(fonds)).toBe('ca. 1800 – 1900');
    expect(citation(fonds)).toBe('CITE ca. 1800 – 1900 END');
  });

  it('marks an uncertain date with [?]', () => {
    expect(headerDate(file)).toBe('March 12, 1801 [?]');
    expect(dateField(file)).toBe('March 12, 1801 [?]');
  });

  it('does not mark a free-text date that already carries the sign', () => {
    expect(headerDate(free)).toBe('ca.1750');
  });

  it('leaves a date without a certainty unmarked', () => {
    expect(headerDate(other)).toBe('1901 – 1950');
  });

  it('writes the forms and loads the helper before the page scripts', () => {
    for (const html of [fonds, other, home]) {
      const block = html.match(/<script type="?application\/json"? id="?date-certainty-forms"?>([\s\S]*?)<\/script>/);
      expect(block).not.toBeNull();
      expect(JSON.parse(block[1])).toEqual({ approximate: 'ca. {date}', uncertain: '{date} [?]' });
      expect(html.indexOf('/js/date-certainty.js')).toBeGreaterThan(-1);
    }
    // The fonds page has children, so it loads the tree script.
    expect(fonds.indexOf('/js/date-certainty.js')).toBeLessThan(fonds.indexOf('/js/tree.js'));
  });

  it('carries the value into the entity-links and children shards', () => {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'entity-links', 'ne-smoke-p1.json'), 'utf8'));
    const rows = Array.isArray(shard) ? shard : shard.links;
    expect(rows[0].date_certainty).toBe('uncertain');
    const childrenDir = path.join(dir, 'exports', 'children');
    const children = fs.readdirSync(childrenDir).flatMap(f => {
      const data = JSON.parse(fs.readFileSync(path.join(childrenDir, f), 'utf8'));
      return data.results || [];
    });
    expect(children.find(c => c.reference_code === 'co-smoke-f001-001').date_certainty).toBe('uncertain');
    const placeShard = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'place-links', 'nl-smoke-p1.json'), 'utf8'));
    expect((Array.isArray(placeShard) ? placeShard : placeShard.links)[0].date_certainty).toBe('uncertain');
  });

  it('gives a deployer-supplied repository root its description\'s certainty', () => {
    const repos = JSON.parse(fs.readFileSync(path.join(dir, 'assets', 'hugo-data', 'repositories.json'), 'utf8'));
    expect(repos[0].root_descriptions[0].date_certainty).toBe('approximate');
  });

  it('shows the publication note after the related materials', () => {
    const related = fonds.indexOf('Véase el fondo hermano.');
    const note = fonds.indexOf('Publicado en el Boletín de Historia, 1950.');
    expect(related).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(related);
    expect(fonds.slice(related, note)).toContain('>Publication note</span>');
    expect(file).not.toContain('>Publication note</span>');
  });
});

describe('search index metadata', () => {
  const { FIELD_MAP } = require('../scripts/generate-pagefind-indices.js');
  it('carries a string date_certainty, and nothing else', () => {
    expect(FIELD_MAP.descriptions.meta({ date_certainty: 'uncertain' }).date_certainty).toBe('uncertain');
    expect(FIELD_MAP.descriptions.meta({ date_certainty: 7 }).date_certainty).toBe('');
    expect(FIELD_MAP.descriptions.meta({}).date_certainty).toBe('');
  });
});

describe('date-certainty.js', () => {
  const SRC = fs.readFileSync(path.join(ROOT, 'themes/base/static/js/date-certainty.js'), 'utf8');

  function load(blockText) {
    const window = {};
    const document = {
      getElementById: id => (id === 'date-certainty-forms' && blockText !== null ? { textContent: blockText } : null),
    };
    vm.runInNewContext(SRC, { window, document });
    return window.zasquaMarkDate;
  }

  it('does not mark a date that already carries the sign', () => {
    const mark = load(JSON.stringify({ approximate: 'ca. {date}', uncertain: '{date} [?]' }));
    expect(mark('ca. 1750', 'approximate')).toBe('ca. 1750');
    expect(mark('Circa 1750', 'approximate')).toBe('Circa 1750');
    expect(mark('c. 1750', 'approximate')).toBe('c. 1750');
    expect(mark('1750 [?]', 'uncertain')).toBe('1750 [?]');
    expect(mark('ca.1750', 'approximate')).toBe('ca.1750');
    expect(mark('c.1750', 'approximate')).toBe('c.1750');
    expect(mark('ca 1750', 'approximate')).toBe('ca 1750');
    expect(mark('cartas de 1750', 'approximate')).toBe('ca. cartas de 1750');
    expect(mark('1750', ['approximate'])).toBe('1750');
  });

  it('applies the form for the certainty', () => {
    const mark = load(JSON.stringify({ approximate: 'ca. {date}', uncertain: '{date} [?]' }));
    expect(mark('1750', 'approximate')).toBe('ca. 1750');
    expect(mark('12 de marzo de 1750', 'uncertain')).toBe('12 de marzo de 1750 [?]');
  });

  it('leaves the text unchanged otherwise', () => {
    const mark = load(JSON.stringify({ approximate: 'ca. {date}', uncertain: 'dudosa' }));
    expect(mark('1750', '')).toBe('1750');
    expect(mark('1750', null)).toBe('1750');
    expect(mark('1750', 'probable')).toBe('1750');
    expect(mark('1750', 'toString')).toBe('1750');
    expect(mark('1750', 'uncertain')).toBe('1750');
    expect(mark('', 'approximate')).toBe('');
    expect(load(null)('1750', 'approximate')).toBe('1750');
    expect(load('{not json')('1750', 'approximate')).toBe('1750');
  });
});

// Version: v1.8.0
