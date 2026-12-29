#!/usr/bin/env node
/**
 * Generate Hugo Content JSON
 *
 * This script does the heavy lifting between the raw Zasqua archival
 * exports and the Hugo static-site build. It reads the contract files
 * under `exports/`, attaches every piece of computed context
 * each Hugo template will need (breadcrumb chains, pre-formatted dates,
 * inline repository objects, each description's people with the details
 * their rows show, linked-document counts), and writes three denormalised JSON files to `assets/hugo-
 * data/` — one for descriptions, one for entities, one for places.
 *
 * Dates and counts are formatted in the site's interface language, the
 * manifest's `[ui] language` read through `lib/site-language.js`.
 *
 * Why pre-enrich: Hugo's Go template language is capable but slow at
 * repeated lookups over large arrays; doing the work once here in Node
 * (where all the existing logic already lives) saves minutes per build
 * at the Zasqua scale (192K pages).
 * It also means every byte of date formatting, cycle protection, and
 * link shaping is covered by the vitest suite — not buried in Go
 * templates where it would be untestable in isolation.
 *
 * Pipeline context:
 *   Runs in `build.sh` AFTER `scripts/precompute-links.js` and BEFORE
 *   the `hugo` command. Reads `exports/*.json` plus the reverse-lookup
 *   files from precompute-links; writes `assets/hugo-data/*.json`.
 *
 * Inputs (all under exports/):
 *   descriptions.json, entities.json, places.json, repositories.json
 *   description_links.json (optional: pairs of related descriptions)
 *   desc-entity-lookup.json, desc-place-lookup.json
 *   entity-relations.json (each person's relation lines)
 *   entity-links/{code}.json (one file per entity, length = _linked_count)
 *   place-links/{code}.json  (same for places)
 *
 * Outputs (under assets/hugo-data/):
 *   descriptions/NNN.json — enriched records for one fixed-size shard
 *                        (SHARD_SIZE = 20,000); every record carries
 *                        ancestor_chain, date_formatted, repository
 *                        (inline), entity_links, place_links,
 *                        related_descriptions (when it has any), plus
 *                        pass-through ISAD(G) fields. Fixed record-count
 *                        sharding is universal — any corpus, any repo
 *                        distribution, always under V8's 512 MiB max-
 *                        string limit. Records are sorted by
 *                        (repository_code, reference_code) before
 *                        sharding so shards remain locally browsable.
 *   descriptions-index.json — { reference_code: shard_filename } lookup
 *                        so templates and tests can locate any record's
 *                        shard in O(1).
 *   entities.json     — display_name, date_formatted range, _linked_count,
 *                        `relations` for a person with relations (lines
 *                        by role and other party, from
 *                        enrichment/entity-relations.js), and
 *                        pass-through ISAAR CPF fields.
 *   places.json       — display_name, _linked_count, the uncertainty of the
 *                        location when it has one (uncertainty_radius in
 *                        meters and uncertainty_label, from
 *                        enrichment/place-uncertainty.js), pass-through
 *                        fields.
 *   repositories.json — every repository record passed through, plus an
 *                        auto-derived root_descriptions array (the top-level
 *                        descriptions that seed the repository page's first
 *                        Miller column) when the deployer did not supply one.
 *
 * Every enriched description also carries a `mets_url` for the reuse section,
 * three-state on `[params].mets_base_url` (shared with generate-mets.js via
 * readMetsConfig): base set → `${base}/{slug}.xml` (ignore inbound); base unset
 * → respect an inbound `mets_url`, else the default `/mets/{slug}.xml`. The
 * `zasqua mets` command writes the matching file; both derive the slug and base
 * the same way, so links and files agree. See deriveMetsUrl.
 *
 * Env flags:
 *   INSTANCE_ROOT  — path to the instance directory; defaults to process.cwd().
 *                    Set by the Zasqua CLI before invoking this script so that
 *                    instance-relative output paths (exports/, assets/hugo-data/)
 *                    resolve correctly when the engine lives in node_modules.
 *   DATA_DIR       — override the default `exports/` directory
 *   HUGO_DATA_DIR  — override the default `assets/hugo-data/` output directory
 *   DEV_LIMIT  — integer cap on each output array (fast local iteration);
 *                the ancestor-chain index is still built from the FULL set
 *                so truncated subsets don't lose their breadcrumbs.
 *
 * Exits 0 on success, 1 on any IO error, 2 on an ancestor-chain cycle
 * (a backend data bug — fail loudly so it gets fixed upstream).
 *
 * Optional exports: publisher.json and vocabulary.json (single JSON objects)
 * are copied to assets/hugo-data/ when present in the data directory; when
 * absent, a copy left there by an earlier build is deleted.
 *
 * External identifiers: every description, entity, place and repository
 * record is written with `external_ids` holding its identifiers for the
 * resources in the site's list (lib/external-resources.js: the engine's
 * default, the export's vocabulary.json, hugo.toml), as trimmed strings.
 * They come from the export's `external_ids` and, while contract 1.x
 * lasts, from the six contract 1.1 `<key>_id` fields (viaf_id, dbe_id,
 * wikidata_id, tgn_id, whg_id, hgis_id), so the templates read one map
 * and never the legacy fields. A record with none is written without the
 * member.
 *
 * Repository pass-through: writes repositories.json to assets/hugo-data/ so
 * the Hugo home-page template and the repository content adapter can load it
 * via `resources.Get`. Every original field is preserved (description counts,
 * imagery, identity); the additions are an auto-derived root_descriptions
 * array when the deployer omitted one and the resolved `external_ids`.
 *
 * Guarded reads: the optional-module input files (entities.json,
 * places.json, desc-entity-lookup.json, desc-place-lookup.json) are loaded
 * only when the corresponding module is enabled in the capability manifest.
 * When disabled, the variable defaults to an empty array or object so that
 * the enrichment functions receive an empty collection and the rest of the
 * pipeline proceeds without error. Core files (descriptions.json,
 * repositories.json) remain unguarded — they are always required.
 *
 * Output paths are parameterized so the engine and the instance can live in
 * separate directories: instance-relative paths resolve from INSTANCE_ROOT
 * (or process.cwd() as a fallback) rather than from the script's own
 * location, which lets the engine run from inside node_modules.
 *
 * The optional-module reads use a two-tier guard, the same pattern as
 * precompute-links.js: when a module is disabled the read is skipped and an
 * empty collection returned; when a module is enabled but its file is absent,
 * the script throws an actionable Error naming the module and the missing
 * path rather than letting a raw ENOENT stack escape.
 *
 * @version v1.8.1
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { formatDateNarrative } = require('./enrichment/date-format.js');
const { attachRelations } = require('./enrichment/entity-relations.js');
const { numberFormat } = require('./enrichment/number-format.js');
const { buildAncestorChain } = require('./enrichment/ancestor-chain.js');
const { enrichEntityLinks, enrichPlaceLinks, linkDisplayContext, searchNames } = require('./enrichment/link-enrichment.js');
const { relatedDescriptions } = require('./enrichment/description-links.js');
const { shownRadius, uncertaintyLabel } = require('./enrichment/place-uncertainty.js');
const { vocabRolesByLang } = require('../lib/vocab-roles.js');
const { loadCodesWithoutPage } = require('../lib/thin-records.js');
const { loadManifest } = require('../lib/manifest.js');
const { siteLanguage } = require('../lib/site-language.js');
const { readMetsConfig } = require('./generate-mets.js');
const { loadExternalResources, resolveIds } = require('../lib/external-resources.js');

const INSTANCE_ROOT = process.env.INSTANCE_ROOT || process.cwd();
const DATA_DIR = process.env.DATA_DIR || path.join(INSTANCE_ROOT, 'exports');
const OUT_DIR = process.env.HUGO_DATA_DIR || path.join(INSTANCE_ROOT, 'assets', 'hugo-data');
const DEV_LIMIT = process.env.DEV_LIMIT ? Number(process.env.DEV_LIMIT) : null;

function readJSON(relPath) {
  const full = path.join(DATA_DIR, relPath);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

/**
 * Copy an optional single-object export (publisher.json, vocabulary.json)
 * to the Hugo data directory. When the export is absent, any copy left in
 * the output directory by an earlier build is deleted, so a file removed
 * from the export does not survive in the site. Returns true when copied.
 */
