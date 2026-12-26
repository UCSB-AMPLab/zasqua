/**
 * Relations of each person across descriptions
 *
 * This test checks enrichment/entity-relations.js: one line per relation
 * role and other party, each description once, descriptions by date with
 * undated ones last, lines by first date; and the fields attachRelations
 * adds for the page (group, the other party's name and whether they have
 * a page, the count, each description's year).
 *
 * Version: v1.8.0
 */

import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { collectEntityRelations, attachRelations, yearOf } = require('../scripts/enrichment/entity-relations.js');

const link = (entity_code, role, related_to, reference_code, date_start, extra = {}) =>
  ({ entity_code, role, related_to, reference_code, title: `T ${reference_code}`, date_expression: '', date_start, ...extra });

describe('collectEntityRelations', () => {
  const out = collectEntityRelations([
    link('a', 'wife', 'b', 'd2', '1580-01-01'),
    // The first link of d1 lacks the date and title a later one gives.
    { entity_code: 'a', role: 'wife', related_to: 'b', reference_code: 'd1' },
    link('a', 'wife', 'b', 'd1', '1579-05-01', { date_certainty: 'approximate' }),
    // Same date as d2: the reference code breaks the tie.
    link('a', 'wife', 'b', 'd0', '1580-01-01'),
    link('a', 'Daughter', 'c', 'd3', '1570-01-01'),
    link('a', 'daughter', 'c', 'd4', null),
    link('a', 'creator', null, 'd1', '1579-05-01'),
    link('b', 'husband', 'a', 'd1', '1579-05-01'),
  ]);

  it('makes one line per role and other party, each description once', () => {
    expect(out.a.map(l => [l.role, l.related_to, l.docs.map(d => d.reference_code)])).toEqual([
      ['daughter', 'c', ['d3', 'd4']],
      ['wife', 'b', ['d1', 'd0', 'd2']],
    ]);
    expect(out.a[1].docs[0]).toMatchObject({ title: 'T d1', date_start: '1579-05-01', date_certainty: 'approximate' });
    expect(out.b).toHaveLength(1);
  });

  it('leaves out links without related_to or reference code', () => {
    expect(collectEntityRelations([link('x', 'creator', null, 'd1', null), link('x', 'kin', '  ', 'd1', null), link('x', 'kin', 'y', '', null)])).toEqual({});
  });

  it('puts earlier negative years first', () => {
    const r = collectEntityRelations([link('a', 'kin', 'b', 'd1', '-0044-03-15'), link('a', 'kin', 'b', 'd2', '-0100-01-01'), link('a', 'kin', 'c', 'd3', '0010-01-01')]);
    expect(r.a.map(l => l.docs.map(d => d.reference_code))).toEqual([['d2', 'd1'], ['d3']]);
  });
});

describe('attachRelations', () => {
  it('adds the group, the other party, the count and the years', () => {
    const [line] = attachRelations(
      [{ role: 'wife', related_to: 'b', docs: [{ reference_code: 'd1', date_start: '1579-05-01' }, { reference_code: 'd2', date_start: null }] }],
      { relationGroups: new Map([['wife', 'kinship']]), entityByCode: new Map([['b', { display_name: ' Gómez ' }]]) },
    );
    expect(line).toMatchObject({ group: 'kinship', related_name: 'Gómez', related_has_page: true, count: 2 });
    expect(line.docs.map(d => d.year)).toEqual(['1579', '']);
  });

  it('shows the code, unlinked, for a party without a record', () => {
    const [line] = attachRelations([{ role: 'kin', related_to: 'zz', docs: [] }], { relationGroups: new Map(), entityByCode: new Map() });
    expect(line).toMatchObject({ group: '', related_name: 'zz', related_has_page: false });
  });

  it('lists a role in the catch-all group "otros" with the ungrouped lines, as the vocab partial reads it', () => {
    const [line] = attachRelations([{ role: 'kin', related_to: 'zz', docs: [] }], { relationGroups: new Map([['kin', 'otros']]), entityByCode: new Map() });
    expect(line.group).toBe('');
  });

  it('links the other party only when they get a page in this build', () => {
    const [line] = attachRelations([{ role: 'kin', related_to: 'b', docs: [] }],
      { relationGroups: new Map(), entityByCode: new Map([['b', { display_name: 'B' }]]), pageCodes: new Set(['a']) });
    expect(line).toMatchObject({ related_name: 'B', related_has_page: false });
  });

  it('takes a missing title and date from the description, sorts again and marks pages', () => {
    const [late, early] = [
      { role: 'kin', related_to: 'b', docs: [{ reference_code: 'd1', date_start: '1600-01-01', title: 'One' }] },
      { role: 'kin', related_to: 'c', docs: [{ reference_code: 'd2', date_start: null, title: '' }] },
    ];
    const out = attachRelations([late, early], {
      relationGroups: new Map(), entityByCode: new Map(),
      descByCode: new Map([['d2', { reference_code: 'd2', title: 'Two', date_start: '1570-02-01', date_certainty: 'uncertain' }]]),
      descPageCodes: new Set(['d2']),
    });
    expect(out.map(l => l.related_to)).toEqual(['c', 'b']);
    expect(out[0].docs[0]).toMatchObject({ title: 'Two', year: '1570', date_certainty: 'uncertain', has_page: true });
    expect(out[1].docs[0]).toMatchObject({ title: 'One', has_page: false });
  });

  it('reads the year of an ISO date', () => {
    expect(yearOf('1578-03-02')).toBe('1578');
    expect(yearOf('0950-01-01')).toBe('950');
    expect(yearOf('-0044-03-15')).toBe('-44');
    expect(yearOf('1780')).toBe('1780');
    expect(yearOf(null)).toBe('');
  });
});

// Version: v1.8.0
