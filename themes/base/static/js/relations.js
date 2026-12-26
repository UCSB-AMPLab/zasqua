/**
 * Relation phrases and lines in the browser
 *
 * This module deals with how a person's relations to other people are put
 * into words on the entity page and in the entities explorer. A relation
 * is a link with `related_to`: the entity holds a relation role (spouse,
 * heir, apoderado) towards the person whose code `related_to` gives. The
 * entity-link shards (precompute-links.js) carry, on each such link, the
 * other party's display name as `related_name`.
 *
 * `relationPhraseParts` builds the parts of «{form} {connector} {name}» as
 * the description page's relation-phrase partial does: the label form for
 * the entity's gender, else the `unrecorded` form, with "de El" contracted
 * to "del" in Spanish. The forms come from the vocab partial's
 * `relationForms`, passed to the page as a `data-relation-forms`
 * attribute. `relationLines` groups a shard into one line per relation
 * role and other party, with the number of descriptions that record it,
 * ordered by the first of those descriptions' dates, as the Relaciones
 * section of the entity page orders them (enrichment/entity-relations.js
 * and _partials/entity-relations.html): by role group, in the order of
 * the role groups the page receives, then by first date.
 * `documentRelationLines` gives the same lines for one description.
 * `relationGroupRank` reads the group order from the role groups the
 * page receives; `relationLineParts` falls back to a role's standalone
 * label, as the entity page does; `parseObjectMap` reads the vocabulary
 * attributes.
 *
 * `certaintyMarks` gives the signs for how certain a relation is, as
 * _partials/certainty-marks.html prints them: «[?]» for a doubtful
 * reading, square brackets for what the cataloguer inferred, «⇄» for a
 * role that is the reciprocal of the one in the document. `mergeCertainty`
 * and `agreedCertainty` decide which one several links or descriptions
 * share, as scripts/enrichment/relation-certainty.js does.
 *
 * Load order: before entity.js on the entity page, and before
 * infinite-bipartite-explorer.js and entity-explorer.js on /entidades/.
 * The functions are page globals; neither of those files defines one of
 * these names.
 *
 * @version v1.8.0
 */

// An object read from a data-* attribute holding a JSON object, such as
// data-relation-forms, keyed by code and with no prototype; a missing or
// malformed attribute gives an empty map.
function parseObjectMap(raw) {
  var map = Object.create(null);
  if (!raw) return map;
  var parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return map; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map;
  Object.keys(parsed).forEach(function (k) { map[k] = parsed[k]; });
  return map;
}

function hasOwn(obj, key) {
  return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
}

function firstUpper(text) {
  var chars = Array.from(String(text || ''));
  if (!chars.length) return '';
  return chars[0].toUpperCase() + chars.slice(1).join('');
}

