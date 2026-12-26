/**
 * Relations in the entities explorer
 *
 * relations.js groups an entity's links shard into one line per relation
 * role and other party; the selected-entity card in entity-explorer.js
 * lists up to five of those lines, each name refocusing the graph, and
 * links to the Relaciones section of the entity page beyond five. The
 * graph's hover tooltips (infinite-bipartite-explorer.js) give an
 * entity's relation count from entity-index.json and, on a document, the
 * focal entity's relations recorded in it, at most three, then
 * «y {count} más». The browser files run here under Node, with the few
 * DOM calls they make stubbed.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const JS = path.join(__dirname, '..', 'themes', 'base', 'static', 'js');
const RELATIONS = fs.readFileSync(path.join(JS, 'relations.js'), 'utf8');
const EXPLORER = fs.readFileSync(path.join(JS, 'entity-explorer.js'), 'utf8');
const GRAPH = fs.readFileSync(path.join(JS, 'infinite-bipartite-explorer.js'), 'utf8');

const { relationLines, documentRelationLines, relationLineParts, relationGroupRank } = new Function(
  `${RELATIONS}\nreturn { relationLines, documentRelationLines, relationLineParts, relationGroupRank };`,
)();

// The role groups the page receives (vocab roleGroupFilter)
const GROUPS = [
  { id: 'spiritual', members: ['rel:godmother'] },
  { id: 'kinship', members: ['spouse', 'heir', 'rel:spouse', 'rel:heir'] },
  { id: 'guardianship', members: ['rel:ward'] },
];
const LABELS = { tutor: { text: 'Tutor', lang: '' }, curator: { text: 'curator', lang: 'en' } };

const FORMS = {
  spouse: { byGender: { female: 'esposa', male: 'esposo' }, unrecorded: 'cónyuge', connector: 'de', lang: '' },
  heir: { byGender: {}, unrecorded: 'heredero', connector: 'de', lang: '' },
  godmother: { byGender: { female: 'madrina', male: 'padrino' }, unrecorded: 'madrina o padrino', connector: 'de', lang: '' },
  ward: { byGender: {}, unrecorded: 'ward', connector: 'of', lang: 'en' },
};

const rel = (ref, role, related_to, related_name, date_start = '1580-01-01') =>
  ({ reference_code: ref, role, related_to, related_name, date_start });

describe('relationLines', () => {
  it('makes one line per role and other party, counting each description once', () => {
    const lines = relationLines([
      rel('d1', 'spouse', 'ne-2', 'Gómez de Cifuentes'),
      rel('d1', 'spouse', 'ne-2', 'Gómez de Cifuentes'),
      rel('d2', 'Spouse', 'ne-2', 'Gómez de Cifuentes'),
      rel('d2', 'heir', 'ne-2', 'Gómez de Cifuentes'),
      { reference_code: 'd3', role: 'plaintiff' },
    ]);
    expect(lines).toEqual([
      { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez de Cifuentes', count: 2 },
      { role: 'heir', related_to: 'ne-2', related_name: 'Gómez de Cifuentes', count: 1 },
    ]);
  });

  it('orders lines by their earliest description, undated last, then by code', () => {
    const lines = relationLines([
      rel('d1', 'heir', 'ne-9', 'Nueve', null),
      rel('d2', 'heir', 'ne-3', 'Tres', '1600-01-01'),
      rel('d3', 'heir', 'ne-3', 'Tres', '1550-05-01'),
      rel('d4', 'heir', 'ne-4', 'Cuatro', '1560-01-01'),
      rel('d5', 'heir', 'ne-1', 'Uno', null),
      rel('d6', 'heir', 'ne-5', 'Cinco', '-0044-03-15'),
    ]);
    expect(lines.map(l => l.related_to)).toEqual(['ne-5', 'ne-3', 'ne-4', 'ne-1', 'ne-9']);
  });

  it('leaves out links with a blank other party, no role or no description, and falls back to the code for the name', () => {
    const lines = relationLines([
      rel('d1', 'spouse', '  ', 'X'),
      rel('d1', '', 'ne-2', 'X'),
      rel('', 'spouse', 'ne-2', 'X'),
      rel('d2', 'spouse', ' ne-7 ', undefined),
    ]);
    expect(lines).toEqual([{ role: 'spouse', related_to: 'ne-7', related_name: 'ne-7', count: 1 }]);
  });

  it('orders by role group first, as the Relaciones section does, with roles in no group last', () => {
    const lines = relationLines([
      rel('d1', 'spouse', 'ne-2', 'Gómez', '1601-01-01'),
      rel('d2', 'kin', 'ne-8', 'Ocho', '1500-01-01'),
      rel('d3', 'godmother', 'ne-2', 'Gómez', '1605-01-01'),
      rel('d4', 'ward', 'ne-3', 'Ana', '1400-01-01'),
      rel('d5', 'heir', 'ne-4', 'Luis', '1590-01-01'),
    ], relationGroupRank(GROUPS));
    expect(lines.map(l => l.role)).toEqual(['godmother', 'heir', 'spouse', 'ward', 'kin']);
  });

  it('marks a line whose other party has no page', () => {
    const [line] = relationLines([rel('d1', 'spouse', 'ne-2', 'Juana'), { ...rel('d2', 'spouse', 'ne-2', 'Juana'), related_no_page: true }]);
    expect(line).toEqual({ role: 'spouse', related_to: 'ne-2', related_name: 'Juana', count: 2, no_page: true });
  });

  it('gives the lines of one description', () => {
    const shard = [rel('d1', 'spouse', 'ne-2', 'Gómez'), rel('d2', 'heir', 'ne-3', 'Ana')];
    expect(documentRelationLines(shard, 'd2').map(l => l.related_to)).toEqual(['ne-3']);
    expect(documentRelationLines(shard, 'd9')).toEqual([]);
  });
});

describe('relationLineParts', () => {
  it('takes the form for the gender, and reads a role without forms as its code', () => {
    expect(relationLineParts(FORMS, { role: 'spouse', related_name: 'Gómez' }, 'female', 'es'))
      .toEqual({ form: 'esposa', connector: 'de', name: 'Gómez', lang: '' });
    expect(relationLineParts(FORMS, { role: 'kin', related_name: 'Gómez' }, 'female', 'es'))
      .toEqual({ form: 'kin', connector: '', name: 'Gómez', lang: '' });
  });

  it('reads a role without forms as its standalone label, in its language, as the entity page does', () => {
    expect(relationLineParts(FORMS, { role: 'tutor', related_name: 'Gómez' }, '', 'es', LABELS))
      .toEqual({ form: 'Tutor', connector: '', name: 'Gómez', lang: '' });
    expect(relationLineParts(FORMS, { role: 'curator', related_name: 'Gómez' }, '', 'es', LABELS))
      .toEqual({ form: 'curator', connector: '', name: 'Gómez', lang: 'en' });
  });
});

// A minimal element: what renderFocalRelations sets and reads.
function el(tag) {
  return {
    tag, className: '', textContent: '', innerHTML: '', children: [], listeners: {}, dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild(c) { this.children.push(c); return c; },
    insertAdjacentHTML(where, html) { this.children[where === 'afterbegin' ? 'unshift' : 'push']({ html, className: '', textContent: '' }); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute() {},
  };
}
// The host of the selected-entity card, which highlightEntity fills
let focalCardHost = el('div');
const fakeDocument = {
  createElement: el,
  documentElement: { lang: 'es' },
  getElementById: id => (id === 'focal-entity-card' ? focalCardHost : null),
};

const EntityExplorer = new Function('document', `${RELATIONS}\n${EXPLORER}\nreturn EntityExplorer;`)(fakeDocument);

function card(shard, gender) {
  const selected = [];
  const self = {
    _i18n: { cardRelations: 'Relaciones', cardRelationsAll: 'Ver todas en la ficha' },
    _relationForms: FORMS,
    _fmt: new Intl.NumberFormat('es'),
    onEntitySelected: code => selected.push(code),
  };
  const wrap = EntityExplorer.prototype.renderFocalRelations.call(self, 'ne-1', { gender }, shard);
  return { wrap, selected };
}

describe('certainty in the selected-entity card', () => {
  const row = (reference_code, relation_certainty) => ({ reference_code, role: 'spouse', related_to: 'ne-2', related_name: 'Gómez', relation_certainty });
  const html = shard => card(shard, 'female').wrap.children.flatMap(c => [c, ...c.children]);

  it('marks a line whose descriptions agree and explains the signs', () => {
    const parts = html([row('d1', 'doubtful'), row('d2', 'doubtful')]);
    expect(parts.some(p => p.html && p.html.includes('[?]'))).toBe(true);
    expect(parts.some(p => p.className === 'cert-key')).toBe(true);
  });

  it('marks nothing when they differ', () => {
    const parts = html([row('d1', 'doubtful'), row('d2', null)]);
    expect(parts.some(p => p.html || p.className === 'cert-key')).toBe(false);
  });
});

// The card drawn by highlightEntity, the path the graph's focus callback
// takes, on a controller with the state the constructor would set
function highlighted(meta, shard) {
  focalCardHost = el('div');
  const self = Object.assign(Object.create(EntityExplorer.prototype), {
    _i18n: { cardRelations: 'Relaciones', cardRelationsAll: 'Ver todas en la ficha', linkedDocLabel: { one: 'documento', other: 'documentos' } },
    _relationForms: FORMS,
    _relationLabels: LABELS,
    _roleGroups: GROUPS,
    _roleLabels: {},
    _roleGroupLabels: {},
    entityTypeLabels: { person: 'Persona' },
    _fmt: new Intl.NumberFormat('es'),
    _pr: new Intl.PluralRules('es'),
    container: { querySelector: () => null, querySelectorAll: () => [] },
  });
  self.highlightEntity('ne-1', meta, shard);
  const wrap = focalCardHost.children.find(c => c.className === 'selected-entity-relations');
  return wrap ? wrap.children.filter(c => c.className === 'selected-entity-relation').map(r => r.children.map(c => c.textContent).join('')) : null;
}

describe('a result card', () => {
  const doc = { ...fakeDocument, createTextNode: text => ({ textContent: text, children: [] }) };
  const Explorer = new Function('document', `${RELATIONS}\n${EXPLORER}\nreturn EntityExplorer;`)(doc);
  const flat = n => (n.textContent || '') + (n.children || []).map(flat).join('');
  const render = meta => flat(Explorer.prototype.renderResultCard.call({
    _i18n: { thinLabel: 'Ficha breve', resultDocCount: {} }, entityTypeLabels: { person: 'Persona' },
    _plural: (dict, n) => `Asociado a ${n} documentos`,
  }, { url: '/ne-1/', meta: { title: 'Francisco López', entity_type: 'person', linked_count: '2', ...meta } }));

  it('marks a record known only from a relation', () => {
    expect(render({ thin: 'true' })).toBe('Francisco LópezPersonaAsociado a 2 documentos · Ficha breve');
    expect(render({})).toBe('Francisco LópezPersonaAsociado a 2 documentos');
  });
});

describe('the selected-entity card', () => {
  it('names a person without a page in plain text', () => {
    const { wrap, selected } = card([
      { ...rel('d1', 'spouse', 'ne-2', 'Juana'), related_no_page: true },
      rel('d2', 'heir', 'ne-3', 'Ana', '1590-01-01'),
    ], 'male');
    const names = wrap.children.filter(c => c.className === 'selected-entity-relation').map(r => r.children[1]);
    expect(names.map(n => [n.tag, n.textContent])).toEqual([['span', 'Juana'], ['button', 'Ana']]);
    expect(names[0].listeners.click).toBeUndefined();
    names[1].listeners.click();
    expect(selected).toEqual(['ne-3']);
  });

  it('is drawn by highlightEntity in the order of the role groups, with the gender from the metadata', () => {
    const shard = [
      rel('d1', 'spouse', 'ne-2', 'Gómez de Cifuentes', '1601-01-01'),
      rel('d2', 'godmother', 'ne-2', 'Gómez de Cifuentes', '1605-01-01'),
      { reference_code: 'd3', role: 'plaintiff' },
    ];
    expect(highlighted({ label: 'María', entity_type: 'person', gender: 'female', linked_count: 3 }, shard))
      .toEqual(['Madrina de Gómez de Cifuentes · 1', 'Esposa de Gómez de Cifuentes · 1']);
  });

  it('reads a relation role without forms as its standalone label, in its language', () => {
    focalCardHost = el('div');
    expect(highlighted({ label: 'María', entity_type: 'person' }, [rel('d1', 'curator', 'ne-2', 'Gómez')])).toEqual(['Curator Gómez · 1']);
    const row = focalCardHost.children.find(c => c.className === 'selected-entity-relations').children[1];
    expect(row.children[0].lang).toBe('en');
  });

  it('is drawn when the graph has no metadata for the entity', () => {
    expect(highlighted(null, [rel('d1', 'spouse', 'ne-2', 'Gómez')])).toEqual(['Cónyuge de Gómez · 1']);
  });

  it('lists the relations, each name refocusing the graph on the other party', () => {
    const { wrap, selected } = card([rel('d1', 'spouse', 'ne-2', 'Gómez de Cifuentes'), rel('d2', 'spouse', 'ne-2', 'Gómez de Cifuentes')], 'female');
    expect(wrap.className).toBe('selected-entity-relations');
    expect(wrap.children[0].textContent).toBe('Relaciones');
    const row = wrap.children[1];
    expect(row.children.map(c => c.textContent)).toEqual(['Esposa de ', 'Gómez de Cifuentes', ' · 2']);
    row.children[1].listeners.click();
    expect(selected).toEqual(['ne-2']);
    expect(wrap.children).toHaveLength(2);
  });

  it('uses the unrecorded form without a gender and marks a phrase in another language', () => {
    const { wrap } = card([rel('d1', 'spouse', 'ne-2', 'Gómez'), rel('d1', 'ward', 'ne-3', 'Ana', '1500-01-01')], '');
    expect(wrap.children[1].children[0]).toMatchObject({ textContent: 'Ward of ', lang: 'en' });
    expect(wrap.children[2].children[0].textContent).toBe('Cónyuge de ');
  });

  it('shows five lines and then links to the Relaciones section of the page', () => {
    const shard = Array.from({ length: 7 }, (_, i) => rel(`d${i}`, 'heir', `ne-${10 + i}`, `Persona ${i}`, `16${10 + i}-01-01`));
    const { wrap } = card(shard, 'male');
    const rows = wrap.children.filter(c => c.className === 'selected-entity-relation');
    expect(rows).toHaveLength(5);
    expect(rows[0].children[1].textContent).toBe('Persona 0');
    const all = wrap.children[wrap.children.length - 1];
    expect(all).toMatchObject({ className: 'selected-entity-relations-all', href: '/ne-1/#relaciones', textContent: 'Ver todas en la ficha' });
  });

  it('is left out when the entity has no relations', () => {
    expect(card([{ reference_code: 'd1', role: 'plaintiff' }], 'female').wrap).toBeNull();
  });
});

// The graph controller, with the DOM it touches at construction stubbed.
function graph(i18n, env = {}) {
  const win = {};
  const doc = { documentElement: { lang: 'es' }, getElementById: () => null };
  const fetchStub = env.fetch || (() => Promise.reject(new Error('no network in this test')));
  const historyStub = env.history || { pushState() {} };
  new Function('window', 'document', 'fetch', 'history', `${RELATIONS}\n${GRAPH}`)(win, doc, fetchStub, historyStub);
  const g = new win.InfiniteBipartiteExplorer({ dataset: { i18n: JSON.stringify(i18n), relationForms: JSON.stringify(FORMS) } });
  g.tooltipEl = { innerHTML: '', style: {}, classList: { add() {}, remove() {} } };
  g.positionTooltip = () => {};
  return g;
}

const GRAPH_I18N = {
  linkedDocs: { one: '{count} documento vinculado', other: '{count} documentos vinculados' },
  relationCount: { one: '{count} relación registrada', other: '{count} relaciones registradas' },
  moreRelations: 'y {count} más',
};

describe('the graph tooltips', () => {
  it('give an entity its relation count from the index, and nothing when it has none', () => {
    const g = graph(GRAPH_I18N);
    g.entityMeta.set('ne-1', { label: 'María de Monsalve', relation_count: 1 });
    g.showEntityHoverTooltip({ id: 'ne-1', label: 'María de Monsalve', linked_count: 5 });
    expect(g.tooltipEl.innerHTML).toContain('<div class="graph-tooltip-relation">1 relación registrada</div>');
    g.entityMeta.set('ne-2', { label: 'Gómez', relation_count: 3 });
    g.showEntityHoverTooltip({ id: 'ne-2', label: 'Gómez', linked_count: 70 });
    expect(g.tooltipEl.innerHTML).toContain('3 relaciones registradas');
    g.entityMeta.set('ne-3', { label: 'Ana' });
    g.showEntityHoverTooltip({ id: 'ne-3', label: 'Ana', linked_count: 1 });
    expect(g.tooltipEl.innerHTML).not.toContain('graph-tooltip-relation');
  });

  it('give a document the focal entity relations recorded in it, at most three, then «y {count} más»', () => {
    const g = graph(GRAPH_I18N);
    g.focalEntityCode = 'ne-1';
    g.entityMeta.set('ne-1', { label: 'María de Monsalve', gender: 'female' });
    g.shardCache.set('ne-1', [
      rel('d1', 'spouse', 'ne-2', 'Gómez de Cifuentes'),
      rel('d1', 'heir', 'ne-3', 'El Colegio Mayor'),
      rel('d1', 'heir', 'ne-4', 'Ana <Ruiz>'),
      rel('d1', 'heir', 'ne-5', 'Luis'),
      rel('d1', 'heir', 'ne-6', 'Pedro'),
      rel('d2', 'spouse', 'ne-7', 'Otro'),
    ]);
    g.showDocumentHoverTooltip({ reference_code: 'd1', title: 'Juicio' });
    const lines = g.tooltipEl.innerHTML.match(/<div class="graph-tooltip-relation[^"]*">[^]*?<\/div>/g);
    expect(lines).toEqual([
      '<div class="graph-tooltip-relation">María de Monsalve, esposa de Gómez de Cifuentes</div>',
      '<div class="graph-tooltip-relation">María de Monsalve, heredero del Colegio Mayor</div>',
      '<div class="graph-tooltip-relation">María de Monsalve, heredero de Ana &lt;Ruiz&gt;</div>',
      '<div class="graph-tooltip-relation graph-tooltip-relation--more">y 2 más</div>',
    ]);
    g.showDocumentHoverTooltip({ reference_code: 'd2', title: 'Otro juicio' });
    expect(g.tooltipEl.innerHTML).toContain('María de Monsalve, esposa de Otro');
    g.showDocumentHoverTooltip({ reference_code: 'd9', title: 'Sin relaciones' });
    expect(g.tooltipEl.innerHTML).not.toContain('graph-tooltip-relation');
  });
});

describe('the graph controller', () => {
  const jsonResponse = data => Promise.resolve({ ok: true, json: () => Promise.resolve(data) });

  it('reads the index again after a failed load, so gender and relation count reach the card', async () => {
    let calls = 0;
    const g = graph(GRAPH_I18N, {
      fetch: () => (++calls === 1 ? Promise.reject(new Error('offline')) : jsonResponse([
        { entity_code: 'ne-1', display_name: 'María de Monsalve', entity_type: 'person', linked_description_count: 2, gender: 'female', relation_count: 1 },
      ])),
    });
    expect((await g.fetchEntityMeta('ne-1')).label).toBe('ne-1');
    expect(g.entityMeta.has('ne-1')).toBe(false);
    expect(await g.fetchEntityMeta('ne-1')).toMatchObject({ label: 'María de Monsalve', gender: 'female', relation_count: 1 });
  });

  it('names a node by the qualified name, and a phrase about the person by the bare one', async () => {
    const g = graph(GRAPH_I18N, { fetch: () => jsonResponse([
      { entity_code: 'ne-1', display_name: 'Juana', qualified_name: 'Juana, hija de Ana de Lugo', entity_type: 'person', linked_description_count: 2, thin: true },
    ]) });
    expect(await g.fetchEntityMeta('ne-1')).toMatchObject({ label: 'Juana, hija de Ana de Lugo', name: 'Juana', thin: true });
    g.focalEntityCode = 'ne-1';
    g.shardCache.set('ne-1', [rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    g.showDocumentHoverTooltip({ reference_code: 'd1', title: 'Juicio' });
    expect(g.tooltipEl.innerHTML).toContain('>Juana, cónyuge de Gómez<');
  });

  it('gives a document tooltip a role without forms by its standalone label, marked with its language', () => {
    const g = graph(GRAPH_I18N, {});
    g._relationLabels = LABELS;
    g.focalEntityCode = 'ne-1';
    g.entityMeta.set('ne-1', { label: 'María' });
    g.shardCache.set('ne-1', [rel('d1', 'curator', 'ne-2', 'Gómez')]);
    g.showDocumentHoverTooltip({ reference_code: 'd1', title: 'Juicio' });
    expect(g.tooltipEl.innerHTML).toContain('María, <span lang="en">curator</span> Gómez');
  });

  it('leaves the card and the address to the later of two overlapping refocuses', async () => {
    const pending = {};
    const pushed = [];
    const focused = [];
    const g = graph(GRAPH_I18N, {
      fetch: url => new Promise(resolve => { pending[url] = () => resolve({ ok: true, json: () => Promise.resolve([rel('d1', 'spouse', 'ne-2', 'Gómez')]) }); }),
      history: { pushState: (state, title, url) => pushed.push(url) },
    });
    g.entityIndexMap = new Map([
      ['ne-A', { entity_code: 'ne-A', display_name: 'A', entity_type: 'person' }],
      ['ne-B', { entity_code: 'ne-B', display_name: 'B', entity_type: 'person', gender: 'female' }],
    ]);
    g.graphNodes.set('ne-A', {});
    g.graphNodes.set('ne-B', {});
    Object.assign(g, {
      dismissTooltip() {}, pruneDistantNodes() {}, loadDocEntitiesShard: () => Promise.resolve(),
      buildFocalBipartite: () => ({ docNodes: [], docEdges: [] }), addNodesToGraph() {}, computeHopDistances() {},
      onEntityFocused: (code, meta) => focused.push([code, meta.gender]),
    });
    const a = g.refocusOn('ne-A');
    const b = g.refocusOn('ne-B');
    pending['/data/entity-links/ne-B.json']();
    await b;
    pending['/data/entity-links/ne-A.json']();
    await a;
    expect(g.focalEntityCode).toBe('ne-B');
    expect(focused).toEqual([['ne-B', 'female']]);
    expect(pushed).toEqual(['?entidad=ne-B']);
  });

  // A controller whose shard fetches the test answers one by one
  function racing(indexMap) {
    const queue = [];
    const pushed = [];
    const focused = [];
    const g = graph(GRAPH_I18N, {
      fetch: url => new Promise((resolve, reject) => queue.push({ url, ok: data => resolve({ ok: true, json: () => Promise.resolve(data) }), fail: () => reject(new Error('offline')) })),
      history: { pushState: (state, title, url) => pushed.push(url) },
    });
    if (indexMap) g.entityIndexMap = indexMap;
    Object.assign(g, {
      dismissTooltip() {}, pruneDistantNodes() {}, loadDocEntitiesShard: () => Promise.resolve(),
      buildFocalBipartite: () => ({ docNodes: [], docEdges: [] }), addNodesToGraph() {}, computeHopDistances() {},
      onEntityFocused: (code, meta, shard) => focused.push({ code, meta, n: shard.length }),
    });
    return { g, queue, pushed, focused };
  }

  it('drops an earlier refocus to the same entity, so its failed fetch does not empty the card', async () => {
    const { g, queue, pushed, focused } = racing(new Map([['ne-A', { entity_code: 'ne-A', display_name: 'A', entity_type: 'person' }]]));
    g.graphNodes.set('ne-A', {});
    g.graphNodes.set('ne-B', {});
    const first = g.refocusOn('ne-A');
    g.refocusOn('ne-B');
    const second = g.refocusOn('ne-A');
    // The shard of A is not cached yet, so both A refocuses fetch it
    const [a1, , a2] = queue;
    a2.ok([rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    await second;
    a1.fail();
    await first;
    expect(g.shardCache.get('ne-A')).toHaveLength(1);
    expect(pushed).toEqual(['?entidad=ne-A']);
    expect(focused.map(f => [f.code, f.n])).toEqual([['ne-A', 1]]);
    // and the node drawn before the index loaded takes its label and type
    expect(g.graphNodes.get('ne-A')).toMatchObject({ label: 'A', entity_type: 'person' });
  });

  it('empties the graph for an entity the index leaves out, at the first load and on Back', async () => {
    const { g, queue, pushed, focused } = racing(new Map([['ne-A', { entity_code: 'ne-A', display_name: 'A', entity_type: 'person' }]]));
    const missing = [];
    let drawn = null;
    g.onEntityMissing = code => missing.push(code);
    g.graphInstance = { graphData(d) { if (d) drawn = d; return drawn || { nodes: [], links: [] }; }, centerAt() {}, zoom: () => 1, d3ReheatSimulation() {} };
    const first = g.loadEntity('ne-thin');
    queue[0].fail();
    expect(await first).toBe(false);
    expect([missing, g.focalEntityCode]).toEqual([['ne-thin'], null]);

    g.graphNodes.set('ne-A', { id: 'ne-A', type: 'entity' });
    // the node a failed index load had drawn for the missing one
    g.graphNodes.set('ne-thin', { id: 'ne-thin', type: 'entity' });
    const a = g.refocusOn('ne-A');
    queue[1].ok([rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    await a;
    await g.refocusOn('ne-thin', { fromHistory: true });
    expect([g.focalEntityCode, g.graphNodes.size, drawn]).toEqual([null, 0, { nodes: [], links: [] }]);
    expect(pushed).toEqual(['?entidad=ne-A']);
    expect(focused.map(f => f.code)).toEqual(['ne-A']);
    expect(missing).toEqual(['ne-thin', 'ne-thin']);
  });

  it('expands a document without the codes the index leaves out, and leaves the card to a pending refocus', async () => {
    const { g, focused } = racing(new Map([['ne-A', { entity_code: 'ne-A' }], ['ne-B', { entity_code: 'ne-B', display_name: 'B' }]]));
    const added = [];
    g.addNodesToGraph = (nodes, edges) => added.push([nodes.map(n => n.id), edges.map(e => e.target)]);
    const doc = { id: 'd1', type: 'document', reference_code: 'd1' };
    g.graphNodes.set('ne-A', { id: 'ne-A' });
    g.graphNodes.set('d1', doc);
    g.docEntitiesMap.set('d1', ['ne-A', 'ne-B', 'ne-none']);
    g.focalEntityCode = g._drawnFocal = 'ne-A';
    await g.expandDocument(doc);
    expect(added).toEqual([[['ne-B'], ['ne-B']]]);
    expect(focused.map(f => f.code)).toEqual(['ne-A']);
    g.focalEntityCode = 'ne-B';
    await g.expandDocument(doc);
    expect(focused).toHaveLength(1);
  });

  it('counts the shard\'s descriptions and keeps the code as label when the index fails to load', async () => {
    const { g, queue, focused } = racing(null);
    g.graphNodes.set('ne-A', { label: 'ne-A', entity_type: 'person' });
    const done = g.refocusOn('ne-A');
    queue[0].ok([rel('d1', 'spouse', 'ne-2', 'Gómez'), rel('d2', 'heir', 'ne-3', 'Ana')]);
    await Promise.resolve();
    // the index request, after the shard
    await new Promise(r => setTimeout(r, 0));
    queue[1].fail();
    await done;
    expect(focused[0].meta).toMatchObject({ label: 'ne-A', linked_count: 2 });
    expect(g.entityMeta.has('ne-A')).toBe(false);
  });

  it('leaves the graph to a refocus that overtakes the initial load, and prunes only for the latest refocus', async () => {
    const { g, queue, pushed, focused } = racing(new Map([
      ['ne-A', { entity_code: 'ne-A', display_name: 'A', entity_type: 'person' }],
      ['ne-B', { entity_code: 'ne-B', display_name: 'B', entity_type: 'person' }],
    ]));
    const added = [];
    const pruned = [];
    g.addNodesToGraph = nodes => added.push(...nodes.map(n => n.id));
    g.pruneDistantNodes = code => pruned.push(code);
    g.graphNodes.set('ne-B', {});
    const initial = g.loadEntity('ne-A');
    const refocus = g.refocusOn('ne-B');
    queue[1].ok([rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    await refocus;
    queue[0].ok([rel('d9', 'heir', 'ne-3', 'Ana')]);
    expect(await initial).toBe(false);
    expect(added).not.toContain('ne-A');
    expect(g.shardCache.has('ne-A')).toBe(false);
    expect(pruned).toEqual(['ne-B']);
    expect(pushed).toEqual(['?entidad=ne-B']);
    expect(focused.map(f => f.code)).toEqual(['ne-B']);
  });

  it('gives the card the shard\'s count whenever the index has no record', () => {
    const g = graph(GRAPH_I18N, {});
    g.shardCache.set('ne-A', [rel('d1', 'spouse', 'ne-2', 'Gómez'), rel('d1', 'heir', 'ne-3', 'Ana'), rel('d2', 'heir', 'ne-3', 'Ana')]);
    expect(g._focusMeta('ne-A')).toEqual({ label: 'ne-A', entity_type: 'person', linked_count: 2 });
    g.entityMeta.set('ne-A', { label: 'A', entity_type: 'person', gender: 'female', relation_count: 2, linked_count: 0 });
    expect(g._focusMeta('ne-A')).toMatchObject({ label: 'A', gender: 'female', relation_count: 2, linked_count: 2 });
  });

  it('shares a pending sidecar fetch between two refocuses to the same focal', async () => {
    let resolveSidecar;
    const g = graph(GRAPH_I18N, {
      fetch: () => new Promise(r => { resolveSidecar = () => r({ ok: true, json: () => Promise.resolve({ d1: ['ne-A', 'ne-2'] }) }); }),
    });
    const first = g.loadDocEntitiesShard('ne-A');
    const second = g.loadDocEntitiesShard('ne-A');
    expect(second).toBe(first);
    let settled = false;
    second.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    resolveSidecar();
    await second;
    expect(g.docEntitiesMap.get('d1')).toEqual(['ne-A', 'ne-2']);
  });

  it('prunes only after the last await, so a refocus overtaken while the index retries prunes nothing', async () => {
    const { g, queue } = racing(null);
    const pruned = [];
    g.pruneDistantNodes = code => pruned.push(code);
    g.shardCache.set('ne-B', [rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    const b = g.refocusOn('ne-B');
    await new Promise(r => setTimeout(r, 0));
    // B waits for the index; the user returns to A meanwhile
    g.shardCache.set('ne-A', []);
    g.graphNodes.set('ne-A', {});
    const a = g.refocusOn('ne-A');
    queue.forEach(q => q.fail());
    await Promise.all([a, b]);
    expect(pruned).toEqual(['ne-A']);
  });

  it('gives the focal card the index record once a later call has loaded the index', () => {
    const g = graph(GRAPH_I18N, {});
    g.shardCache.set('ne-A', [rel('d1', 'spouse', 'ne-2', 'Gómez')]);
    g.graphNodes.set('ne-A', { label: 'ne-A', entity_type: 'person' });
    expect(g._focusMeta('ne-A')).not.toHaveProperty('gender');
    g.entityIndexMap = new Map([['ne-A', { entity_code: 'ne-A', display_name: 'María', entity_type: 'corporate_body', gender: 'female', relation_count: 1 }]]);
    expect(g._focusMeta('ne-A')).toMatchObject({ label: 'María', gender: 'female', relation_count: 1, linked_count: 1 });
    expect(g.graphNodes.get('ne-A')).toMatchObject({ label: 'María', entity_type: 'corporate_body' });
  });

  it('adds no history entry for a refocus that Back or Forward asked for', async () => {
    const { g, queue, pushed, focused } = racing(new Map([['ne-B', { entity_code: 'ne-B', display_name: 'B', entity_type: 'person' }]]));
    g.graphNodes.set('ne-B', {});
    const done = g.refocusOn('ne-B', { fromHistory: true });
    queue[0].ok([]);
    await done;
    expect(pushed).toEqual([]);
    expect(focused.map(f => f.code)).toEqual(['ne-B']);
  });

  it('lets Back overtake a click still loading the same entity, so the click pushes no entry', async () => {
    const { g, queue, pushed } = racing(null);
    g.graphNodes.set('ne-A', {});
    g.shardCache.set('ne-A', []);
    // The click waits on the index; Back to an entry naming A arrives meanwhile
    const click = g.refocusOn('ne-A');
    await new Promise(r => setTimeout(r, 0));
    g._onPopState({ state: { entidad: 'ne-A' } });
    await new Promise(r => setTimeout(r, 0));
    queue.forEach(q => q.fail());
    await click;
    await new Promise(r => setTimeout(r, 0));
    queue.forEach(q => q.fail());
    await new Promise(r => setTimeout(r, 0));
    expect(pushed).toEqual([]);
  });

  it('keeps the focal role filter when Back refocuses on the entity already drawn, and clears it for another', async () => {
    const { g, queue } = racing(new Map([
      ['ne-A', { entity_code: 'ne-A', display_name: 'A', entity_type: 'person' }],
      ['ne-B', { entity_code: 'ne-B', display_name: 'B', entity_type: 'person' }],
    ]));
    g.graphNodes.set('ne-A', {});
    g.graphNodes.set('ne-B', {});
    g.shardCache.set('ne-A', []);
    g.shardCache.set('ne-B', []);
    await g.refocusOn('ne-A');
    g.focalRoleFilter = new Set(['witness']);
    await g.refocusOn('ne-A', { fromHistory: true });
    expect([...g.focalRoleFilter]).toEqual(['witness']);
    await g.refocusOn('ne-B');
    expect(g.focalRoleFilter.size).toBe(0);
    expect(queue).toHaveLength(0);
  });

  it('applies the type filter again when a recovered node changes type', () => {
    const g = graph(GRAPH_I18N, {});
    g.shardCache.set('ne-C', []);
    g.graphNodes.set('ne-C', { id: 'ne-C', type: 'entity', label: 'ne-C', entity_type: 'person' });
    g.applyFilters({ entityTypes: new Set(['person']), searchQuery: '' });
    expect(g.graphNodes.get('ne-C')._visible).not.toBe(false);
    g.entityIndexMap = new Map([['ne-C', { entity_code: 'ne-C', display_name: 'Colegio', entity_type: 'corporate_body' }]]);
    g._focusMeta('ne-C');
    expect(g.graphNodes.get('ne-C')._visible).toBe(false);
  });

  it('finds a node by the bare name as well as the qualified one', () => {
    const g = graph(GRAPH_I18N, {});
    g.graphNodes.set('ne-Y', { id: 'ne-Y', type: 'entity', label: 'Isabel, hija de Ana', entity_type: 'person' });
    g.entityMeta.set('ne-Y', { label: 'Isabel, hija de Ana', name: 'Ysabel' });
    for (const [query, visible] of [['ysabel', true], ['hija de', true], ['pedro', false]]) {
      g.applyFilters({ entityTypes: new Set(), searchQuery: query });
      expect(g.graphNodes.get('ne-Y')._visible).toBe(visible);
    }
  });

  it('applies the filters again once a refocus has drawn its entity', async () => {
    const { g } = racing(new Map([['ne-P', { entity_code: 'ne-P', display_name: 'Popayán', entity_type: 'place' }]]));
    g.shardCache.set('ne-P', []);
    g.graphNodes.set('ne-P', { id: 'ne-P', type: 'entity', label: 'ne-P', entity_type: 'person' });
    g.applyFilters({ entityTypes: new Set(['place']), searchQuery: '' });
    expect(g.graphNodes.get('ne-P')._visible).toBe(false);
    await g.refocusOn('ne-P');
    expect(g.graphNodes.get('ne-P')).toMatchObject({ entity_type: 'place' });
    expect(g.graphNodes.get('ne-P')._visible).not.toBe(false);
  });
});
