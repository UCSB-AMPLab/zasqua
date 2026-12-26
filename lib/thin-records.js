/**
 * Thin Records — People Without a Page of Their Own
 *
 * This module deals with the people an archive knows only because someone
 * else's record names them: the wife, creditor or ward of a person in a
 * description. The export marks such an entity `known_only_from_relation`.
 * A page for one that is in a single description would repeat that
 * description, so the site builds a page only for those linked to enough
 * distinct descriptions. The number is an editorial choice, set as
 * `thin_record_min_descriptions` in the site's `[params]` (default 2; 0
 * gives every record a page).
 *
 * `codesWithoutPage(entities, entityLinks, min)` returns the codes of the
 * marked entities below that number. Several links in one description
 * count once, and an entity without the mark always has a page.
 * `loadCodesWithoutPage({ dataDir, instanceRoot, entities, entityLinks })`
 * reads the setting, and entity_links.json when the caller has not read it
 * already, some entity is marked and the minimum is above 0; it fails when
 * that file is missing, because without it every marked person would seem
 * to be in no description. precompute-links, generate-content, generate-eac
 * and remove-old-output all call it, so that the shards, the pages and the
 * EAC-CPF files agree on who is left out.
 *
 * @version v1.8.0
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { siteSetting } = require('./hugo-config');

const DEFAULT_MIN_DESCRIPTIONS = 2;

/**
 * The site's thin_record_min_descriptions, or the default when it is unset
 * or is not a whole number from 0 up (then with a warning).
 *
 * @param {string} instanceRoot
 * @param {function} [warn]
 * @returns {number}
 */
function thinRecordMinimum(instanceRoot, warn = console.warn) {
  const environment = process.env.HUGO_ENVIRONMENT || process.env.HUGO_ENV || 'production';
  const value = siteSetting(instanceRoot, 'params', ['thin_record_min_descriptions'], warn, environment);
  if (value === undefined) return DEFAULT_MIN_DESCRIPTIONS;
  if (Number.isSafeInteger(value) && value >= 0) return value;
  warn(`[thin-records] WARN: thin_record_min_descriptions must be a whole number from 0 up, not ${JSON.stringify(value)}; using ${DEFAULT_MIN_DESCRIPTIONS}`);
  return DEFAULT_MIN_DESCRIPTIONS;
}

const isThin = (entity) => Boolean(entity) && entity.known_only_from_relation === true;

/**
 * @param {object[]} entities
 * @param {object[]} entityLinks
 * @param {number} min
 * @returns {Set<string>}
 */
function codesWithoutPage(entities, entityLinks, min) {
  const refs = new Map();
  for (const e of entities || []) if (isThin(e)) refs.set(e.entity_code, new Set());
  if (refs.size === 0) return new Set();
  for (const link of entityLinks || []) {
    if (link && link.reference_code && refs.has(link.entity_code)) refs.get(link.entity_code).add(link.reference_code);
  }
  return new Set([...refs].filter(([, docs]) => docs.size < min).map(([code]) => code));
}

/**
 * @param {object} options
 * @param {string} options.dataDir — the exports directory
 * @param {string} options.instanceRoot
 * @param {object[]} options.entities
 * @param {object[]} [options.entityLinks] — entity_links.json, when read already
 * @returns {Set<string>}
 */
function loadCodesWithoutPage({ dataDir, instanceRoot, entities, entityLinks }) {
  if (!(entities || []).some(isThin)) return new Set();
  const min = thinRecordMinimum(instanceRoot);
  if (min === 0) return new Set();
  let links = entityLinks;
  if (!links) {
    const file = path.join(dataDir, 'entity_links.json');
    if (!fs.existsSync(file)) {
      throw new Error(`[thin-records] ${file} not found: it is needed to count the descriptions of people known only from a relation`);
    }
    links = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(links)) throw new Error(`[thin-records] ${file} is not an array of links`);
  }
  return codesWithoutPage(entities, links, min);
}

module.exports = { DEFAULT_MIN_DESCRIPTIONS, thinRecordMinimum, codesWithoutPage, loadCodesWithoutPage };

// Version: v1.8.0
