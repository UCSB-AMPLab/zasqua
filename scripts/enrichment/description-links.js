/**
 * Related Descriptions
 *
 * This module deals with the links between descriptions that an export
 * carries in `description_links.json`: an array of pairs, `{ a, b }`, each
 * naming two descriptions by reference code. A link has no direction, so
 * both descriptions list the other one on their pages.
 *
 * The export writes each pair once and never pairs a description with
 * itself. Data prepared by hand may not, so a repeated pair (in either
 * order) counts once and a self-link is skipped. A pair naming a
 * description that has no page in this build is left out as well, since
 * its link would lead nowhere; `zasqua validate` warns about such codes.
 *
 * @version v1.8.0
 */

'use strict';

/**
 * The related descriptions of each description, sorted by reference code.
 * One without a title takes its reference code, so that its link has text.
 *
 * @param {Array<{a: string, b: string}>} pairs — description_links.json
 * @param {Map<string, {title: string}>} byRefCode — description by reference code
 * @param {Set<string>} pageCodes — reference codes with a page in this build
 * @returns {Map<string, Array<{reference_code: string, title: string}>>}
 */
function relatedDescriptions(pairs, byRefCode, pageCodes) {
  const codesOf = new Map();
  const add = (from, to) => {
    if (!codesOf.has(from)) codesOf.set(from, new Set());
    codesOf.get(from).add(to);
  };
  for (const { a, b } of pairs) {
    if (a === b || !pageCodes.has(a) || !pageCodes.has(b)) continue;
    add(a, b);
    add(b, a);
  }
  const related = new Map();
  for (const [code, others] of codesOf) {
    related.set(code, [...others].sort().map(other => ({
      reference_code: other,
      title: String(byRefCode.get(other).title || '').trim() || other,
    })));
  }
  return related;
}

module.exports = { relatedDescriptions };

// Version: v1.8.0
