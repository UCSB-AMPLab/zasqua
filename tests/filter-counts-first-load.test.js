/**
 * Filter Counts on the First Load
 *
 * Tests the counts of the filters when a page is opened from a link that
 * already has a filter or a query. Pagefind counts a filter in a search only
 * once its data is loaded, and the explorers load that data in the
 * background, so the first search can come back without the other filters.
 * The three explorers then count again when the data is in. The suite has no
 * DOM; a stand-in Pagefind gives partial counts until `filters()` resolves.
 *
 * @version v1.8.1
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { SearchPage } = require('../themes/base/static/js/search.js');
const { EntityExplorer } = require('../themes/base/static/js/entity-explorer.js');
const { PlaceExplorer } = require('../themes/base/static/js/place-explorer.js');

const ALL = { level: { file: 3 }, country: { Colombia: 2, Perú: 1 } };

// What the first search brings: three results and the active filter's counts
const FIRST = { results: [1, 2, 3], filters: { level: ALL.level } };

// Pagefind with the data of the active filter only, until load() is called.
function pagefind() {
  let loaded = false;
  let settle;
  const data = new Promise((resolve, reject) => {
    settle = { load: () => { loaded = true; resolve(ALL); }, fail: () => reject(new Error('offline')) };
  });
  const counts = () => (loaded ? ALL : { level: ALL.level });
  return {
    ...settle,
    filters: vi.fn(() => data),
    search: vi.fn(async () => ({ results: [1, 2, 3], filters: counts(), totalFilters: counts() })),
  };
}

// The search page loads its filters by searching for a value no record has;
// the stand-in answers that search with its filters().
const loads = options => options && options.filters && options.filters.country === 'none';

function page(Explorer, pf) {
  const self = Object.create(Explorer.prototype);
  return Object.assign(self, {
    pagefind: { filters: () => pf.filters(), search: (q, o) => (loads(o) ? pf.filters(o.filters).then(filters => ({ results: [], filters })) : pf.search(q, o)) }, loadedFilters: null, filtersReady: null, globalFilters: {}, _searchGen: 0,
    state: { level: ['file'], country: [], type: [], entity_type: [], primary_function: [] },
  });
}

const plain = counts => JSON.parse(JSON.stringify(counts));

describe.each([
  ['search page', SearchPage], ['entities explorer', EntityExplorer], ['places explorer', PlaceExplorer],
])('%s — filter counts', (_name, Explorer) => {
  afterEach(() => vi.restoreAllMocks());

  it('counts the same search again once the data of every filter is in', async () => {
    const pf = pagefind();
    const self = page(Explorer, pf);
    const render = vi.fn();
    const filters = { level: { any: ['file'] } };
    const done = self.recountFacets('caja', filters, FIRST, () => true, render);
    await Promise.resolve();
    expect(pf.search).not.toHaveBeenCalled();
    pf.load();
    await done;
    expect(self.loadedFilters).toEqual(['level', 'country']);
    expect(pf.search).toHaveBeenCalledWith('caja', { filters });
    expect(plain(render.mock.calls[0][0]).country).toEqual({ Colombia: 2, Perú: 1 });
  });

  it('leaves the page alone when another search has started', async () => {
    const pf = pagefind();
    const render = vi.fn();
    pf.load();
    await page(Explorer, pf).recountFacets(null, undefined, FIRST, () => false, render);
    expect(pf.search).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it('keeps the counts on the page when the data cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pf = pagefind();
    const self = page(Explorer, pf);
    const render = vi.fn();
    pf.fail();
    await self.recountFacets(null, undefined, FIRST, () => true, render);
    expect(render).not.toHaveBeenCalled();
    expect([self.loadedFilters, self.filtersReady]).toEqual([null, null]);
  });

  it('keeps the counts on the page when the search now finds another number of results', async () => {
    const pf = pagefind();
    const render = vi.fn();
    pf.load();
    await page(Explorer, pf).recountFacets(null, undefined, { ...FIRST, results: [1, 2] }, () => true, render);
    expect(pf.search).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
  });

  it('does not repeat a search that came back with every filter the site has', async () => {
    const pf = pagefind();
    const render = vi.fn();
    pf.load();
    await page(Explorer, pf).recountFacets(null, undefined, { ...FIRST, filters: ALL }, () => true, render);
    expect(pf.search).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it('loads the data once', async () => {
    const pf = pagefind();
    const self = page(Explorer, pf);
    pf.load();
    await Promise.all([self.warmFilters(), self.warmFilters()]);
    expect(pf.filters).toHaveBeenCalledTimes(1);
  });
});

describe('search page — the filters it loads', () => {
  it('are those of the sidebar, without the two that have a value for each record', async () => {
    const pf = pagefind();
    pf.load();
    await page(SearchPage, pf).warmFilters();
    expect(Object.keys(pf.filters.mock.calls[0][0]).sort())
      .toEqual(['century', 'country', 'decade', 'digital_status', 'level', 'repository', 'year']);
  });
});

describe('search page — filters already loaded', () => {
  it('are not loaded again', async () => {
    const pf = pagefind();
    await Object.assign(page(SearchPage, pf), { loadedFilters: ['level'] }).warmFilters();
    expect(pf.filters).not.toHaveBeenCalled();
  });
});

describe('the counts of the whole index', () => {
  it.each([['entities', EntityExplorer], ['places', PlaceExplorer]])('are kept by the %s explorer from a second try', async (_name, Explorer) => {
    const pf = pagefind();
    pf.filters = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ALL);
    const self = page(Explorer, pf);
    await expect(self.warmFilters()).rejects.toThrow('offline');
    await self.warmFilters();
    expect(self.globalFilters).toBe(ALL);
  });
});

describe('search page — two searches at once', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws only the later one, even when the earlier one ends last', async () => {
    vi.stubGlobal('requestAnimationFrame', fn => fn());
    const pf = pagefind();
    let endFirst;
    const slow = { data: () => new Promise(resolve => { endFirst = () => resolve('first'); }) };
    pf.search
      .mockImplementationOnce(async () => ({ results: [slow], filters: {}, totalFilters: {} }))
      .mockImplementation(async () => ({ results: [{ data: async () => 'second' }], filters: {}, totalFilters: {} }));
    const self = page(SearchPage, pf);
    Object.assign(self, {
      perPage: 20, showLoading: vi.fn(), renderSearchResults: vi.fn(), replaceFacetGroups: vi.fn(),
      state: { ...self.state, q: 'one', textFilters: [], repository: [], digital_status: [], dateFilter: null, ancestor: [], entidad: [], page: 1 },
      estimateFilterCount: () => 1,
    });
    self.skipBrowsePrompt = true;
    const first = self.search();
    expect(self.skipBrowsePrompt).toBe(false);
    await vi.waitFor(() => expect(endFirst).toBeTypeOf('function'));
    self.state.q = 'two';
    await self.search();
    endFirst();
    await first;
    expect(self.renderSearchResults.mock.calls.map(([data]) => data.hits)).toEqual([['second']]);
    pf.load();
    await vi.waitFor(() => expect(self.replaceFacetGroups).toHaveBeenCalledTimes(1));
    expect(pf.search).toHaveBeenLastCalledWith('two', expect.anything());
  });
});

describe('places explorer — first search from a link', () => {
  function explorer(pf, state = {}) {
    const self = page(PlaceExplorer, pf);
    return Object.assign(self, {
      state: { q: '', type: [], hasCoords: null, hasAuthority: true, sort: 'name:asc', page: 1, mapBound: false, ...state },
      resultsListEl: {}, allPlaces: [], perPage: 20, pivots: null, triples: null,
      updateMap: vi.fn(), renderResultsInfo: vi.fn(), renderResults: vi.fn(),
      renderPagination: vi.fn(), renderPills: vi.fn(), renderFacets: vi.fn(),
      facetContainer: { querySelectorAll: () => [] },
    });
  }
  const COMPLETE = { has_authority: { true: 1, false: 2 }, has_coordinates: { true: 1 } };
  const places = pf => {
    let counts = { has_authority: { true: 1, false: 2 } };
    const load = pf.load;
    const { filters } = pf;
    pf.filters = vi.fn(() => filters().then(() => COMPLETE));
    pf.load = () => { counts = COMPLETE; load(); };
    pf.search = vi.fn(async () => ({ results: [{ url: '/nl-1/', data: async () => ({}) }], filters: counts, totalFilters: counts }));
    return pf;
  };
  const drawn = self => self.renderFacets.mock.calls.map(([counts]) => plain(counts));

  it('takes from the sidecars only the counts Pagefind does not have yet', async () => {
    const pf = places(pagefind());
    const self = explorer(pf);
    const sidecar = { has_authority: { true: 50 }, has_coordinates: { true: 9 } };
    self.buildPivotScopedFilters = () => sidecar;
    await self.search();
    expect(drawn(self)).toEqual([sidecar, { has_authority: { true: 1, false: 2 }, has_coordinates: { true: 9 } }]);
    pf.load();
    await vi.waitFor(() => expect(self.renderFacets).toHaveBeenCalledTimes(3));
    expect(drawn(self)[2]).toEqual(COMPLETE);
  });

  it('does not keep the counts of the sidecars, which ignore the text, for a text search', async () => {
    const self = explorer(places(pagefind()), { q: 'Lima' });
    self.buildPivotScopedFilters = () => ({ has_authority: { true: 100 } });
    await self.search();
    expect(drawn(self)[1]).toEqual({ has_authority: { true: 1, false: 2 } });
  });

  it.each(['hasCoords', 'hasAuthority'])('takes nothing from the sidecars when %s is false', field => {
    const self = explorer(pagefind(), { [field]: false });
    self.pivots = { has_authority: { true: { place_type: { river: 1 } } }, has_coordinates: { true: { place_type: { river: 1 } } } };
    expect(self.buildPivotScopedFilters()).toBeNull();
  });

  it('counts once when the data was in before the search', async () => {
    const pf = places(pagefind());
    const self = explorer(pf);
    self.buildPivotScopedFilters = () => null;
    pf.load();
    await self.warmFilters();
    await self.search();
    expect(self.renderFacets).toHaveBeenCalledTimes(1);
    expect(pf.search).toHaveBeenCalledTimes(1);
  });
});

// Version: v1.8.1
