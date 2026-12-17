/**
 * External Resources — Which Authority Files a Site Links To
 *
 * This module deals with the list of external resources (authority files
 * and gazetteers) that a site matches its records against, and with the
 * identifiers a record carries in each. The engine names no resource in its
 * code: the list starts from the default the engine ships as data,
 * themes/base/data/external_resources.yaml, and each deployment changes it
 * through the `authority_sources` array of its vocabulary.json and the
 * `external_resources` tables of hugo.toml [params]. The Hugo templates
 * apply the same rule in layouts/_partials/external-resources.html.
 *
 * `mergeResources(base, ...lists)` applies each list over the one before,
 * by key and field by field: a field an entry gives replaces the earlier
 * value, a field it omits keeps it. `applies_to` is replaced as a whole, so
 * `applies_to: []` turns a resource off; a key the earlier lists lack is
 * added after them, in the order given. A label with no member that is a
 * non-empty string, a `url_template` or `uri_template` that is a string without
 * `{id}`, an `id_pattern` that is not a valid regular expression and an
 * `applies_to` that is not an array count as omitted. Two keys that differ
 * only in case are refused with an error that names both. A null or blank
 * template is a value: it records the identifier without linking it. TOML
 * has no null, so in hugo.toml an empty string stands for it. Deprecated
 * entries are kept and linked like any other.
 *
 * `loadExternalResources({ dataDir, instanceRoot })` returns the merged
 * list for a site: the default, then `<dataDir>/vocabulary.json`, then
 * `<instanceRoot>/hugo.toml`. A missing file is skipped; one that cannot
 * be parsed is skipped with a warning, so the default still applies.
 *
 * `resolveIds(record, resources)` returns the identifiers a record carries
 * for the resources in the list, as trimmed strings keyed by resource key.
 * They come from the record's `external_ids` map; while contract 1.x lasts,
 * a key the map lacks, or gives a null or blank value, is read from the
 * record's `<key>_id` field when that is one of the six contract 1.1
 * identifier fields (viaf_id, dbe_id, wikidata_id, tgn_id, whg_id, hgis_id),
 * so exports written before `external_ids` keep their links. Only strings
 * and integers from 0 to 9007199254740991 are identifiers; another number
 * counts as absent, with one warning per resource key. Null, blank and
 * whitespace-only values count as absent, and keys the list does not name
 * are ignored.
 *
 * `externalLinks(record, kind, resources, lang)` returns, in list order, one
 * entry per resource that applies to the record kind and for which the
 * record has an identifier: its key, label (`labelText`: the site
 * language's member, else en, else es, else the first other non-empty
 * string member alphabetically, else the key), identifier, page
 * URL and linked-data URI (both null when the resource has no
 * url_template), with the identifier percent-encoded (slashes and colons
 * kept) where it fills `{id}`. `hasExternalId` says whether there is at least one.
 *
 * Version: v1.7.0
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parse: parseToml } = require('smol-toml');
const { loadYaml } = require('./yaml');

const DEFAULT_FILE = path.join(__dirname, '..', 'themes', 'base', 'data', 'external_resources.yaml');

const RECORD_KINDS = ['entity', 'place', 'description', 'repository'];

function isBlank(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

function own(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// The members of a label to try, in order: `lang`, then en, then es, then
// the others in alphabetical order. Hugo reads a label as a map, which keeps
// no member order, and ranges over it alphabetically; the templates and the
// scripts use this one order so that they choose the same member.
function labelOrder(label, lang) {
  const order = [lang, 'en', 'es'].filter((k) => typeof k === 'string' && k !== '');
  for (const k of Object.keys(label).sort()) if (!order.includes(k)) order.push(k);
  return order;
}

/**
 * The text of a label for `lang`: a plain string, trimmed, or the first
 * member in labelOrder that is a non-empty string. '' when there is none.
 *
 * @param {string|object} label
 * @param {string} [lang]
 * @returns {string}
 */
