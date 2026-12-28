/**
 * Facet List Window Tests
 *
 * Tests the window that "View all" opens in the entities explorer, with every
 * value of a filter that has too many for the sidebar. The suite has no DOM,
 * so a few stand-in elements record what the explorer appends.
 *
 * @version v1.8.1
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

const { EntityExplorer } = createRequire(import.meta.url)('../themes/base/static/js/entity-explorer.js');

function element() {
  const el = { children: [], className: '', textContent: '', listeners: {}, focus: vi.fn(), attributes: {}, isConnected: true, remove: vi.fn() };
  el.setAttribute = (key, value) => { el.attributes[key] = value; };
  el.appendChild = child => el.children.push(child);
  el.addEventListener = (type, fn) => { el.listeners[type] = fn; };
  Object.defineProperty(el, 'innerHTML', { set: () => { el.children = []; } });
  return el;
}

const all = (el, name) => [el, ...el.children.flatMap(child => all(child, name))].filter(e => e.className === name);
const text = el => el.textContent + el.children.map(text).join(' ');

function open(activeValues = []) {
  const body = element();
  const opener = element();
  const listeners = {};
  const target = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type, fn) => { if (listeners[type] === fn) delete listeners[type]; },
  };
  vi.stubGlobal('document', { ...target, createElement: element, activeElement: opener, querySelectorAll: () => [], body });
  vi.stubGlobal('window', target);
  const self = Object.create(EntityExplorer.prototype);
  Object.assign(self, {
    _fmt: new Intl.NumberFormat('es-CO'), _coll: new Intl.Collator('es-CO'),
    _i18n: { facetModalSearch: 'Buscar', noResults: 'Sin resultados' }, handleFilterChange: vi.fn(),
  });
  self.openFacetModal('Función', 'primary_function', [['Notario', 12345], ['Alcalde', 3], ['Oidor', 0]], activeValues, value => value);
  return { self, body, opener, listeners };
}

describe('entities explorer — window with every value of a filter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists the values that have results, by name, with their counts', () => {
    const { body } = open(['Notario']);
    const options = all(body, 'facet-option');
    expect(options.map(option => text(option).trim())).toEqual(['Alcalde (3)', 'Notario (12.345)']);
    expect(options.map(option => option.children[0].checked)).toEqual([false, true]);
  });

  it('narrows the list to the text typed', () => {
    const { body } = open();
    const [input] = all(body, 'facet-modal-search');
    input.value = 'nota';
    input.listeners.input();
    expect(all(body, 'facet-option').map(option => text(option).trim())).toEqual(['Notario (12.345)']);
  });

  it('filters by a value when it is ticked', () => {
    const { self, body } = open();
    const [checkbox] = all(body, 'facet-option')[0].children;
    checkbox.checked = true;
    checkbox.listeners.change();
    expect(self.handleFilterChange).toHaveBeenCalledWith('primary_function', 'Alcalde', true);
  });

  it('has one value ticked at a time, also after the list is narrowed', () => {
    const { body } = open(['Notario']);
    const boxes = () => all(body, 'facet-option').map(option => option.children[0]);
    const [first, second] = boxes();
    first.checked = true;
    first.listeners.change();
    expect([first.checked, second.checked]).toEqual([true, false]);
    const [input] = all(body, 'facet-modal-search');
    input.value = 'a';
    input.listeners.input();
    expect(boxes().map(box => box.checked)).toEqual([true, false]);
    input.value = 'nota';
    input.listeners.input();
    expect(boxes().map(box => box.checked)).toEqual([false]);
  });

  it.each([
    ['Escape', ({ listeners }) => listeners.keydown({ key: 'Escape' })],
    ['the close button', ({ body }) => all(body, 'facet-modal-close')[0].listeners.click()],
    ['a click outside', ({ body }) => { const [overlay] = body.children; overlay.listeners.click({ target: overlay }); }],
    ["the browser's Back", ({ listeners }) => listeners.popstate()],
  ])('closes with %s, leaves no listener and gives the focus back', (_name, act) => {
    const opened = open();
    act(opened);
    expect(opened.body.children[0].remove).toHaveBeenCalledTimes(1);
    expect(opened.listeners).toEqual({});
    expect(opened.opener.focus).toHaveBeenCalledTimes(1);
  });
});

// Version: v1.8.1