function copyOptionalObject(name) {
  const src = path.join(DATA_DIR, name);
  const dest = path.join(OUT_DIR, name);
  if (!fs.existsSync(src)) {
    fs.rmSync(dest, { force: true });
    return false;
  }
  const parsed = JSON.parse(fs.readFileSync(src, 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${src} must be a single JSON object`);
  }
  fs.writeFileSync(dest, JSON.stringify(parsed, null, 2));
  return true;
}

/**
 * Read description_links.json, the pairs of related descriptions. An
 * export without the file has no links.
 */
function readDescriptionLinks() {
  const file = path.join(DATA_DIR, 'description_links.json');
  if (!fs.existsSync(file)) return [];
  const pairs = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(pairs)) throw new Error(`${file} must be a JSON array`);
  return pairs;
}

function writeJSON(name, data) {
  const full = path.join(OUT_DIR, name);
  if (DEV_LIMIT) {
    fs.writeFileSync(full, JSON.stringify(data, null, 2));
    return;
  }
  // Stream the output. The enriched descriptions.json exceeds V8's 512 MB
  // max string length on the full dataset, so JSON.stringify on the whole
  // array crashes with "Invalid string length". Write record-by-record.
  if (!Array.isArray(data)) {
    fs.writeFileSync(full, JSON.stringify(data));
    return;
  }
  const fd = fs.openSync(full, 'w');
  try {
    fs.writeSync(fd, '[');
    for (let i = 0; i < data.length; i++) {
      fs.writeSync(fd, (i > 0 ? ',' : '') + JSON.stringify(data[i]));
    }
    fs.writeSync(fd, ']');
  } finally {
    fs.closeSync(fd);
  }
}

function entityDisplayName(entity) {
  if (entity.display_name) return entity.display_name;
  const parts = [entity.given_name, entity.surname].filter(Boolean);
  return parts.length ? parts.join(' ') : entity.entity_code;
}

function loadLinkedCounts(indexFile, keyField) {
  const map = new Map();
  try {
    const index = readJSON(indexFile);
    for (const entry of index) {
      map.set(entry[keyField], entry.linked_description_count || 0);
    }
  } catch {
    // Index missing — caller treats unset codes as 0
  }
  return map;
}

/**
 * Derive the reuse-section METS link for a description. Three-state on the
 * deployer's `mets_base_url` ([params] in hugo.toml, read via readMetsConfig):
 *   - base SET   → `${base}/${slug}.xml` for every record, ignoring any inbound
 *                  mets_url (consistency + future records get a uniform URL).
 *   - base UNSET → respect an inbound `mets_url` when present, else derive the
 *                  default `/mets/{slug}.xml` (served with the site).
 * A `mets_url` written as null or '' counts as absent: `zasqua mets` writes a
 * file for every description, so such a value never hides the link.
 * slug = reference_code with ? and # stripped — matches the permalink and the
 * filename generate-mets.js writes. The base and the file generator read the
 * same config, so links and files agree regardless of which runs first.
 *
 * @param {object} desc
 * @param {string|null} metsBaseUrl — trailing-slash-stripped, or null when unset
 * @returns {string}
 */
function deriveMetsUrl(desc, metsBaseUrl) {
  const slug = desc.reference_code ? String(desc.reference_code).replace(/[?#]/g, '') : '';
  if (metsBaseUrl) {
    return slug ? `${metsBaseUrl}/${slug}.xml` : '';
  }
  return desc.mets_url || (slug ? `/mets/${slug}.xml` : '');
}

function enrichDescriptions(descriptions, byRefCode, reposByCode, descEntityLookup, descPlaceLookup, linkCtx, metsBaseUrl, locale) {
  return descriptions.map(desc => ({
    ...desc,
    ancestor_chain: buildAncestorChain(desc, byRefCode),
    repository: reposByCode.get(desc.repository_code) || null,
    date_formatted: formatDateNarrative(desc.date_expression, locale),
    entity_links: enrichEntityLinks(desc.reference_code, descEntityLookup, linkCtx),
    place_links: enrichPlaceLinks(desc.reference_code, descPlaceLookup),
    // For the search index; an export field of that name is replaced.
    search_names: searchNames(descEntityLookup[desc.reference_code] || []),
    mets_url: deriveMetsUrl(desc, metsBaseUrl),
  }));
}

/**
 * A function that gives a description as the stub the first column of the
 * collection tree reads, with its number of direct children.
 *
 * @param {Array} descriptions — the flat contract array
 * @returns {(d: object) => object}
 */
function rootStubber(descriptions) {
  const byId = new Map();
  const byRef = new Map();
  for (const d of descriptions) {
    if (d.id !== undefined && d.id !== null) byId.set(d.id, d);
    if (d.reference_code) byRef.set(d.reference_code, d);
  }

  // Count direct children per parent, resolving the parent by id first and
  // falling back to parent_reference_code — the same resolution order
  // derive-children.js uses, so counts and shards stay consistent.
  const directChildren = new Map();
  for (const d of descriptions) {
    let parent = null;
    if (d.parent_id !== null && d.parent_id !== undefined) {
      parent = byId.get(d.parent_id) || null;
    }
    if (!parent && d.parent_reference_code) {
      parent = byRef.get(d.parent_reference_code) || null;
    }
    if (parent && parent.reference_code) {
      directChildren.set(parent.reference_code, (directChildren.get(parent.reference_code) || 0) + 1);
    }
  }

  return d => {
    const stub = {
      id: d.id,
      reference_code: d.reference_code,
      title: d.title,
      description_level: d.description_level,
      child_count: directChildren.get(d.reference_code) || 0,
    };
    for (const key of ['children_level', 'local_identifier']) {
      if (Object.prototype.hasOwnProperty.call(d, key)) stub[key] = d[key];
    }
    return stub;
  };
}

/**
 * Auto-derive root_descriptions per repository.
 *
 * The repository landing page renders its top-level descriptions (fonds, etc.)
 * as the first Miller column. A "root" is a description with no parent —
 * neither parent_id nor parent_reference_code. For each repository this
 * collects its roots as small stubs {id, reference_code, title,
 * description_level, child_count}, plus children_level and local_identifier
 * when the record carries them (the tree reads both; an absent
 * local_identifier tells it the export predates the field). child_count is the number of direct
 * children, computed from the same parent relationships derive-children.js
 * keys on (including the parent_reference_code fallback), so a root's expand
 * affordance in the first column agrees with the children shards.
 *
 * A deployer may set root_descriptions on a repository explicitly; the caller
 * respects that and does not overwrite it. This derivation only fills the gap
 * when it is absent or empty, so a fresh contract export renders a working
 * tree without hand-authoring the first column.
 *
 * @param {Array} descriptions — the flat contract array
 * @returns {Map<string, Array>} repository_code → array of root stubs
 */
function deriveRootDescriptions(descriptions, rootStub = rootStubber(descriptions)) {
  const byRepo = new Map();
  for (const d of descriptions) {
    const hasParent =
      (d.parent_id !== null && d.parent_id !== undefined) ||
      (d.parent_reference_code !== null && d.parent_reference_code !== undefined && d.parent_reference_code !== '');
    if (hasParent) continue;
    const repoCode = d.repository_code;
    if (!byRepo.has(repoCode)) byRepo.set(repoCode, []);
    byRepo.get(repoCode).push(rootStub(d));
  }

  // Stable shelf order within each repository's first column.
  for (const roots of byRepo.values()) {
    roots.sort((a, b) => String(a.reference_code || '').localeCompare(String(b.reference_code || '')));
  }
  return byRepo;
}

/**
 * Replace a record's external_ids with its resolved identifiers for the
 * resources in the list, or drop the member when there are none. The
 * record is an enriched copy, so it is changed in place.
 *
 * @param {object} record — an enriched record
 * @param {object[]} resources — the merged external-resources list
 * @returns {object} the record
 */
function setExternalIds(record, resources) {
  const ids = resolveIds(record, resources);
  if (Object.keys(ids).length > 0) record.external_ids = ids;
  else delete record.external_ids;
  return record;
}

function enrichEntities(entities, countByCode, locale, relationsByCode = {}, relationCtx = null, linksByCode = new Map()) {
  return entities.map(entity => {
    const out = {
      ...entity,
      display_name: entityDisplayName(entity),
      date_formatted: formatDateNarrative(entity.dates_of_existence, locale) || entity.dates_of_existence || '',
      _linked_count: countByCode.get(entity.entity_code) || 0,
    };
    // A blank one would leave the page and the search result without a title
    const qualified = typeof entity.qualified_name === 'string' ? entity.qualified_name.trim() : '';
    if (qualified) out.qualified_name = qualified;
    else delete out.qualified_name;
    // `relations` and `search_names` are the engine's: an export field of
    // either name is replaced.
    delete out.relations;
    out.search_names = searchNames(
      [{ links: linksByCode.get(entity.entity_code) }],
      [out.display_name, qualified, ...(entity.name_variants || [])]
    );
    const lines = relationCtx && relationsByCode[entity.entity_code];
    if (lines && lines.length) out.relations = attachRelations(lines, relationCtx);
    return out;
  });
}

function enrichPlaces(places, countById, locale) {
  return places.map(place => {
    const out = {
      ...place,
      display_name: place.display_name || place.place_code,
      _linked_count: countById.get(place.id) || 0,
    };
    // The engine's own members: export fields of those names are replaced.
    delete out.uncertainty_radius;
    delete out.uncertainty_label;
    const radius = shownRadius(place);
    if (radius !== null) {
      out.uncertainty_radius = radius;
      out.uncertainty_label = uncertaintyLabel(place, locale);
    }
    return out;
  });
}

async function main() {
  const started = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log(`[generate-content] DATA_DIR=${DATA_DIR}`);
  if (DEV_LIMIT) console.log(`[generate-content] DEV_LIMIT=${DEV_LIMIT}`);

  const manifest = loadManifest(INSTANCE_ROOT);
  // Dates and counts are written in the site's interface language.
  const { locale } = siteLanguage(manifest);
  const fmt = n => numberFormat(n, locale);
  // METS link base — shared with generate-mets.js so the HTML link and the
  // generated file agree. null when [params].mets_base_url is unset (the
  // three-state derivation in deriveMetsUrl then respects inbound / defaults).
  const { metsBaseUrl } = readMetsConfig(INSTANCE_ROOT);
  // The external resources the site links records to, for resolving each
  // record's identifiers.
  const externalResources = loadExternalResources({ dataDir: DATA_DIR, instanceRoot: INSTANCE_ROOT });

  // Core reads — always required, never guarded
  const descriptions = readJSON('descriptions.json');
  const repositories = readJSON('repositories.json');

  // Optional-module reads — gated on the capability manifest.
  //
  // Two-tier guard pattern (consistent with precompute-links.js):
  //   Tier 1 — module disabled: skip the read entirely, return empty collection.
  //   Tier 2 — module enabled but file absent: throw an actionable Error naming
  //     the module and the missing path. A raw ENOENT here would hide which
  //     pipeline step was supposed to produce the file.
  //
  // When a module is disabled, the empty default means the enrichment functions
  // downstream receive [] / {} and produce no entity/place links on enriched
  // records.

  function readOptionalModule(moduleName, fileName, defaultValue) {
    if (!manifest.modules[moduleName]) return defaultValue;
    const full = path.join(DATA_DIR, fileName);
    if (!fs.existsSync(full)) {
      throw new Error(
        `[${moduleName}] module enabled in manifest but ${full} not found — ` +
        'add this file to exports/ (or run zasqua import to generate it), ' +
        'or run zasqua validate to check your exports'
      );
    }
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  }

  const entities = readOptionalModule('entities', 'entities.json', []);
  const places = readOptionalModule('places', 'places.json', []);
  // People known only from a relation, in too few descriptions for a page
  // (lib/thin-records.js): no entity record is written for them.
  const withoutPage = loadCodesWithoutPage({ dataDir: DATA_DIR, instanceRoot: INSTANCE_ROOT, entities });
  const entitiesWithPage = entities.filter(e => !withoutPage.has(e.entity_code));
  const descEntityLookup = readOptionalModule('entities', 'desc-entity-lookup.json', {});
  const descPlaceLookup = readOptionalModule('places', 'desc-place-lookup.json', {});

  const vocabularyPath = path.join(DATA_DIR, 'vocabulary.json');
  const vocabulary = fs.existsSync(vocabularyPath) ? JSON.parse(fs.readFileSync(vocabularyPath, 'utf8')) : null;
  const linkCtx = linkDisplayContext(vocabulary, vocabRolesByLang(INSTANCE_ROOT));

  const byRefCode = new Map();
  for (const d of descriptions) byRefCode.set(d.reference_code, d);
  const reposByCode = new Map();
  for (const r of repositories) reposByCode.set(r.code, r);

  // Write the repository data the Hugo home grid and repository adapter both
  // load from assets/hugo-data/repositories.json. Each record is passed
  // through verbatim, then auto-derived root_descriptions are attached when
  // the deployer did not supply them — so the repository landing page's first
  // Miller column works straight from a fresh six-file contract export. Roots
  // are derived from the FULL descriptions array (never the DEV_LIMIT slice)
  // so the first column is complete even during truncated local iteration.
  const rootStub = rootStubber(descriptions);
  const rootsByRepo = deriveRootDescriptions(descriptions, rootStub);
  const enrichedRepositories = repositories.map(r => {
    if (Array.isArray(r.root_descriptions) && r.root_descriptions.length > 0) {
      // Deployer-supplied roots are respected. The contract gives them as
      // reference codes, and the tree reads records, so each code is looked
      // up. A root without a date_certainty of its own takes its
      // description's, so the tree marks its date as the description page
      // does.
      const roots = r.root_descriptions.flatMap(root => {
        if (typeof root !== 'string') return [root];
        const desc = byRefCode.get(root);
        if (desc) return [rootStub(desc)];
        console.warn(`[generate-content] root_descriptions of repository '${r.code}' names '${root}', which descriptions.json does not have; it is left out`);
        return [];
      }).map(root => {
        if (!root || typeof root !== 'object' || root.date_certainty) return root;
        const desc = byRefCode.get(root.reference_code);
        return desc && desc.date_certainty ? { ...root, date_certainty: desc.date_certainty } : root;
      });
      return setExternalIds({ ...r, root_descriptions: roots }, externalResources);
    }
    return setExternalIds({ ...r, root_descriptions: rootsByRepo.get(r.code) || [] }, externalResources);
  });
  writeJSON('repositories.json', enrichedRepositories);
  const derivedRepoCount = enrichedRepositories.filter(
    r => (rootsByRepo.get(r.code) || []).length > 0
  ).length;
  console.log(`[generate-content] repositories.json: ${fmt(enrichedRepositories.length)} records (root_descriptions auto-derived for ${fmt(derivedRepoCount)})`);

  // Optional exports: single JSON objects read by the footer, the colophon
  // and the repository and description pages.
  for (const name of ['publisher.json', 'vocabulary.json']) {
    console.log(`[generate-content] ${name}: ${copyOptionalObject(name) ? 'copied' : 'absent'}`);
  }

  const descSlice = DEV_LIMIT ? descriptions.slice(0, DEV_LIMIT) : descriptions;
  const entitySlice = DEV_LIMIT ? entitiesWithPage.slice(0, DEV_LIMIT) : entitiesWithPage;
  const placeSlice = DEV_LIMIT ? places.slice(0, DEV_LIMIT) : places;

  const descStart = Date.now();
  // The importers give no has_children, and the page of a description needs it
  // to show what it contains
  for (const d of descriptions) {
    if (!d.has_children && rootStub(d).child_count > 0) d.has_children = true;
  }
  const enrichedDescs = enrichDescriptions(descSlice, byRefCode, reposByCode, descEntityLookup, descPlaceLookup, linkCtx, metsBaseUrl, locale);
  const related = relatedDescriptions(readDescriptionLinks(), byRefCode, new Set(descSlice.map(d => d.reference_code)));
  for (const d of enrichedDescs) {
    setExternalIds(d, externalResources);
    // The engine's own member: an export field of that name is replaced.
    delete d.related_descriptions;
    const links = related.get(d.reference_code);
    if (links) d.related_descriptions = links;
  }
  // Shard by a fixed record count. One unified descriptions.json at the
  // full scale would weigh ~610 MB — over V8's 512 MiB max-string limit,
  // which means no Node consumer could JSON.parse it. Sharding by
  // `repository_code` happens to work on the current corpus (biggest
  // repo 302 MB) but is data-dependent and fragile: a future lopsided
  // ingest could produce a single 650 MB repo and re-break everything.
  //
  // A fixed record-count shard is universal — it's bounded by design
  // regardless of how records are distributed across repositories.
  // SHARD_SIZE is chosen so the compressed-output size stays well
  // under 512 MiB with comfortable headroom: at ~6 KB per enriched
  // record, 20,000 records ≈ 120 MB. Records are sorted by
  // `(repository_code, reference_code)` first so each shard is locally
  // browsable (same-repo records cluster together) — the shard filename
  // itself carries no semantic meaning.
  //
  // The companion descriptions-index.json maps every reference_code to
  // its shard filename so the Hugo adapter (or any consumer)
  // can locate a record in O(1) without iterating shards.
  const SHARD_SIZE = 20000;
  // Hugo and the search index read every shard in the directory, so the
  // shards of an earlier, larger export must not stay in it.
  fs.rmSync(path.join(OUT_DIR, 'descriptions'), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT_DIR, 'descriptions'), { recursive: true });
  // The search index is built from these shards, so this is where `ocr = false`
  // keeps the text off the site.
  if (manifest.modules.ocr === false) for (const d of enrichedDescs) delete d.ocr_text;
  const sortedDescs = [...enrichedDescs].sort((a, b) => {
    const ra = a.repository_code || '_unknown';
    const rb = b.repository_code || '_unknown';
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.reference_code < b.reference_code ? -1 : a.reference_code > b.reference_code ? 1 : 0;
  });
  const shardCount = Math.max(1, Math.ceil(sortedDescs.length / SHARD_SIZE));
  const padWidth = Math.max(3, String(shardCount - 1).length);
  const descIndex = {};
  const shardSizes = [];
  for (let i = 0; i < shardCount; i++) {
    const chunk = sortedDescs.slice(i * SHARD_SIZE, (i + 1) * SHARD_SIZE);
    const shardName = `${String(i).padStart(padWidth, '0')}.json`;
    writeJSON(path.join('descriptions', shardName), chunk);
    for (const d of chunk) descIndex[d.reference_code] = shardName;
    shardSizes.push(`${shardName}=${fmt(chunk.length)}`);
  }
  writeJSON('descriptions-index.json', descIndex);
  console.log(`[generate-content] descriptions: ${fmt(enrichedDescs.length)} enriched in ${((Date.now() - descStart) / 1000).toFixed(1)}s (${shardCount} shard${shardCount === 1 ? '' : 's'} × ${fmt(SHARD_SIZE)}/shard: ${shardSizes.join(', ')})`);

  const entStart = Date.now();
  const entityCounts = loadLinkedCounts('entity-index.json', 'entity_code');
  // Written by precompute-links; absent when the entities module is off.
  const relationsPath = path.join(DATA_DIR, 'entity-relations.json');
  const relationsByCode = manifest.modules.entities && fs.existsSync(relationsPath)
    ? JSON.parse(fs.readFileSync(relationsPath, 'utf8')) : {};
  const relationCtx = {
    relationGroups: linkCtx.relationGroups,
    entityByCode: new Map(entities.map(e => [e.entity_code, { display_name: entityDisplayName(e) }])),
    pageCodes: new Set(entitySlice.map(e => e.entity_code)),
    descByCode: byRefCode,
    descPageCodes: new Set(descSlice.map(d => d.reference_code)),
  };
  const linksByCode = new Map();
  for (const entries of Object.values(descEntityLookup)) {
    for (const entry of entries) {
      if (!linksByCode.has(entry.code)) linksByCode.set(entry.code, []);
      linksByCode.get(entry.code).push(...entry.links);
    }
  }
  const enrichedEntities = enrichEntities(entitySlice, entityCounts, locale, relationsByCode, relationCtx, linksByCode);
  for (const e of enrichedEntities) setExternalIds(e, externalResources);
  writeJSON('entities.json', enrichedEntities);
  console.log(`[generate-content] entities: ${fmt(enrichedEntities.length)} enriched in ${((Date.now() - entStart) / 1000).toFixed(1)}s`);

  const placeStart = Date.now();
  const placeCounts = loadLinkedCounts('place-index.json', 'id');
  const enrichedPlaces = enrichPlaces(placeSlice, placeCounts, locale);
  for (const p of enrichedPlaces) setExternalIds(p, externalResources);
  writeJSON('places.json', enrichedPlaces);
  console.log(`[generate-content] places: ${fmt(enrichedPlaces.length)} enriched in ${((Date.now() - placeStart) / 1000).toFixed(1)}s`);

  console.log(`[generate-content] total: ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

module.exports = {
  formatDateNarrative,
  numberFormat,
  buildAncestorChain,
  enrichEntityLinks,
  enrichPlaceLinks,
  entityDisplayName,
  deriveRootDescriptions,
  deriveMetsUrl,
  copyOptionalObject,
  setExternalIds,
};

if (require.main === module) {
  main().catch(err => {
    console.error('[generate-content] Fatal error:', (err && err.stack) || err);
    const isCycle = err && err.message && err.message.includes('ancestor cycle');
    process.exit(isCycle ? 2 : 1);
  });
}

// Version: v1.8.1
