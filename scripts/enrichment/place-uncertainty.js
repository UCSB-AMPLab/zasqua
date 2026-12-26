/**
 * Location Uncertainty of a Place
 *
 * This module deals with `uncertainty_m`, the radius in meters of the
 * circle a place lies within, around its coordinates. Historical places
 * are seldom identified to the meter, so the site shows the radius in
 * kilometers and never as less than one: to one decimal below 10 km
 * ("± 1.5 km", "± 1,5 km" in Spanish) and to the whole kilometer from
 * there ("± 40 km").
 *
 * Both the place pages and the places explorer take the text from here,
 * at build time, so the two always agree.
 *
 * @version v1.8.0
 */

'use strict';

const { numberFormat } = require('./number-format.js');

const MINIMUM_M = 1000;

/**
 * The radius the site shows for a place, in meters: at least 1,000, and
 * null when the place has no coordinates or no radius above zero.
 *
 * @param {object} place — a places.json record
 * @returns {number|null}
 */
function shownRadius({ latitude, longitude, uncertainty_m: radius }) {
  if (latitude == null || longitude == null) return null;
  if (typeof radius !== 'number' || !(radius > 0)) return null;
  return Math.max(MINIMUM_M, radius);
}

/**
 * The radius as text, or '' when there is none to show.
 *
 * @param {object} place — a places.json record
 * @param {string} locale — BCP 47 locale of the site
 * @returns {string}
 */
function uncertaintyLabel(place, locale) {
  const radius = shownRadius(place);
  if (radius === null) return '';
  const km = radius / 1000;
  const oneDecimal = Math.round(km * 10) / 10;
  return `± ${numberFormat(oneDecimal < 10 ? oneDecimal : Math.round(km), locale)} km`;
}

module.exports = { shownRadius, uncertaintyLabel };

// Version: v1.8.0
