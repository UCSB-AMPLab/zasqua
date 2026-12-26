/**
 * The relations listed beside the entity graphs
 *
 * This module deals with the list of relations in the panel of a selected
 * person or document, in the entities explorer (entity-explorer.js) and
 * under the entity page's graph (entity.js). `personRelationsElement` lists
 * a person's relations under the documents that record them, the
 * document's date and title first, «1584 · Testamento de Juan García
 * Machado», then «Nuera o yerno de Juan García ⇄». `documentRelationsElement`
 * lists the relations a document records, «Beatriz García, madre de Juan
 * García Machado», each relation from one side only. A person's relation
 * that is recorded only from the other side starts with the other
 * person's name in the same way.
 *
 * A row is a button that leaves only its path lit in the graph, and
 * lights the whole selection again on a second click. The relation with a
 * person who has no page is plain text, since they are not in the graph.
 *
 * Load order: after document-relations.js, before the graph scripts. The
 * functions are page globals.
 *
 * @version v1.8.0
 */

// `opts`: { data, vocab: { forms, labels, lang }, strings: { heading,
// certainty }, picked (the path lit now, or null), onPick(pathKey or null),
// docOf(reference code), dateOf(doc),
// onDocument(reference code) }; the last three only for a person.
function personRelationsElement(code, opts) {
  var groups = personRelationGroups(opts.data, code, opts.docOf);
  if (!groups.length) return null;
  var panel = relationPanel(opts);
  groups.forEach(function (group) {
    var doc = opts.docOf(group.doc) || {};
    var head = document.createElement('button');
    head.type = 'button';
    head.className = 'relation-panel-document';
    head.dataset.item = group.doc;
    var date = opts.dateOf(doc);
    if (date) {
      var strong = document.createElement('strong');
      strong.textContent = date;
      head.appendChild(strong);
    }
    var title = document.createElement('span');
    title.textContent = (date ? ' \u00b7 ' : '') + (doc.title || group.doc);
    head.appendChild(title);
    head.addEventListener('click', function () { opts.onDocument(group.doc); });
    panel.element.appendChild(head);
    group.records.forEach(function (record) { panel.add(record, record.from !== code); });
  });
  return panel.finish();
}

function documentRelationsElement(ref, opts) {
  var rows = documentRelationRows(opts.data, ref);
  if (!rows.length) return null;
  var panel = relationPanel(opts);
  rows.forEach(function (record) { panel.add(record, true); });
  return panel.finish();
}

// Runs `draw`, which writes `element` anew. When it shows the `same` person
// or document as before, the button that had the keyboard focus has it
// again: the one for the same document or relation, or of the same class
// for those that stand for neither.
function redrawPanel(element, same, draw) {
  var buttons = function () { return Array.from(element.querySelectorAll('button')); };
  var focused = same ? buttons().find(function (b) { return b === document.activeElement; }) : null;
  draw();
  if (!focused) return;
  var button = buttons().find(function (b) {
    return b.className === focused.className && b.dataset.item === focused.dataset.item;
  });
  if (button) button.focus({ preventScroll: true });
}

// The section with its heading: add(record, named) appends a row, which
// starts with the person's name when `named`; finish() explains the signs
// when a row has one.
function relationPanel(opts) {
  var element = document.createElement('div');
  element.className = 'relation-panel';
  var heading = document.createElement('div');
  heading.className = 'relation-panel-heading';
  heading.textContent = opts.strings.heading || '';
  element.appendChild(heading);
  var rows = [];
  var picked = opts.picked || null;
  var signs = false;

  function add(record, named) {
    var from = relationPerson(opts.data, record.from);
    var to = relationPerson(opts.data, record.to);
    var plain = !!(from.no_page || to.no_page);
    var row = document.createElement(plain ? 'div' : 'button');
    row.className = 'relation-panel-row';
    var parts = relationRecordParts(opts.data, record, opts.vocab);
    var text = document.createElement('span');
    var phrase = parts.form + (parts.connector ? ' ' + parts.connector : '');
    if (named) {
      var name = document.createElement('span');
      name.textContent = from.name + ', ';
      row.appendChild(name);
    }
    text.textContent = named ? phrase : firstUpper(phrase);
    if (parts.lang) text.lang = parts.lang;
    row.appendChild(text);
    var other = document.createElement('span');
    other.textContent = ' ' + parts.name;
    row.appendChild(other);
    var marks = certaintyMarks(record, {
      forms: opts.vocab.forms, siteLang: opts.vocab.lang, strings: opts.strings.certainty,
      name: from.name, relatedName: to.name
    });
    if (marks.close) {
      signs = true;
      row.insertAdjacentHTML('afterbegin', marks.open);
      row.insertAdjacentHTML('beforeend', marks.close);
    }
    if (!plain) {
      var key = relationPathKey(record);
      row.type = 'button';
      row.dataset.item = [record.doc, record.from, record.to, record.role].join('\u0000');
      row.setAttribute('aria-pressed', String(picked === key));
      row.addEventListener('click', function () {
        picked = picked === key ? null : key;
        rows.forEach(function (r) { r.row.setAttribute('aria-pressed', String(r.key === picked)); });
        opts.onPick(picked);
      });
      rows.push({ row: row, key: key });
    }
    element.appendChild(row);
  }

  function finish() {
    if (signs) {
      var key = document.createElement('p');
      key.className = 'cert-key';
      key.textContent = (opts.strings.certainty || {}).key || '';
      element.appendChild(key);
    }
    return element;
  }

  return { element: element, add: add, finish: finish };
}

// Version: v1.8.0
