/**
 * Decade Address Tests
 *
 * The first decade of a hundred lies in two centuries, 1700 in the 17th and
 * 1701-1709 in the 18th, and the date tree lists it under both. This test
 * checks, on the search page and in the entities explorer, that the address
 * of each half opens that half, that an address without a century opens the
 * whole decade, and that the address of any other decade has no century.
 *
 * @version v1.8.1
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { SearchPage } = require('../themes/base/static/js/search.js');
const { EntityExplorer } = require('../themes/base/static/js/entity-explorer.js');

afterEach(() => vi.unstubAllGlobals());

const PAGES = [
  ['search page', SearchPage, { decade: d => `decade=${d}`, both: (d, c) => `decade=${d}&century=${c}` }],
  ['entities explorer', EntityExplorer, {
    decade: d => `fecha_nivel=decade&fecha_valor=${d}`, both: (d, c) => `fecha_nivel=decade&fecha_valor=${d}&fecha_siglo=${c}`,
  }],
];

describe.each(PAGES)('a decade in the address of the %s', (name, Page, address) => {
  const make = search => {
    vi.stubGlobal('window', { location: { search } });
    return Object.assign(Object.create(Page.prototype), {
      _i18n: { decadeLabel: '{decade}s', centuryLabel: '{roman}' },
      state: { q: '', textFilters: [], country: [], repository: [], level: [], digital_status: [], ancestor: [], entidad: [], entity_type: [], primary_function: [], sort: '', page: 1 },
    });
  };
  const read = query => {
    const page = make(`?${query}`);
    page.parseUrlParams();
    const { label, years } = page.state.dateFilter;
    return [label, years[0], years[years.length - 1]];
  };
  const write = years => {
    const page = make('');
    page.state.dateFilter = { level: 'decade', label: '', years };
    let url;
    vi.stubGlobal('history', { pushState: (s, t, u) => { url = u; } });
    page.updateUrl();
    return url.split('?')[1];
  };

  it('has the century for each half of a decade in two centuries', () => {
    expect(write(['1700'])).toBe(address.both(1700, 17));
    expect(write(['1703', '1708'])).toBe(address.both(1700, 18));
    expect(read(address.both(1700, 17))).toEqual(['1700s', '1700', '1700']);
    expect(read(address.both(1700, 18))).toEqual(['1700s', '1701', '1709']);
  });

  it('opens the whole decade without a century, or with one it is not in', () => {
    expect(read(address.decade(1700))).toEqual(['1700s', '1700', '1709']);
    expect(read(address.both(1700, 5))).toEqual(['1700s', '1700', '1709']);
    expect(write(['1700', '1703'])).toBe(address.decade(1700));
  });

  it('is the same for all the years of a decade or a half', () => {
    const all = Array.from({ length: 10 }, (_, i) => String(1700 + i));
    expect(write(all)).toBe(address.decade(1700));
    expect(write(all.slice(1))).toBe(address.both(1700, 18));
  });

  it('is the first year of the decade, whichever years have records', () => {
    expect(write(['1584', '1587'])).toBe(address.decade(1580));
    expect(read(address.decade(1584))).toEqual(['1580s', '1580', '1589']);
  });
});

describe('an address of an earlier version of the search page', () => {
  it('opens the half of the decade its year is in', () => {
    vi.stubGlobal('window', { location: { search: '?decade=1703' } });
    const page = Object.assign(Object.create(SearchPage.prototype), { _i18n: { decadeLabel: '{decade}s' }, state: {} });
    page.parseUrlParams();
    expect([page.state.dateFilter.label, page.state.dateFilter.years[0]]).toEqual(['1700s', '1701']);
  });
});

// Version: v1.8.1
