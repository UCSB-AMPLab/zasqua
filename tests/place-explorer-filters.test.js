/**
 * Place Explorer Filter Tests
 *
 * Tests which filter groups the sidebar of the places explorer has. The
 * build leaves a filter with a single value out of `lugares-facets.json`,
 * because it cannot narrow the list, and the explorer then has no group for
 * it. The suite has no DOM, so a few stand-in elements record what
 * `renderFacets` appends.
 *
 * @version v1.8.1
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import { readFileSync } from 'fs';

const { PlaceExplorer } = createRequire(import.meta.url)('../themes/base/static/js/place-explorer.js');

const COUNTS = {
  place_type: { pueblo: 20, ciudad: 6 },
  has_coordinates: { true: 26 },
  has_authority: { true: 10, false: 16 },
};

function element() {
  const el = { children: [], textContent: '', listeners: {} };
  el.appendChild = child => el.children.push(child);
  el.addEventListener = (type, fn) => { el.listeners[type] = fn; };
  return el;
}

const text = el => el.textContent + el.children.map(text).join(' ');

// An explorer with only what renderFacets reads; each group is [title, options].
function explorer(offeredFacets, state = {}) {
  vi.stubGlobal('document', { createElement: element });
  const self = Object.create(PlaceExplorer.prototype);
  Object.assign(self, {
    offeredFacets,
    globalFilters: {},
    facetContainer: element(),
    facetGroupState: { type: true, coords: true, authority: true },
    placeTypes: { pueblo: 'Pueblo', ciudad: 'Ciudad' },
    state: { type: [], hasCoords: null, hasAuthority: null, page: 3, ...state },
    _fmt: new Intl.NumberFormat('es-CO'),
    _i18n: { facetType: 'Tipo', facetCoords: 'Coordenadas', facetCoordsOnly: 'Con coordenadas',
      facetAuthorities: 'Autoridades', facetAuthorityOnly: 'Con autoridad' },
    makeFacetGroup(title) {
      const group = element();
      group.title = title;
      group.querySelector = () => group;
      return group;
    },
    search: vi.fn(),
    updateUrl: vi.fn(),
  });
  return self;
}

const groups = self => self.facetContainer.children.map(g => [g.title, g.children.map(o => text(o).trim())]);

describe('places explorer — filter groups', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has no group for a filter the build left out, whatever the search counts', () => {
    const self = explorer(['place_type', 'has_authority']);
    self.renderFacets(COUNTS);
    expect(groups(self)).toEqual([
      ['Tipo', ['Pueblo (20)', 'Ciudad (6)']],
      ['Autoridades', ['Con autoridad (10)']],
    ]);
  });

  it('has no heading for place types when every place has the same one', () => {
    const self = explorer(['has_authority']);
    self.renderFacets({ ...COUNTS, place_type: { pueblo: 26 } });
    expect(groups(self)).toEqual([['Autoridades', ['Con autoridad (10)']]]);
  });

  it('keeps a filter of the build that no place in the results meets', () => {
    const self = explorer(['has_coordinates', 'has_authority', 'place_type']);
    self.renderFacets({ has_coordinates: { false: 2 } });
    expect(groups(self)).toEqual([
      ['Tipo', []], ['Coordenadas', ['Con coordenadas (0)']], ['Autoridades', ['Con autoridad (0)']],
    ]);
  });

  it('offers every filter when the file of counts could not be read', () => {
    const self = explorer(null);
    self.renderFacets(COUNTS);
    expect(groups(self).map(([title]) => title)).toEqual(['Tipo', 'Coordenadas', 'Autoridades']);
  });

  it.each([[1, 'hasCoords'], [2, 'hasAuthority']])('searches again when checkbox %i is ticked and unticked', (index, field) => {
    const self = explorer(null);
    self.renderFacets(COUNTS);
    const checkbox = self.facetContainer.children[index].children[0].children[0];
    expect(checkbox.checked).toBe(false);
    checkbox.checked = true;
    checkbox.listeners.change();
    expect(self.state).toMatchObject({ [field]: true, page: 1 });
    checkbox.checked = false;
    checkbox.listeners.change();
    expect(self.state[field]).toBeNull();
    expect(self.search).toHaveBeenCalledTimes(2);
    expect(self.updateUrl).toHaveBeenCalledTimes(2);
  });
});

describe('places explorer — file of counts', () => {
  it('is checked with the server on every visit', () => {
    const src = readFileSync(new URL('../themes/base/static/js/place-explorer.js', import.meta.url), 'utf8');
    expect(src).toContain("fetch('/lugares-facets.json', { cache: 'no-cache' })");
  });
});

// Version: v1.8.1
