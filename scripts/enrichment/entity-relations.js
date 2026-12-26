'use strict';

const { mergeCertainty, agreedCertainty } = require('./relation-certainty.js');

/**
 * Relations of each person across descriptions
 *
 * This module deals with the Relaciones section of the entity page: for
 * each person, one line per relation role and other party, with the
 * descriptions that record it. A link is a relation when it carries
 * `related_to`, whatever its role code, since some codes are both document
 * roles and relation roles.
 *
 * `collectEntityRelations(entityLinks)` runs in precompute-links over the
 * export's links and returns a map from entity code to lines
 * `{ role, related_to, docs }`, where `docs` holds each description once
 * (`reference_code`, `title`, `date_expression`, `date_start`,
 * `date_certainty`), by `date_start`, then reference code, with undated
 * descriptions last. Two links with the same role and other party in one
 * description, such as two `wife` links, make one line with one
 * description, whose fields come from the first link that has each. Lines
 * are ordered by their first description's date. A link without a
 * reference code is left out. Each description also carries how certain
 * the relation is there (`certainty`, with `derived_from` when known; see
 * relation-certainty.js), left out when the document states it.
 *
 * `attachRelations(relations, ctx)` runs in generate-content and gives each
 * line what the page needs and the lookup does not carry: the relation
 * role's `group` from vocabulary.json `relation_roles` ('' for none or
 * "otros", the catch-all the vocab partial also reads as none), the other party's
 * display name (`related_name`), whether the other party has a page in
 * this build (`related_has_page`, from `ctx.pageCodes`, which DEV_LIMIT
 * can shorten), the year shown before each description, whether the
 * description has a page in this build (`has_page`, from
 * `ctx.descPageCodes`), and the count. A description's title, dates and
 * date certainty that no link carried are taken from descriptions.json
 * (`ctx.descByCode`), and the descriptions and lines are sorted again.
 * When every description of a line has the same certainty it moves to the
 * line, for the sign on the phrase; otherwise each description keeps its own.
 * The template groups the lines by role group and builds the
 * phrase in the site language.
 *
 * @version v1.8.0
 */

