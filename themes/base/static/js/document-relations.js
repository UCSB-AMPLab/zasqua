/**
 * Relations between people in the entity graphs, by document
 *
 * This module deals with what the entity page's graph (entity.js) and the
 * entities explorer (infinite-bipartite-explorer.js, entity-explorer.js)
 * light up when a person or a document is selected. A relation is
 * something a document says about two people, so it is shown on the links
 * the graph already has, person–document–person, and nothing joins two
 * people directly.
 *
 * The relations come from `/data/document-relations.json`
 * (scripts/enrichment/document-relations.js), which holds every relation
 * of the site: a person's own links shard does not have the relations
 * between two other people named in a document. `loadDocumentRelations`
 * fetches it once per page and never rejects. `indexDocumentRelations`
 * turns it into records { doc, from, to, role, group, certainty,
 * derived_from }, each a role `from` holds towards `to` in `doc`.
 *
 * `relationSelection` works out what a selection lights: the people, the
 * documents and the links between them, and the roles to write under each
 * name. With a person selected, those are the paths to everyone related
 * to them; with a document, everyone with a relation recorded in it. One
 * path, picked in the side panel (`relationPathKey`), narrows either to
 * two people and one document.
 *
 * `personRelationGroups` and `documentRelationRows` give the panel's rows.
 * `relationWords` writes a role as it is read under a name on the canvas,
 * with the same signs the pages use for its certainty.
 *
 * Load order: after relations.js, whose phrase helpers it calls, and
 * before relation-paths.js, relation-panel.js and the graph scripts. The
 * functions are page globals.
 *
 * @version v1.8.0
 */

var _documentRelationsPromise = null;

// The site's relations, indexed, or an empty index when it has none. A
// failed fetch is not kept, so a later call tries again.
function loadDocumentRelations() {
  if (_documentRelationsPromise) return _documentRelationsPromise;
  _documentRelationsPromise = fetch('/data/document-relations.json')
    .then(function (res) {
      if (!res.ok) throw new Error('document-relations.json HTTP ' + res.status);
      return res.json();
    })
    .then(indexDocumentRelations)
    .catch(function () {
      _documentRelationsPromise = null;
      return indexDocumentRelations(null);
    });
  return _documentRelationsPromise;
}

// { people: Map(code → { name, gender, no_page }), byDocument:
// Map(reference code → records), byPerson: Map(code → records in which
// the person is on either side) }
function indexDocumentRelations(data) {
  var out = { people: new Map(), byDocument: new Map(), byPerson: new Map() };
  var add = function (map, key, record) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(record);
  };
  var people = (data && data.people) || {};
  Object.keys(people).forEach(function (code) { out.people.set(code, people[code]); });
  var documents = (data && data.documents) || {};
  Object.keys(documents).forEach(function (doc) {
    documents[doc].forEach(function (r) {
      var record = Object.assign({ doc: doc, group: '', certainty: '' }, r);
      add(out.byDocument, doc, record);
      add(out.byPerson, record.from, record);
      add(out.byPerson, record.to, record);
    });
  });
  return out;
}

function relationPerson(data, code) {
  return data.people.get(code) || { name: code };
}

// Names the path of a record: its document and its two people, whichever
// side the record is of.
function relationPathKey(record) {
  return [record.doc].concat([record.from, record.to].sort()).join('\u0000');
}

function relationLinkKey(doc, person) {
  return doc + '\u0000' + person;
}

// What selecting `id` lights, or only the path `picked` when it is one of
// the selection's: { type, id, picked, records, people, docs, links,
// words }, where `links` has relationLinkKey of each lit link and `words`
// maps a person to the records whose role is written under their name.
// Only the relations of documents for which `hasDoc` is true count: a path
// needs its document on the canvas, as a document.
// `type` is 'entity' or 'document'. A selected document has no roles under
// the names, since each could be towards several people, until one path is
// picked.
function relationSelection(data, type, id, picked, hasDoc) {
  var all = ((data && (type === 'document' ? data.byDocument : data.byPerson).get(id)) || [])
    .filter(function (r) { return hasDoc(r.doc); });
  var path = all.filter(function (r) { return relationPathKey(r) === picked; });
  var records = path.length ? path : all;
  var out = {
    type: type, id: id, picked: path.length ? picked : null, records: records,
    people: new Set(), docs: new Set(), links: new Set(), words: new Map()
  };
  (type === 'document' ? out.docs : out.people).add(id);
  records.forEach(function (r) {
    out.docs.add(r.doc);
    [r.from, r.to].forEach(function (code) {
      out.people.add(code);
      out.links.add(relationLinkKey(r.doc, code));
    });
    if (!path.length && (type === 'document' || r.from === id)) return;
    if (!out.words.has(r.from)) out.words.set(r.from, []);
    out.words.get(r.from).push(r);
  });
  return out;
}

// A person's records under the documents that record them, by date:
// [{ doc, records }]. A relation recorded only from the other person's side
// is among them as it is, with the person as its `to`, when `docOf` has the
// document: the person may have no link to it. `docOf` gives a document's { title, date_start } by
// reference code; undated documents come last.
function personRelationGroups(data, code, docOf) {
  var groups = new Map();
  (data.byPerson.get(code) || []).forEach(function (r) {
    if (r.from !== code && (r.side || !docOf(r.doc))) return;
    if (!groups.has(r.doc)) groups.set(r.doc, { doc: r.doc, records: [] });
    groups.get(r.doc).records.push(r);
  });
  var key = function (g) {
    var k = dateSortKey((docOf(g.doc) || {}).date_start);
    return k === null ? Infinity : k;
  };
  return Array.from(groups.values()).sort(function (a, b) {
    var ka = key(a);
    var kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

// A document's records without the reciprocals: a relation given from both
// sides is there once, from the side the build marked `listed`.
function documentRelationRows(data, doc) {
  return (data.byDocument.get(doc) || []).filter(function (r) { return r.side !== 'other'; });
}

// Whether each lit link is drawn, given the neighbours of each node by id.
// The people without a page have none.
function relationLinksDrawn(data, selection, neighbours) {
  return Array.from(selection.links).every(function (key) {
    var ends = key.split('\u0000');
    var linked = neighbours.get(ends[0]);
    return (linked && linked.has(ends[1])) || !!relationPerson(data, ends[1]).no_page;
  });
}

// The phrase parts of a record, { form, connector, name, lang }. `vocab`
// is { forms, labels, lang }.
function relationRecordParts(data, record, vocab) {
  return relationLineParts(
    vocab.forms,
    { role: record.role, related_name: relationPerson(data, record.to).name },
    relationPerson(data, record.from).gender,
    vocab.lang,
    vocab.labels
  );
}

// The roles of `records` as they are written under a name, «Hija»,
// «Esposa [?]», «[Suegro]», each once.
function relationWords(data, records, vocab) {
  var words = records.map(function (r) {
    var text = firstUpper(relationRecordParts(data, r, vocab).form);
    if (r.certainty === 'doubtful') return text + ' [?]';
    if (r.certainty === 'inferred') return '[' + text + ']';
    if (r.certainty === 'derived') return text + ' \u21c4';
    return text;
  });
  return words.filter(function (w, i) { return words.indexOf(w) === i; }).join(', ');
}

// Version: v1.8.0
