/**
 * EAD3 Import Adapter — Links-Only, Standard-Profile Aware
 *
 * This module deals with converting EAD3 XML exports (from AtoM,
 * ArchivesSpace, or other EAD3-compliant systems) into the six-file JSON
 * contract that `zasqua validate` and `zasqua build` consume.
 *
 * Behaviour governing this adapter:
 *
 *   Scope — the canonical EAD3 core, validated against real AtoM and
 *   ArchivesSpace export fixtures. Both numbered (c01–c12, AtoM style) and
 *   unnumbered (<c>, EAD3 standard) nesting are supported.
 *
 *   Descriptive standard — `descriptive_standard` is set from the
 *   `--standard` flag (default `isadg`). The calling dispatcher passes this
 *   as `standard`.
 *
 *   Links only, no authority minting — EAD3 does NOT mint authority records.
 *   `entity_links` and `place_links` are emitted only when a <controlaccess>
 *   element carries an `@identifier` that matches an existing `entity_code`
 *   or `place_code` in the site's authority files, which are written to the
 *   output unchanged. The match key is the
 *   EAD3 `@identifier` attribute, compared directly against
 *   `entity_code` / `place_code`.
 *
 *   Bare names stay as prose — bare-string or unmatched names are NOT
 *   promoted to entity or place records. They are kept in the description's
 *   notes field, in one sentence in the site's language. A reconciliation report (`import-report.json`)
 *   tallies carried versus skipped access points.
 *
 *   Internal elements — what the finding aid marks with
 *   audience="internal" is left out before the file is parsed.
 *
 * XML parsing uses `fast-xml-parser` 5.8.0 (MIT). All text fields are run
 * through `sanitizeField` from `lib/sanitize.js` so that imported markup
 * cannot inject scripts into the published site. The parser does not resolve
 * external entities or DOCTYPE declarations — this is the parser's default
 * behaviour, and no entity-processing option is enabled here, which closes
 * the XML external-entity attack surface.
 *
 * Public API:
 *
 *   run({ src, stagingDir, standard, instanceRoot, outDir })
 *     Parse the EAD3 XML at `src`, walk archdesc + dsc recursively, apply
 *     the element→field mapping, resolve entity/place links via @identifier
 *     match, and write six JSON contract files to `stagingDir`. Also writes
 *     `import-report.json` with the reconciliation report.
 *
 * Dependencies: fast-xml-parser 5.8.0 (MIT), sanitize.js.
 *
 * @version v1.8.1
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { XMLParser }     = require('fast-xml-parser');
const { sanitizeField } = require('../sanitize');
const { loadManifest }  = require('../manifest');
const { siteLanguage }  = require('../site-language');
const { bundleTexts }   = require('../bundle-texts');

// ---------------------------------------------------------------------------
// EAD3 @level → canonical description_level vocabulary
// ---------------------------------------------------------------------------

const LEVEL_MAP = {
  fonds:      'fonds',
  subfonds:   'subfonds',
  series:     'series',
  subseries:  'subseries',
  file:       'file',
  item:       'item',
  collection: 'collection',
  recordgrp:  'file',  // EAD3 synonym for file-level grouping
  subgrp:     'subseries',
  class:      'section',
  otherlevel: 'item',  // fallback; @otherlevel attr value used if available
};

/**
 * Map an EAD3 @level attribute value to a canonical description_level key.
 *
 * @param {string} level   — EAD3 @level value
 * @param {string} [other] — @otherlevel fallback
 * @returns {string}
 */
function mapLevel(level, other) {
  if (!level) return 'item';
  const key = (level || '').toLowerCase().trim();
  if (key === 'otherlevel' && other) return sanitizeField(other).toLowerCase().trim() || 'item';
  return LEVEL_MAP[key] || key;
}

// ---------------------------------------------------------------------------
// fast-xml-parser configuration
// ---------------------------------------------------------------------------

/** Component element names that must always be treated as arrays. */
const COMPONENT_NAMES = [
  'c',
  'c01','c02','c03','c04','c05','c06',
  'c07','c08','c09','c10','c11','c12',
];

/** Controlaccess element names that must always be treated as arrays. */
const ACCESS_POINT_NAMES = [
  'persname', 'corpname', 'famname', 'geogname',
  'subject', 'function', 'genreform',
];