// A sortable number for an ISO date, year first, so that "-0100" comes
// before "-0044"; undated descriptions sort after dated ones.
function dateKey(doc) {
  const m = typeof doc.date_start === 'string' && doc.date_start.match(/^(-?)(\d+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!m) return Infinity;
  const year = Number(m[2]) * (m[1] ? -1 : 1);
  return year * 10000 + Number(m[3] || 0) * 100 + Number(m[4] || 0);
}

function byDateThenCode(a, b) {
  const da = dateKey(a);
  const db = dateKey(b);
  if (da !== db) return da < db ? -1 : 1;
  return String(a.reference_code) < String(b.reference_code) ? -1 : String(a.reference_code) > String(b.reference_code) ? 1 : 0;
}

// Lines by their first description's date, then the other party's code.
function byFirstDate(a, b) {
  const fa = a.docs[0] ? dateKey(a.docs[0]) : Infinity;
  const fb = b.docs[0] ? dateKey(b.docs[0]) : Infinity;
  if (fa !== fb) return fa < fb ? -1 : 1;
  return a.related_to < b.related_to ? -1 : a.related_to > b.related_to ? 1 : 0;
}

// The fields a link carries about its description; a later link in the
// same description fills those an earlier one left empty.
function docFields(link) {
  const out = {};
  if (link.title) out.title = link.title;
  if (link.date_expression) out.date_expression = link.date_expression;
  if (typeof link.date_start === 'string' && link.date_start) out.date_start = link.date_start;
  if (typeof link.date_certainty === 'string' && link.date_certainty) out.date_certainty = link.date_certainty;
  return out;
}

/**
 * @param {object[]} entityLinks — entity_links.json
 * @param {Map<object, object>} [sources] — derivedSources' result
 * @returns {Object<string, object[]>}
 */
function collectEntityRelations(entityLinks, sources = new Map()) {
  const byEntity = new Map();
  for (const link of entityLinks || []) {
    if (!link || !link.entity_code || typeof link.related_to !== 'string' || !link.related_to.trim()) continue;
    const role = String(link.role || '').trim().toLowerCase();
    if (!role) continue;
    if (!link.reference_code) continue;
    const related = link.related_to.trim();
    if (!byEntity.has(link.entity_code)) byEntity.set(link.entity_code, new Map());
    const lines = byEntity.get(link.entity_code);
    const key = JSON.stringify([role, related]);
    if (!lines.has(key)) lines.set(key, { role, related_to: related, docs: new Map(), records: new Map() });
    const { docs, records } = lines.get(key);
    if (!records.has(link.reference_code)) records.set(link.reference_code, []);
    records.get(link.reference_code).push({ relation_certainty: link.relation_certainty, derived_from: sources.get(link) });
    const fields = docFields(link);
    if (!docs.has(link.reference_code)) {
      docs.set(link.reference_code, { reference_code: link.reference_code, title: '', date_expression: '', date_start: null, ...fields });
    } else {
      const doc = docs.get(link.reference_code);
      for (const [k, v] of Object.entries(fields)) if (!doc[k]) doc[k] = v;
    }
  }
  const withCertainty = line => [...line.docs.values()].map(doc => {
    const merged = mergeCertainty(line.records.get(doc.reference_code));
    return merged.certainty ? { ...doc, ...merged } : doc;
  });
  const out = {};
  for (const [code, lines] of byEntity) {
    out[code] = [...lines.values()]
      .map(line => ({ role: line.role, related_to: line.related_to, docs: withCertainty(line).sort(byDateThenCode) }))
      .sort(byFirstDate);
  }
  return out;
}

// A relation role's group as the page groups it: "otros" is the catch-all
// for roles in no group, as the vocab partial reads it, so a role the
// vocabulary puts there is listed with the ungrouped lines.
function lineGroup(group) {
  return group && group !== 'otros' ? group : '';
}

// The year of an ISO date or a bare year ("1578-03-02" and "1578" →
// "1578", "-0044-01-01" → "-44"), or "" when there is none.
function yearOf(dateStart) {
  const m = typeof dateStart === 'string' && dateStart.match(/^(-?)0*(\d+)(?:-|$)/);
  return m ? `${m[1]}${m[2]}` : '';
}

/**
 * @param {object[]} lines — one entity's lines from collectEntityRelations
 * @param {object} ctx — { relationGroups: Map<code, group>, entityByCode: Map<code, entity>,
 *   pageCodes?: Set<code> of the entities that get a page,
 *   descByCode?: Map<reference_code, description>,
 *   descPageCodes?: Set<reference_code> of the descriptions that get a page }
 * @returns {object[]} the lines with group, related_name, related_has_page, count, certainty and each doc's year
 */
function attachRelations(lines, ctx) {
  const descByCode = ctx.descByCode || new Map();
  const out = (lines || []).map(line => {
    const other = ctx.entityByCode.get(line.related_to);
    const name = other && other.display_name ? String(other.display_name).trim() : '';
    const docs = line.docs.map(d => {
      const desc = descByCode.get(d.reference_code);
      const doc = { ...d };
      if (desc) for (const [k, v] of Object.entries(docFields(desc))) if (!doc[k]) doc[k] = v;
      return {
        ...doc,
        year: yearOf(doc.date_start),
        has_page: !ctx.descPageCodes || ctx.descPageCodes.has(d.reference_code),
      };
    }).sort(byDateThenCode);
    const agreed = agreedCertainty(docs.map(d => ({ certainty: d.certainty || '', ...(d.derived_from ? { derived_from: d.derived_from } : {}) })));
    if (agreed) for (const d of docs) { delete d.certainty; delete d.derived_from; }
    return {
      role: line.role,
      group: lineGroup(ctx.relationGroups.get(line.role)),
      related_to: line.related_to,
      related_name: name || line.related_to,
      related_has_page: Boolean(other) && (!ctx.pageCodes || ctx.pageCodes.has(line.related_to)),
      count: docs.length,
      ...(agreed && agreed.certainty ? agreed : {}),
      docs,
    };
  });
  return out.sort(byFirstDate);
}

module.exports = { collectEntityRelations, attachRelations, lineGroup, yearOf };

// Version: v1.8.0
