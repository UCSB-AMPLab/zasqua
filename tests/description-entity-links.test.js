/**
 * Description Page, People and Entities — Hugo Render Test
 *
 * Builds the smoke instance (English site) with links to co-smoke-f001
 * and reads the "Related persons and entities" section that
 * _partials/entity-links.html renders:
 *
 *   - Don Pedro Humo holds three links (creator, plaintiff, creator): one
 *     row, the two roles once each, in English from the bundled
 *     vocabulary, with "Plaintiff" relabelled by vocabulary.json;
 *   - his name as written differs ("Pedro Umo"), his role as written
 *     repeats the role code and is hidden;
 *   - declared attributes appear in the vocabulary's order with its
 *     labels; an attribute the vocabulary does not declare does not;
 *   - row order follows the role groups (production before notarial)
 *     whatever the export order, and a relation link counts in its
 *     relation role's group (kinship, ordered first by the export); within
 *     a group a row with a sequence, however large, precedes one without;
 *   - a relation link shows its relation role's standalone label (a
 *     blank `alone` falls back to `unrecorded`), or its code when the
 *     relation role has neither;
 *   - two role codes with the same label both show;
 *   - an attribute with `order: 0` comes first, and a label taken from
 *     another language carries its `lang`;
 *   - a person or place whose links are not certain has words after the
 *     name, and the others none;
 *   - thirteen bare "Mentioned" links go into one closed fold, with the
 *     count, the role and the linked names.
 *
 * @version v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildSmokeInstance, readPage, withRoleGroups, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const SLUG = 'co-smoke-f001';
const MENTIONED = Array.from({ length: 13 }, (_, i) => `ne-smoke-m${String(i).padStart(2, '0')}`);

function link(entity_code, role, extra = {}) {
  return {
    reference_code: SLUG, title: 'Smoke', repository_code: 'co-smoke', entity_code, role,
    role_raw: role, name_as_recorded: '', honorific: '', role_note: '', sequence: 0,
    attributes: {}, related_to: null, relation_certainty: null, ...extra,
  };
}

function prepare(dir) {
  // A deployment's grouping: the engine's bundled default is small.
  withRoleGroups(dir, [
    { id: 'production', members: ['creator', 'author', 'editor', 'publisher', 'mentioned', 'subject', 'official'] },
    { id: 'notarial', members: ['scribe', 'witness', 'notary'] },
  ]);
  const exp = path.join(dir, 'exports');
  const entities = JSON.parse(fs.readFileSync(path.join(exp, 'entities.json'), 'utf8'));
  for (const code of MENTIONED) {
    entities.push({ entity_code: code, display_name: `Vecino ${code.slice(-2)}`, entity_type: 'person' });
  }
  entities.push({ entity_code: 'ne-smoke-k1', display_name: 'Mayor García', entity_type: 'person' });
  entities.push({ entity_code: 'ne-smoke-n1', display_name: 'Notario Humo', entity_type: 'person' });
  entities.push({ entity_code: 'ne-smoke-v1', display_name: 'El Viejo', entity_type: 'person' });
  entities.push({ entity_code: 'ne-smoke-e1', display_name: 'Imprenta Humo', entity_type: 'corporate' });
  fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify(entities), 'utf8');

  const links = [
    // The scribe comes first in the export but last in the role-group order.
    link('ne-smoke-c1', 'scribe'),
    ...MENTIONED.map(code => link(code, 'mentioned')),
    link('ne-smoke-p1', 'creator', {
      name_as_recorded: 'Pedro Umo', honorific: 'don', role_note: 'Pide por su mujer.',
      attributes: { residence: 'vecino de Tunja', occupation: 'tratante', undeclared: 'x' },
    }),
    link('ne-smoke-p1', 'plaintiff', { role_raw: 'plaintiff', name_as_recorded: 'Don Pedro Humo' }),
    link('ne-smoke-p1', 'creator', { attributes: { occupation: 'mercader', age: '40' } }),
    // In the scribe's group as a document role, but a relation here.
    link('ne-smoke-k1', 'witness', { related_to: 'ne-smoke-p1' }),
    link('ne-smoke-k1', 'scribe', { related_to: 'ne-smoke-p1' }),
    // A relation whose other party is not linked to the description.
    link('ne-smoke-k1', 'guardian', { related_to: 'ne-smoke-zz' }),
    // Labelled only under a regional Spanish key: still contracts "de El".
    link('ne-smoke-k1', 'heir', { related_to: 'ne-smoke-v1' }),
    link('ne-smoke-v1', 'creator'),
    // Same group as the scribe, later in the export, but with a sequence.
    link('ne-smoke-n1', 'notary', { sequence: 1000000000, attribution_certainty: 'probable' }),
    // Two codes the export labels alike.
    link('ne-smoke-e1', 'publisher'),
    link('ne-smoke-e1', 'editor'),
  ];
  fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify(links), 'utf8');

  const places = JSON.parse(fs.readFileSync(path.join(exp, 'places.json'), 'utf8'));
  const at = (role, attribution_certainty) => ({
    reference_code: SLUG, title: 'Smoke', repository_code: 'co-smoke', place_code: places[0].place_code, role, attribution_certainty,
  });
  fs.writeFileSync(path.join(exp, 'place_links.json'), JSON.stringify([at('subject', 'possible'), at('created', 'probable')]), 'utf8');

  fs.writeFileSync(path.join(exp, 'vocabulary.json'), JSON.stringify({
    entity_roles: [
      { code: 'plaintiff', label: { es: 'Demandante', en: 'Claimant' } },
      { code: 'publisher', label: { es: 'Editor', en: 'Publisher' } },
      { code: 'editor', label: { es: 'Editor', en: 'Publisher' } },
    ],
    role_groups: [{ code: 'kinship', label: { es: 'Parentesco', en: 'Kinship' }, order: 0 }],
    relation_roles: [
      { code: 'witness', group: 'kinship', inverse: 'witness', label: { en: { alone: ' ', unrecorded: 'fellow witness' } } },
      { code: 'scribe', group: 'kinship', inverse: 'scribe', label: { en: { female: 'sister scribe', male: 'brother scribe' } } },
      { code: 'guardian', group: 'kinship', inverse: 'ward', label: { en: { unrecorded: 'guardian', alone: 'legal guardian' } } },
      { code: 'heir', group: 'kinship', inverse: 'heir', connector: { 'es-CO': 'de' }, label: { 'es-CO': { unrecorded: 'heredera o heredero' } } },
    ],
    link_attributes: [
      { key: 'age', label: { es: 'Edad', en: null }, order: 0 },
      { key: 'residence', label: { es: 'Vecindad', en: 'Residence' }, order: 7 },
      { key: 'occupation', label: { es: 'Oficio', en: 'Occupation' }, order: 2 },
    ],
  }), 'utf8');
}

describe('description page, people and entities', () => {
  let dir;
  let section;
  let placesSection;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-entity-links-', prepare });
    const html = readPage(dir, SLUG);
    const start = html.indexOf('<h3>Related persons and entities</h3>');
    section = html.slice(start, html.indexOf('<div class=detail-section>', start));
    const at = html.indexOf('</h3>', html.indexOf('<div class=detail-section>', start)) + 5;
    placesSection = html.slice(at, html.indexOf('<div class=detail-section>', at));
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const text = s => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const rows = () => section.split('<details')[0].split(/<div class="?entity-link-row"?>/).slice(1);
  // The row whose own name links to the code; relation phrases on other
  // rows link to it too.
  const isRow = code => r => new RegExp(`^\\s*<a class="?entity-link-name"? href="?/${code}/`).test(r);

  it('gives a person one row with each role once, labelled from the vocabulary', () => {
    const pedro = rows().find(isRow('ne-smoke-p1'));
    expect(rows().filter(isRow('ne-smoke-p1'))).toHaveLength(1);
    expect(text(pedro.match(/entity-link-roles"?>([\s\S]*?)<\/div>/)[1])).toBe('Creator · Claimant');
  });

  it('shows the name as written that differs and hides the role as written that repeats the role', () => {
    const pedro = text(rows().find(isRow('ne-smoke-p1')));
    expect(pedro).toContain('As written in the document: Pedro Umo');
    expect(pedro).not.toMatch(/Don Pedro Humo.*As written.*Don Pedro Humo/);
    expect(pedro).not.toMatch(/«?plaintiff»?/);
  });

  it('shows the honorific, the declared attributes in order and the note', () => {
    const pedro = text(rows().find(isRow('ne-smoke-p1')));
    expect(pedro).toMatch(/don Edad 40 Occupation tratante; mercader Residence vecino de Tunja Pide por su mujer\./);
    expect(pedro).not.toMatch(/\bx\b/);
    expect(rows().find(isRow('ne-smoke-p1'))).toMatch(/<span class="?entity-link-attr-label"? lang="?es"?>Edad<\/span>/);
  });

  it('labels a relation link from the relation roles, not the document roles', () => {
    const k = rows().find(isRow('ne-smoke-k1'));
    // `witness` has forms, so it reads as a phrase naming the other party;
    // `scribe` has no `unrecorded` form, so it falls back to its code;
    // `guardian` names nobody linked here, so it shows its `alone` label.
    // Each stays in its place among the relations.
    const line = k.match(/entity-link-roles"?>([\s\S]*?)<\/div>/)[1];
    expect(text(line)).toBe('fellow witness Don Pedro Humo · scribe · legal guardian · heredera o heredero del Viejo');
    expect(line).toMatch(/<span class="?entity-link-relation"? lang="?es-CO"?>heredera o heredero del <a/);
  });

  it('says after the name that a link to a person or place is not certain', () => {
    expect(text(rows().find(isRow('ne-smoke-n1')))).toMatch(/^Notario Humo · probable attribution Notary/);
    expect(section.match(/attribution-mark/g)).toHaveLength(1);
    // Two links to one place: the surer of the two
    expect(text(placesSection)).toMatch(/ · probable attribution$/);
  });

  it('gives the timelines how certain each link is', () => {
    const data = f => JSON.parse(fs.readFileSync(path.join(dir, 'public', 'data', f), 'utf8'));
    expect(data('entity-links/ne-smoke-n1.json').map(l => l.attribution_certainty)).toEqual(['probable']);
    expect(data('entity-links/ne-smoke-c1.json')[0]).not.toHaveProperty('attribution_certainty');
    const [place] = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'places.json'), 'utf8'));
    expect(data(`place-links/${place.place_code}.json`).map(l => l.attribution_certainty)).toEqual(['possible', 'probable']);
  });

  it('shows two role codes with the same label', () => {
    const press = rows().find(isRow('ne-smoke-e1'));
    expect(text(press.match(/entity-link-roles"?>([\s\S]*?)<\/div>/)[1])).toBe('Publisher · Publisher');
  });

  it('orders rows by role group, a relation in its own group, then sequence, then export order', () => {
    const order = rows().map(r => (r.match(/\/(ne-smoke-[a-z0-9]+)\//) || [])[1]);
    expect(order).toEqual(['ne-smoke-k1', 'ne-smoke-p1', 'ne-smoke-v1', 'ne-smoke-e1', 'ne-smoke-n1', 'ne-smoke-c1']);
  });

  it('lists bare rows beyond the threshold in one closed fold', () => {
    const fold = section.match(/<details class="?entity-link-more"?>[\s\S]*?<\/details>/)[0];
    expect(fold).not.toMatch(/<details[^>]*\sopen/);
    expect(text(fold.match(/<summary>[\s\S]*?<\/summary>/)[0])).toBe('13 more people and entities · Mentioned');
    for (const code of MENTIONED) expect(fold).toContain(`/${code}/`);
    expect(rows().some(r => r.includes('ne-smoke-m00'))).toBe(false);
  });
});
