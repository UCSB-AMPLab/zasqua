/**
 * Date certainty marks
 *
 * This module deals with marking a description's date as approximate or
 * uncertain wherever a script prints it: the entity and place timelines,
 * the graph tooltips, the search results and the collection tree. A date
 * the source gives as "ca. 1750" or "1750?" is stored as a range with a
 * `date_certainty` of "approximate" or "uncertain", and would otherwise
 * read as exact.
 *
 * `window.zasquaMarkDate(text, certainty)` returns the date text inside
 * the form for its certainty, from the i18n bundle ("ca. {date}" and
 * "{date} [?]" in the engine's bundles). The forms reach the page in the
 * JSON block with the id `date-certainty-forms`, which
 * `_partials/date-certainty-forms.html` writes on every page. Empty text,
 * an empty certainty, a value with no form, or a date that already
 * carries the sign (a free-text "ca. 1750" or "1750?") returns the text
 * unchanged.
 * The forms are site strings and are inserted as they are; callers
 * escape the date text as before and pass the result to the page the
 * way they passed the date.
 *
 * Version: v1.8.0
 */
(function () {
  'use strict';

  var forms;

  function readForms() {
    if (forms !== undefined) return forms;
    forms = null;
    var el = document.getElementById('date-certainty-forms');
    if (el) {
      try { forms = JSON.parse(el.textContent); } catch (e) { forms = null; }
    }
    return forms;
  }

  window.zasquaMarkDate = function (text, certainty) {
    if (!text || typeof certainty !== 'string' || !certainty) return text || '';
    // A free-text date that already carries the sign keeps it once.
    if (certainty === 'approximate' && /^\s*(ca\.|c\.(\s|\d)|circa\b|ca(\s|\d|$))/i.test(text)) return text;
    if (certainty === 'uncertain' && text.indexOf('?') !== -1) return text;
    var f = readForms();
    if (!f || !Object.prototype.hasOwnProperty.call(f, certainty)) return text;
    var form = f[certainty];
    if (typeof form !== 'string' || form.indexOf('{date}') === -1) return text;
    return form.split('{date}').join(text);
  };
})();

// Version: v1.8.0
