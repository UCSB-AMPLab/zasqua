/**
 * Linked-Name Search Tests
 *
 * The descriptions index holds the names of every party linked to a
 * description, and the entities index the names as written in the
 * descriptions (scripts/enrichment/link-enrichment.js, searchNames). These
 * tests pin which names go in, that two spellings of one name go in once,
 * and where the field maps of the search generator put them.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { searchNames } = require('../scripts/enrichment/link-enrichment.js');
const { FIELD_MAP } = require('../scripts/generate-pagefind-indices.js');

const party = (display_name, ...recorded) => ({ display_name, links: recorded.map(name_as_recorded => ({ role: 'creator', name_as_recorded })) });

describe('searchNames', () => {
  it('gives each party\'s display name and distinct names as written', () => {
    expect(searchNames([party('Mayor García', 'Maior Garçia', undefined, ' Maior  Garcia '), party('Ana', 'ANA')]))
      .toEqual(['Mayor García', 'Maior Garçia', 'Ana']);
  });

  it('leaves out the names the record already has, and blanks', () => {
    expect(searchNames([{ links: [{ name_as_recorded: 'lopez' }, { name_as_recorded: ' ' }, { name_as_recorded: 'Lopes' }] }], ['López', null])).toEqual(['Lopes']);
    expect(searchNames([{ links: undefined }], ['López'])).toEqual([]);
  });
});

describe('the search content', () => {
  it('puts the names last, and is unchanged without any', () => {
    const d = { title: 'Juicio', reference_code: 'd1', scope_content: 'Texto' };
    expect(FIELD_MAP.descriptions.content({ ...d, search_names: ['Ana', 'Luis'] })).toBe('Juicio\nd1\nTexto\n· Ana; Luis');
    expect(FIELD_MAP.descriptions.content({ ...d, search_names: [] })).toBe('Juicio\nd1\nTexto');
    expect(FIELD_MAP.entities.content({ display_name: 'Ana', name_variants: ['Anna'], search_names: ['Hana'] })).toBe('Ana Anna Hana');
  });
});

// Version: v1.8.0
