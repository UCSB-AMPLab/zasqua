/**
 * Date Certainty in EDTF
 *
 * This module deals with how a METS record says that a date is approximate
 * or uncertain. The Extended Date/Time Format (EDTF, part of ISO 8601-2)
 * puts a sign after the date: `1750~` is approximate and `1750?` is
 * uncertain. An interval is written with a slash, and each of its ends
 * carries its own sign: `1750~/1760~`.
 *
 * Only a date EDTF can express gets a sign: a year, a year and month, a full
 * date that exists in the calendar, or an interval of two of these in order.
 * The contract writes intervals as "1750 .. 1760"; a dash or a slash between
 * the two dates is read in the same way. Any other text ("12 de marzo de
 * 1750", "ca. 1750", "1750?") stays as it is, because a sign after free text
 * would not be EDTF, and `sign` comes back empty so that the caller can say
 * in words what the date does not.
 *
 * @version v1.8.1
 */

'use strict';

const SIGNS = { approximate: '~', uncertain: '?' };

const INTERVAL = /^(\d{4}(?:-\d{2}){0,2})(?:\s*(?:\.\.|\/|–|—)\s*|\s+-\s+|-(?=\d{4}(?:-|$)))(\d{4}(?:-\d{2}){0,2})$/;

/** Whether the text is YYYY, YYYY-MM or YYYY-MM-DD and names a date that exists. */
function isEdtfDate(text) {
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2] || 1), Number(match[3] || 1)];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Whether `start` is not later than `end`, compared to the precision both have. */
function inOrder(start, end) {
  const length = Math.min(start.length, end.length);
  return start.slice(0, length) <= end.slice(0, length);
}

/**
 * A date with the EDTF sign for its certainty.
 *
 * @param {string|null} expression — the description's date_expression
 * @param {string|null} certainty — the description's date_certainty
 * @returns {{date: string, certainty: string, sign: string}} `certainty` is
 *   '' when there is no date or the value is not one the site marks; `sign`
 *   is '' when the date is given unchanged
 */
function edtfDate(expression, certainty) {
  const text = String(expression ?? '').trim();
  if (!text || typeof certainty !== 'string' || !Object.hasOwn(SIGNS, certainty)) return { date: text, certainty: '', sign: '' };
  const sign = SIGNS[certainty];
  if (isEdtfDate(text)) return { date: text + sign, certainty, sign };
  const interval = INTERVAL.exec(text);
  if (interval && isEdtfDate(interval[1]) && isEdtfDate(interval[2]) && inOrder(interval[1], interval[2])) {
    return { date: `${interval[1]}${sign}/${interval[2]}${sign}`, certainty, sign };
  }
  return { date: text, certainty, sign: '' };
}

module.exports = { edtfDate };

// Version: v1.8.1