function labelText(label, lang) {
  if (typeof label === 'string') return label.trim();
  if (!label || typeof label !== 'object' || Array.isArray(label)) return '';
  for (const k of labelOrder(label, lang)) {
    const v = label[k];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return '';
}

// A label counts when it has text: a non-blank string, or an object with at
// least one member that is a non-empty string.
function hasLabel(label) {
  return labelText(label, '') !== '';
}

// A template value: null for null or blank, the trimmed string when it
// holds {id}, undefined (omitted) for anything else.
function templateValue(v) {
  if (isBlank(v)) return null;
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t.includes('{id}') ? t : undefined;
}

function patternValue(v) {
  if (isBlank(v)) return null;
  if (typeof v !== 'string') return undefined;
  try {
    new RegExp(`^(?:${v.trim()})$`);
  } catch (err) {
    return undefined;
  }
  return v.trim();
}

/**
 * Apply each list of resource entries over the one before.
 *
 * @param {object[]} base — the default list
 * @param {...(object[]|null|undefined)} lists — deployment lists, in order
 * @returns {Array<{key: string, label: (string|object), url_template: (string|null),
 *   uri_template: (string|null), id_pattern: (string|null), applies_to: string[],
 *   deprecated: boolean}>}
 */
function mergeResources(base, ...lists) {
  const byKey = new Map();
  for (const list of [base, ...lists]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (isBlank(raw.key) || typeof raw.key === 'object') continue;
      const key = String(raw.key).trim();
      let entry = byKey.get(key);
      if (!entry) {
        entry = { key };
        byKey.set(key, entry);
      }
      if (own(raw, 'label') && hasLabel(raw.label)) entry.label = raw.label;
      for (const field of ['url_template', 'uri_template']) {
        if (!own(raw, field)) continue;
        const value = templateValue(raw[field]);
        if (value !== undefined) entry[field] = value;
      }
      if (own(raw, 'id_pattern')) {
        const value = patternValue(raw.id_pattern);
        if (value !== undefined) entry.id_pattern = value;
      }
      if (own(raw, 'applies_to') && Array.isArray(raw.applies_to)) {
        entry.applies_to = raw.applies_to
          .filter((k) => typeof k === 'string' && k.trim() !== '')
          .map((k) => k.trim());
      }
      if (own(raw, 'deprecated')) entry.deprecated = raw.deprecated === true;
    }
  }
  // Keys are matched as written, so two keys that differ only in case would
  // be two resources; Hugo lowercases the keys of page params, so the pages
  // could not tell them apart. Such a list is refused.
  const byLower = new Map();
  for (const key of byKey.keys()) {
    const lower = key.toLowerCase();
    if (byLower.has(lower)) {
      throw new Error(`[external-resources] the list of external resources has keys that differ only in case: "${byLower.get(lower)}" and "${key}"; rename one`);
    }
    byLower.set(lower, key);
  }
  // The latest list that names a key sets its place: keys of the last list
  // in their order, then keys of the one before that it does not name, and
  // so on back to the base.
  const final = [];
  for (const list of [base, ...lists].reverse()) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (isBlank(raw.key) || typeof raw.key === 'object') continue;
      const key = String(raw.key).trim();
      if (byKey.has(key) && !final.includes(key)) final.push(key);
    }
  }
  return final.map((key) => {
    const e = byKey.get(key);
    return {
      key,
      label: own(e, 'label') ? e.label : key,
      url_template: own(e, 'url_template') ? e.url_template : null,
      uri_template: own(e, 'uri_template') ? e.uri_template : null,
      id_pattern: own(e, 'id_pattern') ? e.id_pattern : null,
      applies_to: own(e, 'applies_to') ? e.applies_to : [],
      deprecated: e.deprecated === true,
    };
  });
}

/**
 * The engine's default list, from themes/base/data/external_resources.yaml.
 *
 * @param {string} [file] — another file to read, for tests
 * @returns {object[]}
 */
function loadDefaultResources(file = DEFAULT_FILE) {
  const data = loadYaml(fs.readFileSync(file, 'utf8'));
  return data && Array.isArray(data.resources) ? data.resources : [];
}

function warn(message) {
  console.warn(`[external-resources] WARN: ${message}`);
}

/**
 * The merged list for a site: the default, then vocabulary.json's
 * authority_sources, then hugo.toml's [params] external_resources.
 *
 * @param {{dataDir?: string, instanceRoot?: string, defaults?: object[]}} [opts]
 *   dataDir holds vocabulary.json (the exports, or assets/hugo-data, which
 *   holds a copy); instanceRoot holds hugo.toml; defaults replaces the
 *   engine's default list, for tests
 * @returns {object[]}
 */
function loadExternalResources({ dataDir, instanceRoot, defaults } = {}) {
  const base = Array.isArray(defaults) ? defaults : loadDefaultResources();
  let fromVocabulary = null;
  if (dataDir) {
    const file = path.join(dataDir, 'vocabulary.json');
    if (fs.existsSync(file)) {
      try {
        const vocabulary = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (vocabulary && Array.isArray(vocabulary.authority_sources)) fromVocabulary = vocabulary.authority_sources;
      } catch (err) {
        warn(`could not read ${file} (${err.message}); its authority_sources are not applied`);
      }
    }
  }
  let fromConfig = null;
  if (instanceRoot) {
    const file = path.join(instanceRoot, 'hugo.toml');
    if (fs.existsSync(file)) {
      try {
        const cfg = parseToml(fs.readFileSync(file, 'utf8'));
        const list = cfg.params && cfg.params.external_resources;
        if (Array.isArray(list)) fromConfig = list;
      } catch (err) {
        warn(`could not read ${file} (${err.message}); its external_resources are not applied`);
      }
    }
  }
  return mergeResources(base, fromVocabulary, fromConfig);
}

