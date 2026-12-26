/**
 * Entity and Place Link Enrichment
 *
 * This module deals with turning the reverse-lookup files produced by
 * `precompute-links.js` into the records the description page renders.
 * For entities, the lookup maps a description's reference code to its
 * people in export order, each with every one of their links to the
 * description. The page shows one row per person (design option A), so
 * this module gathers each person's links into one record and decides
 * what the row shows; the template labels the roles and orders the rows,
 * because the labels and the role groups come from the vocabulary Hugo
 * resolves in the site language.
 *
 * What a row shows, per person:
 *
 *   - `gender`: the person's gender code, or null when not recorded; the
 *     template picks the relation label's form by it.
 *   - `no_page`: true for a person the site builds no page for, whose name
 *     is printed without a link; absent otherwise. A link's
 *     `related_no_page` says the same of the other party.
 *   - `links`: every link, in export order, with its role and, for a
 *     relation, `related_to`, the other party's display name
 *     (`related_name`, taken from the people linked to the same
 *     description, where the export always puts the other party),
 *     `relation_certainty` and the relation role's `group`, plus
 *     `attribution_certainty`. A link with `related_to` is a relation
 *     whatever its role code, since some codes are both document roles
 *     and relation roles.
 *   - `as_recorded`: the names as written that differ from the display
 *     name, then the roles as written that do not repeat the role, each
 *     once. A name as written differs when it differs after folding (rule
 *     b); a role as written repeats the role when, folded, it equals the
 *     role's code or one of its labels in any language, document-role
 *     labels for a document role and relation-role forms for a relation
 *     (rule ii).
 *   - `honorifics` and `notes`: each distinct value once.
 *   - `attributes`: a map from attribute key to its distinct values, for
 *     the attributes vocabulary.json declares, without those it hides on a
 *     row that carries a relation in a given group (`hide_when_group`).
 *   - `sequence`: the lowest non-zero `sequence` among the links, or null;
 *     `index`: the person's position in export order.
 *   - `bare`: one link, no relation, and nothing else to show. `folded`:
 *     bare, among more than FOLD_THRESHOLD bare rows with the same role;
 *     the page lists those in a closed fold instead of as rows.
 *
 * Folding is for comparison only, never for display: whitespace is
 * collapsed and the string lowercased, and for text in Latin script the
 * accents are removed (Unicode NFD without combining marks). Text with
 * letters in any other script keeps its marks, since in many scripts a
 * combining mark is part of the letter.
 *
 * `roleTermsFrom(vocabulary, rolesByLang)` builds the per-role terms rule
 * ii compares against; `linkDisplayContext` gathers it with the declared
 * attributes and the relation groups.
 * `visibleLinkFields` applies rules b and ii to one link, and
 * `shardDisplayFields` applies them to every link of one entity for its
 * entity-links shard, which the timeline on the entity page reads: there
 * each link keeps its own fields, and the browser gathers a description's
 * links into one card.
 * `enrichPlaceLinks` gives each place's code, name and attribution.
 *
 * `searchNames` gathers what the search indexes hold of the names in the
 * links: for a description, the display name and each name as written of
 * every party linked to it, so that a person without a page is still found
 * by name; for an entity, the names as written it does not already have.
 * Two spellings that match once folded (rule b) go in once.
 *
 * @version v1.8.0
 */

'use strict';

const { attributionOf, mergeCertainty } = require('./relation-certainty.js');

// More bare rows than this with the same role go into the fold.
const FOLD_THRESHOLD = 12;

const NON_LATIN_LETTER = /(?![\p{Script=Latin}])\p{L}/u;

