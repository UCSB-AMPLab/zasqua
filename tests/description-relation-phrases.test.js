/**
 * Relation phrases on the description page
 *
 * This test builds the smoke instance in Spanish with people related to
 * each other in one description, and checks the line under each person's
 * name:
 *
 *   - a relation reads "{form} {connector} {name}", the other party's
 *     name linked to their page;
 *   - the form follows the row person's gender, and is the `unrecorded`
 *     form when the person has none;
 *   - the connector comes from the vocabulary ("por" for the enslaved
 *     side), and "de El" is contracted to "del";
 *   - document roles come first, then the relations, each relation once
 *     per role and other party;
 *   - the form is looked up only among the declared gender codes;
 *   - a relation labelled only in another language is marked with that
 *     language and takes that language's connector.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const SLUG = 'co-smoke-f001';

function link(entity_code, role, extra = {}) {
  return {
    reference_code: SLUG, title: 'Smoke', repository_code: 'co-smoke', entity_code, role,
    role_raw: '', name_as_recorded: '', honorific: '', role_note: '', sequence: 0, date_start: '1800-01-01',
    attributes: {}, related_to: null, relation_certainty: null, ...extra,
  };
}

const EXTRA = [1, 2, 3, 4, 5].map(n => [`co-smoke-x00${n}`, `Pleito ${n}`, `160${n}-01-01`]);

function prepare(dir) {
  const toml = path.join(dir, 'hugo.toml');
  fs.writeFileSync(toml, fs.readFileSync(toml, 'utf8')
    .replace('locale = "en-US"', 'locale = "es-CO"')
    .replace('defaultContentLanguage = "en"', 'defaultContentLanguage = "es"'), 'utf8');

  const exp = path.join(dir, 'exports');
  const entities = JSON.parse(fs.readFileSync(path.join(exp, 'entities.json'), 'utf8'));
  entities.push(
    { entity_code: 'ne-smoke-k1', display_name: 'María de Monsalve', entity_type: 'person', gender: 'female' },
    { entity_code: 'ne-smoke-k2', display_name: 'Gómez de Cifuentes', entity_type: 'person', gender: 'male' },
    { entity_code: 'ne-smoke-k3', display_name: 'El Tuerto', entity_type: 'person', gender: null },
    { entity_code: 'ne-smoke-k4', display_name: 'Juana', entity_type: 'person' },
    // A gender code that is also a key of the forms record.
    { entity_code: 'ne-smoke-k5', display_name: 'Pedro Gil', entity_type: 'person', gender: 'connector' },
  );
  // An export field named `relations` is replaced by the engine's.
  entities.find(e => e.entity_code === 'ne-smoke-p1').relations = ['sibling'];
  fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify(entities), 'utf8');

  // The extra descriptions get pages, so their links can be checked.
  const descs = JSON.parse(fs.readFileSync(path.join(exp, 'descriptions.json'), 'utf8'));
  const base = descs.find(d => d.reference_code === SLUG);
  for (const [ref, title, date] of EXTRA) descs.push({ ...base, reference_code: ref, title, date_start: date, date_expression: date.slice(0, 4) });
  fs.writeFileSync(path.join(exp, 'descriptions.json'), JSON.stringify(descs), 'utf8');

  fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify([
    link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-k2' }),
    link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-k2' }),
    link('ne-smoke-k1', 'sibling', { related_to: 'ne-smoke-k3' }),
    // A document role after the relations, and the same relation role
    // with a second party.
    link('ne-smoke-k1', 'creator'),
    link('ne-smoke-k1', 'sibling', { related_to: 'ne-smoke-k4' }),
    link('ne-smoke-k5', 'spouse', { related_to: 'ne-smoke-k1' }),
    // On the entity page: the marriage in five more descriptions (six,
    // folded), the tie with Juana in four more (five, not folded), and a
    // godparent tie recorded later but in a group the vocabulary puts first.
    ...EXTRA.map(([ref, title, date]) => link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-k2', reference_code: ref, title, date_start: date })),
    ...EXTRA.slice(0, 4).map(([ref, title, date]) => link('ne-smoke-k1', 'sibling', { related_to: 'ne-smoke-k4', reference_code: ref, title, date_start: date })),
    link('ne-smoke-k1', 'godmother', { related_to: 'ne-smoke-k2', reference_code: 'co-smoke-x005', title: 'Pleito 5', date_start: '1605-01-01' }),
    link('ne-smoke-k2', 'spouse', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k3', 'sibling', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k4', 'enslaved', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k4', 'godchild', { related_to: 'ne-smoke-k2' }),
  ]), 'utf8');

  fs.writeFileSync(path.join(exp, 'vocabulary.json'), JSON.stringify({
    genders: [{ code: 'female', label: { es: 'Mujer', en: 'Woman' } }, { code: 'male', label: { es: 'Hombre', en: 'Man' } }],
    role_groups: [
      { code: 'kinship', label: { es: 'Parentesco', en: 'Kinship' }, order: 1 },
      { code: 'spiritual', label: { es: 'Parentesco espiritual', en: 'Spiritual kinship' }, order: 0 },
    ],
    relation_roles: [
      { code: 'spouse', group: 'kinship', inverse: 'spouse', connector: { es: 'de', en: 'of' },
        label: { es: { female: 'esposa', male: 'esposo', unrecorded: 'cónyuge' }, en: { female: 'wife', male: 'husband', unrecorded: 'spouse' } } },
      { code: 'sibling', group: 'kinship', inverse: 'sibling', connector: { es: 'de', en: 'of' },
        label: { es: { female: 'hermana', male: 'hermano', unrecorded: 'hermana o hermano' }, en: { unrecorded: 'sibling' } } },
      { code: 'enslaved', group: 'kinship', inverse: 'enslaver', connector: { es: 'por', en: 'by' },
        label: { es: { female: 'esclavizada', male: 'esclavizado', unrecorded: 'persona esclavizada' }, en: { unrecorded: 'enslaved person' } } },
      { code: 'godmother', group: 'spiritual', inverse: 'godchild', connector: { es: 'de', en: 'of' },
        label: { es: { female: 'madrina', male: 'padrino', unrecorded: 'madrina o padrino' } } },
      // A group role_groups does not declare, and a relation in no group
      // with no standalone form in the site language's file.
      { code: 'ward', group: 'guardianship', inverse: 'tutor', connector: { es: 'de' }, label: { es: { unrecorded: 'pupila o pupilo' } } },
      { code: 'kin', inverse: 'kin', label: {} },
      { code: 'godchild', group: 'kinship', inverse: 'godparent', connector: { es: 'de', en: 'of' },
        label: { en: { unrecorded: 'godchild' } } },
    ],
    link_attributes: [{ key: 'age', label: { es: 'Edad', en: 'Age' }, order: 1 }],
  }), 'utf8');
}

let dir;
beforeAll(() => {
  dir = buildSmokeInstance(null, { prefix: 'zasqua-relation-phrases-', prepare });
}, BUILD_TIMEOUT_MS);
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

describe('description page, relation phrases', () => {
  let section;

  beforeAll(() => {
    const html = readPage(dir, SLUG);
    const start = html.indexOf('<h3>Personas y entidades relacionadas</h3>');
    expect(start).toBeGreaterThan(-1);
    section = html.slice(start, html.indexOf('<div class=detail-section>', start));
  });

  const text = s => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const row = code => section.split(/<div class="?entity-link-row"?>/).slice(1).find(r => r.includes(`href=/${code}/>`) && r.indexOf(`/${code}/`) < 80);
  const roles = code => row(code).match(/entity-link-roles"?>([\s\S]*?)<\/div>/)[1];

  it('reads document roles, then each relation once, in the person\'s gender', () => {
    expect(text(roles('ne-smoke-k1'))).toBe('Productor · esposa de Gómez de Cifuentes · hermana del Tuerto · hermana de Juana');
    expect(text(roles('ne-smoke-k2'))).toBe('esposo de María de Monsalve');
  });

  it('links the other party\'s name to their page', () => {
    expect(roles('ne-smoke-k1')).toMatch(/<span class="?entity-link-relation"?>esposa de <a href="?\/ne-smoke-k2\/"?>Gómez de Cifuentes<\/a><\/span>/);
  });

  it('uses the unrecorded form when the person has no gender, or one the vocabulary does not declare', () => {
    expect(text(roles('ne-smoke-k3'))).toBe('hermana o hermano de María de Monsalve');
    expect(text(roles('ne-smoke-k5'))).toBe('cónyuge de María de Monsalve');
  });

  it('takes the connector from the vocabulary, and marks a relation labelled only in another language', () => {
    const r = roles('ne-smoke-k4');
    expect(text(r)).toBe('persona esclavizada por María de Monsalve · godchild of Gómez de Cifuentes');
    expect(r).toMatch(/<span class="?entity-link-relation"? lang="?en"?>godchild of <a/);
  });
});

// Version: v1.8.0

describe('entity page, Relaciones section', () => {
  const text = s => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const section = code => {
    const html = readPage(dir, code);
    const start = html.indexOf('<section id=relaciones');
    return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start));
  };

  it('orders groups by the vocabulary and lines by first date, each phrase capitalised', () => {
    const s = section('ne-smoke-k1');
    const groups = [...s.matchAll(/entity-relation-group>([^<]*)</g)].map(m => m[1]);
    expect(groups).toEqual(['Parentesco espiritual', 'Parentesco']);
    const phrases = [...s.matchAll(/entity-relation-phrase>([\s\S]*?)<\/div>/g)].map(m => text(m[1]));
    // The godparent tie (1605) comes first because its group does; in
    // kinship the marriage and the tie with Juana start in 1601, and the
    // other party's code breaks the tie.
    expect(phrases).toEqual([
      'Madrina de Gómez de Cifuentes 1 descripción',
      'Esposa de Gómez de Cifuentes 6 descripciones',
      'Hermana de Juana 5 descripciones',
      'Hermana del Tuerto 1 descripción',
    ]);
    expect(s).toMatch(/Esposa de <a href=\/ne-smoke-k2\/>Gómez de Cifuentes<\/a>/);
  });

  const lineOf = (s, start) => {
    const from = s.indexOf(start);
    const next = s.indexOf('<li class=entity-relation>', from);
    return s.slice(from, next < 0 ? undefined : next);
  };

  it('lists three descriptions of six and folds the rest; five are all listed', () => {
    const s = section('ne-smoke-k1');
    const marriage = lineOf(s, 'Esposa de');
    const shown = marriage.split('<details')[0];
    expect((shown.match(/<li>/g) || []).length).toBe(3);
    expect(text(shown)).toContain('1601 · Pleito 1 co-smoke-x001 1602 · Pleito 2 co-smoke-x002 1603 · Pleito 3 co-smoke-x003');
    expect(marriage).toMatch(/<summary>Ver las 6 descripciones<\/summary>/);
    expect(text(marriage.split('<details')[1])).toContain('1800 · Smoke co-smoke-f001');
    const juana = lineOf(s, 'Hermana de');
    expect(juana).not.toContain('<details');
    expect((juana.match(/<li>/g) || []).length).toBe(5);
  });

  it('links each description to its page', () => {
    const s = section('ne-smoke-k1');
    expect(s).toMatch(/<a href=\/co-smoke-x001\/>Pleito 1<\/a>/);
    expect(fs.existsSync(path.join(dir, 'public', 'co-smoke-x001', 'index.html'))).toBe(true);
  });

  it('gives the role filters the relation roles as rel: keys, in their groups', () => {
    const html = readPage(dir, 'ne-smoke-k1');
    const groups = JSON.parse(html.match(/data-role-groups='([^']*)'/)[1]);
    const byId = Object.fromEntries(groups.map(g => [g.id, g.members]));
    expect(groups.map(g => g.id)).toEqual(['spiritual', 'kinship', 'legal_representation', 'guardianship']);
    expect(byId.guardianship).toEqual(['rel:ward']);
    expect(groups.flatMap(g => g.members)).not.toContain('rel:kin');
    // The bundled default puts spouse and heir in kinship; the relation
    // roles follow as rel: keys.
    expect(byId.kinship).toEqual(['spouse', 'heir', 'rel:spouse', 'rel:sibling', 'rel:enslaved', 'rel:godchild']);
    expect(byId.spiritual).toEqual(['rel:godmother']);
    const labels = JSON.parse(html.match(/data-role-labels='([^']*)'/)[1]);
    // A relation reads as its phrase without a name, apart from the
    // document role with the same code
    expect(labels['rel:spouse']).toBe('Cónyuge de…');
    expect(labels.spouse).toBe('Cónyuge');
    expect(labels['rel:ward']).toBe('Pupila o pupilo de…');
    // Label and connector from the same language
    expect(labels['rel:godchild']).toBe('Godchild of…');
    // A relation role without a standalone label is labelled with its code
    expect(labels['rel:kin']).toBe('kin');
    // The explorer's sidebar and graph receive the same labels
    const explorer = readPage(dir, 'entidades');
    const explorerLabels = [...explorer.matchAll(/data-role-labels='([^']*)'/g)].map(m => JSON.parse(m[1]));
    expect(explorerLabels.length).toBeGreaterThanOrEqual(2);
    for (const l of explorerLabels) expect(l['rel:spouse']).toBe('Cónyuge de…');
  });

  it('gives the timeline card its vocabulary, the gender and its strings', () => {
    const html = readPage(dir, 'ne-smoke-k1');
    const forms = JSON.parse(html.match(/data-relation-forms='([^']*)'/)[1]);
    expect(forms.spouse).toMatchObject({ unrecorded: 'cónyuge', connector: 'de' });
    expect(forms.spouse.byGender.female).toBe('esposa');
    // The minifier drops the quotes around a value without spaces or quotes
    const attrs = html.match(/data-link-attributes=(?:'([^']*)'|([^\s>]+))/);
    expect(JSON.parse(attrs[1] || attrs[2])).toEqual([{ key: 'age', label: 'Edad', lang: '' }]);
    expect(html).toMatch(/data-gender="?female"?[ >]/);
    const i18n = JSON.parse(html.match(/data-i18n='([^']*)'/)[1]);
    expect(i18n.timelineMore).toBe('Más datos');
    expect(i18n.asRecorded).toBe('Como figura en el documento:');
    expect(readPage(dir, 'ne-smoke-k4')).not.toMatch(/data-gender=/);
  });

  it('gives the explorer the vocabulary, the strings and the counts for its relation lines', () => {
    const explorer = readPage(dir, 'entidades');
    const forms = [...explorer.matchAll(/data-relation-forms='([^']*)'/g)].map(m => JSON.parse(m[1]));
    // The sidebar card and the graph tooltips
    expect(forms).toHaveLength(2);
    for (const f of forms) expect(f.spouse.byGender.female).toBe('esposa');
    // and the standalone labels, for a relation role without forms
    const labels = [...explorer.matchAll(/data-relation-labels='([^']*)'/g)].map(m => JSON.parse(m[1]));
    expect(labels).toHaveLength(2);
    for (const l of labels) expect(l.ward).toEqual({ text: 'pupila o pupilo', lang: '' });
    const blobs = [...explorer.matchAll(/data-i18n='([^']*)'/g)].map(m => JSON.parse(m[1]));
    expect(blobs.find(b => b.cardRelations)).toMatchObject({
      cardRelations: 'Relaciones', expand: 'Desplegar',
      relationCount: { one: '{count} relación registrada', other: '{count} relaciones registradas' },
    });
    expect(blobs.find(b => b.moreRelations)).toMatchObject({
      relationCount: { one: '{count} relación registrada', other: '{count} relaciones registradas' },
      moreRelations: 'y {count} más',
    });
    expect(blobs.find(b => b.moreRelations).certainty.doubtful).toBe('Lectura dudosa');
    // The phrase helpers load before the controllers that use them
    const order = ['relations.js', 'infinite-bipartite-explorer.js', 'entity-explorer.js'].map(f => explorer.indexOf(`/js/${f}`));
    expect(order.every(i => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const page = readPage(dir, 'ne-smoke-k1');
    expect(page.indexOf('/js/relations.js')).toBeGreaterThan(0);
    expect(page.indexOf('/js/relations.js')).toBeLessThan(page.indexOf('/js/entity.js'));
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'public', 'data', 'entity-index.json'), 'utf8'));
    const k1 = index.find(r => r.entity_code === 'ne-smoke-k1');
    expect(k1.gender).toBe('female');
    // spouse and godmother towards Gómez, sibling towards El Tuerto and
    // Juana: four lines, however many links and descriptions record them
    expect(k1.relation_count).toBe(4);
    expect(index.find(r => r.entity_code === 'ne-smoke-p1')).not.toHaveProperty('relation_count');
  });

  it('gives both graphs the relations by document and the scripts that read them', () => {
    const { people, documents } = JSON.parse(fs.readFileSync(path.join(dir, 'public', 'data', 'document-relations.json'), 'utf8'));
    const marriages = Object.values(documents).flat().filter(r => r.role === 'spouse' && r.from === 'ne-smoke-k1' && r.to === 'ne-smoke-k2');
    expect(marriages.length).toBeGreaterThan(1);
    expect(marriages[0].group).toBe('kinship');
    expect(people['ne-smoke-k1']).toEqual({ name: 'María de Monsalve', gender: 'female' });
    const page = readPage(dir, 'ne-smoke-k1');
    const explorer = readPage(dir, 'entidades');
    for (const [html, controller] of [[page, 'entity.js'], [explorer, 'infinite-bipartite-explorer.js']]) {
      const order = ['relations.js', 'document-relations.js', 'relation-paths.js', 'relation-panel.js', controller].map(f => html.indexOf(`/js/${f}`));
      expect(order[0]).toBeGreaterThan(0);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(html).toMatch(/data-relation-labels='/);
    }
    expect(page).toMatch(/id="?entity-graph-panel/);
    const strings = [...page.matchAll(/data-i18n='([^']*)'/g)].map(m => JSON.parse(m[1])).find(b => b.cardRelations);
    expect(strings).toMatchObject({ cardRelations: 'Relaciones', deselect: 'Deseleccionar entidad' });
  });

  it('writes the other party\'s name into the shard the timeline reads', () => {
    const shard = JSON.parse(fs.readFileSync(path.join(dir, 'public', 'data', 'entity-links', 'ne-smoke-k1.json'), 'utf8'));
    const spouse = shard.find(r => r.role === 'spouse' && r.related_to === 'ne-smoke-k2');
    expect(spouse.related_name).toBe('Gómez de Cifuentes');
  });

  it('shows no section for a person without relations', () => {
    expect(readPage(dir, 'ne-smoke-k4')).toContain('id=relaciones');
    expect(readPage(dir, 'ne-smoke-p1')).toContain('data-entity-code=ne-smoke-p1');
    expect(section('ne-smoke-p1')).toBe('');
  });
});

// Version: v1.8.0