const PARSER_OPTS = {
  ignoreAttributes:    false,
  attributeNamePrefix: '@_',
  trimValues:          true,
  // Everything stays text: as a number, the code "001" would become "1"
  parseTagValue:       false,
  isArray: (name) =>
    COMPONENT_NAMES.includes(name) || ACCESS_POINT_NAMES.includes(name) ||
    name === 'dao' || name === 'container' || name === 'p',
};

// ---------------------------------------------------------------------------
// Internal helpers — XML text extraction
// ---------------------------------------------------------------------------

/**
 * Extract the text content of an XML element parsed by fast-xml-parser.
 * Handles both plain-string elements and objects with `#text`.
 *
 * @param {*} el
 * @returns {string}
 */
function textOf(el) {
  if (el === null || el === undefined) return '';
  if (typeof el === 'string') return el;
  if (typeof el === 'number') return String(el);
  if (typeof el === 'object' && el['#text'] !== undefined) return String(el['#text']);
  return '';
}

/**
 * The name in `<persname>`, `<corpname>`, `<famname>` or `<geogname>`. EAD3
 * has it in one or more `<part>` elements; some systems write it directly.
 *
 * @param {*} el
 * @returns {string}
 */
function nameOf(el) {
  const parts = el && typeof el === 'object' && el.part !== undefined ? [].concat(el.part) : [];
  return [el, ...parts].map(e => textOf(e).trim()).filter(Boolean).join(', ');
}

// Many finding aids mark their header as internal. It has the code of the
// repository, and the import publishes nothing else from it.
const HEADERS = ['eadheader', 'control'];