// The contract 1.1 identifier fields, read as `external_ids` members during
// contract 1.x. No other `<key>_id` field is an identifier: `parent_id`, for
// one, is the hierarchy.
const LEGACY_ID_FIELDS = new Set(['viaf_id', 'dbe_id', 'wikidata_id', 'tgn_id', 'whg_id', 'hgis_id']);

const warnedNumbers = new Set();

// An identifier as a trimmed string, or null when absent. A number counts
// only when it is a safe integer of 0 or more: a larger one has already been
// rounded by the JSON reader, so its digits are not the identifier.
function identifier(v, key) {
  if (typeof v === 'number') {
    if (Number.isSafeInteger(v) && v >= 0) return String(v);
    if (!warnedNumbers.has(key)) {
      warnedNumbers.add(key);
      warn(`a ${key} identifier is the number ${v}, which is not an integer from 0 to 9007199254740991; `
        + 'it is ignored (write such an identifier as a string)');
    }
    return null;
  }
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim();
  return null;
}

/**
 * The record's identifiers for the resources in the list.
 *
 * @param {object} record — an entity, place, description or repository
 * @param {object[]} resources — the merged list
 * @returns {Object<string, string>} key → identifier, in list order
 */
function resolveIds(record, resources) {
  const out = {};
  if (!record || typeof record !== 'object') return out;
  const map = record.external_ids && typeof record.external_ids === 'object' && !Array.isArray(record.external_ids)
    ? record.external_ids : {};
  for (const { key } of resources) {
    let id = own(map, key) ? identifier(map[key], key) : null;
    if (id === null) {
      const legacy = `${key}_id`;
      if (LEGACY_ID_FIELDS.has(legacy) && own(record, legacy)) id = identifier(record[legacy], key);
    }
    if (id !== null) out[key] = id;
  }
  return out;
}

// An identifier percent-encoded for an address: every character outside
// RFC 3986's unreserved set (letters, digits, - . _ ~) becomes %XX for each
// byte of its UTF-8 form, a space %20, except / and :, which stay as they
// are. Both are legal in a path and in a query, and resolvers of ARKs,
// Handles and DOIs expect them literal (ark:/12345/x1). encodeURIComponent
// leaves ! ' ( ) * as they are, so they are encoded here. The templates
// encode the same way (urlquery, with + turned into %20 and %2F and %3A
// turned back). An unpaired surrogate, which encodeURIComponent rejects,
// becomes U+FFFD first (%EF%BF%BD), the character Go's JSON reader gives it,
// so the templates, which read the same data in Hugo, produce the same
// address.
function wellFormed(text) {
  if (typeof text.toWellFormed === 'function') return text.toWellFormed();
  return text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

function encodeId(id) {
  return encodeURIComponent(wellFormed(id))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, '/')
    .replace(/%3A/g, ':');
}

function fill(template, id) {
  return template.split('{id}').join(encodeId(id));
}

/**
 * One entry per resource that applies to `kind` and that the record has an
 * identifier for, in list order.
 *
 * @param {object} record
 * @param {string} kind — entity, place, description or repository
 * @param {object[]} resources — the merged list
 * @param {string} [lang] — the site language (es, en): the label is that
 *   member, else en, else es, else the first other member that is a
 *   non-empty string, alphabetically, else the key
 * @returns {Array<{key: string, label: string, id: string, url: (string|null),
 *   uri: (string|null), resource: object}>}
 */
function externalLinks(record, kind, resources, lang = 'es') {
  const ids = resolveIds(record, resources);
  const links = [];
  for (const resource of resources) {
    if (!resource.applies_to.includes(kind) || !own(ids, resource.key)) continue;
    const id = ids[resource.key];
    const url = resource.url_template ? fill(resource.url_template, id) : null;
    const uri = url === null ? null : fill(resource.uri_template || resource.url_template, id);
    const label = labelText(resource.label, lang) || resource.key;
    links.push({ key: resource.key, label, id, url, uri, resource });
  }
  return links;
}

/**
 * Whether the record has an identifier for any resource that applies to
 * its kind, linked or not.
 *
 * @param {object} record
 * @param {string} kind
 * @param {object[]} resources
 * @returns {boolean}
 */
function hasExternalId(record, kind, resources) {
  const ids = resolveIds(record, resources);
  return resources.some((r) => r.applies_to.includes(kind) && own(ids, r.key));
}

/**
 * Whether an identifier may be written as a linked-data link: true when
 * the resource sets no id_pattern, or when the whole identifier matches it.
 *
 * @param {object} resource — an entry of the merged list
 * @param {string} id
 * @returns {boolean}
 */
function matchesIdPattern(resource, id) {
  if (!resource.id_pattern) return true;
  return new RegExp(`^(?:${resource.id_pattern})$`).test(id);
}

module.exports = {
  DEFAULT_FILE,
  RECORD_KINDS,
  mergeResources,
  loadDefaultResources,
  loadExternalResources,
  resolveIds,
  externalLinks,
  hasExternalId,
  matchesIdPattern,
  labelText,
};

// Version: v1.7.0
