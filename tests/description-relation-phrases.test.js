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
    role_raw: '', name_as_recorded: '', honorific: '', role_note: '', sequence: 0,
    attributes: {}, related_to: null, relation_certainty: null, ...extra,
  };
}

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
  fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify(entities), 'utf8');

  fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify([
    link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-k2' }),
    link('ne-smoke-k1', 'spouse', { related_to: 'ne-smoke-k2' }),
    link('ne-smoke-k1', 'sibling', { related_to: 'ne-smoke-k3' }),
    // A document role after the relations, and the same relation role
    // with a second party.
    link('ne-smoke-k1', 'creator'),
    link('ne-smoke-k1', 'sibling', { related_to: 'ne-smoke-k4' }),
    link('ne-smoke-k5', 'spouse', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k2', 'spouse', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k3', 'sibling', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k4', 'enslaved', { related_to: 'ne-smoke-k1' }),
    link('ne-smoke-k4', 'godchild', { related_to: 'ne-smoke-k2' }),
  ]), 'utf8');

  fs.writeFileSync(path.join(exp, 'vocabulary.json'), JSON.stringify({
    genders: [{ code: 'female', label: { es: 'Mujer', en: 'Woman' } }, { code: 'male', label: { es: 'Hombre', en: 'Man' } }],
    role_groups: [{ code: 'kinship', label: { es: 'Parentesco', en: 'Kinship' }, order: 0 }],
    relation_roles: [
      { code: 'spouse', group: 'kinship', inverse: 'spouse', connector: { es: 'de', en: 'of' },
        label: { es: { female: 'esposa', male: 'esposo', unrecorded: 'cónyuge' }, en: { female: 'wife', male: 'husband', unrecorded: 'spouse' } } },
      { code: 'sibling', group: 'kinship', inverse: 'sibling', connector: { es: 'de', en: 'of' },
        label: { es: { female: 'hermana', male: 'hermano', unrecorded: 'hermana o hermano' }, en: { unrecorded: 'sibling' } } },
      { code: 'enslaved', group: 'kinship', inverse: 'enslaver', connector: { es: 'por', en: 'by' },
        label: { es: { female: 'esclavizada', male: 'esclavizado', unrecorded: 'persona esclavizada' }, en: { unrecorded: 'enslaved person' } } },
      { code: 'godchild', group: 'kinship', inverse: 'godparent', connector: { es: 'de', en: 'of' },
        label: { en: { unrecorded: 'godchild' } } },
    ],
  }), 'utf8');
}

describe('description page, relation phrases', () => {
  let dir;
  let section;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-relation-phrases-', prepare });
    const html = readPage(dir, SLUG);
    const start = html.indexOf('<h3>Personas y entidades relacionadas</h3>');
    expect(start).toBeGreaterThan(-1);
    section = html.slice(start, html.indexOf('<div class=detail-section>', start));
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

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
