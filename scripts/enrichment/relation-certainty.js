'use strict';

/**
 * How certain a relation between two people is
 *
 * This module deals with `relation_certainty`, which each relation link
 * carries for its own side: null when the document states the relation,
 * `doubtful` for a doubtful reading, `inferred` when the cataloguer
 * inferred it, and `derived` when the role is the reciprocal of the one
 * the other person holds, the only one the document gives.
 *
 * `derivedSources(entityLinks, vocabulary, genderByCode)` runs in
 * precompute-links and finds, for each derived link, the link it was
 * derived from: the other person's link to the same description that
 * names this person and whose role is the reciprocal of this one. The
 * reciprocal is read from vocabulary.json `relation_roles[].inverse` on
 * either side, because it is not always mutual (`curador` gives `ward`,
 * and `ward` gives `tutor`), and a pair where both sides name each other
 * is preferred. The result maps the link to `{ role, gender?, doubtful? }`,
 * from which the pages write «En el documento: Marina Gutiérrez, suegra
 * de Francisco Tordehumos». A link with no such partner, or whose partner
 * is itself derived or inferred and so not in the document, has no entry,
 * and its sign says only that the role is reciprocal.
 *
 * `mergeCertainty(links)` gives the one certainty of several links that
 * record the same relation in one description: none when any of them is
 * stated, else the first one's. `agreedCertainty(items)` gives the one
 * certainty of a relation line over its descriptions, or null when they
 * differ, in which case the sign goes on each description. The browser
 * has its own copies of both in themes/base/static/js/relations.js.
 *
 * @version v1.8.0
 */

const CERTAINTIES = new Set(['doubtful', 'inferred', 'derived']);

const codeOf = v => (typeof v === 'string' ? v.trim() : '');
const roleOf = link => codeOf(link.role).toLowerCase();

/** The certainty a link carries, or '' when it is stated or not a known value. */
function certaintyOf(link) {
  return link && CERTAINTIES.has(link.relation_certainty) ? link.relation_certainty : '';
}

/** Relation role → the role on the other side, from vocabulary.json. */
function inverseRoles(vocabulary) {
  const inverse = new Map();
  for (const r of (vocabulary && vocabulary.relation_roles) || []) {
    if (r && r.code && r.inverse) inverse.set(String(r.code).toLowerCase(), String(r.inverse).toLowerCase());
  }
  return inverse;
}

/**
 * @param {object[]} entityLinks — entity_links.json
 * @param {object|null} vocabulary — vocabulary.json
 * @param {Map<string, string>} genderByCode — entity code → gender code
 * @returns {Map<object, {role: string, gender?: string, doubtful?: true}>}
 */
function derivedSources(entityLinks, vocabulary, genderByCode) {
  const inverse = inverseRoles(vocabulary);
  const key = (ref, from, to) => JSON.stringify([ref, from, to]);
  const sides = new Map();
  const derived = [];
  for (const link of entityLinks || []) {
    if (!link || !link.reference_code || !codeOf(link.related_to)) continue;
    if (certaintyOf(link) === 'derived') derived.push(link);
    const k = key(link.reference_code, link.entity_code, codeOf(link.related_to));
    if (!sides.has(k)) sides.set(k, []);
    sides.get(k).push(link);
  }
  const out = new Map();
  for (const link of derived) {
    const role = roleOf(link);
    const partners = new Map();
    for (const p of sides.get(key(link.reference_code, codeOf(link.related_to), link.entity_code)) || []) {
      if (!partners.has(roleOf(p))) partners.set(roleOf(p), []);
      partners.get(roleOf(p)).push(p);
    }
    // A role is in the document when its links, taken together as on the
    // partner's own phrase, are stated or a doubtful reading
    const inDocument = [...partners].map(([r, links]) => ({ role: r, reading: mergeCertainty(links).certainty }))
      .filter(p => p.reading === '' || p.reading === 'doubtful');
    const gives = p => inverse.get(p.role) === role;
    const given = p => inverse.get(role) === p.role;
    const source = inDocument.find(p => gives(p) && given(p)) || inDocument.find(p => gives(p) || given(p));
    if (!source) continue;
    const gender = genderByCode.get(codeOf(link.related_to));
    out.set(link, {
      role: source.role,
      ...(gender ? { gender } : {}),
      ...(source.reading === 'doubtful' ? { doubtful: true } : {}),
    });
  }
  return out;
}

/** `{ certainty, derived_from? }` of links recording one relation in one description. */
function mergeCertainty(links) {
  if (links.some(l => !certaintyOf(l))) return { certainty: '' };
  const first = links[0];
  const certainty = certaintyOf(first);
  return certainty === 'derived' && first.derived_from
    ? { certainty, derived_from: first.derived_from } : { certainty };
}

/**
 * How certain it is that a description's links to one person or place are
 * about them: '' when any link is certain or has an unknown value, else the
 * surer of the values recorded.
 *
 * @param {object[]} links — one person's or place's links in one description
 * @returns {''|'probable'|'possible'}
 */
function attributionOf(links) {
  const values = links.map(l => String(l.attribution_certainty || '').trim().toLowerCase());
  if (!values.length || values.some(v => v !== 'probable' && v !== 'possible')) return '';
  return values.includes('probable') ? 'probable' : 'possible';
}

/**
 * @param {{certainty: string, derived_from?: object}[]} items — one per description
 * @returns {{certainty: string, derived_from?: object}|null} null when they differ
 */
function agreedCertainty(items) {
  if (!items.length || items.some(i => i.certainty !== items[0].certainty)) return items.length ? null : { certainty: '' };
  const certainty = items[0].certainty;
  const from = JSON.stringify(items[0].derived_from);
  const same = items[0].derived_from && items.every(i => JSON.stringify(i.derived_from) === from);
  return same ? { certainty, derived_from: items[0].derived_from } : { certainty };
}

module.exports = { inverseRoles, derivedSources, mergeCertainty, agreedCertainty, certaintyOf, attributionOf };

// Version: v1.8.0
