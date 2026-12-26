/**
 * Relations between people in the entity graphs
 *
 * scripts/enrichment/document-relations.js lists each relation under the
 * description that records it; js/document-relations.js works out which
 * people, documents and links a selection lights, js/relation-paths.js
 * where the names go, and js/relation-panel.js the list beside the graph.
 * The explorer's controller and the entity page's script select a node,
 * add the related people who are missing, each through the document, and
 * never join two people directly. The browser files run here under Node
 * with stubs of force-graph and of the elements they use.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { collectEntityRelations } = require('../scripts/enrichment/entity-relations.js');
const { buildDocumentRelations } = require('../scripts/enrichment/document-relations.js');
const { derivedSources, inverseRoles } = require('../scripts/enrichment/relation-certainty.js');

const JS = path.join(__dirname, '..', 'themes', 'base', 'static', 'js');
const read = f => fs.readFileSync(path.join(JS, f), 'utf8');
const SHARED = ['relations.js', 'document-relations.js', 'relation-paths.js', 'relation-panel.js'].map(read).join('\n');
const NAMES = ['loadDocumentRelations', 'indexDocumentRelations', 'relationSelection', 'relationPathKey', 'relationLinkKey',
  'personRelationGroups', 'documentRelationRows', 'relationWords', 'relationLinkState', 'relationNodeOpacity',
  'placeRelationLabels', 'relationView', 'drawRelationLabels', 'wrapLabel', 'personRelationsElement', 'documentRelationsElement', 'redrawPanel'];
const load = (fetchStub, doc) => new Function('fetch', 'document', `${SHARED}\nreturn { ${NAMES.join(', ')} };`)(fetchStub, doc);
const lib = load(() => Promise.reject(new Error('offline')));

const GROUPS = new Map([['spouse', 'kinship'], ['parent', 'kinship'], ['child', 'kinship'], ['fiador', 'legal'], ['kin', 'otros']]);
const ENTITIES = new Map([
  ['ne-1', { display_name: 'María', gender: 'female' }],
  ['ne-2', { display_name: 'Gómez', gender: 'male' }],
  ['ne-3', { display_name: 'Ana <b>' }],
]);
const link = (entity_code, role, related_to, reference_code, relation_certainty) =>
  ({ entity_code, role, related_to, reference_code, ...(relation_certainty ? { relation_certainty } : {}) });
const build = (links, extra) => buildDocumentRelations(collectEntityRelations(links), { relationGroups: GROUPS, entityByCode: ENTITIES, ...extra });

const FORMS = {
  spouse: { byGender: { female: 'esposa', male: 'esposo' }, unrecorded: 'cónyuge', connector: 'de', lang: '' },
  parent: { byGender: { female: 'madre', male: 'padre' }, unrecorded: 'madre o padre', connector: 'de', lang: '' },
  child: { byGender: { female: 'hija', male: 'hijo' }, unrecorded: 'hija o hijo', connector: 'de', lang: '' },
  fiador: { byGender: {}, unrecorded: 'guarantor', connector: 'of', lang: 'en' },
};
const VOCAB = { forms: FORMS, labels: {}, lang: 'es' };
const everywhere = () => true;

// d1 records María's marriage to Gómez from both sides, his as the
// reciprocal, and that Ana may be their daughter; d2 the marriage again.
const LINKS = [
  link('ne-1', 'spouse', 'ne-2', 'd1'), link('ne-2', 'spouse', 'ne-1', 'd1', 'derived'),
  link('ne-3', 'child', 'ne-1', 'd1', 'doubtful'), link('ne-1', 'parent', 'ne-3', 'd1', 'doubtful'),
  link('ne-1', 'spouse', 'ne-2', 'd2'), link('ne-2', 'fiador', 'ne-3', 'd2', 'inferred'),
];
const FILE = build(LINKS);
const data = lib.indexDocumentRelations(FILE);

describe('buildDocumentRelations', () => {
  it('lists each role under each description that records it, with its certainty there', () => {
    expect(FILE.documents.d2).toEqual([
      { from: 'ne-1', to: 'ne-2', role: 'spouse', group: 'kinship' },
      { from: 'ne-2', to: 'ne-3', role: 'fiador', group: 'legal', certainty: 'inferred' },
    ]);
    expect(FILE.documents.d1).toHaveLength(4);
    expect(FILE.documents.d1.find(r => r.from === 'ne-2').certainty).toBe('derived');
    expect(FILE.people['ne-1']).toEqual({ name: 'María', gender: 'female' });
  });

  it('gives no group for "otros", marks who has no page, and leaves out a relation to oneself', () => {
    const { people, documents } = build([
      link('ne-1', 'kin', 'ne-9', 'd1'), link('ne-1', 'spouse', 'ne-1', 'd3'), link('ne-1', 'spouse', 'ne-2', 'd4'),
    ], { withoutPage: new Set(['ne-2']) });
    expect(documents.d1).toEqual([{ from: 'ne-1', to: 'ne-9', role: 'kin' }]);
    expect(documents.d3).toBeUndefined();
    expect(people['ne-9']).toEqual({ name: 'ne-9', no_page: true });
    expect(people['ne-2']).toMatchObject({ name: 'Gómez', no_page: true });
  });
});

describe('relationSelection', () => {
  const words = s => Object.fromEntries([...s.words].map(([c, r]) => [c, lib.relationWords(data, r, VOCAB)]));

  it('lights a person\'s paths through each document, with each relative\'s own role', () => {
    const s = lib.relationSelection(data, 'entity', 'ne-1', null, everywhere);
    expect([...s.people].sort()).toEqual(['ne-1', 'ne-2', 'ne-3']);
    expect([...s.docs]).toEqual(['d1', 'd2']);
    expect(s.links.has(lib.relationLinkKey('d2', 'ne-2'))).toBe(true);
    // d2 says nothing about María and Ana
    expect(s.links.has(lib.relationLinkKey('d2', 'ne-3'))).toBe(false);
    expect(words(s)).toEqual({ 'ne-2': 'Esposo ⇄', 'ne-3': 'Hija o hijo [?]' });
  });

  it('lights everyone with a relation in a document, without roles, and one path with both roles', () => {
    const s = lib.relationSelection(data, 'document', 'd1', null, everywhere);
    expect([...s.people].sort()).toEqual(['ne-1', 'ne-2', 'ne-3']);
    expect(s.words.size).toBe(0);
    const pair = lib.relationSelection(data, 'document', 'd1', lib.relationPathKey({ doc: 'd1', from: 'ne-3', to: 'ne-1' }), everywhere);
    expect([...pair.people].sort()).toEqual(['ne-1', 'ne-3']);
    expect(words(pair)).toEqual({ 'ne-3': 'Hija o hijo [?]', 'ne-1': 'Madre [?]' });
  });

  it('leaves out the documents that are not in the graph, and is empty without the file', () => {
    expect([...lib.relationSelection(data, 'entity', 'ne-1', null, d => d === 'd2').people]).toEqual(['ne-1', 'ne-2']);
    expect(lib.relationSelection(null, 'entity', 'ne-1', null, everywhere).records).toEqual([]);
  });

  it('writes an inferred role in brackets, each role once', () => {
    const inferred = data.byDocument.get('d2').filter(r => r.role === 'fiador');
    expect(lib.relationWords(data, [...inferred, ...inferred], VOCAB)).toBe('[Guarantor]');
  });
});

describe('the rows of the panel', () => {
  it('groups a person\'s relations by document, by date, undated last', () => {
    const docs = { d1: { date_start: '1584-01-01' }, d2: { date_start: '1582-01-01' } };
    expect(lib.personRelationGroups(data, 'ne-1', d => docs[d]).map(g => [g.doc, g.records.length])).toEqual([['d2', 1], ['d1', 2]]);
    expect(lib.personRelationGroups(data, 'ne-1', d => (d === 'd1' ? docs.d1 : {})).map(g => g.doc)).toEqual(['d1', 'd2']);
  });

  it('gives each relation of a document from one side only, the one it states', () => {
    expect(lib.documentRelationRows(data, 'd1').map(r => [r.from, r.role])).toEqual([['ne-1', 'spouse'], ['ne-1', 'parent']]);
    const later = lib.indexDocumentRelations(build([
      link('ne-1', 'spouse', 'ne-2', 'd1', 'derived'), link('ne-2', 'spouse', 'ne-1', 'd1'), link('ne-1', 'fiador', 'ne-2', 'd1'),
    ]));
    expect(lib.documentRelationRows(later, 'd1').map(r => [r.from, r.role])).toEqual([['ne-1', 'fiador'], ['ne-2', 'spouse']]);
  });

  it('pairs two roles only when one is the reciprocal of the other, and lists a one-sided relation for both people', () => {
    const file = build([
      link('ne-1', 'fiador', 'ne-2', 'd1'), link('ne-2', 'executor', 'ne-1', 'd1'), link('ne-2', 'debtor', 'ne-1', 'd1', 'derived'),
    ], { inverseRoles: new Map([['fiador', 'debtor'], ['debtor', 'fiador']]), relationGroups: new Map() });
    const paired = lib.indexDocumentRelations(file);
    expect(lib.documentRelationRows(paired, 'd1').map(r => r.role)).toEqual(['fiador', 'executor']);
    const [group] = lib.personRelationGroups(paired, 'ne-1', () => ({}));
    expect(group.records.map(r => [r.from, r.role])).toEqual([['ne-1', 'fiador'], ['ne-2', 'executor']]);
  });
});

describe('the pairs of a document', () => {
  const rows = (links, inverse) => build(links, { inverseRoles: new Map(inverse), relationGroups: new Map() }).documents.d1
    .map(r => `${r.from} ${r.role} ${r.side || 'alone'}`);

  it('keeps two debts apart, and roles nothing relates', () => {
    expect(rows([link('ne-1', 'creditor', 'ne-2', 'd1'), link('ne-2', 'creditor', 'ne-1', 'd1')], [['creditor', 'debtor']]))
      .toEqual(['ne-1 creditor alone', 'ne-2 creditor alone']);
    expect(rows([link('ne-1', 'kin', 'ne-2', 'd1'), link('ne-2', 'neighbor', 'ne-1', 'd1')]))
      .toEqual(['ne-1 kin alone', 'ne-2 neighbor alone']);
  });

  it('pairs the roles that name each other first', () => {
    expect(rows([
      link('ne-1', 'curador', 'ne-2', 'd1'), link('ne-1', 'tutor', 'ne-2', 'd1'), link('ne-2', 'ward', 'ne-1', 'd1', 'derived'),
    ], [['curador', 'ward'], ['tutor', 'ward'], ['ward', 'tutor']]))
      .toEqual(['ne-1 curador alone', 'ne-1 tutor listed', 'ne-2 ward other']);
  });

  it('keeps two debts apart when only the other role names an inverse', () => {
    expect(rows([link('ne-1', 'debtor', 'ne-2', 'd1'), link('ne-2', 'debtor', 'ne-1', 'd1')], [['creditor', 'debtor']]))
      .toEqual(['ne-1 debtor alone', 'ne-2 debtor alone']);
  });

  it('pairs a derived role with the one it was derived from', () => {
    const vocabulary = { relation_roles: [
      { code: 'curador', inverse: 'ward' }, { code: 'tutor', inverse: 'ward' }, { code: 'ward', inverse: 'tutor' },
    ] };
    const links = [
      link('ne-2', 'ward', 'ne-1', 'd1', 'derived'), link('ne-1', 'curador', 'ne-2', 'd1'), link('ne-1', 'tutor', 'ne-2', 'd1', 'inferred'),
    ];
    const file = buildDocumentRelations(collectEntityRelations(links, derivedSources(links, vocabulary, new Map())), {
      relationGroups: new Map(), entityByCode: ENTITIES, inverseRoles: inverseRoles(vocabulary),
    });
    expect(file.documents.d1.filter(r => r.side !== 'other').map(r => r.role).sort()).toEqual(['curador', 'tutor']);
  });

  it('lists the reading of the document, not its reciprocal, when that reading is doubtful', () => {
    const vocabulary = { relation_roles: [{ code: 'parent', inverse: 'child' }, { code: 'child', inverse: 'parent' }] };
    const links = [link('ne-1', 'parent', 'ne-2', 'd1', 'derived'), link('ne-2', 'child', 'ne-1', 'd1', 'doubtful')];
    const file = buildDocumentRelations(collectEntityRelations(links, derivedSources(links, vocabulary, new Map())), {
      relationGroups: new Map(), entityByCode: ENTITIES, inverseRoles: inverseRoles(vocabulary),
    });
    expect(file.documents.d1.map(r => [r.role, r.side])).toEqual([['parent', 'other'], ['child', 'listed']]);
    // and when the vocabulary gives the role no inverse
    const spouses = build([link('ne-1', 'spouse', 'ne-2', 'd1', 'derived'), link('ne-2', 'spouse', 'ne-1', 'd1', 'doubtful')]);
    expect(spouses.documents.d1.map(r => r.side)).toEqual(['other', 'listed']);
  });

  it('takes any text as a reference code', () => {
    expect(build([link('ne-1', 'spouse', 'ne-2', 'constructor')]).documents.constructor).toHaveLength(1);
  });

  it('lists a one-sided relation for the other person only with its document at hand', () => {
    const one = lib.indexDocumentRelations(build([link('ne-1', 'spouse', 'ne-2', 'd1')]));
    expect(lib.personRelationGroups(one, 'ne-2', () => ({ title: 'x' }))).toHaveLength(1);
    expect(lib.personRelationGroups(one, 'ne-2', () => null)).toEqual([]);
  });
});

describe('the lit graph', () => {
  const s = lib.relationSelection(data, 'entity', 'ne-1', null, d => d === 'd2');

  it('tells a lit link, one of the person\'s own and the rest, whichever way a link runs', () => {
    expect(lib.relationLinkState(s, { source: { id: 'ne-2' }, target: { id: 'd2' } })).toBe('lit');
    expect(lib.relationLinkState(s, { source: 'd2', target: 'ne-1' })).toBe('lit');
    expect(lib.relationLinkState(s, { source: 'ne-1', target: 'd7' })).toBe('own');
    expect(lib.relationLinkState(s, { source: 'ne-8', target: 'd2' })).toBe('faded');
    const none = lib.relationSelection(data, 'entity', 'ne-8', null, everywhere);
    expect(lib.relationLinkState(none, { source: 'ne-1', target: 'd2' })).toBe('');
    expect(lib.relationLinkState(null, { source: 'ne-1', target: 'd2' })).toBe('');
  });

  it('keeps the person\'s other documents and fades the rest', () => {
    const doc = id => ({ id, type: 'document' });
    expect(lib.relationNodeOpacity(s, doc('d7'), new Set(['ne-1']))).toBe(1);
    expect(lib.relationNodeOpacity(s, doc('d8'), new Set(['ne-8']))).toBeLessThan(0.3);
    expect(lib.relationNodeOpacity(s, { id: 'ne-2', type: 'entity' })).toBe(1);
    expect(lib.relationNodeOpacity(s, { id: 'ne-8', type: 'entity' })).toBeLessThan(0.3);
  });

  it('puts no name on another name or on a lit node, and keeps its place', () => {
    const labels = Array.from({ length: 9 }, (_, i) => ({
      id: `n${i}`, x: 40 * (i % 3), y: 30 * Math.floor(i / 3), r: 5, w: 90, h: 34, sides: ['below', 'right', 'left', 'above'],
    }));
    const places = lib.placeRelationLabels(labels, null);
    const boxes = labels.map(l => places.get(l.id).box);
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => expect(hit(a, b)).toBe(false)));
    const alone = { ...labels[0], sides: ['above'] };
    expect(lib.placeRelationLabels([alone], null).get('n0').side).toBe('above');
    // unless the node's own link now runs there
    const sides = ['above', 'right', 'left', 'below'];
    expect(lib.placeRelationLabels([{ ...alone, sides }], new Map([['n0', { side: 'below', out: 0 }]])).get('n0').side).toBe('above');
    expect(lib.placeRelationLabels([alone], new Map([['n0', { side: 'left', out: 0 }]])).get('n0')).toMatchObject({ side: 'left', out: 0 });
  });

  it('leaves a distant place once a near one is free, and avoids the edge of the canvas', () => {
    const label = { id: 'n0', x: 10, y: 50, r: 5, w: 60, h: 34, sides: ['below', 'right', 'left', 'above'] };
    expect(lib.placeRelationLabels([label], new Map([['n0', { side: 'below', out: 82 }]])).get('n0').out).toBe(0);
    const bounds = { x: 0, y: 0, w: 200, h: 200 };
    expect(lib.placeRelationLabels([label], null, bounds).get('n0').side).toBe('right');
    expect(lib.placeRelationLabels([label], null, { ...bounds, w: 20 }).get('n0').side).toBe('below');
  });

  it('wraps a long name at words', () => {
    expect(lib.wrapLabel('Juana, hija de Ana', 11, t => t.length)).toEqual(['Juana, hija', 'de Ana']);
  });

  it('writes each name with its role and each document\'s date', () => {
    const texts = [];
    const ctx = new Proxy({}, { get: (t, k) => (k === 'canvas' ? { width: 800, height: 600 } : k === 'getTransform' ? () => ({ a: 1, e: 300, f: 300 }) : k === 'measureText' ? x => ({ width: x.length * 6 }) : k === 'fillText' ? x => texts.push(x) : () => {}), set: () => true });
    const nodes = { 'ne-1': { id: 'ne-1', label: 'María', x: 0, y: 0 }, 'ne-2': { id: 'ne-2', label: 'Gómez', x: 90, y: 0 }, d2: { id: 'd2', x: 45, y: 40 } };
    lib.drawRelationLabels(ctx, 1, {
      selection: s, nodeOf: id => nodes[id], radiusOf: () => 5, dateOf: () => '1582', font: 'x', colors: {},
      wordsOf: r => lib.relationWords(data, r, VOCAB), places: null,
    });
    // d2 records only María's side, so nothing is written under Gómez
    expect(texts).toEqual(['María', '1582', 'Gómez']);
  });

  it('gives a view that holds the lit nodes, never closer than now', () => {
    const at = { 'ne-1': { x: 0, y: 0 }, 'ne-2': { x: 2000, y: 0 }, d2: { x: 1000, y: 100 } };
    const view = lib.relationView(s, id => at[id], 800, 560, 1);
    expect(view).toMatchObject({ x: 1000, y: 50 });
    expect(view.zoom).toBeCloseTo(650 / 2000);
    expect(lib.relationView(s, () => ({ x: 0, y: 0 }), 800, 560, 1).zoom).toBe(1);
  });
});

describe('frameRelationView', () => {
  const run = moved => {
    const timers = [];
    const { frameRelationView } = new Function('setTimeout', 'clearTimeout', `${SHARED}\nreturn { frameRelationView };`)(fn => timers.push(fn), () => {});
    const at = { x: 0, y: 0, zoom: 1 };
    const moves = [];
    const graph = {
      centerAt(x, y) { if (x === undefined) return at; Object.assign(at, { x, y }); moves.push(x); },
      zoom(z) { if (z === undefined) return at.zoom; at.zoom = z; },
    };
    let x = 10;
    frameRelationView(graph, () => ({ x: (x += 10), y: 0, zoom: 1 }));
    timers.shift()();
    if (moved) at.x += 40;
    while (timers.length) timers.shift()();
    return moves;
  };

  it('frames a selection again once the layout has settled, unless the reader has moved the graph', () => {
    expect(run(false)).toEqual([20, 30]);
    expect(run(true)).toEqual([20]);
  });
});

describe('loadDocumentRelations', () => {
  it('fetches once, and tries again after a failure', async () => {
    let calls = 0;
    const l = load(() => (++calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, json: () => Promise.resolve(FILE) })));
    expect((await l.loadDocumentRelations()).byPerson.size).toBe(0);
    expect((await l.loadDocumentRelations()).byPerson.size).toBe(3);
    await l.loadDocumentRelations();
    expect(calls).toBe(2);
  });
});

// A minimal element: what the scripts here set and read.
function element(id) {
  const el = {
    id, dataset: {}, style: {}, children: [], listeners: {}, textContent: '', innerHTML: '', className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild(c) { el.children.push(c); c.parent = el; return c; },
    remove() { if (el.parent) el.parent.children = el.parent.children.filter(c => c !== el); },
    addEventListener(type, fn) { el.listeners[type] = fn; },
    querySelector: () => null, querySelectorAll: () => [], attributes: {}, setAttribute(k, v) { el.attributes[k] = v; },
    insertAdjacentHTML() {}, getAttribute: () => null,
  };
  return el;
}
const flat = e => (e.textContent || '') + e.children.map(flat).join('');
const all = (e, cls) => e.children.flatMap(c => [...(c.className === cls ? [c] : []), ...all(c, cls)]);
const pressed = r => r.attributes['aria-pressed'];

describe('the panel', () => {
  const panel = load(() => {}, { createElement: () => element() });
  const docs = { d1: { title: 'Testamento', date: '1584', date_start: '1584-01-01' }, d2: { title: 'Petición', date: '1582', date_start: '1582-01-01' } };
  const opts = () => {
    const calls = { picked: [], documents: [] };
    return { calls, data, vocab: VOCAB, strings: { heading: 'Relaciones', certainty: { key: 'Signos' } },
      onPick: p => calls.picked.push(p), docOf: d => docs[d], dateOf: d => d.date, onDocument: d => calls.documents.push(d) };
  };

  it('lists a person\'s relations under each document, and explains the signs', () => {
    const o = opts();
    const p = panel.personRelationsElement('ne-1', o);
    expect(p.children.map(flat)).toEqual(['Relaciones', '1582 · Petición', 'Esposa de Gómez', '1584 · Testamento', 'Esposa de Gómez', 'Madre de Ana <b>', 'Signos']);
    all(p, 'relation-panel-document')[1].listeners.click();
    expect(o.calls.documents).toEqual(['d1']);
    expect(panel.personRelationsElement('ne-8', o)).toBeNull();
  });

  it('gives the keyboard focus back to the button of the same document or relation when a card is drawn again', () => {
    const focused = [];
    const button = (className, item, textContent) => ({ className, dataset: { item }, textContent, focus: () => focused.push(textContent) });
    const doc = {};
    const { redrawPanel } = load(() => {}, doc);
    const redraw = (before, at, after, same = true) => {
      const card = { now: before, querySelectorAll: () => card.now };
      doc.activeElement = before[at];
      redrawPanel(card, same, () => { card.now = after; });
      return focused.splice(0);
    };
    const [close, expand] = [button('close', undefined, 'close'), button('expand', undefined, 'expand')];
    const d1600 = button('document', 'd1', '1600 · Venta');
    // d2 gets its title and date only now, which put it first
    expect(redraw([close, d1600, button('document', 'd2', 'd2')], 2, [close, button('document', 'd2', '1584 · Dote'), d1600]))
      .toEqual(['1584 · Dote']);
    // The relations came with the second drawing, before «expand»
    expect(redraw([close, expand], 1, [close, button('row', 'r1', 'row'), expand])).toEqual(['expand']);
    // No one is left to expand; another card; the focus elsewhere
    expect(redraw([close, expand], 1, [close])).toEqual([]);
    expect(redraw([close], 0, [close], false)).toEqual([]);
    expect(redraw([close], 5, [close])).toEqual([]);
  });

  it('presses one row at a time, and none after a second click', () => {
    const o = opts();
    const rows = all(panel.documentRelationsElement('d1', o), 'relation-panel-row');
    expect(rows.map(flat)).toEqual(['María, esposa de Gómez', 'María, madre de Ana <b>']);
    rows[0].listeners.click();
    rows[1].listeners.click();
    expect(rows.map(pressed)).toEqual(['false', 'true']);
    rows[1].listeners.click();
    expect(rows.map(pressed)).toEqual(['false', 'false']);
    expect(o.calls.picked).toEqual([lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-2' }), lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-3' }), null]);
  });

  it('gives plain text for someone without a page', () => {
    const o = { ...opts(), data: lib.indexDocumentRelations(build([link('ne-1', 'spouse', 'ne-9', 'd1')])) };
    const [row] = all(panel.documentRelationsElement('d1', o), 'relation-panel-row');
    expect(flat(row)).toBe('María, esposa de ne-9');
    expect(row.listeners.click).toBeUndefined();
  });
});

const INDEX = [
  { entity_code: 'ne-1', display_name: 'María', entity_type: 'person', linked_description_count: 3 },
  { entity_code: 'ne-2', display_name: 'Gómez', entity_type: 'person', linked_description_count: 2 },
  { entity_code: 'ne-3', display_name: 'Ana', entity_type: 'person', linked_description_count: 2 },
  { entity_code: 'ne-4', display_name: 'Luis', entity_type: 'person', linked_description_count: 1 },
];
// Ana is in d2 too, without a relation to María there
const FILES = {
  '/data/document-relations.json': FILE,
  '/data/entity-index.json': INDEX,
  '/data/entity-links/ne-1.json': [
    { reference_code: 'd1', title: 'Testamento', date_expression: '1584', date_start: '1584-01-01', role: 'spouse', related_to: 'ne-2' },
    { reference_code: 'd2', title: 'Petición', date_expression: '1582', date_start: '1582-01-01', role: 'witness' },
    { reference_code: 'd3', title: 'Venta', role: 'witness' },
  ],
  '/data/doc-entities/ne-1.json': { d1: ['ne-1', 'ne-2', 'ne-3', 'ne-4'], d2: ['ne-1', 'ne-2', 'ne-3'], d3: ['ne-1'] },
};
// d9, which does not name ne-1, relates Gómez to Ana and to Luis
const ELSEWHERE = {
  ...FILES,
  '/data/document-relations.json': build([...LINKS, link('ne-2', 'spouse', 'ne-3', 'd9'), link('ne-2', 'spouse', 'ne-4', 'd9')], {
    entityByCode: new Map([...ENTITIES, ['ne-4', { display_name: 'Luis' }]]),
  }),
  '/data/entity-links/ne-2.json': [
    { reference_code: 'd1', title: 'Testamento', role: 'spouse', related_to: 'ne-1' },
    { reference_code: 'd9', title: 'Dote', role: 'spouse', related_to: 'ne-3' },
  ],
  '/data/doc-entities/ne-2.json': { d1: ['ne-1', 'ne-2', 'ne-3', 'ne-4'], d9: ['ne-2', 'ne-3', 'ne-4', 'ne-5'] },
  '/data/entity-index.json': [...INDEX, { entity_code: 'ne-5', display_name: 'Pedro', entity_type: 'person' }],
};
const ok = body => ({ ok: true, json: () => Promise.resolve(body) });
const fetchFrom = files => url => Promise.resolve(files[url] ? ok(files[url]) : { ok: false, json: () => Promise.reject(new Error(url)) });
const ELSEWHERE_INDEX = { ...FILES, '/data/entity-index.json': ELSEWHERE['/data/entity-index.json'] };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 4; i++) await tick(); };
const ends = l => [l.source, l.target].map(n => (typeof n === 'object' ? n.id : n)).sort().join(' ');

describe('the explorer graph', () => {
  function explorer() {
    const win = { zasquaThemeColor: name => name };
    const pushed = [];
    new Function('window', 'document', 'fetch', 'history', 'location', 'setTimeout', `${SHARED}\n${read('infinite-bipartite-explorer.js')}`)(
      win, { documentElement: { lang: 'es' }, getElementById: () => null }, fetchFrom(ELSEWHERE_INDEX), { pushState: s => pushed.push(s.entidad) }, { search: '' }, () => 0,
    );
    const g = new win.InfiniteBipartiteExplorer({ style: {}, dataset: { i18n: '{}', relationForms: JSON.stringify(FORMS) } });
    let drawn = { nodes: [], links: [] };
    g.graphInstance = {
      graphData(d) { if (!d) return drawn; drawn = d; return this; },
      d3ReheatSimulation() {}, graph2ScreenCoords: (x, y) => ({ x, y }), centerAt() {}, zoom: () => 1, linkCurvature(f) { return f ? this : () => 0; },
    };
    const shown = [];
    g.onEntityFocused = code => shown.push(code);
    g.onDocumentSelected = doc => shown.push(doc.id);
    return { g, shown, pushed, codes: () => drawn.nodes.map(n => n.id).sort(), links: () => drawn.links.map(ends).sort() };
  }

  it('adds a selected person\'s relatives through their documents, and joins no two people', async () => {
    const { g, shown, codes, links } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    expect(shown).toEqual(['ne-1']);
    expect(codes()).toEqual(['d1', 'd2', 'd3', 'ne-1', 'ne-2', 'ne-3']);
    // Ana's link to d2 is drawn once she is there
    expect(links()).toEqual(['d1 ne-1', 'd1 ne-2', 'd1 ne-3', 'd2 ne-1', 'd2 ne-2', 'd2 ne-3', 'd3 ne-1']);
    expect(g.graphNodes.get('d1').expandable).toBe(true);
    expect(g.hiddenEntityCount('d1')).toBe(1);
    expect(g.graphNodes.get('d2').expandable).toBe(false);
  });

  it('selects a document, narrows it to a path, and clears', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await g.handleNodeClick(g.graphNodes.get('d1'));
    expect(g.selection).toMatchObject({ type: 'document', id: 'd1' });
    expect(shown.pop()).toBe('d1');
    g.pickRelation(lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-2' }));
    expect([...g.selection.people].sort()).toEqual(['ne-1', 'ne-2']);
    g.pickRelation(null);
    expect(g.selection.people.size).toBe(3);
    g.clearSelection();
    expect(g.selection).toBeNull();
  });

  it('makes a person clicked the focal entity, and only selects the focal one again', async () => {
    const { g, pushed } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    await g.selectDocument('d1');
    await g.handleNodeClick(g.graphNodes.get('ne-1'));
    expect(g.selection).toMatchObject({ type: 'entity', id: 'ne-1' });
    expect(pushed).toEqual(['ne-1']);
    await g.handleNodeClick(g.graphNodes.get('ne-2'));
    expect(g.focalEntityCode).toBe('ne-2');
    expect(pushed).toEqual(['ne-1', 'ne-2']);
  });

  it('keeps a document selected while another person was loading', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    const loading = g.refocusOn('ne-2');
    await g.selectDocument('d1');
    await loading;
    expect(g.selection.id).toBe('d1');
    expect(shown[shown.length - 1]).toBe('d1');
  });

  it('draws one link between a person and a document, whichever was added first', async () => {
    const { g, links } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    g.addNodesToGraph([], [{ source: 'ne-2', target: 'd1', role: 'witness' }], null);
    expect(links().filter(l => l === 'd1 ne-2')).toHaveLength(1);
  });

  it('shows both people of a picked path whatever the filters', async () => {
    const { g } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    g.applyFilters({ entityTypes: new Set(), searchQuery: 'maría' });
    expect(g.graphNodes.get('ne-2')._visible).toBe(false);
    g.pickRelation(lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-2' }));
    expect(g.graphNodes.get('ne-2')._visible).toBe(true);
    g.clearSelection();
    expect(g.graphNodes.get('ne-2')._visible).toBe(false);
  });

  it('shows the card again when a path gets its people back, or there is no one left to expand', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    await g.selectDocument('d1');
    const cards = () => shown.filter(id => id === 'd1').length;
    const before = cards();
    // As a refocus prunes the people of a document it leaves
    g.graphNodes.delete('ne-2');
    g.nodeNeighbours.get('d1').delete('ne-2');
    const drawn = g.graphInstance.graphData();
    g.graphInstance.graphData({
      nodes: drawn.nodes.filter(n => n.id !== 'ne-2'), links: drawn.links.filter(l => !ends(l).includes('ne-2')),
    });
    await g._completePaths();
    expect(g.graphNodes.has('ne-2')).toBe(true);
    expect(cards()).toBe(before + 1);
    await g.expandDocument(g.graphNodes.get('d1'));
    expect(g.hiddenEntityCount('d1')).toBe(0);
    await g.expandDocument(g.graphNodes.get('d1'));
    expect(cards()).toBe(before + 3);
  });

  it('gives the panel to the new focal entity after a relation picked while it loads', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    const loading = g.refocusOn('ne-2');
    g.pickRelation(lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-2' }));
    await loading;
    expect(g.selection.id).toBe('ne-2');
    expect(shown[shown.length - 1]).toBe('ne-2');
  });

  it('gives the panel to the new focal entity after a relation picked on the card of a document open before', async () => {
    const { g } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    await g.selectDocument('d1');
    const loading = g.refocusOn('ne-2');
    g.pickRelation(lib.relationPathKey({ doc: 'd1', from: 'ne-1', to: 'ne-2' }));
    await loading;
    expect(g.selection.id).toBe('ne-2');
  });

  it('leaves the panel to a document opened again while the new focal entity loads, with its card up to date', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    await g.selectDocument('d1');
    const loading = g.refocusOn('ne-2');
    g.clearSelection();
    await g.selectDocument('d1');
    const before = shown.length;
    await loading;
    expect(g.selection.id).toBe('d1');
    expect(shown.slice(before)).toContain('d1');
    expect(shown.slice(before)).not.toContain('ne-2');
  });

  it('keeps a document selected while the new focal entity loads, with its people', async () => {
    const { g, links } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    g.pruneDistantNodes('ne-1');
    const loading = g.refocusOn('ne-3');
    await g.selectDocument('d1');
    await loading;
    await settle();
    expect(g.selection.id).toBe('d1');
    expect(links()).toEqual(expect.arrayContaining(['d1 ne-1', 'd1 ne-2']));
  });

  it('gives the panel to the new focal entity when the selected document has been pruned', async () => {
    const { g, shown } = explorer();
    await g.refocusOn('ne-1');
    await settle();
    const loading = g.refocusOn('ne-5');
    await g.selectDocument('d3');
    await loading;
    expect(g.graphNodes.has('d3')).toBe(false);
    expect(g.selection.id).toBe('ne-5');
    expect(shown[shown.length - 1]).toBe('ne-5');
  });

  it('fades nothing for a person without relations', async () => {
    const { g } = explorer();
    g.relations = lib.indexDocumentRelations(null);
    g.graphNodes.set('ne-4', { id: 'ne-4', type: 'entity' });
    await g.select('entity', 'ne-4');
    expect(lib.relationNodeOpacity(g.selection, { id: 'd9', type: 'document' })).toBe(1);
  });
});

// The entity page's script, run on ne-1's page, opened on the graph
// (?vista=red).
describe('the entity page graph', () => {
  async function page(files = FILES) {
    const els = {};
    const get = id => (els[id] = els[id] || element(id));
    get('entity-timeline').dataset.entityCode = 'ne-1';
    Object.assign(get('entity-intro').dataset, {
      entityCode: 'ne-1', entityTypeRaw: 'person',
      i18n: JSON.stringify({ focalIntro: { other: '{count}' }, connectedToSite: { one: '{count} más', other: '{count} más' }, cardRelations: 'Relaciones', deselect: 'Cerrar', expand: 'Desplegar', sharedDocsSentence: { other: 'Comparte {count} documentos' } }),
      relationForms: JSON.stringify(FORMS),
    });
    let ready;
    const doc = {
      documentElement: { lang: 'es' }, getElementById: get, querySelector: () => null, querySelectorAll: () => [],
      createElement: () => element(), createTextNode: () => element(), addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; },
    };
    let graph;
    function ForceGraph() {
      let drawn = { nodes: [], links: [] };
      const on = {};
      const force = { distance: () => force, strength: () => force };
      graph = new Proxy({}, {
        get: (t, k) => {
          if (k === 'graphData') return d => (d ? (drawn = d, graph) : drawn);
          if (k === 'd3Force') return () => force;
          if (k === 'on') return on;
          return v => { if (v !== undefined) on[k] = v; return v === undefined ? on[k] : graph; };
        },
      });
      return graph;
    }
    const win = { location: { search: '?vista=red' }, zasquaThemeColor: name => name };
    new Function('window', 'document', 'fetch', 'ForceGraph', 'ResizeObserver', 'setTimeout', `${SHARED}\n${read('entity.js')}`)(
      win, doc, fetchFrom(files), ForceGraph, class { observe() {} }, (fn, ms) => (ms ? 0 : setTimeout(fn, 0)),
    );
    await ready();
    await settle();
    await settle();
    const node = id => graph.graphData().nodes.find(n => n.id === id);
    const click = async id => { graph.on.onNodeClick(node(id)); await settle(); };
    return { get, node, click, panel: get('entity-graph-panel'), graph: () => graph,
      codes: () => graph.graphData().nodes.map(n => n.id).sort(), links: () => graph.graphData().links.map(ends).sort() };
  }

  it('is drawn without relatives until something is clicked', async () => {
    const p = await page();
    expect(p.codes()).toEqual(['d1', 'd2', 'd3', 'ne-1']);
    expect(p.panel.hidden).toBe(true);
  });

  it('lights a document clicked, adds its related people and lists its relations', async () => {
    const p = await page();
    await p.click('d1');
    expect(p.codes()).toEqual(['d1', 'd2', 'd3', 'ne-1', 'ne-2', 'ne-3']);
    expect(new Set(p.links())).toEqual(new Set(['d1 ne-1', 'd1 ne-2', 'd1 ne-3', 'd2 ne-1', 'd2 ne-2', 'd2 ne-3', 'd3 ne-1']));
    expect(all(p.panel, 'relation-panel-row').map(flat)).toContain('María, esposa de Gómez');
    const colour = (a, b) => p.graph().on.linkColor({ source: a, target: b });
    expect(colour('ne-2', 'd1')).toBe('graph-person');
    expect(colour('ne-2', 'd2')).not.toBe('graph-person');
  });

  it('expands the rest of a document from the panel', async () => {
    const p = await page();
    await p.click('d1');
    const button = all(p.panel, 'graph-tooltip-btn').pop();
    button.listeners.click();
    await settle();
    expect(p.codes()).toContain('ne-4');
    expect(p.links()).toContain('d1 ne-4');
  });

  it('opens a document of another person, whose relations and entities can all be added', async () => {
    const p = await page(ELSEWHERE);
    await p.click('d1');
    await p.click('ne-2');
    const row = name => all(p.panel, 'relation-panel-row').find(r => flat(r) === `Esposo de ${name}`);
    expect(p.codes()).not.toContain('d9');
    row('Ana <b>').listeners.click();
    await settle();
    expect(p.codes()).toContain('d9');
    expect(p.codes()).not.toContain('ne-4');
    row('Luis').listeners.click();
    await settle();
    expect(p.links()).toEqual(expect.arrayContaining(['d9 ne-2', 'd9 ne-3', 'd9 ne-4']));
    await p.click('d9');
    all(p.panel, 'graph-tooltip-btn').pop().listeners.click();
    await settle();
    expect(p.links()).toContain('d9 ne-5');
    // Gómez is in d1, d2 and d9; María in the first two
    await p.click('ne-2');
    expect(p.panel.innerHTML).toContain('Comparte 2 documentos');
  });

  it('empties the panel and the paths with its close button', async () => {
    const p = await page();
    await p.click('ne-1');
    expect(p.panel.hidden).toBe(false);
    all(p.panel, 'selected-entity-close entity-graph-panel-close').pop().listeners.click();
    expect(p.panel.hidden).toBe(true);
    expect(p.graph().on.linkColor({ source: 'ne-2', target: 'd1' })).toBe('graph-link');
  });
});

// Version: v1.8.0
