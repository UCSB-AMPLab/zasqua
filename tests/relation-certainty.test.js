/**
 * How certain a relation is, from the export to the page
 *
 * This suite deals with `relation_certainty`: which link a derived one
 * was derived from, what several links or descriptions agree on, the
 * signs in the browser, and a Spanish build of the description page and
 * the Relaciones section with doubtful, inferred, derived and stated
 * relations.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const node = require('../scripts/enrichment/relation-certainty.js');
const RELATIONS = fs.readFileSync(new URL('../themes/base/static/js/relations.js', import.meta.url), 'utf8');
const browser = new Function(`${RELATIONS}\nreturn { mergeCertainty, agreedCertainty, certaintyMarks, relationLines };`)();

const SLUG = 'co-smoke-f001';
const link = (entity_code, role, related_to, extra = {}) => ({
  reference_code: SLUG, title: 'Smoke', repository_code: 'co-smoke', entity_code, role, related_to,
  date_start: '1800-01-01', relation_certainty: null, ...extra,
});
const label = (code, inverse, es) => ({
  code, inverse, group: 'kinship', connector: { es: 'de', en: 'of' }, label: { es, en: { unrecorded: code } },
});
const VOCABULARY = {
  role_groups: [{ code: 'kinship', label: { es: 'Parentesco', en: 'Kinship' }, order: 1 }],
  relation_roles: [
    label('parent_in_law', 'child_in_law', { female: 'suegra', male: 'suegro', unrecorded: 'suegra o suegro' }),
    label('child_in_law', 'parent_in_law', { female: 'nuera', male: 'yerno', unrecorded: 'nuera o yerno' }),
    label('ward', 'tutor', { female: 'pupila', male: 'pupilo', unrecorded: 'pupila o pupilo' }),
    label('tutor', 'ward', { female: 'tutora', male: 'tutor', unrecorded: 'tutora o tutor' }),
    label('curador', 'ward', { female: 'curadora', male: 'curador', unrecorded: 'curadora o curador' }),
  ],
};

describe('derivedSources', () => {
  const find = links => node.derivedSources(links, VOCABULARY, new Map([['a', 'female']]));

  it('gives the role and gender of the side the document states, and whether its reading is doubtful', () => {
    const stated = link('a', 'parent_in_law', 'b');
    const derived = link('b', 'child_in_law', 'a', { relation_certainty: 'derived' });
    expect(find([stated, derived]).get(derived)).toEqual({ role: 'parent_in_law', gender: 'female' });
    expect(find([{ ...stated, relation_certainty: 'doubtful' }, derived]).get(derived))
      .toEqual({ role: 'parent_in_law', gender: 'female', doubtful: true });
  });

  it('does not call a reading doubtful that another link of the same side states', () => {
    const derived = link('b', 'child_in_law', 'a', { relation_certainty: 'derived' });
    const doubtful = link('a', 'parent_in_law', 'b', { relation_certainty: 'doubtful' });
    expect(find([doubtful, link('a', 'parent_in_law', 'b'), derived]).get(derived)).toEqual({ role: 'parent_in_law', gender: 'female' });
  });

  it('quotes nothing when the other side reads as inferred, whatever its other links say', () => {
    const derived = link('b', 'child_in_law', 'a', { relation_certainty: 'derived' });
    const side = relation_certainty => link('a', 'parent_in_law', 'b', { relation_certainty });
    expect(find([side('inferred'), side('doubtful'), derived]).has(derived)).toBe(false);
    expect(find([side('inferred'), side(null), derived]).get(derived)).toEqual({ role: 'parent_in_law', gender: 'female' });
  });

  it('pairs a role whose reciprocal is not mutual, and prefers the one that is', () => {
    const ward = link('b', 'ward', 'a', { relation_certainty: 'derived' });
    expect(find([link('a', 'curador', 'b'), ward]).get(ward).role).toBe('curador');
    expect(find([link('a', 'curador', 'b'), link('a', 'tutor', 'b'), ward]).get(ward).role).toBe('tutor');
  });

  it('finds none when the other side is missing, in another description, or not in the document', () => {
    const derived = link('b', 'child_in_law', 'a', { relation_certainty: 'derived' });
    for (const other of [
      [], [link('a', 'parent_in_law', 'b', { reference_code: 'other' })], [link('a', 'tutor', 'b')],
      [link('a', 'parent_in_law', 'b', { relation_certainty: 'inferred' })],
      [link('a', 'parent_in_law', 'b', { relation_certainty: 'derived' })],
    ]) expect(find([...other, derived]).has(derived)).toBe(false);
  });
});

describe('the certainty of several links', () => {
  const from = { role: 'tutor' };
  const c = (relation_certainty, derived_from) => ({ relation_certainty, ...(derived_from ? { derived_from } : {}) });

  it('is none in a description where one of the links is stated, in the build and in the browser', () => {
    for (const { mergeCertainty } of [node, browser]) {
      expect(mergeCertainty([c('doubtful'), c(null)])).toEqual({ certainty: '' });
      expect(mergeCertainty([c('derived', from)])).toEqual({ certainty: 'derived', derived_from: from });
      expect(mergeCertainty([c('unheard')])).toEqual({ certainty: '' });
    }
  });

  it('goes on the line only when every description agrees', () => {
    const d = { certainty: 'doubtful' };
    expect(node.agreedCertainty([d, d])).toEqual(d);
    expect(browser.agreedCertainty([d, d])).toEqual(d);
    expect(node.agreedCertainty([d, { certainty: '' }])).toBeNull();
    expect(browser.agreedCertainty([d, { certainty: '' }])).toEqual({ certainty: '' });
    const derived = [{ certainty: 'derived', derived_from: from }, { certainty: 'derived', derived_from: { role: 'curador' } }];
    expect(node.agreedCertainty(derived)).toEqual({ certainty: 'derived' });
    expect(browser.agreedCertainty(derived)).toEqual({ certainty: 'derived' });
  });

  it('is on a line of the browser\'s only when its descriptions agree', () => {
    const row = (reference_code, relation_certainty) => ({ reference_code, role: 'tutor', related_to: 'b', relation_certainty });
    expect(browser.relationLines([row('d1', 'doubtful'), row('d2', 'doubtful')])[0].certainty).toBe('doubtful');
    expect(browser.relationLines([row('d1', 'doubtful'), row('d2', null)])[0]).not.toHaveProperty('certainty');
  });
});

describe('attributionOf', () => {
  const of = (...values) => node.attributionOf(values.map(attribution_certainty => ({ attribution_certainty })));

  it('is nothing when a link is certain, else the surer value', () => {
    expect(of('possible')).toBe('possible');
    expect(of('possible', ' Probable ')).toBe('probable');
    expect(of('possible', null)).toBe('');
    expect(of(undefined)).toBe('');
    expect(of()).toBe('');
  });

  it('says nothing about a value it does not know', () => {
    expect(of('unlikely')).toBe('');
  });
});

describe('certaintyMarks', () => {
  const ctx = {
    forms: { parent_in_law: { byGender: { female: 'suegra' }, unrecorded: 'suegra o suegro', connector: 'de', lang: '' },
      tutor: { byGender: {}, unrecorded: 'guardian', connector: 'of', lang: 'en' } },
    siteLang: 'es', name: 'El "Tuerto" <b>', relatedName: 'Marina',
    strings: { doubtful: 'Lectura dudosa', inferred: 'Inferido al catalogar', derived: 'Rol recíproco', derivedTitle: 'Rol recíproco. En el documento: {phrase}' },
  };
  const title = html => html.match(/title="([^"]*)"/)[1];

  it('quotes the document in the title of a derived relation, escaped', () => {
    const m = browser.certaintyMarks({ certainty: 'derived', derived_from: { role: 'parent_in_law', gender: 'female', doubtful: true } }, ctx);
    expect(title(m.close)).toBe('Rol recíproco. En el documento: Marina, suegra del &quot;Tuerto&quot; &lt;b&gt; [?]');
    expect(m.open).toBe('');
  });

  it('says only that the role is reciprocal without the other side, or with a label in another language', () => {
    expect(title(browser.certaintyMarks({ certainty: 'derived' }, ctx).close)).toBe('Rol recíproco');
    expect(title(browser.certaintyMarks({ certainty: 'derived', derived_from: { role: 'tutor' } }, ctx).close)).toBe('Rol recíproco');
  });

  it('brackets an inferred relation and prints nothing for a stated one', () => {
    const m = browser.certaintyMarks({ certainty: 'inferred' }, ctx);
    expect(m.open).toContain('>[</abbr>');
    expect(m.close).toContain('>]</abbr><span class="cert-text"> (Inferido al catalogar)</span>');
    expect(browser.certaintyMarks({ certainty: '' }, ctx)).toEqual({ open: '', close: '' });
    expect(browser.certaintyMarks(undefined, ctx)).toEqual({ open: '', close: '' });
  });
});

function prepare(dir) {
  const toml = path.join(dir, 'hugo.toml');
  fs.writeFileSync(toml, fs.readFileSync(toml, 'utf8')
    .replace('locale = "en-US"', 'locale = "es-CO"').replace('defaultContentLanguage = "en"', 'defaultContentLanguage = "es"'));
  const exp = path.join(dir, 'exports');
  const read = f => JSON.parse(fs.readFileSync(path.join(exp, f), 'utf8'));
  const write = (f, v) => fs.writeFileSync(path.join(exp, f), JSON.stringify(v));
  const person = (entity_code, display_name, gender) => ({ entity_code, display_name, gender, entity_type: 'person' });
  write('entities.json', [...read('entities.json'),
    person('ne-smoke-c1', 'Marina "La Moza"', 'female'), person('ne-smoke-c2', 'Francisco', 'male'),
    person('ne-smoke-c3', 'Jacinto', 'male'), person('ne-smoke-c4', 'Pedro Gil', 'male')]);
  const descs = read('descriptions.json');
  write('descriptions.json', [...descs, { ...descs.find(d => d.reference_code === SLUG), reference_code: 'co-smoke-x001', title: 'Second' }]);
  const second = { reference_code: 'co-smoke-x001', title: 'Second', date_start: '1801-01-01' };
  write('entity_links.json', [
    link('ne-smoke-c1', 'parent_in_law', 'ne-smoke-c2'),
    link('ne-smoke-c2', 'child_in_law', 'ne-smoke-c1', { relation_certainty: 'derived' }),
    link('ne-smoke-c4', 'curador', 'ne-smoke-c3', { relation_certainty: 'doubtful' }),
    // Stated by a second link whose values have spaces around them
    link('ne-smoke-c4', 'tutor', 'ne-smoke-c2', { relation_certainty: 'doubtful' }),
    link('ne-smoke-c4', ' tutor ', ' ne-smoke-c2 '),
    link('ne-smoke-c4', 'parent_in_law', 'ne-smoke-c3', { relation_certainty: 'inferred' }),
    link('ne-smoke-c3', 'ward', 'ne-smoke-c4', { relation_certainty: 'derived' }),
    // One relation, inferred in one description and stated in the other
    link('ne-smoke-c4', 'parent_in_law', 'ne-smoke-c3', second),
  ]);
  write('vocabulary.json', VOCABULARY);
}

describe('a site with relations of every certainty', () => {
  let dir;
  beforeAll(() => { dir = buildSmokeInstance(null, { prefix: 'zasqua-certainty-', prepare }); }, BUILD_TIMEOUT_MS);
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
  const text = html => html.replace(/<span class="?cert-text"?>[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '');
  const TITLE = /Rol recíproco\. En el documento: Marina (?:"|&#34;|&quot;)La Moza(?:"|&#34;|&quot;), suegra de Francisco/;

  it('puts the signs on the phrases of the description page, and explains them once', () => {
    const page = readPage(dir, SLUG);
    expect(page).toMatch(TITLE);
    expect(text(page)).toContain('yerno de Marina');
    expect(text(page)).toContain('curador de Jacinto[?]');
    expect(text(page)).toContain('[suegro de Jacinto]');
    expect(text(page)).toMatch(/tutor de Francisco(?!\[)/);
    expect(page.match(/cert-key/g)).toHaveLength(1);
    expect(page).toContain('⇄ rol recíproco: el documento solo indica el de la otra parte');
  });

  it('puts the sign on the relation line when its descriptions agree, and on each description when they differ', () => {
    const page = readPage(dir, 'ne-smoke-c4');
    const section = page.slice(page.indexOf('id=relaciones') + 1 || page.indexOf('id="relaciones"'));
    const plain = text(section.slice(0, section.indexOf('</section>')));
    expect(plain).toContain('Curador de Jacinto[?]');
    expect(plain).not.toContain('[Suegro');
    expect(plain).toMatch(/co-smoke-f001\[ \]/);
    expect(plain).toContain('co-smoke-x001[?] lectura dudosa');
    expect(readPage(dir, 'ne-smoke-c2')).toMatch(TITLE);
  });

  it('marks the reading the document gives as doubtful in the title of its reciprocal', () => {
    expect(readPage(dir, 'ne-smoke-c3')).toContain('En el documento: Pedro Gil, curador de Jacinto [?]');
  });

  it('prints no sign or explanation where every relation is stated', () => {
    const html = readPage(dir, 'ne-smoke-c1');
    expect(html).not.toMatch(/class="?cert-/);
    expect(readPage(dir, 'co-smoke-x001')).not.toContain('cert-key');
  });

  it('gives the browser the certainty and the side the document states', () => {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, 'public', 'data', 'entity-links', 'ne-smoke-c2.json'), 'utf8'));
    expect(shard[0]).toMatchObject({ relation_certainty: 'derived', derived_from: { role: 'parent_in_law', gender: 'female' } });
  });
});

// Version: v1.8.0
