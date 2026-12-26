'use strict';

/**
 * Relations between people, by the document that records them
 *
 * This module deals with the file the entity graphs read to light up the
 * paths between related people. Every relation is something a document
 * says about two people, so the file is keyed by description and the
 * graphs show a relation on the links person–document–person, never as a
 * line between the two people. `buildDocumentRelations(relations, ctx)`
 * runs in precompute-links over the relation lines collectEntityRelations
 * returns, each a role one person holds towards another with the
 * descriptions that record it, and returns:
 *
 *   {
 *     people: { [code]: { name, gender?, no_page? } },
 *     documents: { [reference_code]: [{ from, to, role, group?, certainty?, derived_from? }] }
 *   }
 *
 * There is one item per role a person holds towards another in a
 * description, so a marriage recorded from both sides is two items.
 * `group` is the role's group (`relation_roles[].group` in
 * vocabulary.json), left out for a role in no group. `certainty` and
 * `derived_from` are those of that role in that description
 * (relation-certainty.js), left out when the document states it. A
 * relation of a person to themselves is left out. `no_page` marks a person
 * who is not a node of either graph (`ctx.withoutPage`, or no record in
 * `ctx.entityByCode`); their relations are listed beside the graph all the
 * same. A relation recorded from both sides has `side`: 'listed' on the
 * record a document's list gives, 'other' on its reciprocal; a role with
 * no `inverse` in the vocabulary is paired by role group. A record without
 * `side` is the only one of its relation. Both graphs get every relation of the site in one file, because a
 * document can record relations between people neither of whom is the
 * graph's central person.
 *
 * @version v1.8.0
 */

const { lineGroup } = require('./entity-relations.js');

/**
 * @param {Object<string, object[]>} relations — collectEntityRelations' result
 * @param {object} ctx — { relationGroups: Map<code, group>, entityByCode: Map<code, entity>,
 *   withoutPage?: Set<code> of the people who get no page,
 *   inverseRoles?: Map<role, role> }
 * @returns {{ people: object, documents: object }}
 */
function buildDocumentRelations(relations, ctx) {
  // No prototype: a code can be any text, «constructor» too
  const people = Object.create(null);
  const documents = Object.create(null);
  const withoutPage = ctx.withoutPage || new Set();
  const addPerson = code => {
    if (people[code]) return;
    const e = ctx.entityByCode.get(code);
    people[code] = {
      name: String((e && e.display_name) || '').trim() || code,
      ...(e && e.gender ? { gender: e.gender } : {}),
      ...(!e || withoutPage.has(code) ? { no_page: true } : {}),
    };
  };
  for (const [from, lines] of Object.entries(relations || {})) {
    for (const line of lines) {
      const to = line.related_to;
      if (from === to) continue;
      const group = lineGroup(ctx.relationGroups.get(line.role));
      addPerson(from);
      addPerson(to);
      for (const doc of line.docs) {
        (documents[doc.reference_code] = documents[doc.reference_code] || []).push({
          from,
          to,
          role: line.role,
          ...(group ? { group } : {}),
          ...(doc.certainty ? { certainty: doc.certainty } : {}),
          ...(doc.certainty && doc.derived_from ? { derived_from: doc.derived_from } : {}),
        });
      }
    }
  }
  Object.values(documents).forEach(records => markSides(records, ctx.inverseRoles || new Map()));
  return { people, documents };
}

// Pairs the two records of a relation given from both sides, and marks the
// one the document gives, or else the first, as the one to list. A
// derived record is paired with the role it was derived from; then come the
// roles that name each other as the inverse, and those where one names the
// other. A role the vocabulary has no inverse for, in either direction, is
// paired with itself, «hermano» on both sides, or within a role group.
function markSides(records, inverse) {
  const inverses = new Set([...inverse.keys(), ...inverse.values()]);
  const source = (a, b) => (!!a.derived_from && a.derived_from.role === b.role)
    || (!!b.derived_from && b.derived_from.role === a.role);
  const mutual = (a, b) => inverse.get(a.role) === b.role && inverse.get(b.role) === a.role;
  const given = (a, b) => inverse.get(a.role) === b.role || inverse.get(b.role) === a.role;
  const unknown = (a, b) => !inverses.has(a.role) && !inverses.has(b.role);
  const same = (a, b) => unknown(a, b) && a.role === b.role;
  const grouped = (a, b) => unknown(a, b) && !!a.group && a.group === b.group;
  for (const reciprocal of [source, mutual, given, same, grouped]) {
    for (const a of records) {
      if (a.side) continue;
      const b = records.find(r => !r.side && r.from === a.to && r.to === a.from && reciprocal(a, r));
      if (!b) continue;
      const behind = (x, y) => ((x.certainty === 'derived') !== (y.certainty === 'derived') ? x.certainty === 'derived' : !!x.certainty && !y.certainty);
      const listed = behind(a, b) ? b : a;
      a.side = b.side = 'other';
      listed.side = 'listed';
    }
  }
}

module.exports = { buildDocumentRelations };

// Version: v1.8.0
