/**
 * Entity Link Enrichment — Unit Tests
 *
 * scripts/enrichment/link-enrichment.js turns each description's people
 * (desc-entity-lookup.json) into the records the description page renders,
 * one per person with every link. These tests cover the rules it applies:
 * the folding applied when names and roles are compared, when the name as
 * written and the role as written are shown, how a person's details are
 * gathered, attributes hidden on rows with a relation in a given group, and
 * which rows go into the fold. One test runs precompute-links.js, which
 * writes the lookup with every link of each person.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  FOLD_THRESHOLD, foldForComparison, roleTermsFrom, linkDisplayContext, enrichEntityLinks, shardDisplayFields,
} = require('../scripts/enrichment/link-enrichment.js');

const VOCAB = {
  entity_roles: [{ code: 'plaintiff', label: { es: 'Demandante', en: 'Plaintiff' } }],
  relation_roles: [{
    code: 'enslaved', group: 'enslavement',
    label: { es: { female: 'esclavizada', male: 'esclavizado', unrecorded: 'persona esclavizada' }, en: { unrecorded: 'enslaved' } },
  }],
  link_attributes: [
    { key: 'occupation', label: { es: 'Oficio', en: 'Occupation' }, order: 2, hide_when_group: null },
    { key: 'condition', label: { es: 'Condición', en: 'Condition' }, order: 3, hide_when_group: 'enslavement' },
  ],
};

const one = (links, extra = {}) => ({ code: 'ne-1', display_name: 'Sancho Ramírez de Figueredo', entity_type: 'person', links, ...extra });
const enrich = (people, vocab = VOCAB, maps = []) =>
  enrichEntityLinks('d1', { d1: people }, linkDisplayContext(vocab, maps));

describe('foldForComparison', () => {
  it('removes accents and case from Latin-script text and collapses spaces', () => {
    expect(foldForComparison('  Sancho  RAMÍREZ ')).toBe('sancho ramirez');
    expect(foldForComparison('Muñoz')).toBe(foldForComparison('munoz'));
  });

  it('keeps combining marks in text with letters in another script', () => {
    expect(foldForComparison('हिंदी')).toBe('हिंदी'.normalize('NFC'));
    expect(foldForComparison('Ελληνικά')).toBe('ελληνικά');
  });
});

describe('roleTermsFrom', () => {
  it('collects document-role labels per language and relation forms, apart', () => {
    const { document, relation } = roleTermsFrom(VOCAB, { es: { plaintiff: 'Actor', witness: 'Testigo' }, en: { witness: 'Witness' } });
    expect([...document.get('plaintiff')]).toEqual(expect.arrayContaining(['plaintiff', 'demandante']));
    expect(document.get('witness').has('testigo')).toBe(true);
    expect(relation.get('enslaved').has('persona esclavizada')).toBe(true);
    expect(document.has('enslaved')).toBe(false);
  });

  it('does not compare a bundled label the export replaces', () => {
    const { document } = roleTermsFrom(VOCAB, { es: { plaintiff: 'Actor' } });
    expect(document.get('plaintiff').has('actor')).toBe(false);
  });

  it('replaces the bundled labels in every language when the export labels one', () => {
    const vocab = { entity_roles: [{ code: 'creator', label: { es: 'Autoría', en: null } }] };
    const { document } = roleTermsFrom(vocab, { es: { creator: 'Productor' }, en: { creator: 'Creator' } });
    expect([...document.get('creator')].sort()).toEqual(['autoria', 'creator']);
    const [p] = enrich([one([{ role: 'creator', role_raw: 'Productor' }])], vocab, { es: { creator: 'Productor' } });
    expect(p.as_recorded).toEqual(['Productor']);
  });
});

describe('enrichEntityLinks', () => {
  it('keeps every link of a person on one record, in export order', () => {
    const [p] = enrich([one([{ role: 'Creator' }, { role: 'plaintiff' }, { role: 'creator' }])]);
    expect(p.links.map(l => l.role)).toEqual(['creator', 'plaintiff', 'creator']);
    expect(p.roles).toEqual(['creator', 'plaintiff']);
    expect(p.entity_code).toBe('ne-1');
  });

  it('names the other party of a relation from the same description, and carries the gender', () => {
    const [juana, ana] = enrich([
      one([{ role: 'enslaved', related_to: 'ne-2' }, { role: 'enslaved', related_to: 'ne-9' }], { gender: 'female' }),
      { code: 'ne-2', display_name: 'Ana de Lugo', entity_type: 'person', links: [{ role: 'creator' }] },
    ]);
    expect(juana.links[0]).toMatchObject({ role: 'enslaved', related_to: 'ne-2', related_name: 'Ana de Lugo' });
    // A party not linked to the description has no name to show.
    expect(juana.links[1].related_name).toBeUndefined();
    expect(juana.gender).toBe('female');
    expect(ana.gender).toBeNull();
    expect(ana.links[0].related_name).toBeUndefined();
    const [x] = enrich([
      one([{ role: 'enslaved', related_to: 'ne-3' }]),
      { code: 'ne-3', display_name: '   ', entity_type: 'person', links: [{ role: 'creator' }] },
    ]);
    expect(x.links[0].related_name).toBeUndefined();
  });

  it('shows a name as written only when it differs after folding (rule b)', () => {
    const [p] = enrich([one([
      { role: 'mentioned', name_as_recorded: 'Sancho Ramirez de Figueredo' },
      { role: 'mentioned', name_as_recorded: 'Sancho Ramírez' },
      { role: 'witness', name_as_recorded: 'Sancho Ramírez' },
    ])]);
    expect(p.as_recorded).toEqual(['Sancho Ramírez']);
  });

  it('hides a role as written that repeats the code or a label (rule ii)', () => {
    const [p] = enrich([one([
      { role: 'plaintiff', role_raw: 'plaintiff' },
      { role: 'plaintiff', role_raw: 'DEMANDANTE' },
      { role: 'witness', role_raw: 'Testigo' },
      { role: 'witness', role_raw: 'testigo de vista' },
    ])], VOCAB, { es: { witness: 'Testigo' } });
    expect(p.as_recorded).toEqual(['testigo de vista']);
  });

  it('compares a document role only with document-role labels', () => {
    const vocab = { ...VOCAB, relation_roles: [{ code: 'spouse', group: 'kinship', label: { es: { female: 'esposa', male: 'esposo' } } }] };
    const [docRole, relation] = enrich([
      one([{ role: 'spouse', role_raw: 'esposa' }]),
      one([{ role: 'spouse', role_raw: 'esposa', related_to: 'ne-9' }], { code: 'ne-2' }),
    ], vocab, { es: { spouse: 'Cónyuge' } });
    expect(docRole.as_recorded).toEqual(['esposa']);
    expect(relation.as_recorded).toEqual([]);
    expect(relation.links[0].group).toBe('kinship');
  });

  it('puts names as written before roles as written', () => {
    const [p] = enrich([one([{ role: 'heir', name_as_recorded: 'doña María', role_raw: 'mujer legítima' }])]);
    expect(p.as_recorded).toEqual(['doña María', 'mujer legítima']);
  });

  it('gathers honorifics, notes and declared attribute values, each once', () => {
    const [p] = enrich([one([
      { role: 'creator', honorific: 'capitán', role_note: 'Pide por su mujer.', attributes: { occupation: 'tratante', residence: 'Tunja', condition: '' } },
      { role: 'plaintiff', honorific: 'capitán', attributes: { occupation: 'tratante' } },
      { role: 'plaintiff', attributes: { occupation: 'mercader' } },
    ])]);
    expect(p.honorifics).toEqual(['capitán']);
    expect(p.notes).toEqual(['Pide por su mujer.']);
    expect(p.attributes).toEqual({ occupation: ['tratante', 'mercader'] });
  });

  it('hides an attribute on a row with a relation in its hide_when_group', () => {
    const [withRel, without] = enrich([
      one([{ role: 'enslaved', related_to: 'ne-2', attributes: { condition: 'esclavizada', occupation: 'lavandera' } }]),
      one([{ role: 'mentioned', attributes: { condition: 'libre' } }], { code: 'ne-3' }),
    ]);
    expect(withRel.attributes).toEqual({ occupation: ['lavandera'] });
    expect(withRel.links[0].related_to).toBe('ne-2');
    expect(without.attributes).toEqual({ condition: ['libre'] });
  });

  it('accepts any attribute key the vocabulary declares, including inherited property names', () => {
    const vocab = { link_attributes: ['constructor', 'toString', '__proto__'].map(key => ({ key, label: { en: key } })) };
    const attrs = JSON.parse('{"constructor":"mason","toString":"x","__proto__":"y"}');
    const [p] = enrich([one([{ role: 'creator', attributes: attrs }])], vocab);
    expect(JSON.parse(JSON.stringify(p.attributes))).toEqual(JSON.parse('{"constructor":["mason"],"toString":["x"],"__proto__":["y"]}'));
    expect(p.bare).toBe(false);
  });

  it('ignores a declared attribute without a label in any language', () => {
    const vocab = { link_attributes: [{ key: 'age', label: { es: null, en: ' ' } }] };
    const [p] = enrich([one([{ role: 'creator', attributes: { age: '40' } }])], vocab);
    expect(Object.keys(p.attributes)).toEqual([]);
    expect(p.bare).toBe(true);
  });

  it('records the lowest non-zero sequence and the export position', () => {
    const people = enrich([
      one([{ role: 'creator' }]),
      one([{ role: 'creator', sequence: 7 }, { role: 'witness', sequence: 3 }], { code: 'ne-2' }),
    ]);
    expect(people.map(p => [p.sequence, p.index])).toEqual([[null, 0], [3, 1]]);
  });

  it(`folds bare rows when more than ${FOLD_THRESHOLD} share a role`, () => {
    const bare = n => Array.from({ length: n }, (_, i) => one([{ role: 'mentioned' }], { code: `ne-m${i}` }));
    const atLimit = enrich([...bare(FOLD_THRESHOLD), one([{ role: 'scribe' }], { code: 'ne-s' })]);
    expect(atLimit.some(p => p.folded)).toBe(false);

    const over = enrich([
      ...bare(FOLD_THRESHOLD + 1),
      one([{ role: 'mentioned', name_as_recorded: 'Gregario Paniso' }], { code: 'ne-g', display_name: 'Gregorio Paniso' }),
      one([{ role: 'mentioned' }, { role: 'subject' }], { code: 'ne-two' }),
      one([{ role: 'mentioned', related_to: 'ne-x' }], { code: 'ne-rel' }),
      one([{ role: 'mentioned', attributes: { undeclared: 'x' } }], { code: 'ne-undeclared' }),
    ]);
    const byCode = Object.fromEntries(over.map(p => [p.entity_code, p]));
    expect(over.filter(p => p.folded)).toHaveLength(FOLD_THRESHOLD + 2);
    expect(byCode['ne-undeclared'].folded).toBe(true);
    expect(byCode['ne-g'].folded).toBe(false);
    expect(byCode['ne-two'].folded).toBe(false);
    expect(byCode['ne-rel'].folded).toBe(false);
  });

  it('returns no rows for a description without links', () => {
    expect(enrichEntityLinks('none', {}, linkDisplayContext(null))).toEqual([]);
  });
});

describe('shardDisplayFields', () => {
  const ctx = linkDisplayContext(VOCAB, { es: { witness: 'Testigo' } });
  const names = new Map([['ne-1', 'Sancho Ramírez de Figueredo'], ['ne-2', 'Ana de Lugo']]);
  const fields = links => shardDisplayFields(links, 'Sancho Ramírez de Figueredo', ctx, names);

  it('applies the description page rules to each link, in order', () => {
    expect(fields([
      { reference_code: 'd1', role: 'witness', name_as_recorded: 'SANCHO RAMIREZ DE FIGUEREDO', role_raw: 'testigo' },
      { reference_code: 'd1', role: 'Plaintiff', name_as_recorded: 'Sancho Ramírez', role_raw: 'demandante y apelante', honorific: ' don ', role_note: 'Pide término.' },
      { reference_code: 'd2', role: 'witness', attributes: { occupation: 'escribano', undeclared: 'x', condition: ' ' } },
    ])).toEqual([
      {},
      { name_as_recorded: 'Sancho Ramírez', role_raw: 'demandante y apelante', honorific: 'don', role_note: 'Pide término.' },
      { attributes: { occupation: 'escribano' } },
    ]);
  });

  it('names the other party of a relation and keeps its certainty', () => {
    expect(fields([
      { reference_code: 'd1', role: 'enslaved', related_to: 'ne-2', relation_certainty: 'doubtful', role_raw: 'esclavizada' },
      { reference_code: 'd1', role: 'enslaved', related_to: 'ne-9' },
    ])).toEqual([
      { related_name: 'Ana de Lugo', relation_certainty: 'doubtful' },
      // No record, so no page to link to
      { related_no_page: true },
    ]);
  });

  it('drops an attribute hidden for a group from every link of a description with a relation in it', () => {
    const out = fields([
      { reference_code: 'd1', role: 'witness', attributes: { condition: 'esclavizada', occupation: 'lavandera' } },
      { reference_code: 'd1', role: 'enslaved', related_to: 'ne-2', attributes: { condition: 'esclavizada' } },
      { reference_code: 'd2', role: 'witness', attributes: { condition: 'libre' } },
    ]);
    expect(out[0].attributes).toEqual({ occupation: 'lavandera' });
    expect(out[1].attributes).toBeUndefined();
    expect(out[2].attributes).toEqual({ condition: 'libre' });
  });

  it('treats a blank related_to as no relation', () => {
    const out = fields([
      { reference_code: 'd1', role: 'enslaved', related_to: '  ', relation_certainty: 'doubtful', attributes: { condition: 'esclavizada' } },
    ]);
    expect(out).toEqual([{ attributes: { condition: 'esclavizada' } }]);
  });
});

describe('precompute-links desc-entity-lookup.json', () => {
  it('keeps every link of a person, with only the display fields that hold a value and do not repeat', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-desc-lookup-'));
    try {
      const exp = path.join(dir, 'exports');
      fs.mkdirSync(exp);
      fs.writeFileSync(path.join(dir, 'zasqua.manifest.toml'), '[modules]\nentities = true\nplaces = false\n');
      fs.writeFileSync(path.join(exp, 'entities.json'), JSON.stringify([
        { entity_code: 'ne-1', display_name: 'Mayor García', entity_type: 'person' },
        { entity_code: 'ne-3', display_name: 'Pedro Ruiz', entity_type: 'person', gender: 'male' },
      ]));
      const base = { reference_code: 'd1', entity_code: 'ne-1', role_raw: '', name_as_recorded: '', honorific: '',
        role_note: '', sequence: 0, attributes: {}, related_to: null, relation_certainty: null };
      fs.writeFileSync(path.join(exp, 'entity_links.json'), JSON.stringify([
        { ...base, role: 'plaintiff', role_raw: 'plaintiff', name_as_recorded: 'Mayor Garcia' },
        { ...base, role: 'witness', role_raw: 'testigo de vista', name_as_recorded: 'Mayor García' },
        { ...base, role: 'sibling', related_to: 'ne-2', relation_certainty: 'derived', sequence: 4, attributes: { age: '30' } },
      ]));
      const { runGuardedMain } = require('../scripts/precompute-links.js');
      await runGuardedMain(dir);
      const lookup = JSON.parse(fs.readFileSync(path.join(exp, 'desc-entity-lookup.json'), 'utf8'));
      expect(lookup.d1).toEqual([{
        code: 'ne-1', display_name: 'Mayor García', entity_type: 'person',
        links: [
          { role: 'plaintiff', name_as_recorded: 'Mayor Garcia' },
          { role: 'witness', role_raw: 'testigo de vista' },
          { role: 'sibling', related_to: 'ne-2', relation_certainty: 'derived', attributes: { age: '30' }, sequence: 4 },
        ],
      }]);
      // The entity's shard keeps the other party, so the role filters can
      // count the relation apart; a document role carries none.
      const shard = JSON.parse(fs.readFileSync(path.join(exp, 'entity-links', 'ne-1.json'), 'utf8'));
      expect(shard.map(r => [r.role, r.related_to])).toEqual([['plaintiff', undefined], ['witness', undefined], ['sibling', 'ne-2']]);
      // and what the timeline card shows of each link: the name as written
      // differs only in an accent, so it is left out; the role as written
      // repeats the role code; the other party has no record here
      expect(shard.map(({ role, role_raw, name_as_recorded, related_name, relation_certainty }) =>
        ({ role, role_raw, name_as_recorded, related_name, relation_certainty }))).toEqual([
        { role: 'plaintiff', role_raw: undefined, name_as_recorded: undefined, related_name: undefined, relation_certainty: undefined },
        { role: 'witness', role_raw: 'testigo de vista', name_as_recorded: undefined, related_name: undefined, relation_certainty: undefined },
        { role: 'sibling', role_raw: undefined, name_as_recorded: undefined, related_name: undefined, relation_certainty: 'derived' },
      ]);
      expect(shard[0].attributes).toBeUndefined();
      // The index gives the explorer the relation count, one per role and
      // other party as the Relaciones section lists them; gender only when
      // recorded
      const index = JSON.parse(fs.readFileSync(path.join(exp, 'entity-index.json'), 'utf8'));
      expect(index[0]).toMatchObject({ entity_code: 'ne-1', linked_description_count: 1, relation_count: 1 });
      expect(index[0]).not.toHaveProperty('gender');
      expect(index[1]).toMatchObject({ entity_code: 'ne-3', gender: 'male', linked_description_count: 0 });
      expect(index[1]).not.toHaveProperty('relation_count');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
