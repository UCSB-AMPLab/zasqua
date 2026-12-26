/**
 * The timeline card on the entity page
 *
 * entity.js draws one card per description from the entity's links shard:
 * a badge per role key, a relation phrase per role and other party, the
 * name as written on the card, and the honorifics, attributes, roles as
 * written and notes in the «Más datos» fold. The helpers that decide this
 * sit between the `timeline-card:start/end` markers and use roleKey from
 * the `role-counts` block and the phrase helpers in relations.js; this
 * test lifts both blocks out and runs them under Node after relations.js. The phrase follows relation-phrase.html, which builds the
 * same phrase on the description page.
 *
 * @version v1.8.0
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const JS = path.join(__dirname, '..', 'themes', 'base', 'static', 'js');
const SRC = fs.readFileSync(path.join(JS, 'entity.js'), 'utf8');
// The phrase helpers, which the page loads before entity.js
const RELATIONS = fs.readFileSync(path.join(JS, 'relations.js'), 'utf8');

function block(marker) {
  const m = SRC.match(new RegExp(`// ${marker}:start\\n([\\s\\S]*?)// ${marker}:end`));
  if (!m) throw new Error(`no ${marker} block in entity.js`);
  return m[1];
}

const { timelineCards, relationPhraseParts, timelineCardFields, firstUpper, dateSortKey, descriptionCount } = new Function(
  `${RELATIONS}\n${block('role-counts')}\n${block('timeline-card')}\nreturn { timelineCards, relationPhraseParts, timelineCardFields, firstUpper, dateSortKey, descriptionCount };`,
)();

// The renderer, with the page globals entity.js reads off #entity-intro
// stubbed: labels, strings, forms, attributes and the gender.
function renderer(globals) {
  const stubs = `
    var _entityI18n = ${JSON.stringify(globals.i18n)};
    var _entityRoleLabels = ${JSON.stringify(globals.labels)};
    var _entityRelationForms = ${JSON.stringify(globals.forms)};
    var _entityLinkAttributes = ${JSON.stringify(globals.attributes)};
    var _entityName = 'María';
    var _entityGender = ${JSON.stringify(globals.gender)};
    function _pageLocale() { return 'es'; }
    function markDate(text) { return text; }
    function formatDate(text) { return text; }
    function escapeHtml(str) {
      if (str === null || str === undefined || str === '') return '';
      return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }`;
  const render = new Function(`${stubs}\n${RELATIONS}\n${block('role-counts')}\n${block('timeline-card')}\n${block('timeline-render')}\nreturn renderTimeline;`)();
  return (links, active) => { const el = { innerHTML: '' }; render(el, links, active); return el.innerHTML; };
}

const FORMS = {
  spouse: { byGender: { female: 'esposa', male: 'esposo' }, unrecorded: 'cónyuge', connector: 'de', lang: '' },
  heir: { byGender: {}, unrecorded: 'heredero', connector: 'de', lang: '' },
  ward: { byGender: { female: 'ward' }, unrecorded: 'ward', connector: 'of', lang: 'en' },
};

const doc = (ref, extra = {}) => ({ reference_code: ref, title: `Título ${ref}`, date_start: '1580-01-01', ...extra });

describe('timelineCards', () => {
  const links = [
    doc('d1', { role: 'mentioned' }),
    doc('d2', { role: 'witness' }),
    doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez de Cifuentes' }),
    doc('d1', { role: 'subject' }),
    { role: 'mentioned' },
  ];

  it('gathers the links to one description into one card, in shard order', () => {
    const cards = timelineCards(links, null);
    expect(cards.map(c => c.reference_code)).toEqual(['d1', 'd2']);
    expect(cards[0].links.map(l => l.role)).toEqual(['mentioned', 'spouse', 'subject']);
    expect(cards[0].first).toEqual({ reference_code: 'd1', title: 'Título d1', date_start: '1580-01-01' });
  });

  it('keeps a card one of whose links passes the filter, with all its links', () => {
    const cards = timelineCards(links, new Set(['rel:spouse']));
    expect(cards.map(c => c.reference_code)).toEqual(['d1']);
    expect(cards[0].links).toHaveLength(3);
    // The document role with the same code does not match the relation key
    expect(timelineCards([doc('d3', { role: 'spouse' })], new Set(['rel:spouse']))).toEqual([]);
  });

  it('lets an empty filter through and matches a link without a role as unknown', () => {
    expect(timelineCards(links, new Set())).toHaveLength(2);
    expect(timelineCards([doc('d4', {})], new Set(['unknown']))).toHaveLength(1);
  });
});

describe('relationPhraseParts', () => {
  it('takes the form for the gender, else the unrecorded form', () => {
    expect(relationPhraseParts(FORMS, 'spouse', 'female', 'Gómez', 'es')).toEqual({ form: 'esposa', connector: 'de', name: 'Gómez', lang: '' });
    expect(relationPhraseParts(FORMS, 'spouse', '', 'Gómez', 'es').form).toBe('cónyuge');
    expect(relationPhraseParts(FORMS, 'spouse', 'other', 'Gómez', 'es').form).toBe('cónyuge');
    expect(relationPhraseParts(FORMS, 'heir', 'male', 'Gómez', 'es').form).toBe('heredero');
  });

  it('contracts «de El» to «del» in Spanish only', () => {
    expect(relationPhraseParts(FORMS, 'heir', '', 'El Colegio Mayor', 'es')).toMatchObject({ connector: 'del', name: 'Colegio Mayor' });
    expect(relationPhraseParts(FORMS, 'heir', '', 'El Colegio Mayor', 'es-CO')).toMatchObject({ connector: 'del', name: 'Colegio Mayor' });
    expect(relationPhraseParts(FORMS, 'heir', '', 'El Colegio Mayor', 'en')).toMatchObject({ connector: 'de', name: 'El Colegio Mayor' });
    // Forms from another language follow that language, not the site's
    expect(relationPhraseParts(FORMS, 'ward', '', 'El Colegio', 'es')).toEqual({ form: 'ward', connector: 'of', name: 'El Colegio', lang: 'en' });
  });

  it('gives null without forms or a name, and reads no inherited key', () => {
    expect(relationPhraseParts(FORMS, 'godmother', 'female', 'Ana', 'es')).toBeNull();
    expect(relationPhraseParts(FORMS, 'spouse', 'female', '', 'es')).toBeNull();
    expect(relationPhraseParts(FORMS, 'constructor', '', 'Ana', 'es')).toBeNull();
    expect(relationPhraseParts(FORMS, 'spouse', 'constructor', 'Ana', 'es').form).toBe('cónyuge');
  });
});

describe('timelineCardFields', () => {
  const card = {
    links: [
      doc('d1', { role: 'Mentioned', name_as_recorded: 'doña María de Monsalve', honorific: 'doña', attributes: { age: 'menor de edad' } }),
      doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez de Cifuentes', role_raw: 'mujer legítima del capitán Gómez de Cifuentes', role_note: 'Con licencia de su marido.' }),
      doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez de Cifuentes', honorific: 'doña', attributes: { age: 'menor de edad', office: 'vecina' } }),
      doc('d1', { role: 'spouse' }),
    ],
  };

  it('gives one badge key per role key and one phrase per role and other party', () => {
    const f = timelineCardFields(card, FORMS, 'female', 'es');
    expect(f.keys).toEqual(['mentioned', 'rel:spouse', 'spouse']);
    expect(f.phrases).toEqual([{ form: 'esposa', connector: 'de', name: 'Gómez de Cifuentes', lang: '', code: 'ne-2' }]);
  });

  it('gathers the values as written, honorifics, attributes and notes once each', () => {
    const f = timelineCardFields(card, FORMS, 'female', 'es');
    expect(f.names).toEqual(['doña María de Monsalve']);
    expect(f.rolesAsWritten).toEqual(['mujer legítima del capitán Gómez de Cifuentes']);
    expect(f.honorifics).toEqual(['doña']);
    expect(f.notes).toEqual(['Con licencia de su marido.']);
    expect({ ...f.attributes }).toEqual({ age: ['menor de edad'], office: ['vecina'] });
  });

  it('shows a relation without forms only as its badge', () => {
    const f = timelineCardFields({ links: [doc('d1', { role: 'godmother', related_to: 'ne-3', related_name: 'Ana' })] }, FORMS, 'female', 'es');
    expect(f.keys).toEqual(['rel:godmother']);
    expect(f.phrases).toEqual([]);
  });

  it('keeps an attribute key that is an inherited property name', () => {
    const f = timelineCardFields({ links: [doc('d1', { role: 'witness', attributes: JSON.parse('{"__proto__": "x", "constructor": "y"}') })] }, FORMS, '', 'es');
    expect(Object.keys(f.attributes).sort()).toEqual(['__proto__', 'constructor']);
  });
});

describe('cards, dates and counts', () => {
  it('takes each description field from the first link that has it', () => {
    const [card] = timelineCards([
      { reference_code: 'd1', role: 'witness' },
      { reference_code: 'd1', role: 'mentioned', title: 'Juicio', date_expression: '1580', date_start: '1580-01-01', date_certainty: 'approximate' },
    ], null);
    expect(card.first).toEqual({ reference_code: 'd1', title: 'Juicio', date_expression: '1580', date_start: '1580-01-01', date_certainty: 'approximate' });
  });

  it('sorts years before the common era in time order', () => {
    expect(dateSortKey('-0100-01-01')).toBeLessThan(dateSortKey('-0044-03-15'));
    expect(dateSortKey('-0044-03-15')).toBeLessThan(dateSortKey('0012-01-01'));
    expect(dateSortKey('1580')).toBeLessThan(dateSortKey('1580-02-01'));
    expect(dateSortKey('')).toBeNull();
    expect(dateSortKey(undefined)).toBeNull();
  });

  it('counts each description once', () => {
    expect(descriptionCount([{ reference_code: 'd1' }, { reference_code: 'd1' }, { reference_code: 'd2' }, {}])).toBe(2);
  });
});

describe('renderTimeline', () => {
  const render = renderer({
    i18n: { timelineMore: 'Más datos', asRecorded: 'Como figura en el documento:', noDateLabel: 'Sin fecha', timelineFilteredEmpty: 'Nada' },
    labels: { mentioned: 'Mencionado', 'rel:spouse': 'Cónyuge de…' },
    forms: FORMS,
    attributes: [{ key: 'age', label: 'Edad', lang: '' }, { key: 'office', label: 'Office', lang: 'en' }],
    gender: 'female',
  });
  const links = [
    doc('d2', { role: 'mentioned', date_start: '1600-01-01', date_expression: '1600' }),
    { reference_code: 'd9', role: 'mentioned', title: 'Sin fecha <b>' },
    doc('d1', { role: 'mentioned', date_expression: '1579', date_start: '1579-01-01', name_as_recorded: 'doña María', honorific: 'doña' }),
    doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez <i>de</i> Cifuentes', date_start: '1579-01-01',
      role_raw: 'mujer legítima', role_note: 'Con licencia.', attributes: { age: 'menor', office: 'vecina' } }),
    doc('d3', { role: 'spouse', related_to: 'ne-2', date_start: '-0044-01-01' }),
  ];
  const entries = html => html.split('<div class="timeline-entry').slice(1);

  it('draws one card per description, in date order, the undated last', () => {
    const html = render(links, null);
    const order = entries(html).map(e => e.match(/timeline-ref">([^<]*)/)[1]);
    expect(order).toEqual(['d3', 'd1', 'd2', 'd9']);
    expect(html.indexOf('Sin fecha</div>')).toBeLessThan(html.indexOf('timeline-ref">d9'));
    expect(entries(html).pop()).toContain('timeline-entry-last');
  });

  it('names a person without a page in plain text', () => {
    const html = render([doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Juana <b>', related_no_page: true })], null);
    expect(html).toContain('<p class="timeline-relation">Esposa de Juana &lt;b&gt;</p>');
    expect(html).not.toContain('/ne-2/');
  });

  it('puts badges, the phrase and the name as written on the card, and the rest in the fold', () => {
    const card = entries(render(links, null)).find(e => e.includes('timeline-ref">d1'));
    expect(card.match(/timeline-role-badge">([^<]*)/g)).toEqual(['timeline-role-badge">Mencionado', 'timeline-role-badge">Cónyuge de…']);
    expect(card).toContain('<p class="timeline-relation">Esposa de <a href="/ne-2/">Gómez &lt;i&gt;de&lt;/i&gt; Cifuentes</a></p>');
    const [onCard, fold] = card.split('<details class="timeline-details">');
    expect(onCard).toContain('Como figura en el documento: <q>doña María</q>');
    expect(fold).toContain('<summary>Más datos');
    expect(fold).toContain('<div class="timeline-meta">doña</div>');
    expect(fold).toContain('<span class="timeline-attr-label">Edad</span>menor');
    expect(fold).toContain('<span class="timeline-attr-label" lang="en">Office</span>vecina');
    expect(fold).toContain('<q>mujer legítima</q>');
    expect(fold).toContain('<div class="timeline-note">Con licencia.</div>');
  });

  it('links a description without a title by its reference code', () => {
    expect(render([{ reference_code: 'd7', role: 'mentioned' }], null)).toContain('<a href="/d7/" class="timeline-title">d7</a>');
  });

  it('says beside the badges that a description may not be about the entity', () => {
    const draw = renderer({
      i18n: { attribution: { probable: 'atribución probable', possible: 'atribución posible' } },
      labels: { mentioned: 'Mencionado' }, forms: FORMS, attributes: [], gender: 'female',
    });
    const at = (attribution_certainty, role = 'mentioned') => ({ reference_code: 'd1', title: 'Carta', role, attribution_certainty });
    expect(draw([at('possible'), at('probable')], null)).toContain('Mencionado</span> <span class="timeline-attribution">atribución probable</span><a');
    expect(draw([at('possible', '')], null)).toContain('<p class="timeline-attribution">Atribución posible</p>');
    expect(draw([at('possible'), at(null)], null)).not.toContain('timeline-attribution');
  });

  it('draws no fold without content, and escapes the title', () => {
    const html = render(links, null);
    expect(entries(html).find(e => e.includes('timeline-ref">d2'))).not.toContain('<details');
    expect(html).toContain('Sin fecha &lt;b&gt;');
    expect(html).not.toContain('<b>');
  });

  it('keeps a whole card when one of its links passes the filter', () => {
    const html = render(links, new Set(['rel:spouse']));
    expect(entries(html).map(e => e.match(/timeline-ref">([^<]*)/)[1])).toEqual(['d3', 'd1']);
    expect(render(links, new Set(['witness']))).toContain('Nada');
  });
});

describe('firstUpper', () => {
  it('capitalises the first letter only', () => {
    expect(firstUpper('esposa de')).toBe('Esposa de');
    expect(firstUpper('ñapa')).toBe('Ñapa');
    expect(firstUpper('')).toBe('');
  });
});

describe('certainty on the timeline', () => {
  const certainty = { doubtful: 'Lectura dudosa', key: 'clave' };
  const render = renderer({ i18n: { certainty }, labels: {}, forms: FORMS, attributes: [], gender: 'female' });
  const spouse = extra => doc('d1', { role: 'spouse', related_to: 'ne-2', related_name: 'Gómez', ...extra });

  it('marks a doubtful phrase and explains the signs after the cards', () => {
    const html = render([spouse({ relation_certainty: 'doubtful' }), doc('d2', { role: 'mentioned' })], null);
    expect(html).toMatch(/Gómez<\/a><abbr class="cert-sign cert-sign-q" title="Lectura dudosa"/);
    expect(html.endsWith('<p class="cert-key">clave</p>')).toBe(true);
  });

  it('marks nothing when another link of the card states the relation', () => {
    expect(render([spouse({ relation_certainty: 'doubtful' }), spouse({})], null)).not.toContain('cert-');
  });

  it('keeps the sign outside a phrase in another language', () => {
    const html = render([doc('d1', { role: 'ward', related_to: 'ne-2', related_name: 'Ana', relation_certainty: 'doubtful' })], null);
    expect(html).toMatch(/<span lang="en">Ward of <a [^>]*>Ana<\/a><\/span><abbr/);
  });
});

// Version: v1.8.0