function foldForComparison(value) {
  if (value === null || value === undefined) return '';
  const text = String(value).trim().replace(/\s+/g, ' ');
  if (NON_LATIN_LETTER.test(text)) return text.normalize('NFC').toLowerCase();
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The folded code and labels of every role, for rule ii, kept apart for
 * document roles and relation roles: a link is compared only with the
 * labels of its own kind, so a document role «Cónyuge» keeps the source
 * word «esposa», which is a relation label.
 *
 * Document roles: the code and the labels the site can show. When the
 * export's `entity_roles` gives the code a label in any language, those
 * labels replace the bundled ones in every language (a language without
 * one shows another language's, as lang-field.html does), so only the
 * export's labels are compared. Otherwise the labels in the vocabulary
 * files Hugo reads for each language are. Relation roles: the code and
 * every form (female, male, unrecorded, alone) in every language of the
 * export's `relation_roles`.
 *
 * @param {object|null} vocabulary — the export's vocabulary.json, or null
 * @param {object} [rolesByLang] — language → the `roles` map (code →
 *   label) of the vocabulary file Hugo reads for it
 * @returns {{document: Map<string, Set<string>>, relation: Map<string, Set<string>>}}
 */
function roleTermsFrom(vocabulary, rolesByLang = {}) {
  const make = () => {
    const terms = new Map();
    const add = (code, term) => {
      if (!code) return;
      const key = String(code).toLowerCase();
      if (!terms.has(key)) terms.set(key, new Set([foldForComparison(key)]));
      const folded = foldForComparison(term);
      if (folded) terms.get(key).add(folded);
    };
    return { terms, add };
  };
  const doc = make();
  const rel = make();

  const exportLabels = new Map();
  for (const entry of (vocabulary && vocabulary.entity_roles) || []) {
    if (!entry || !entry.code) continue;
    const label = entry.label && typeof entry.label === 'object' ? entry.label : {};
    exportLabels.set(String(entry.code).toLowerCase(), label);
  }
  const codes = new Set(exportLabels.keys());
  for (const map of Object.values(rolesByLang)) {
    for (const code of Object.keys(map || {})) codes.add(String(code).toLowerCase());
  }
  const bundledLabel = (lang, code) => {
    const map = rolesByLang[lang] || {};
    const key = Object.keys(map).find(k => k.toLowerCase() === code);
    return key === undefined ? '' : map[key];
  };
  for (const code of codes) {
    doc.add(code, '');
    const fromExport = Object.values(exportLabels.get(code) || {})
      .filter(v => v !== null && v !== undefined && String(v).trim() !== '');
    if (fromExport.length) {
      for (const label of fromExport) doc.add(code, label);
    } else {
      for (const lang of Object.keys(rolesByLang)) doc.add(code, bundledLabel(lang, code));
    }
  }

  for (const entry of (vocabulary && vocabulary.relation_roles) || []) {
    if (!entry || !entry.code) continue;
    rel.add(entry.code, '');
    for (const byLang of Object.values(entry.label || {})) {
      if (byLang && typeof byLang === 'object') {
        for (const form of Object.values(byLang)) rel.add(entry.code, form);
      } else {
        rel.add(entry.code, byLang);
      }
    }
  }
  return { document: doc.terms, relation: rel.terms };
}

/**
 * The settings the per-person records depend on, read from the export's
 * vocabulary.json.
 *
 * @param {object|null} vocabulary
 * @param {object} [rolesByLang] — see roleTermsFrom
 * @returns {{roleTerms: object, declaredAttributes: Set, hiddenWhenGroup: Map, relationGroups: Map}}
 */
function linkDisplayContext(vocabulary, rolesByLang = {}) {
  const declaredAttributes = new Set();
  const hiddenWhenGroup = new Map();
  for (const a of (vocabulary && vocabulary.link_attributes) || []) {
    // An attribute the page can show: a key and a label in some language.
    if (!a || !a.key || !hasText(a.label)) continue;
    declaredAttributes.add(String(a.key));
    if (a.hide_when_group) hiddenWhenGroup.set(String(a.key), String(a.hide_when_group).toLowerCase());
  }
  const relationGroups = new Map();
  for (const r of (vocabulary && vocabulary.relation_roles) || []) {
    if (r && r.code && r.group) relationGroups.set(String(r.code).toLowerCase(), String(r.group).toLowerCase());
  }
  return { roleTerms: roleTermsFrom(vocabulary, rolesByLang), declaredAttributes, hiddenWhenGroup, relationGroups };
}

// Whether a plain or bilingual label has text in some language.
function hasText(label) {
  if (label === null || label === undefined) return false;
  if (typeof label === 'object') return Object.values(label).some(hasText);
  return String(label).trim() !== '';
}

function pushOnce(list, value) {
  if (!list.includes(value)) list.push(value);
}

/**
 * What a reader can see of one link, after the rules for what repeats:
 * a name as written that matches the display name once case and accents
 * are folded is left out (rule b), and so is a role as written that
 * matches the code or a label of the link's own kind of role (rule ii).
 * Attributes are the declared keys with a value. The description page
 * gathers these per person, and the entity-links shards carry them per
 * link for the timeline.
 *
 * @param {object} link — a link from entity_links.json or a lookup entry
 * @param {string} displayFolded — the person's display name, folded
 * @param {object} ctx — from linkDisplayContext()
 * @returns {{role: string, name_as_recorded?: string, role_raw?: string,
 *   honorific?: string, role_note?: string, attributes?: object,
 *   group?: string}}
 */
// The other party's code, or '' when the link is not a relation; a blank
// `related_to` is not one, as the lookup and the shards drop it.
function relatedCode(link) {
  return typeof link.related_to === 'string' ? link.related_to.trim() : '';
}

function visibleLinkFields(link, displayFolded, ctx) {
  const role = String(link.role || '').trim().toLowerCase();
  const isRelation = relatedCode(link) !== '';
  const out = { role };
  const name = link.name_as_recorded ? String(link.name_as_recorded).trim() : '';
  if (name && foldForComparison(name) !== displayFolded) out.name_as_recorded = name;
  const roleRaw = link.role_raw ? String(link.role_raw).trim() : '';
  if (roleRaw) {
    const kind = isRelation ? ctx.roleTerms.relation : ctx.roleTerms.document;
    const terms = kind.get(role) || new Set([foldForComparison(role)]);
    if (!terms.has(foldForComparison(roleRaw))) out.role_raw = roleRaw;
  }
  const honorific = link.honorific ? String(link.honorific).trim() : '';
  if (honorific) out.honorific = honorific;
  const note = link.role_note ? String(link.role_note).trim() : '';
  if (note) out.role_note = note;
  // No prototype, so that any declared key, `__proto__` included, is an
  // ordinary own property.
  let attributes = null;
  for (const [key, value] of Object.entries(link.attributes || {})) {
    if (!ctx.declaredAttributes.has(key)) continue;
    if (value === null || value === undefined || String(value).trim() === '') continue;
    if (!attributes) attributes = Object.create(null);
    attributes[key] = String(value).trim();
  }
  if (attributes) out.attributes = attributes;
  if (isRelation) {
    const group = ctx.relationGroups.get(role);
    if (group) out.group = group;
  }
  return out;
}

function personRecord(entry, index, ctx) {
  const links = entry.links || [];
  const displayFolded = foldForComparison(entry.display_name);
  const names = [];
  const rolesAsWritten = [];
  const honorifics = [];
  const notes = [];
  const attributes = Object.create(null);
  const roles = [];
  const relationGroups = new Set();
  let sequence = null;

  const outLinks = links.map(link => {
    const seen = visibleLinkFields(link, displayFolded, ctx);
    const role = seen.role;
    if (role) pushOnce(roles, role);
    const out = { role };
    const related = relatedCode(link);
    if (related) {
      out.related_to = related;
      // The other party is always linked to the same description.
      const other = ctx.peopleInDescription && ctx.peopleInDescription.get(related);
      const otherName = other && other.display_name ? String(other.display_name).trim() : '';
      if (otherName) out.related_name = otherName;
      if (other && other.no_page) out.related_no_page = true;
      if (seen.group) {
        out.group = seen.group;
        relationGroups.add(seen.group);
      }
    }
    if (link.relation_certainty) out.relation_certainty = link.relation_certainty;
    if (link.derived_from) out.derived_from = link.derived_from;
    if (link.attribution_certainty) out.attribution_certainty = link.attribution_certainty;

    if (seen.name_as_recorded) pushOnce(names, seen.name_as_recorded);
    if (seen.role_raw) pushOnce(rolesAsWritten, seen.role_raw);
    if (seen.honorific) pushOnce(honorifics, seen.honorific);
    if (seen.role_note) pushOnce(notes, seen.role_note);
    for (const key of Object.keys(seen.attributes || {})) {
      if (!Object.prototype.hasOwnProperty.call(attributes, key)) attributes[key] = [];
      pushOnce(attributes[key], seen.attributes[key]);
    }
    if (typeof link.sequence === 'number' && link.sequence !== 0) {
      sequence = sequence === null ? link.sequence : Math.min(sequence, link.sequence);
    }
    return out;
  });

  for (const [key, group] of ctx.hiddenWhenGroup) {
    if (relationGroups.has(group)) delete attributes[key];
  }

  // The page prints one phrase per role and other party, from the first of
  // their links, so that link carries the certainty of them all.
  const relations = new Map();
  for (const link of outLinks) {
    if (!link.related_to) continue;
    const key = JSON.stringify([link.role, link.related_to]);
    if (!relations.has(key)) relations.set(key, []);
    relations.get(key).push(link);
  }
  for (const same of relations.values()) {
    const { certainty, derived_from } = mergeCertainty(same);
    if (certainty) same[0].certainty = certainty;
    if (derived_from) same[0].derived_from = derived_from;
    else delete same[0].derived_from;
  }

  const attribution = attributionOf(entry.links || []);

  const as_recorded = [...names, ...rolesAsWritten];
  const bare = outLinks.length === 1
    && !outLinks[0].related_to
    && !outLinks[0].relation_certainty
    && !outLinks[0].attribution_certainty
    && as_recorded.length === 0
    && honorifics.length === 0
    && notes.length === 0
    && Object.keys(attributes).length === 0;

  return {
    entity_code: entry.code,
    display_name: entry.display_name,
    entity_type: entry.entity_type,
    ...(entry.no_page ? { no_page: true } : {}),
    ...(attribution ? { attribution } : {}),
    gender: typeof entry.gender === 'string' && entry.gender ? entry.gender : null,
    roles,
    links: outLinks,
    as_recorded,
    honorifics,
    notes,
    attributes,
    sequence,
    index,
    bare,
    folded: false,
  };
}

/**
 * The fields the timeline shows for each of one entity's links, in the
 * order of `links`, for its entity-links shard: what visibleLinkFields
 * keeps, the other party's display name for a relation, and the
 * relation's certainty. An attribute the vocabulary hides when the person
 * has a relation in a given group is dropped from every link of a
 * description where one of the entity's relations is in that group, as
 * the description page drops it from the person's row.
 *
 * @param {object[]} links — the entity's links from entity_links.json
 * @param {string} displayName — the entity's display name
 * @param {object} ctx — from linkDisplayContext()
 * @param {Map<string, string>} nameByCode — entity code → display name
 * @param {Set<string>} [withoutPage] — codes of the entities without a page
 * @param {Map<object, object>} [sources] — derivedSources' result, for
 *   `derived_from` on a derived relation
 * @returns {object[]} one object per link, without `role`
 */
function shardDisplayFields(links, displayName, ctx, nameByCode, withoutPage = new Set(), sources = new Map()) {
  const displayFolded = foldForComparison(displayName);
  const seen = links.map(link => visibleLinkFields(link, displayFolded, ctx));
  const groupsByDoc = new Map();
  links.forEach((link, i) => {
    if (!seen[i].group) return;
    if (!groupsByDoc.has(link.reference_code)) groupsByDoc.set(link.reference_code, new Set());
    groupsByDoc.get(link.reference_code).add(seen[i].group);
  });
  return links.map((link, i) => {
    const { role, group, ...out } = seen[i];
    const groups = groupsByDoc.get(link.reference_code);
    if (out.attributes && groups) {
      for (const [key, hiddenFor] of ctx.hiddenWhenGroup) {
        if (groups.has(hiddenFor)) delete out.attributes[key];
      }
      if (Object.keys(out.attributes).length === 0) delete out.attributes;
    }
    const other = relatedCode(link);
    if (other) {
      const name = nameByCode.get(other);
      if (name && String(name).trim()) out.related_name = String(name).trim();
      if (!nameByCode.has(other) || withoutPage.has(other)) out.related_no_page = true;
      if (link.relation_certainty) out.relation_certainty = link.relation_certainty;
      if (sources.has(link)) out.derived_from = sources.get(link);
    }
    if (link.attribution_certainty) out.attribution_certainty = link.attribution_certainty;
    return out;
  });
}

/**
 * One record per person linked to a description.
 *
 * @param {string} referenceCode
 * @param {object} descEntityLookup — desc-entity-lookup.json
 * @param {object} ctx — from linkDisplayContext()
 * @returns {object[]}
 */
function enrichEntityLinks(referenceCode, descEntityLookup, ctx) {
  const raw = descEntityLookup[referenceCode] || [];
  const peopleInDescription = new Map(raw.map(entry => [entry.code, entry]));
  const local = { ...ctx, peopleInDescription };
  const people = raw.map((entry, index) => personRecord(entry, index, local));
  const bareByRole = new Map();
  for (const p of people) {
    if (!p.bare) continue;
    const role = p.links[0].role;
    bareByRole.set(role, (bareByRole.get(role) || 0) + 1);
  }
  for (const p of people) {
    if (p.bare && bareByRole.get(p.links[0].role) > FOLD_THRESHOLD) p.folded = true;
  }
  return people;
}

/**
 * @param {object[]} entries — lookup entries ({ display_name, links })
 * @param {string[]} [known] — names the record already has in the index
 * @returns {string[]} the names to add, in the order of the entries
 */
function searchNames(entries, known = []) {
  const seen = new Set(known.map(foldForComparison));
  const out = [];
  for (const entry of entries) {
    for (const value of [entry.display_name, ...(entry.links || []).map(l => l.name_as_recorded)]) {
      const folded = foldForComparison(value);
      if (!folded || seen.has(folded)) continue;
      seen.add(folded);
      out.push(String(value).trim());
    }
  }
  return out;
}

function enrichPlaceLinks(referenceCode, descPlaceLookup) {
  const raw = descPlaceLookup[referenceCode] || [];
  return raw.map(entry => ({
    place_code: entry.place_code,
    display_name: entry.display_name,
    ...(entry.attribution ? { attribution: entry.attribution } : {}),
  }));
}

module.exports = {
  shardDisplayFields,
  visibleLinkFields,
  FOLD_THRESHOLD,
  foldForComparison,
  roleTermsFrom,
  linkDisplayContext,
  enrichEntityLinks,
  enrichPlaceLinks,
  searchNames,
};

// Version: v1.8.0
