/**
 * Entities Explorer: Filters, History, Tooltips and Counts
 *
 * The sidebar (entity-explorer.js) and the graph
 * (infinite-bipartite-explorer.js) share the filters and the address of
 * the page. This test checks that:
 *
 *   - the graph receives the filters on every search, also when they have
 *     just been cleared or give too many results to list;
 *   - the function and the date leave in the graph the entities they leave
 *     in the list;
 *   - a search overtaken by a later one renders nothing;
 *   - the total of a type or a function is shown at once, and a search with
 *     too many results to list holds back no other;
 *   - a node hidden by the filters has no area for the pointer;
 *   - a decade in the address is the same decade when read again;
 *   - the address keeps the entity in the graph when a filter changes, and
 *     the filters when an entity is chosen;
 *   - Back to an entry without an entity empties the graph, and an entity
 *     still loading then draws nothing;
 *   - a tooltip is placed above its node, or below it when there is no
 *     room above, and within the sides of the graph;
 *   - the number of entities and places in the introductions is counted at
 *     build time, zero included, and places by the rule of the index.
 *
 * The browser files run under Node with what they use of the page stubbed.
 *
 * Version: v1.8.1
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const JS = path.join(__dirname, '..', 'themes', 'base', 'static', 'js');
const read = f => fs.readFileSync(path.join(JS, f), 'utf8');
const SHARED = ['relations.js', 'document-relations.js', 'relation-paths.js', 'relation-panel.js'].map(read).join('\n');

function sidebar(address, state) {
  const pushed = [];
  const window = { location: { search: address } };
  const EntityExplorer = new Function('window', 'document', 'history',
    `${SHARED}\n${read('entity-explorer.js')}\nreturn EntityExplorer;`,
  )(window, { documentElement: { lang: 'en' }, getElementById: () => null }, { pushState: (s, t, url) => pushed.push(url) });
  const self = Object.create(EntityExplorer.prototype);
  const received = [];
  Object.assign(self, {
    pagefind: { search: async () => ({ results: [] }), filters: async () => ({}) },
    state: { q: '', entity_type: [], primary_function: [], sort: '', page: 1, dateFilter: null, ...state },
    onFilterChanged: f => received.push([[...f.entityTypes], f.searchQuery]),
    getTotalEntityCount: () => 0,
    estimateFilterCount: () => 20000,
    buildPivotScopedFilters: () => ({}),
    _buildScopedFacetCounts: () => ({}),
    showLoading() {}, renderSearchResults() {}, renderSidebarFacets() {}, showError() { throw new Error('search failed'); },
  });
  return { self, received, pushed };
}

function graph({ search = '', fetchStub = () => Promise.reject(new Error('offline')) } = {}) {
  const pushed = [];
  const window = {};
  new Function('window', 'document', 'fetch', 'history', 'location', `${SHARED}\n${read('infinite-bipartite-explorer.js')}`)(
    window, { documentElement: { lang: 'en' }, getElementById: () => null }, fetchStub,
    { pushState: (s, t, url) => pushed.push(url) }, { search });
  const g = new window.InfiniteBipartiteExplorer({ dataset: { i18n: '{}' }, clientWidth: 800, clientHeight: 560 });
  g.tooltipEl = { innerHTML: '', style: {}, offsetWidth: 200, offsetHeight: 90, classList: { add() {}, remove() {} } };
  let drawn = { nodes: [], links: [] };
  g.graphInstance = { graphData(d) { if (d) drawn = d; return drawn; }, centerAt() {}, zoom: () => 1, d3ReheatSimulation() {}, linkCurvature() {} };
  return { g, pushed };
}

describe('the filters reach the graph', () => {
  it('when the last one is cleared', async () => {
    const { self, received } = sidebar('', {});
    await self.search();
    expect(received).toEqual([[[], '']]);
  });

  it('when they give too many results to list', async () => {
    const { self, received } = sidebar('', { entity_type: ['person'] });
    await self.search();
    expect(received).toEqual([[['person'], '']]);
  });
});

describe('the function and the date', () => {
  const RECORDS = [
    { entity_code: 'ne-1', display_name: 'A', entity_type: 'person', primary_function: 'Escribano', date_earliest: '1655-01-01', date_latest: '1712-12-31' },
    { entity_code: 'ne-2', display_name: 'B', entity_type: 'person', primary_function: 'Alcalde', date_earliest: 1701 },
    { entity_code: 'ne-3', display_name: 'C', entity_type: 'person' },
  ];
  // The entities and documents drawn after a search with `state`
  const drawn = async state => {
    const { g } = graph();
    g.entityIndexMap = new Map(RECORDS.map(r => [r.entity_code, r]));
    for (const r of RECORDS) {
      const meta = await g.fetchEntityMeta(r.entity_code);
      g.graphNodes.set(r.entity_code, { id: r.entity_code, type: 'entity', label: meta.label, entity_type: meta.entity_type });
      g.graphNodes.set(`doc-${r.entity_code}`, { id: `doc-${r.entity_code}`, type: 'document' });
      g.nodeNeighbours.set(`doc-${r.entity_code}`, new Set([r.entity_code]));
    }
    // Drawn while the index could not be loaded
    g.graphNodes.set('ne-4', { id: 'ne-4', type: 'entity', label: 'ne-4', entity_type: 'person' });
    const { self } = sidebar('', state);
    self.onFilterChanged = f => g.applyFilters(f);
    await self.search();
    return [...g.graphNodes.values()].filter(n => n._visible !== false).map(n => n.id);
  };

  it('leave in the graph the entities they leave in the list', async () => {
    expect(await drawn({ primary_function: ['Escribano'] })).toEqual(['ne-1', 'doc-ne-1', 'ne-4']);
    expect(await drawn({ primary_function: ['Escribano', 'Alcalde'] })).toEqual(['ne-1', 'doc-ne-1', 'ne-2', 'doc-ne-2', 'ne-4']);
    // By the year the dates begin in, as in the search index
    expect(await drawn({ dateFilter: { level: 'year', label: '1701', years: ['1701'] } })).toEqual(['ne-2', 'doc-ne-2', 'ne-4']);
    expect(await drawn({ primary_function: ['Escribano'], dateFilter: { level: 'year', label: '1701', years: ['1701'] } })).toEqual(['ne-4']);
    expect(await drawn({})).toHaveLength(7);
  });

  it('move the graph only when they hide or show somebody', () => {
    const { g } = graph();
    let moves = 0;
    g.graphInstance.d3ReheatSimulation = () => { moves++; };
    for (const [id, entity_type] of [['ne-1', 'person'], ['ne-2', 'family']]) g.graphNodes.set(id, { id, type: 'entity', entity_type });
    const after = types => { g.applyFilters({ entityTypes: new Set(types) }); return moves; };
    expect([after([]), after(['person']), after(['person']), after([]), after([])]).toEqual([0, 1, 1, 2, 2]);
  });

  it('leave out of the list an entity drawn only for a picked relation', () => {
    const { g } = graph();
    g._getViewportBounds = () => ({ minX: -9, maxX: 9, minY: -9, maxY: 9 });
    for (const [id, entity_type] of [['ne-1', 'person'], ['ne-2', 'family']]) g.graphNodes.set(id, { id, type: 'entity', entity_type, x: 0, y: 0 });
    g.entityMeta.set('ne-1', { date_earliest: '1655-01-01', date_latest: '1712-12-31' });
    g.selection = { picked: true, people: new Set(['ne-1', 'ne-2']), docs: new Set() };
    g.applyFilters({ entityTypes: new Set(['person']) });
    expect(g.graphNodes.get('ne-2')._visible).toBe(true);
    expect(g.getVisibleEntities().map(e => [e.entity_code, e.date_earliest, e.date_latest])).toEqual([['ne-1', '1655-01-01', '1712-12-31']]);
  });

  it('read a year written as a number, before 1000 too', async () => {
    const { g } = graph();
    g.entityIndexMap = new Map([['ne-9', { entity_code: 'ne-9', date_earliest: 987 }], ['ne-8', { entity_code: 'ne-8' }], ['ne-7', { entity_code: 'ne-7', date_earliest: '987' }]]);
    expect((await g.fetchEntityMeta('ne-9')).year).toBe('987');
    // The search index has no year for these
    for (const code of ['ne-8', 'ne-7']) expect((await g.fetchEntityMeta(code)).year).toBeUndefined();
  });
});

describe('a search overtaken by a later one', () => {
  it('renders nothing, whether listed or too many to list', async () => {
    for (const estimate of [20000, 5]) {
      const { self } = sidebar('', { entity_type: ['person'], primary_function: ['Escribano'] });
      const rendered = [];
      let answer;
      self.estimateFilterCount = () => estimate;
      self.pagefind.search = () => new Promise(r => { answer = r; });
      self.renderSearchResults = d => rendered.push(d.browsePromptMode || 'list');
      const first = self.search();
      await new Promise(r => setTimeout(r, 5));
      self.state.entity_type = [];
      self.state.primary_function = [];
      await self.search();
      answer({ results: [] });
      await first;
      await new Promise(r => setTimeout(r, 5));
      expect(rendered[rendered.length - 1]).toBe('landing');
      expect(rendered).not.toContain('overload');
      expect(rendered).not.toContain('list');
    }
  });
});

describe('a filter with too many results to list', () => {
  const wait = () => new Promise(r => setTimeout(r, 5));
  // `many` answers when told to; the other copy of Pagefind at once
  function explorer(state) {
    const { self } = sidebar('', state);
    delete self.estimateFilterCount;
    self.warmFilters = async () => self.globalFilters;
    self.globalFilters = { entity_type: { person: 77000, family: 4 }, primary_function: { Escribano: 12000, Alcalde: 200 } };
    const asked = [], answers = [], rendered = [];
    self._pagefindForMany = Promise.resolve({
      search: (q, o) => { asked.push(Object.keys(o.filters || {}).join()); return new Promise(r => answers.push(n => r({ results: Array(n).fill({}) }))); },
    });
    self.renderSearchResults = d => rendered.push([d.browsePromptMode || 'list', d.total]);
    self.perPage = 20;
    self.hasAllCounts = () => true;
    return { self, asked, answers, rendered };
  }

  it('shows the total of a type before Pagefind answers', async () => {
    const { self, answers, rendered } = explorer({ entity_type: ['person'] });
    await self.search();
    expect(rendered).toEqual([['overload', 77000]]);
    await wait();
    answers[0](77000);
    await wait();
    expect(rendered).toEqual([['overload', 77000], ['overload', 77000]]);
  });

  it('waits for the total of a date', async () => {
    const { self, rendered } = explorer({ dateFilter: { level: 'century', label: 'XIX', years: ['1801', '1802'] } });
    self.globalFilters.year = { 1801: 9000, 1802: 9000 };
    await self.search();
    expect(rendered).toEqual([['overload-pending', null]]);
  });

  it('lists what the graph shows under its filter, without a search', async () => {
    const { self, asked } = explorer({ entity_type: ['person'] });
    const drawn = [];
    self.renderSearchResults = d => drawn.push([d.total, d.hits.map(h => h.meta.title), d.filters.entity_type]);
    self._buildScopedFacetCounts = Object.getPrototypeOf(self)._buildScopedFacetCounts;
    self.viewportFilter = true;
    self._visibleEntitiesSource = () => [{ entity_code: 'ne-2', label: 'B', entity_type: 'person', primary_function: 'Alcalde' }];
    self.pagefind.search = () => { throw new Error('searched'); };
    await self.search();
    await wait();
    self.state.page = 2;
    await self.search();
    expect(drawn.map(d => d.slice(0, 2))).toEqual([[1, ['B']], [1, ['B']]]);
    expect(asked).toEqual([]);
  });

  it('is recognised on a page opened from a link', async () => {
    const { self, rendered } = explorer({ entity_type: ['person'] });
    const filters = self.globalFilters;
    self.globalFilters = null;
    self.warmFilters = async () => { self.globalFilters = filters; return filters; };
    self.pagefind.search = () => { throw new Error('searched in the first copy'); };
    await self.search();
    expect(rendered).toEqual([['overload', 77000]]);
  });

  it('waits for the total of two', async () => {
    const { self, answers, rendered } = explorer({ entity_type: ['person'], primary_function: ['Escribano'] });
    await self.search();
    await wait();
    answers[0](11500);
    await wait();
    expect(rendered).toEqual([['overload-pending', null], ['overload', 11500]]);
  });

  it('holds back no later filter', async () => {
    const { self, rendered } = explorer({ entity_type: ['person'] });
    await self.search();
    await wait();
    self.state = { ...self.state, entity_type: [], primary_function: ['Alcalde'] };
    await self.search();
    expect(rendered[rendered.length - 1]).toEqual(['list', 0]);
  });

  it('is not searched when another has overtaken it before its turn', async () => {
    const { self, asked, answers } = explorer({ entity_type: ['person'] });
    await self.search();
    await wait();
    self.state = { ...self.state, primary_function: ['Escribano'] };
    await self.search();
    self.state = { ...self.state, entity_type: [] };
    await self.search();
    expect(asked).toEqual(['entity_type']);
    answers[0](77000);
    await wait();
    expect(asked).toEqual(['entity_type', 'primary_function']);
  });

  it('is searched in the first copy when the second fails, which is then loaded again', async () => {
    const { self } = explorer({ entity_type: ['person'] });
    self._pagefindForMany = Promise.resolve({ search: async () => { throw new Error('worker lost'); } });
    self.pagefind.search = async () => ({ results: [{}] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await self.searchMany(null, {}, () => true)).results).toHaveLength(1);
    expect(self._pagefindForMany).toBe(null);
    warn.mockRestore();
  });

  it('is still searched when the second copy cannot be loaded', async () => {
    const { self } = sidebar('', {});
    self.pagefind.search = async () => ({ results: [{}, {}] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await self.searchMany(null, {}, () => true)).results).toHaveLength(2);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('a node hidden by the filters', () => {
  it('has no area for the pointer', () => {
    const { g } = graph();
    let arcs = 0;
    const ctx = { beginPath() {}, arc() { arcs++; }, fill() {} };
    g.drawNodeHitArea({ type: 'document', x: 0, y: 0, _visible: false }, '#000', ctx, 1);
    expect(arcs).toBe(0);
    g.drawNodeHitArea({ type: 'document', x: 0, y: 0, _visible: true }, '#000', ctx, 1);
    expect(arcs).toBe(1);
  });
});

describe('the address', () => {
  it('names a decade by its first year, whichever years have records', () => {
    const { self, pushed } = sidebar('', { dateFilter: { level: 'decade', label: '1580s', years: ['1584', '1587'] } });
    self.updateUrl();
    expect(pushed).toEqual(['/entidades/?fecha_nivel=decade&fecha_valor=1580']);
    const again = sidebar('?fecha_nivel=decade&fecha_valor=1584', {}).self;
    again.parseUrlParams();
    expect(again.state.dateFilter.label).toBe('1580s');
    expect([again.state.dateFilter.years[0], again.state.dateFilter.years[9]]).toEqual(['1580', '1589']);
  });

  it('keeps the entity when a filter changes', () => {
    const { self, pushed } = sidebar('?entidad=ne-1&tipo=family', { entity_type: ['person'] });
    self.updateUrl();
    self.state.entity_type = [];
    self.updateUrl();
    expect(pushed).toEqual(['/entidades/?entidad=ne-1&tipo=person', '/entidades/?entidad=ne-1']);
  });

  it('keeps the filters when an entity is chosen', async () => {
    const { g, pushed } = graph({ search: '?tipo=person&entidad=ne-1' });
    g.entityIndexMap = new Map([['ne-2', { entity_code: 'ne-2', display_name: 'B', entity_type: 'person' }]]);
    g.shardCache.set('ne-2', []);
    g.loadDocEntitiesShard = () => Promise.resolve();
    await g.refocusOn('ne-2');
    expect(pushed).toEqual(['?tipo=person&entidad=ne-2']);
  });
});

describe('Back to an entry without an entity', () => {
  it('empties the graph and tells the page', () => {
    const { g } = graph({ search: '?tipo=person' });
    let emptied = 0;
    g.onEmptied = () => { emptied++; };
    g.graphNodes.set('ne-1', { id: 'ne-1', type: 'entity' });
    g.focalEntityCode = 'ne-1';
    g._onPopState({ state: null });
    expect([emptied, g.graphNodes.size, g.focalEntityCode]).toEqual([1, 0, null]);
  });

  it('overtakes an entity still loading', async () => {
    let answer;
    const { g, pushed } = graph({ fetchStub: url => (url.includes('entity-links') ? new Promise(r => { answer = r; }) : Promise.reject(new Error('offline'))) });
    g.entityIndexMap = new Map([['ne-1', { entity_code: 'ne-1', display_name: 'A', entity_type: 'person' }]]);
    g.loadDocEntitiesShard = () => Promise.resolve();
    const loading = g.refocusOn('ne-1');
    g._onPopState({ state: null });
    answer({ ok: true, json: () => Promise.resolve([]) });
    await loading;
    expect([g.graphNodes.size, pushed]).toEqual([0, []]);
  });
});

describe('Back to the page as it was opened', () => {
  it('switches off the filter by what the graph shows', () => {
    const el = () => ({ dataset: { i18n: '{"viewportFilterLabel":"off","viewportFilterActive":"on"}' }, attrs: {}, on: {}, classes: new Set(),
      classList: { add() {}, remove() {}, toggle(c, v) { toggle.classes[v ? 'add' : 'delete'](c); } },
      setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(e, f) { this.on[e] = f; },
      querySelector: () => label, querySelectorAll: () => [] });
    const label = { textContent: 'off' };
    let toggle = null;
    toggle = el();
    let g, s;
    let zoomed, inView = ['ne-1', 'ne-2'];
    class Graph { constructor() { g = this; this.graphInstance = { onZoom: f => { zoomed = f; } }; } init() {} getVisibleEntities() { return inView.map(entity_code => ({ entity_code })); } }
    class Sidebar { constructor() { s = this; this.viewportFilter = false; this.state = {}; this.searches = 0; } init() {} search() { this.searches++; this.inView = inView.slice().sort().join(); } clearFocalCard() {} }
    new Function('document', 'location', 'InfiniteBipartiteExplorer', 'EntityExplorer', read('entidades-wiring.js'))(
      { getElementById: id => (id === 'viewport-filter-toggle' ? toggle : null) }, { search: '' }, Graph, Sidebar);
    toggle.on.click();
    // The graph is redrawn by every search, and the list is made again
    // only when other entities are in view
    vi.useFakeTimers();
    const before = s.searches;
    const afterRedraw = () => { zoomed(); vi.advanceTimersByTime(1000); return s.searches - before; };
    s.state.page = 2;
    expect([afterRedraw(), s.state.page]).toEqual([0, 2]);
    inView = [];
    expect([afterRedraw(), afterRedraw(), s.state.page]).toEqual([1, 1, 1]);
    vi.useRealTimers();
    s.searches = before;
    expect([s.viewportFilter, label.textContent, toggle.attrs['aria-pressed']]).toEqual([true, 'on', 'true']);
    g.onEmptied();
    expect([s.viewportFilter, label.textContent, toggle.attrs['aria-pressed'], toggle.classes.size]).toEqual([false, 'off', 'false', 0]);
    expect(s.searches).toBe(2);
  });
});

describe('the tooltip', () => {
  const placed = (x, y) => {
    const { g } = graph();
    g.graphInstance = { graph2ScreenCoords: (a, b) => ({ x: a, y: b }) };
    g.positionTooltip({ x, y });
    const { left, top, transform } = g.tooltipEl.style;
    return [left, top, transform];
  };

  it('is above the node where there is room', () => {
    expect(placed(400, 300)).toEqual(['412px', '292px', 'translate(-50%, -100%)']);
    expect(placed(400, 98)).toEqual(['412px', '90px', 'translate(-50%, -100%)']);
  });

  it('is below the node near the top', () => {
    expect(placed(400, 97)).toEqual(['412px', '117px', 'translate(-50%, 0)']);
  });

  it('stays inside a graph with no room above or below', () => {
    const { g } = graph();
    g.container.clientHeight = 420;
    g.tooltipEl.offsetHeight = 240;
    g.graphInstance = { graph2ScreenCoords: (a, b) => ({ x: a, y: b }) };
    g.positionTooltip({ x: 400, y: 200 });
    expect([g.tooltipEl.style.top, g.tooltipEl.style.transform]).toEqual(['180px', 'translate(-50%, 0)']);
  });

  it('stays within the sides', () => {
    expect(placed(5, 300)[0]).toBe('100px');
    expect(placed(795, 300)[0]).toBe('700px');
  });
});

describe('the numbers in the introductions', () => {
  const dirs = [];
  const intro = (dir, page) => readPage(dir, page).match(/explorer-page-intro"?>[\s\S]*?<strong>([^<]*)<\/strong>/)?.[1];
  const build = (entities, places, linked = []) => {
    const dir = buildSmokeInstance(null, {
      prefix: 'zasqua-explorer-counts-',
      prepare(root) {
        const write = (f, data) => fs.writeFileSync(path.join(root, 'exports', f), JSON.stringify(data), 'utf8');
        const base = f => JSON.parse(fs.readFileSync(path.join(root, 'exports', f), 'utf8'))[0];
        const entity = base('entities.json');
        const place = base('places.json');
        write('entities.json', entities.map((e, i) => ({ ...entity, id: 100 + i, entity_code: `ne-smoke-c${i}`, ...e })));
        write('places.json', places.map((p, i) => ({ ...place, id: 100 + i, place_code: `nl-smoke-c${i}`, ...p })));
        write('entity_links.json', []);
        const refs = JSON.parse(fs.readFileSync(path.join(root, 'exports', 'descriptions.json'), 'utf8')).map(d => d.reference_code);
        write('place_links.json', linked.flatMap(([code, n]) => refs.slice(0, n).map(ref => ({ place_code: code, reference_code: ref, role: 'mentioned' }))));
      },
    });
    dirs.push(dir);
    return dir;
  };

  let some;
  let none;
  beforeAll(() => {
    some = build([{}, {}], [
      { latitude: 0, longitude: 0 }, {}, { latitude: null, longitude: null },
      { latitude: null, longitude: null }, { latitude: null, longitude: null },
    ], [['nl-smoke-c3', 1], ['nl-smoke-c4', 2]]);
    none = build([], []);
  }, BUILD_TIMEOUT_MS * 2);
  afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

  it('count the entities, and the places the explorer lists', () => {
    expect(intro(some, 'entidades')).toBe('2');
    // two with coordinates, and the one linked to two descriptions
    expect(intro(some, 'lugares')).toBe('3');
  });

  it('are zero for a site without any', () => {
    expect(intro(none, 'entidades')).toBe('0');
    expect(intro(none, 'lugares')).toBe('0');
  });
});

// Version: v1.8.1