/** Whether a tag has audience="internal", and not those words in another attribute */
function isInternal(attrs) {
  return [...attrs.matchAll(/([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g)]
    .some(([, name, value]) => name === 'audience' && value.slice(1, -1).trim() === 'internal');
}

/**
 * Leave out the elements with audience="internal", which are for the staff
 * of the repository, with all they contain. A finding aid that is internal
 * as a whole is not imported.
 *
 * @param {string} xml
 * @returns {{ xml: string, count: number }} — elements left out, those inside another not counted
 */
function withoutInternal(xml) {
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  let kept = '';
  let from = 0;   // where the text not yet copied starts
  let depth = 0;  // open elements inside the one being left out, itself included
  let count = 0;
  for (const m of xml.matchAll(token)) {
    const [whole, closing, name, attrs] = m;
    if (!name) continue;
    const empty = attrs.endsWith('/');
    if (depth) {
      if (closing) depth--;
      else if (!empty) depth++;
      if (!depth) from = m.index + whole.length;
      continue;
    }
    if (closing || HEADERS.includes(name) || !isInternal(attrs)) continue;
    if (name === 'ead' || name === 'archdesc') {
      throw new Error(`[import ead3] the whole finding aid is marked as internal (<${name} audience="internal">). Remove the mark from the file if you want to publish it`);
    }
    count++;
    kept += xml.slice(from, m.index);
    from = m.index + whole.length;
    if (!empty) depth = 1;
  }
  return { xml: depth ? kept : kept + xml.slice(from), count };
}

/**
 * Turn the markup inside `<p>`, `<unittitle>` and `<part>` (`<emph>`, `<title>`,
 * `<lb/>`, names) into plain text before the file is parsed. The parser
 * gives an element with text and elements in it as an object, and the words
 * inside those elements would be lost. A paragraph with another inside it,
 * or with CDATA, is left as it is.
 *
 * @param {string} xml
 * @returns {string}
 */
function flattenInlineMarkup(xml) {
  // Comments go first, since one can hold a tag
  const clean = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, m => (m.startsWith('<!--') ? '' : m));
  return clean.replace(/<(p|unittitle|part)((?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?)(?<!\/)>([\s\S]*?)<\/\1\s*>/g, (whole, tag, attrs, inner) => {
    if (!inner.includes('<') || inner.includes('<![CDATA[') || new RegExp(`<${tag}[\\s>/]`).test(inner)) return whole;
    const text = inner
      .replace(/<lb\s*\/?>|<\/item\s*>/g, '\n')
      // A quoted attribute can hold a ">"
      .replace(/<(?:[^<>"']|"[^"]*"|'[^']*')+>/g, '');
    return `<${tag}${attrs}>${text}</${tag}>`;
  });
}

/**
 * The reference code of a `<did>`. With several `<unitid>`, it is the first
 * without a `@localtype` ("former", "alternative"), or else the first with
 * text.
 *
 * @param {*} unitid — one parsed element, or an array of them
 * @returns {string}
 */
function unitidOf(unitid) {
  const all = (Array.isArray(unitid) ? unitid : [unitid])
    .map(el => ({ code: sanitizeField(textOf(el)) || '', local: Boolean(el && el['@_localtype']) }))
    .filter(u => u.code);
  return (all.find(u => !u.local) || all[0] || { code: '' }).code;
}

/**
 * Extract and join all <p> elements within a block element (e.g. scopecontent).
 * The description page turns `|` into a list in scope and content, extent
 * and notes only; in any other field it would be shown as it is, and there
 * paragraphs are separated by a blank line.
 *
 * @param {object|string} blockEl — parsed block element (e.g. scopecontent)
 * @param {string} separator
 * @returns {string}
 */
function joinParagraphs(blockEl, separator) {
  if (!blockEl) return '';
  if (typeof blockEl === 'string') return sanitizeField(blockEl);
  if (Array.isArray(blockEl)) {
    return blockEl.map(el => joinParagraphs(el, separator)).filter(Boolean).join(separator);
  }
  const paras = blockEl.p;
  if (!paras) return sanitizeField(textOf(blockEl));
  const arr = Array.isArray(paras) ? paras : [paras];
  return arr
    .map(p => sanitizeField(textOf(p)))
    .filter(Boolean)
    .join(separator);
}

/**
 * Extract a simple text field from a block element, falling back to '' if absent.
 *
 * @param {object|string} blockEl
 * @returns {string}
 */
function blockText(blockEl, separator = '\n\n') {
  return joinParagraphs(blockEl, separator);
}

// ---------------------------------------------------------------------------
// Repository code derivation
// ---------------------------------------------------------------------------

/**
 * Derive the repository_code from <eadid> attributes.
 * Prefers countrycode + mainagencycode joined with '-'; falls back to
 * @identifier if present; otherwise uses the eadid text content.
 *
 * @param {object} eadid — parsed eadid element
 * @returns {string}
 */
function deriveRepositoryCode(eadid) {
  if (!eadid) return 'unknown';
  const country  = eadid['@_countrycode']      || '';
  const agency   = eadid['@_mainagencycode']   || '';
  if (country && agency) return `${country}-${agency}`;
  const identifier = eadid['@_identifier'] || '';
  if (identifier) return identifier;
  return sanitizeField(textOf(eadid)) || 'unknown';
}

// ---------------------------------------------------------------------------
// Date extraction
// ---------------------------------------------------------------------------

/**
 * Extract date_expression and date_start from a <unitdate> element (or array).
 *
 * When `unitdate` is an array (common in AtoM/AS exports that carry both a
 * creation date and a bulk date), all expressions are joined with '; ' so no
 * date information is silently discarded. The earliest @normal value (the first
 * element in document order) is used for date_start. If `quirks` is provided
 * and the array has more than one entry, a note recording how many additional
 * unitdate values were present is pushed to make the data loss auditable.
 *
 * @param {*}        unitdate — parsed unitdate (string, object, or array)
 * @param {string[]} [quirks] — optional dialect_quirks log (mutated if provided)
 * @returns {{ date_expression: string, date_start: string }}
 */
function extractDates(unitdate, quirks) {
  if (!unitdate) return { date_expression: '', date_start: '' };

  const arr = Array.isArray(unitdate) ? unitdate : [unitdate];
  if (arr.length === 0 || !arr[0]) return { date_expression: '', date_start: '' };

  // Join all expressions so no date value is silently dropped.
  const expressions = arr
    .map(el => sanitizeField(textOf(el)))
    .filter(Boolean);
  const expression = expressions.join('; ');

  // Use the first @normal for date_start (earliest in document order).
  const firstEl = arr[0];
  const normal  = typeof firstEl === 'object' ? (firstEl['@_normal'] || '') : '';
  let dateStart = '';
  if (normal) {
    const start = normal.split('/')[0].trim();
    dateStart = sanitizeField(start);
  }

  // Record any extra unitdate values in dialect_quirks for auditability.
  if (Array.isArray(quirks) && arr.length > 1) {
    quirks.push(
      `unitdate array with ${arr.length} entries: joined all expressions; ` +
      `${arr.length - 1} additional unitdate value(s) beyond the first`
    );
  }

  return { date_expression: expression, date_start: dateStart };
}

// ---------------------------------------------------------------------------
// DAO → IIIF manifest URL extraction
// ---------------------------------------------------------------------------

/**
 * Extract a IIIF manifest URL from a <dao> element.
 * Only returns a URL if the href looks like a IIIF manifest (ends in
 * '/manifest.json' or similar). Otherwise, documents it in quirks.
 * Supports both @href and @xlink:href (AtoM/AS dialects).
 *
 * @param {object[]} daos   — array of parsed <dao> elements
 * @param {string[]} quirks — dialect quirk log (mutated)
 * @returns {string} manifest URL or empty string
 */
function extractIiifManifest(daos, quirks) {
  if (!daos || !Array.isArray(daos) || daos.length === 0) return '';

  for (const dao of daos) {
    if (!dao || typeof dao !== 'object') continue;
    // PARSER_OPTS sets attributeNamePrefix: '@_' with no removeNSPrefix, so
    // '@_xlink:href' is the only namespaced form this parser can produce;
    // '@_xlink_href' is kept only as a defensive no-op — no known source emits it.
    const href = dao['@_href'] || dao['@_xlink:href'] || dao['@_xlink_href'] || '';
    if (!href) continue;
    if (href.includes('manifest.json') || href.includes('/manifest')) {
      return href;
    }
    // Non-IIIF DAO — note in quirks
    quirks.push(`dao href detected (non-IIIF): ${href}`);
  }
  return '';
}

// ---------------------------------------------------------------------------
// Authority loading
// ---------------------------------------------------------------------------

/**
 * Find the site's people or places: the first of `dirs` where the file has
 * records. The import writes them to its output unchanged, so a file that
 * cannot be read stops it instead of counting as empty.
 *
 * @param {string}   name    — 'entities.json' or 'places.json'
 * @param {string}   codeKey — 'entity_code' or 'place_code'
 * @param {string[]} dirs    — the folders to look in, in order
 * @returns {{ file: string|null, content: Buffer|null, codes: Set<string> }}
 */
function loadAuthorities(name, codeKey, dirs) {
  for (const dir of dirs) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    let content;
    let records;
    try {
      content = fs.readFileSync(file);
      records = JSON.parse(content.toString('utf8'));
    } catch (err) {
      throw new Error(`[import ead3] ${file} could not be read: ${err.message}`, { cause: err });
    }
    if (!Array.isArray(records)) throw new Error(`[import ead3] ${file} is not a list of records`);
    if (records.length === 0) continue;
    return { file, content, codes: new Set(records.map(r => r && r[codeKey]).filter(Boolean)) };
  }
  return { file: null, content: null, codes: new Set() };
}

// ---------------------------------------------------------------------------
// Access point (controlaccess) processing — links only, no authority minting
// ---------------------------------------------------------------------------

/**
 * Process <controlaccess> elements for a description.
 * Emits entity_link and place_link records ONLY when @identifier matches an
 * existing authority code. Bare/unmatched names are added to the notes
 * field of the description and counted in the reconciliation report.
 *
 * @param {object}   controlaccess — parsed controlaccess element
 * @param {string}   referenceCode — reference_code of the parent description
 * @param {Set<string>} entityCodes
 * @param {Set<string>} placeCodes
 * @param {object[]} entityLinks  — output array (mutated)
 * @param {object[]} placeLinks   — output array (mutated)
 * @param {object}   report       — reconciliation report object (mutated)
 * @returns {string[]} bare names to add to description notes
 */
function processControlaccess(
  controlaccess,
  referenceCode,
  entityCodes,
  placeCodes,
  entityLinks,
  placeLinks,
  report
) {
  if (!controlaccess) return [];

  const bareNames = [];

  // Entity-type access points: persname, corpname, famname
  for (const elementName of ['persname', 'corpname', 'famname']) {
    const elements = controlaccess[elementName];
    if (!elements) continue;
    const arr = Array.isArray(elements) ? elements : [elements];
    for (const el of arr) {
      const text       = sanitizeField(nameOf(el));
      const identifier = typeof el === 'object' ? (el['@_identifier'] || '') : '';
      const relator    = typeof el === 'object' ? (el['@_relator']    || '') : '';

      if (identifier && entityCodes.has(identifier)) {
        // Matched an existing authority code — emit an entity_link
        entityLinks.push({
          entity_code:    identifier,
          reference_code: referenceCode,
          role:           sanitizeField(relator) || 'subject',
          ...(text && { name_as_recorded: text }),
        });
        report.access_points.carried++;
        report.access_points.carried_list.push({ element: elementName, text, code: identifier, reference_code: referenceCode });
      } else {
        // No @identifier or unmatched — drop the name to prose, never mint
        bareNames.push(text);
        report.access_points.skipped++;
        report.access_points.skipped_list.push({
          element: elementName,
          text,
          reason: identifier ? `@identifier "${identifier}" not in authority file` : 'no @identifier',
        });
      }
    }
  }

  // Geographic access points: geogname
  const geognames = controlaccess['geogname'];
  if (geognames) {
    const arr = Array.isArray(geognames) ? geognames : [geognames];
    for (const el of arr) {
      const text       = sanitizeField(nameOf(el));
      const identifier = typeof el === 'object' ? (el['@_identifier'] || '') : '';
      const relator    = typeof el === 'object' ? (el['@_relator']    || '') : '';

      if (identifier && placeCodes.has(identifier)) {
        // Matched an existing authority code — emit a place_link
        placeLinks.push({
          place_code:     identifier,
          reference_code: referenceCode,
          role:           sanitizeField(relator) || 'place',
        });
        report.access_points.carried++;
        // A place link has no field for the name as the finding aid writes it
        report.access_points.carried_list.push({ element: 'geogname', text, code: identifier, reference_code: referenceCode });
      } else {
        // Bare or unmatched — drop the name to prose, never mint
        bareNames.push(text);
        report.access_points.skipped++;
        report.access_points.skipped_list.push({
          element: 'geogname',
          text,
          reason: identifier ? `@identifier "${identifier}" not in authority file` : 'no @identifier',
        });
      }
    }
  }

  return bareNames;
}

// ---------------------------------------------------------------------------
// Description walker
// ---------------------------------------------------------------------------

/**
 * Walk an archdesc or component element and extract a description record.
 *
 * @param {object}   el             — parsed element (archdesc or c/c01..c12)
 * @param {number}   id             — sequential integer id (auto-generated)
 * @param {string}   repositoryCode — inherited from eadid derivation
 * @param {string}   parentRefCode  — reference_code of parent (null for root)
 * @param {string}   standard       — descriptive standard key (e.g. 'isadg')
 * @param {Set<string>} entityCodes
 * @param {Set<string>} placeCodes
 * @param {object[]} descriptions   — output array (mutated)
 * @param {object[]} entityLinks    — output array (mutated)
 * @param {object[]} placeLinks     — output array (mutated)
 * @param {object}   report         — reconciliation report (mutated)
 * @param {number[]} counter        — [0]: mutable id counter
 */
function walkElement(
  el,
  repositoryCode,
  parentRefCode,
  standard,
  entityCodes,
  placeCodes,
  descriptions,
  entityLinks,
  placeLinks,
  report,
  counter
) {
  if (parentRefCode !== null && (!el || typeof el !== 'object')) return;

  const did = (el && el.did) || {};

  // --- reference_code ---
  const referenceCode = unitidOf(did.unitid);
  if (!referenceCode) {
    // A description needs a code, and one is never invented. The component is
    // left out and reported; those inside it hang from the nearest ancestor
    // that has a code.
    if (parentRefCode === null) {
      throw new Error(
        '[import ead3] The <archdesc> has no <unitid>, so the collection has no reference code. ' +
        'Add one to its <did> and import again.'
      );
    }
    (report.components_without_unitid ||= []).push({
      title: sanitizeField(textOf(did.unittitle)) || '',
      level: mapLevel(el['@_level'] || '', el['@_otherlevel'] || ''),
      parent_reference_code: parentRefCode,
    });
    for (const holder of [el, el.dsc]) {
      if (holder) walkComponentChildren(holder, parentRefCode, repositoryCode, standard, entityCodes, placeCodes,
                                        descriptions, entityLinks, placeLinks, report, counter);
    }
    return;
  }

  // --- id (auto-generated sequential integer) ---
  const id = ++counter[0];

  // --- title ---
  const title = sanitizeField(textOf(did.unittitle)) || '';

  // --- description_level ---
  const levelAttr = el['@_level'] || '';
  const otherLevel = el['@_otherlevel'] || '';
  const descriptionLevel = mapLevel(levelAttr, otherLevel);

  // --- dates ---
  const { date_expression, date_start } = extractDates(did.unitdate, report.dialect_quirks);

  // --- scope_content ---
  const scopeContent = blockText(el.scopecontent, '|');

  // --- access / use conditions ---
  const accessConditions       = blockText(el.accessrestrict);
  const reproductionConditions = blockText(el.userestrict);

  // --- arrangement ---
  const arrangement = blockText(el.arrangement);

  // --- extent ---
  let extent = '';
  if (did.physdesc) {
    const physdesc = did.physdesc;
    extent = sanitizeField(textOf(physdesc.extent) || textOf(physdesc)) || '';
  }

  // --- language ---
  let language = '';
  if (did.langmaterial) {
    const lm = did.langmaterial;
    if (lm.language) {
      language = sanitizeField(textOf(lm.language)) || '';
    }
    if (!language) {
      language = sanitizeField(textOf(lm)) || '';
    }
  }

  // --- optional text fields ---
  const locationOfOriginals = blockText(el.originalsloc);
  const locationOfCopies    = blockText(el.altformavail);
  const relatedMaterials    = blockText(el.relatedmaterial) || blockText(el.separatedmaterial);
  const findingAids         = blockText(el.otherfindaid);

  // --- notes ---
  const oddNotes = blockText(el.odd, '|') || blockText(el.note, '|');

  // --- DAO → iiif_manifest_url ---
  const daos       = did.dao ? (Array.isArray(did.dao) ? did.dao : [did.dao]) : [];
  // Also check dao at component level (some EAD3 dialects place it there)
  const componentDaos = el.dao ? (Array.isArray(el.dao) ? el.dao : [el.dao]) : [];
  const allDaos = [...daos, ...componentDaos];
  const iiifManifestUrl = extractIiifManifest(allDaos, report.dialect_quirks);

  if (allDaos.length > 0 && iiifManifestUrl) {
    report.dialect_quirks.push(`dao xlink:href detected on 1 component(s)`);
  }

  // --- controlaccess → entity/place links + bare names ---
  const linksBefore = [entityLinks.length, placeLinks.length];
  const bareNames = processControlaccess(
    el.controlaccess,
    referenceCode,
    entityCodes,
    placeCodes,
    entityLinks,
    placeLinks,
    report
  );

  // --- Compose notes: odd notes + names without a link ---
  // A name with "|" in it would be split in two notes
  const names = [...new Set(bareNames.filter(Boolean))].join('; ').replaceAll('|', ',');
  const noteParts = [oddNotes, names && counter.otherNamesText.replace('{names}', () => names)].filter(Boolean);
  const notes = noteParts.join('|');

  // --- Build description record ---
  const desc = {
    id,
    reference_code: referenceCode,
    title,
    description_level: descriptionLevel,
    parent_reference_code: parentRefCode || null,
    repository_code: repositoryCode,
  };

  if (date_expression) desc.date_expression = date_expression;
  if (date_start)      desc.date_start      = date_start;
  if (scopeContent)    desc.scope_content   = scopeContent;
  if (extent)          desc.extent          = extent;
  if (language)        desc.language        = language;
  if (accessConditions)        desc.access_conditions       = accessConditions;
  if (reproductionConditions)  desc.reproduction_conditions = reproductionConditions;
  if (arrangement)             desc.arrangement             = arrangement;
  if (locationOfOriginals)     desc.location_of_originals   = locationOfOriginals;
  if (locationOfCopies)        desc.location_of_copies      = locationOfCopies;
  if (relatedMaterials)        desc.related_materials        = relatedMaterials;
  if (findingAids)             desc.finding_aids             = findingAids;
  if (iiifManifestUrl)         desc.iiif_manifest_url        = iiifManifestUrl;
  if (notes)                   desc.notes                    = notes;

  desc.descriptive_standard = standard;

  descriptions.push(desc);

  // The timelines of people and places read these from the link
  for (const link of [...entityLinks.slice(linksBefore[0]), ...placeLinks.slice(linksBefore[1])]) {
    link.title = title;
    if (date_expression) link.date_expression = date_expression;
    if (date_start) link.date_start = date_start;
    link.repository_code = repositoryCode;
  }

  // --- Recurse into DSC components ---
  const dsc = el.dsc || null;
  if (dsc) {
    walkDsc(dsc, referenceCode, repositoryCode, standard, entityCodes, placeCodes,
            descriptions, entityLinks, placeLinks, report, counter);
  }

  // Also recurse into inline component children (for component-level children)
  walkComponentChildren(el, referenceCode, repositoryCode, standard, entityCodes, placeCodes,
                        descriptions, entityLinks, placeLinks, report, counter);
}

/**
 * Walk a <dsc> element, processing all immediate component children.
 */
function walkDsc(
  dsc,
  parentRefCode,
  repositoryCode,
  standard,
  entityCodes,
  placeCodes,
  descriptions,
  entityLinks,
  placeLinks,
  report,
  counter
) {
  if (!dsc) return;
  walkComponentChildren(dsc, parentRefCode, repositoryCode, standard, entityCodes, placeCodes,
                        descriptions, entityLinks, placeLinks, report, counter);
}

/**
 * Walk all component children of any element (dsc or c/c01-c12).
 * Handles both unnumbered <c> and numbered <c01>–<c12> nesting styles.
 */
function walkComponentChildren(
  parent,
  parentRefCode,
  repositoryCode,
  standard,
  entityCodes,
  placeCodes,
  descriptions,
  entityLinks,
  placeLinks,
  report,
  counter
) {
  for (const componentName of COMPONENT_NAMES) {
    const children = parent[componentName];
    if (!children) continue;
    const arr = Array.isArray(children) ? children : [children];
    // Detect numbered components for dialect_quirks log
    if (componentName !== 'c' && !report.dialect_quirks.includes('numbered component elements (c01/c02) detected — treated as <c> per EAD3 recommendation')) {
      report.dialect_quirks.push('numbered component elements (c01/c02) detected — treated as <c> per EAD3 recommendation');
    }
    for (const child of arr) {
      walkElement(child, repositoryCode, parentRefCode, standard,
                  entityCodes, placeCodes, descriptions, entityLinks,
                  placeLinks, report, counter);
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Convert an EAD3 XML export into the six-file contract.
 *
 * @param {object} opts
 * @param {string} opts.src          — path to the EAD3 XML file
 * @param {string} opts.stagingDir   — directory to write JSON output into
 * @param {string} [opts.standard]   — descriptive standard key (default: 'isadg')
 * @param {string} [opts.instanceRoot] — the site's folder; its people and places are read from `exports/` or from here
 * @param {string} [opts.outDir]     — the folder whose files the import will replace; read after the other two
 */
async function run({ src, stagingDir, standard, instanceRoot, outDir }) {
  const std = standard || 'isadg';

  // Read and parse the XML — no entity resolution, no DOCTYPE fetch, so a
  // hostile EAD3 file cannot read local files or reach out over the network.
  const { xml: xmlContent, count: internalCount } = withoutInternal(fs.readFileSync(src, 'utf8'));
  if (internalCount) console.log(`[import ead3] ${internalCount} element(s) marked as internal were left out`);
  const parser = new XMLParser(PARSER_OPTS);
  const doc    = parser.parse(flattenInlineMarkup(xmlContent));

  // Navigate to <ead> root (parser may unwrap namespace declarations)
  const ead = doc.ead || doc;

  // --- Repository code from eadheader/eadid ---
  const eadheader    = ead.eadheader || {};
  const eadid        = eadheader.eadid || null;
  const repositoryCode = deriveRepositoryCode(eadid);

  // --- Load authority codes for link matching ---
  // The files the site is built from come first, then the site's own folder.
  // Those in the output folder come last: an earlier import can have left
  // there people and places since corrected or removed in the site.
  const root = instanceRoot || path.dirname(src);
  const dirs = [process.env.DATA_DIR || path.join(root, 'exports'), root, outDir].filter(Boolean);
  const entities = loadAuthorities('entities.json', 'entity_code', dirs);
  const places   = loadAuthorities('places.json', 'place_code', dirs);
  // The build ignores the links of a module that is off, and a linked name
  // leaves the notes, so with the module off the names stay in the notes.
  const manifest = loadManifest(root);
  const { modules = {} } = manifest;
  const entityCodes = modules.entities ? entities.codes : new Set();
  const placeCodes  = modules.places ? places.codes : new Set();

  // --- Output arrays ---
  const descriptions  = [];
  const entityLinks   = [];
  const placeLinks    = [];

  // --- Repository record (minimal: id, code, name) ---
  let repositoryName = '';
  const archdesc = ead.archdesc || {};
  const archdescDid = archdesc.did || {};
  const repositoryEl = archdescDid.repository || {};
  // corpname may be an array (isArray config includes 'corpname')
  const corpnameRaw = repositoryEl.corpname;
  const corpnameEl  = Array.isArray(corpnameRaw) ? corpnameRaw[0] : corpnameRaw;
  repositoryName = sanitizeField(nameOf(corpnameEl) || textOf(repositoryEl)) || '';

  const repositories = repositoryName
    ? [{ id: 1, code: repositoryCode, name: repositoryName }]
    : [{ id: 1, code: repositoryCode, name: repositoryCode }];

  // --- Reconciliation report skeleton ---
  const report = {
    format:              'ead3',
    dialect:             'unknown',
    standard:            std,
    descriptions_count:  0,
    repositories_count:  repositories.length,
    access_points: {
      carried:      0,
      skipped:      0,
      skipped_list: [],
      carried_list: [],
    },
    internal_elements: internalCount,
    dialect_quirks: [],
  };

  // --- Walk archdesc ---
  const counter = [0]; // mutable id counter
  const { base, locale } = siteLanguage(manifest);
  counter.otherNamesText = bundleTexts('import', { language: base, locale, instanceRoot: root }).otherNames;
  walkElement(archdesc, repositoryCode, null, std,
              entityCodes, placeCodes,
              descriptions, entityLinks, placeLinks,
              report, counter);

  // --- Detect dialect from component naming ---
  const hasNumbered = report.dialect_quirks.some(q => q.includes('numbered component elements'));
  report.dialect = hasNumbered ? 'atom' : 'archivesspace';

  // Deduplicate dialect_quirks — dao quirk may be added multiple times.
  // Rewrite the dao quirk with the correct count.
  const daoQuirkIdx = report.dialect_quirks.findIndex(q => q.startsWith('dao xlink:href detected on'));
  if (daoQuirkIdx !== -1) {
    // Count unique descriptions that have iiif_manifest_url
    const daoDescCount = descriptions.filter(d => d.iiif_manifest_url).length;
    report.dialect_quirks[daoQuirkIdx] = `dao xlink:href detected on ${daoDescCount} component(s)`;
    // Remove any subsequent duplicates
    report.dialect_quirks = report.dialect_quirks.filter((q, i) =>
      i === daoQuirkIdx || !q.startsWith('dao xlink:href detected on')
    );
  }

  report.descriptions_count = descriptions.length;
  if (report.components_without_unitid) {
    console.warn(
      `[import ead3] ${report.components_without_unitid.length} component(s) have no <unitid> and were left out; ` +
      'the components inside them were kept. They are listed in import-report.json.'
    );
  }

  // --- Write six contract files ---
  const write = (name, data) =>
    fs.writeFileSync(path.join(stagingDir, name), JSON.stringify(data, null, 2), 'utf8');

  write('descriptions.json',  descriptions);
  write('repositories.json',  repositories);
  // EAD3 never mints authority records: the site's own go through unchanged
  const keep = (name, { file, content, codes }) => {
    if (!file) return write(name, []);
    fs.writeFileSync(path.join(stagingDir, name), content);
    console.log(`[import ead3] ${name}: kept ${file} as it is (records: ${codes.size})`);
  };
  keep('entities.json', entities);
  write('entity_links.json',  entityLinks);
  keep('places.json', places);
  write('place_links.json',   placeLinks);
  write('import-report.json', report);
}

module.exports = { run };

// Version: v1.8.1