// A number that sorts ISO dates in time order, years before the common
// era included ("-0100" before "-0044"); null when date_start is not a
// date.
function dateSortKey(dateStart) {
  var m = typeof dateStart === 'string' && dateStart.match(/^(-?)(\d+)(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!m) return null;
  var year = Number(m[2]) * (m[1] ? -1 : 1);
  return year * 10000 + Number(m[3] || 0) * 100 + Number(m[4] || 0);
}

// The parts of "{form} {connector} {name}": the form for the entity's
// gender, else the `unrecorded` form; form and connector from one language
// (`lang`, '' when it is the site's); in Spanish "de El" contracted to
// "del". Null when the role has no forms or there is no name.
function relationPhraseParts(forms, role, gender, name, siteLang) {
  var f = hasOwn(forms, role) ? forms[role] : null;
  if (!f || !name) return null;
  var form = f.unrecorded || '';
  if (gender && f.byGender && hasOwn(f.byGender, gender) && f.byGender[gender]) form = f.byGender[gender];
  if (!form) return null;
  var lang = f.lang || '';
  var connector = f.connector || '';
  var phraseLang = String(lang || siteLang || '').toLowerCase().split('-')[0];
  if (phraseLang === 'es' && connector === 'de' && name.indexOf('El ') === 0) {
    connector = 'del';
    name = name.slice(3);
  }
  return { form: form, connector: connector, name: name, lang: lang };
}

// The relation role (lowercase) and the other party's code of a link, or
// null when the link is not a relation or has no description.
function relationKeyOf(link) {
  if (!link || !link.reference_code) return null;
  var related = typeof link.related_to === 'string' ? link.related_to.trim() : '';
  var role = link.role ? String(link.role).trim().toLowerCase() : '';
  if (!related || !role) return null;
  return { role: role, related_to: related };
}

// The certainty a link carries, or '' when the document states the
// relation or the value is not one the site knows.
function certaintyOf(link) {
  var c = link && link.relation_certainty;
  return c === 'doubtful' || c === 'inferred' || c === 'derived' ? c : '';
}

// The certainty of links recording one relation in one description: ''
// when any is stated, else the first one's, with its derived_from.
function mergeCertainty(links) {
  if (links.some(function (l) { return !certaintyOf(l); })) return { certainty: '' };
  var out = { certainty: certaintyOf(links[0]) };
  if (out.certainty === 'derived' && links[0].derived_from) out.derived_from = links[0].derived_from;
  return out;
}

// The certainty of a relation over its descriptions, given one item per
// description; '' when they differ. derived_from is kept when all agree.
function agreedCertainty(items) {
  var first = items[0];
  if (!first || items.some(function (i) { return i.certainty !== first.certainty; })) return { certainty: '' };
  var out = { certainty: first.certainty };
  var from = JSON.stringify(first.derived_from);
  if (first.derived_from && items.every(function (i) { return JSON.stringify(i.derived_from) === from; })) out.derived_from = first.derived_from;
  return out;
}

// The HTML to print before and after a relation phrase: { open, close },
// both '' for a stated relation. `item` has certainty and derived_from,
// { role, gender, doubtful } of the side the document gives; `ctx` has the
// label forms, the site language, the strings of the page's `certainty`
// blob, and the names of the person and the other
// party, from which the title of «⇄» quotes the document.
function certaintyMarks(item, ctx) {
  var none = { open: '', close: '' };
  var strings = ctx.strings || {};
  var c = item && item.certainty;
  if (c !== 'doubtful' && c !== 'inferred' && c !== 'derived') return none;
  var title = strings[c] || '';
  var from = item.derived_from;
  if (c === 'derived' && from && ctx.name && ctx.relatedName) {
    var p = relationPhraseParts(ctx.forms, from.role, from.gender, ctx.name, ctx.siteLang);
    if (p && !p.lang && strings.derivedTitle) {
      var phrase = ctx.relatedName + ', ' + p.form + (p.connector ? ' ' + p.connector : '') + ' ' + p.name + (from.doubtful ? ' [?]' : '');
      title = strings.derivedTitle.split('{phrase}').join(phrase);
    }
  }
  // Quotes too: the title is an attribute value
  var t = String(title).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  var mark = function (cls, sign) {
    return '<abbr class="cert-sign ' + cls + '" title="' + t + '" aria-hidden="true">' + sign + '</abbr>';
  };
  var text = '<span class="cert-text"> (' + t + ')</span>';
  if (c === 'doubtful') return { open: '', close: mark('cert-sign-q', '[?]') + text };
  if (c === 'inferred') return { open: mark('cert-bracket', '['), close: mark('cert-bracket', ']') + text };
  return { open: '', close: mark('cert-derived-sign', '\u21c4') + text };
}

// One line per relation role and other party among `links`:
// { role, related_to, related_name, count }, where count is the number of
// descriptions that record it, plus no_page: true when the other party has
// no page, and certainty, with derived_from, when every description has
// the same one. With `groupRank` (role code → position of
// its role group, as relationGroupRank gives it), lines are ordered by
// group first, as the Relaciones section groups them; within a group, by
// the earliest of their descriptions' dates, undated last, then by the
// other party's code. The name falls back to the code when the shard has
// none.
function relationLines(links, groupRank) {
  var byKey = new Map();
  (links || []).forEach(function (link) {
    var k = relationKeyOf(link);
    if (!k) return;
    var id = k.role + '\u0000' + k.related_to;
    if (!byKey.has(id)) byKey.set(id, { role: k.role, related_to: k.related_to, related_name: '', no_page: false, refs: Object.create(null), count: 0, first: null });
    var line = byKey.get(id);
    if (!line.related_name && link.related_name) line.related_name = String(link.related_name);
    if (link.related_no_page) line.no_page = true;
    if (!line.refs[link.reference_code]) { line.refs[link.reference_code] = []; line.count++; }
    line.refs[link.reference_code].push(link);
    var key = dateSortKey(link.date_start);
    if (key !== null && (line.first === null || key < line.first)) line.first = key;
  });
  return Array.from(byKey.values())
    .sort(function (a, b) {
      if (groupRank) {
        var ga = groupRank(a.role);
        var gb = groupRank(b.role);
        if (ga !== gb) return ga - gb;
      }
      if (a.first !== b.first) {
        if (a.first === null) return 1;
        if (b.first === null) return -1;
        return a.first - b.first;
      }
      return a.related_to < b.related_to ? -1 : a.related_to > b.related_to ? 1 : 0;
    })
    .map(function (line) {
      var out = { role: line.role, related_to: line.related_to, related_name: line.related_name || line.related_to, count: line.count };
      if (line.no_page) out.no_page = true;
      var agreed = agreedCertainty(Object.keys(line.refs).map(function (ref) { return mergeCertainty(line.refs[ref]); }));
      if (agreed.certainty) {
        out.certainty = agreed.certainty;
        if (agreed.derived_from) out.derived_from = agreed.derived_from;
      }
      return out;
    });
}

// The relation lines of one description among an entity's links.
function documentRelationLines(links, referenceCode) {
  return relationLines((links || []).filter(function (l) { return l && l.reference_code === referenceCode; }));
}

// A function giving each relation role code the position of its group
// in `groups`, the ordered role groups of the vocab partial's
// roleGroupFilter, whose members name relation roles as "rel:<code>". A
// role in no group sorts after every group, as on the entity page.
function relationGroupRank(groups) {
  var rank = Object.create(null);
  (groups || []).forEach(function (g, i) {
    (g && g.members || []).forEach(function (m) {
      var key = String(m);
      if (key.indexOf('rel:') === 0 && !(key.slice(4) in rank)) rank[key.slice(4)] = i;
    });
  });
  return function (role) { return role in rank ? rank[role] : Infinity; };
}

// The phrase parts of a line, for the entity's gender. A role without
// label forms reads as its standalone label (the vocab partial's
// relationRoles, { text, lang }), else its code, before the name, as on
// the entity page.
function relationLineParts(forms, line, gender, siteLang, labels) {
  var parts = relationPhraseParts(forms, line.role, gender, line.related_name, siteLang);
  if (parts) return parts;
  var l = hasOwn(labels, line.role) ? labels[line.role] : null;
  return { form: (l && l.text) || line.role, connector: '', name: line.related_name, lang: (l && l.text && l.lang) || '' };
}

// Version: v1.8.0
