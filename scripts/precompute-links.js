'use strict';

/**
 * Precompute Entity and Place Link Shards
 *
 * Zasqua's archival records link to historical entities (people, organisations)
 * and places. Those links are stored in large JSON files as flat lists, but at
 * page-render time the site needs a fast reverse index: "given an entity code,
 * which descriptions link to it?" and "given a description reference, which
 * entities and places are mentioned, and through which links?". This script produces
 * those reverse indexes and writes per-code shards to disk so the Hugo
 * build can pick them up without re-deriving on each run.
 *
 * Pipeline context: runs as Stage 1 of `build.sh`, before the static-site
 * build. Reads the contract exports under `exports/` and
 * writes per-entity/per-place shards plus enriched lookup files back into
 * `exports/` — never into Hugo's `data/` directory, which is reserved for
 * small UI strings.
 *
 * Reads:
 *   exports/{entities,places,entity_links,place_links}.json
 *   exports/vocabulary.json (optional) and the role labels in data/vocab/
 * Writes:
 *   exports/entity-links/{code}.json, exports/place-links/{code}.json
 *     (an entity's shard has one row per link, with what the timeline shows
 *     of it: the role, the other party and their display name for a
 *     relation, and the name and role as written, honorific, attributes
 *     and note that the description page's rules keep)
 *   exports/doc-entities/{code}.json (per-focal ref_code → [entity_codes] map,
 *     consumed by static/js/infinite-bipartite-explorer.js and static/js/entity.js
 *     for O(1) doc-node expandability resolution; replaces the per-doc
 *     Pagefind descriptions round-trips that stretched to 20–45 s on
 *     large-focal (Bolívar-class) graphs over CDN latency)
 *   exports/{entity-index,place-index,desc-entity-lookup,desc-place-lookup}.json
 *   exports/entity-relations.json (each person's relation lines, read by
 *     generate-content for the entity page)
 *   exports/document-relations.json (every relation between two people, under
 *     the description that records it, read by the two entity graphs)
 *
 * Each entity in entity-index.json carries its `gender` when one is
 * recorded, its `qualified_name` when the export gives one, `thin: true`
 * when it is known only from a relation, and its `relation_count` when it has relations: the number of
 * lines, one per relation role and other party, that the Relaciones
 * section of its page lists. The explorer reads both for the relation
 * lines and the tooltips.
 *
 * An entity known only from a relation and linked to too few descriptions
 * for a page of its own (lib/thin-records.js) gets no shard and no entry in
 * the index or the doc-entities maps. It stays in document-relations.json and
 * desc-entity-lookup.json, marked `no_page`, and a relation towards it is
 * marked `related_no_page` in the other person's shard, so that its name is
 * printed without a link. So is a party entities.json has no record of.
 *
 * Each place in place-index.json carries `has_authority`: whether it has an
 * identifier for any resource in the site's list of external resources that
 * applies to places (lib/external-resources.js, which also reads
 * exports/vocabulary.json and hugo.toml). The place explorer counts it for
 * its authority facet when the map viewport filters the list. A place whose
 * location has an `uncertainty_m` carries it as text, `uncertainty_label`
 * (enrichment/place-uncertainty.js), for the tooltip of its marker.
 *
 * Guarded reads: each optional-module input is gated on the capability
 * manifest loaded from `zasqua.manifest.toml` at the instance root.
 *
 *   Tier 1 — module disabled: skip the entire processing block (no read, no
 *     crash, no warning).
 *   Tier 2 — module enabled but file missing: throw an actionable Error
 *     naming the module and the missing path (belt-and-suspenders below the
 *     validator).
 *
 * Env flags:
 *   INSTANCE_ROOT  — path to the instance directory; defaults to process.cwd().
 *                    Set by the Zasqua CLI so that exports/ resolves relative to
 *                    the instance when the engine lives in node_modules.
 *   DATA_DIR   — override the default exports directory (absolute or relative path)
 *   DEV_MODE   — "true" to limit output to DEV_LIMIT shards per type (faster local iteration)
 *   DEV_LIMIT  — integer shard cap when DEV_MODE is enabled (default 500)
 *
 * Output paths are parameterized so the engine and instance can live in
 * separate directories: instance-relative paths resolve from INSTANCE_ROOT
 * (or process.cwd() as a fallback) rather than from the script's own
 * location, which lets the engine run from inside node_modules.
 *
 * The enriched reverse-lookup files (Section 5 below) are gated on the same
 * module flags as the link shards in Sections 1 and 3. They were once written
 * unconditionally — using the empty arrays the disabled sections left behind —
 * which produced stale files that generate-content.js could silently consume
 * if the manifest was toggled between runs. Now both sides agree: the lookup
 * file is absent if and only if its module is disabled.
 *
 * @version v1.8.1
 */

const fs = require('fs');
const path = require('path');
const { loadManifest } = require('../lib/manifest.js');
const { siteLanguage } = require('../lib/site-language.js');
const { uncertaintyLabel } = require('./enrichment/place-uncertainty.js');
const { loadExternalResources, hasExternalId } = require('../lib/external-resources.js');
const { collectEntityRelations } = require('./enrichment/entity-relations.js');
const { attributionOf, derivedSources, inverseRoles } = require('./enrichment/relation-certainty.js');
const { buildDocumentRelations } = require('./enrichment/document-relations.js');
const { linkDisplayContext, shardDisplayFields } = require('./enrichment/link-enrichment.js');
const { vocabRolesByLang } = require('../lib/vocab-roles.js');
const { loadCodesWithoutPage } = require('../lib/thin-records.js');

const INSTANCE_ROOT = process.env.INSTANCE_ROOT || process.cwd();
const DATA_DIR = process.env.DATA_DIR || path.join(INSTANCE_ROOT, 'exports');
const DEV_MODE = process.env.DEV_MODE === 'true';
const DEV_LIMIT = parseInt(process.env.DEV_LIMIT || '500', 10);

// The link fields the description page can show (design: the link model
// agreed with Fisqua). Empty strings, nulls, empty maps and a zero sequence
// are left out to keep desc-entity-lookup.json small, and so are a role as
// written identical to the role code and a name as written identical to
// the display name, which the page would hide anyway.
const LINK_DISPLAY_FIELDS = [
  'role_raw', 'name_as_recorded', 'honorific', 'role_note', 'attributes',
  'related_to', 'relation_certainty', 'attribution_certainty',
];

function compactLink(link, displayName, derivedFrom) {
  const out = { role: link.role ? String(link.role) : '' };
  for (const field of LINK_DISPLAY_FIELDS) {
    const v = link[field];
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    if (field === 'role_raw' && String(v).trim().toLowerCase() === out.role.toLowerCase()) continue;
    if (field === 'name_as_recorded' && String(v).trim() === displayName) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    out[field] = v;
  }
  if (derivedFrom) out.derived_from = derivedFrom;
  if (typeof link.sequence === 'number' && link.sequence !== 0) out.sequence = link.sequence;
  return out;
}

/**
 * Write a file with no links for each record that has none, since its page
 * asks for one. A code that is not a file name is left out, and so is one
 * whose file is there: where the disk ignores case, it is that of another.
 */
function writeEmptyShards(dir, codes, content, limit) {
  let written = 0;
  for (const code of codes) {
    if (written >= limit) break;
    const file = path.join(dir, `${code}.json`);
    if (typeof code !== 'string' || !code || /[\\/]/.test(code) || fs.existsSync(file)) continue;
    fs.writeFileSync(file, content);
    written++;
  }
  if (written) console.log(`[precompute-links] Wrote ${written} empty shards to ${dir}`);
}

/**
 * Run the guarded main logic with an explicit instance root.
 * Exported for unit testing; called by the CLI entry-point below.
 *
 * @param {string} [instanceRoot] — absolute path to the instance root
 * @returns {Promise<void>}
 */
async function runGuardedMain(instanceRoot) {
  const root = instanceRoot || INSTANCE_ROOT;
  const dataDir = process.env.DATA_DIR || path.join(root, 'exports');
  const devMode = DEV_MODE;
  const devLimit = DEV_LIMIT;

  console.log(`[precompute-links] DATA_DIR: ${dataDir}`);
  if (devMode) {
    console.log(`[precompute-links] DEV_MODE enabled — limiting to ${devLimit} shards per type`);
  }

  const manifest = loadManifest(root);

  // -------------------------------------------------------------------------
  // 1. Entity links: read, group by entity_code, write shards
  //    Tier 1: entities=false → skip entirely
  //    Tier 2: entities=true but files missing → throw loudly
  // -------------------------------------------------------------------------

  // These variables are declared outside the if-block so Stage 5 (enriched
  // reverse lookup) can reference them regardless of whether the entity block
  // ran. When entities is disabled they remain empty, producing empty lookup
  // files — which is the correct graceful-degradation behaviour.
  let entityLinks = [];
  let entities = [];
  let byEntity = new Map();
  // The links of each entity as the export gives them, for the shard fields
  const rawByEntity = new Map();
  let refToEntities = new Map();
  let entityRoles = new Map();
  let entityShardCount = 0;
  let docEntitiesShardCount = 0;
  let entityCodesToWrite = [];
  let entityIndex = [];
  // entity code → relation lines (enrichment/entity-relations.js)
  let relationsByEntity = {};
  let relationSources = new Map();
  let relationInverses = new Map();
  // Codes of the entities the site builds no page for
  let withoutPage = new Set();

  if (!manifest.modules.entities) {
    console.log('[precompute-links] entities module disabled — skipping entity link shards');
  } else {
    // Tier 2: entities enabled but input files missing
    const entityLinksPath = path.join(dataDir, 'entity_links.json');
    if (!fs.existsSync(entityLinksPath)) {
      throw new Error(
        `[entities] module enabled in manifest but ${entityLinksPath} not found — ` +
        'run zasqua validate to check your exports'
      );
    }

    const entitiesPath = path.join(dataDir, 'entities.json');
    if (!fs.existsSync(entitiesPath)) {
      throw new Error(
        `[entities] module enabled in manifest but ${entitiesPath} not found — ` +
        'run zasqua validate to check your exports'
      );
    }
    console.log(`[precompute-links] Reading ${entitiesPath}`);
    entities = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
    console.log(`[precompute-links] entities.json: ${entities.length} records`);

    console.log(`[precompute-links] Reading ${entityLinksPath}`);
    const entityLinksRaw = fs.readFileSync(entityLinksPath, 'utf8');
    entityLinks = JSON.parse(entityLinksRaw);
    console.log(`[precompute-links] entity_links.json: ${entityLinks.length} records`);
    withoutPage = loadCodesWithoutPage({ dataDir, instanceRoot: root, entities, entityLinks });
    if (withoutPage.size) console.log(`[precompute-links] ${withoutPage.size} entities known only from a relation get no page`);

    // The explorer draws no node for a code without a record
    const recordCodes = new Set(entities.map(e => e.entity_code));

    // Group by entity_code, and simultaneously build a reference_code →
    // Set<entity_code> reverse map used by the doc-entities shard pass below.
    for (const link of entityLinks) {
      const code = link.entity_code;
      if (!byEntity.has(code)) {
        byEntity.set(code, []);
        rawByEntity.set(code, []);
      }
      rawByEntity.get(code).push(link);
      byEntity.get(code).push({
        reference_code: link.reference_code,
        title: link.title,
        date_expression: link.date_expression,
        // date_start: ISO YYYY-MM-DD, added by the backend so the client
        // can sort timelines chronologically instead of string-sorting the
        // freeform Spanish date_expression ("12 y 13 de junio de 1756",
        // "1500-1602", "-1587") which is not chronological. `|| null` is
        // defensive for older exports that predate the backend change.
        date_start: link.date_start || null,
        // "approximate" or "uncertain", copied from the description by the
        // export; the timelines mark the date with it.
        ...(link.date_certainty ? { date_certainty: link.date_certainty } : {}),
        repository_code: link.repository_code,
        role: link.role,
        // The other party of a relation; the role filters key such a link
        // as "rel:<role>", apart from a document role with the same code.
        ...(typeof link.related_to === 'string' && link.related_to.trim() ? { related_to: link.related_to.trim() } : {}),
      });
      const ref = link.reference_code;
      if (ref && recordCodes.has(code) && !withoutPage.has(code)) {
        if (!refToEntities.has(ref)) refToEntities.set(ref, new Set());
        refToEntities.get(ref).add(code);
      }
    }

    // Write per-entity shards
    const entityShardsDir = path.join(dataDir, 'entity-links');
    // An entity with a shard from an earlier build of this exports/ may have
    // no links or no page now, and its old shard would name entities that
    // have none either.
    fs.rmSync(entityShardsDir, { recursive: true, force: true });
    fs.mkdirSync(entityShardsDir, { recursive: true });

    const entityCodes = Array.from(byEntity.keys()).filter(code => !withoutPage.has(code));
    entityCodesToWrite = devMode ? entityCodes.slice(0, devLimit) : entityCodes;

    // What the timeline shows of each link beyond the description: the
    // rules for what repeats are the description page's.
    const vocabularyPath = path.join(dataDir, 'vocabulary.json');
    const vocabulary = fs.existsSync(vocabularyPath) ? JSON.parse(fs.readFileSync(vocabularyPath, 'utf8')) : null;
    const linkCtx = linkDisplayContext(vocabulary, vocabRolesByLang(root));
    const nameByCode = new Map(entities.map(e => [e.entity_code, e.display_name]));
    // For each derived relation, the role the document gives the other party
    relationInverses = inverseRoles(vocabulary);
    relationSources = derivedSources(entityLinks, vocabulary,
      new Map(entities.filter(e => typeof e.gender === 'string' && e.gender).map(e => [e.entity_code, e.gender])));

    for (const code of entityCodesToWrite) {
      const shardPath = path.join(entityShardsDir, `${code}.json`);
      const rows = byEntity.get(code);
      const extra = shardDisplayFields(rawByEntity.get(code), nameByCode.get(code) || '', linkCtx, nameByCode, withoutPage, relationSources);
      fs.writeFileSync(shardPath, JSON.stringify(rows.map((row, i) => ({ ...row, ...extra[i] }))));
      entityShardCount++;
      if (entityShardCount % 10000 === 0) {
        console.log(`[precompute-links] Wrote ${entityShardCount} entity-links shards...`);
      }
    }
    console.log(`[precompute-links] Wrote ${entityShardCount} entity-links shards to ${entityShardsDir}`);

    // -----------------------------------------------------------------------
    // 1b. Doc-entities shards: per focal, write a map of
    //     reference_code → [entity_codes] for the docs linked to that focal.
    //
    // Consumed by static/js/infinite-bipartite-explorer.js and static/js/entity.js
    // to render doc nodes filled (expandable) vs hollow (leaf) without paying
    // per-doc Pagefind descriptions round-trips. Replaces the previous
    // pagefind.search(refCode) + .data() loop whose wall time scaled linearly
    // with CDN latency × focal doc count (20–45 s on Bolívar-class focals on
    // prod; invisible on localhost).
    // -----------------------------------------------------------------------

    const docEntitiesShardsDir = path.join(dataDir, 'doc-entities');
    fs.rmSync(docEntitiesShardsDir, { recursive: true, force: true });
    fs.mkdirSync(docEntitiesShardsDir, { recursive: true });

    for (const code of entityCodesToWrite) {
      const focalLinks = byEntity.get(code) || [];
      const uniqueRefs = new Set();
      for (const l of focalLinks) uniqueRefs.add(l.reference_code);
      const docMap = {};
      for (const ref of uniqueRefs) {
        const ents = refToEntities.get(ref);
        if (ents && ents.size) docMap[ref] = Array.from(ents);
      }
      fs.writeFileSync(
        path.join(docEntitiesShardsDir, `${code}.json`),
        JSON.stringify(docMap)
      );
      docEntitiesShardCount++;
      if (docEntitiesShardCount % 10000 === 0) {
        console.log(`[precompute-links] Wrote ${docEntitiesShardCount} doc-entities shards...`);
      }
    }
    console.log(`[precompute-links] Wrote ${docEntitiesShardCount} doc-entities shards to ${docEntitiesShardsDir}`);

    const unlinked = [...recordCodes].filter(code => !byEntity.has(code) && !withoutPage.has(code));
    const room = devMode ? Math.max(0, devLimit - entityShardCount) : Infinity;
    writeEmptyShards(entityShardsDir, unlinked, '[]', room);
    writeEmptyShards(docEntitiesShardsDir, unlinked, '{}', room);

    // -----------------------------------------------------------------------
    // 2. Build entity-index.json (fields)
    // -----------------------------------------------------------------------

    // Compute per-entity roles from entity-link shards
    for (const link of entityLinks) {
      const code = link.entity_code;
      if (!entityRoles.has(code)) {
        entityRoles.set(code, new Set());
      }
      if (link.role) {
        entityRoles.get(code).add(link.role);
      }
    }
    console.log(`[precompute-links] Computed roles for ${entityRoles.size} entities`);

    // Each person's relation lines (role and other party), counted in the
    // index for the explorer's tooltips, as the Relaciones section lists them
    relationsByEntity = collectEntityRelations(entityLinks, relationSources);
    entityIndex = entities.filter(e => !withoutPage.has(e.entity_code)).map(e => ({
      entity_code: e.entity_code,
      display_name: e.display_name,
      sort_name: e.sort_name,
      entity_type: e.entity_type,
      date_earliest: e.date_earliest,
      date_latest: e.date_latest,
      primary_function: e.primary_function,
      // Descriptions, each once however many of the entity's links it has
      linked_description_count: new Set((byEntity.get(e.entity_code) || []).map(r => r.reference_code)).size,
      roles: Array.from(entityRoles.get(e.entity_code) || []),
      // Only when recorded, so the index grows by what the data carries;
      // the explorer reads gender for the relation phrase's form
      ...(e.gender ? { gender: e.gender } : {}),
      // The name for where the person stands alone, «Juana, hija de …»
      ...(typeof e.qualified_name === 'string' && e.qualified_name.trim() ? { qualified_name: e.qualified_name.trim() } : {}),
      ...(e.known_only_from_relation === true ? { thin: true } : {}),
      ...((relationsByEntity[e.entity_code] || []).length
        ? { relation_count: relationsByEntity[e.entity_code].length } : {}),
    }));

    const entityIndexPath = path.join(dataDir, 'entity-index.json');
    fs.writeFileSync(entityIndexPath, JSON.stringify(entityIndex));
    console.log(`[precompute-links] Wrote entity-index.json with ${entityIndex.length} records`);

    // Written even without relations, so the graphs find the file
    const documentRelations = buildDocumentRelations(relationsByEntity, {
      relationGroups: linkCtx.relationGroups,
      entityByCode: new Map(entities.map(e => [e.entity_code, e])),
      withoutPage,
      inverseRoles: relationInverses,
    });
    fs.writeFileSync(path.join(dataDir, 'document-relations.json'), JSON.stringify(documentRelations));
    console.log(`[precompute-links] Wrote document-relations.json with ${Object.keys(documentRelations.documents).length} descriptions`);
  }

  // -------------------------------------------------------------------------
  // 3. Place links: read, group by place_code, write shards
  //    Tier 1: places=false → skip entirely
  //    Tier 2: places=true but files missing → throw loudly
  // -------------------------------------------------------------------------

  let placeLinks = [];
  let places = [];
  let byPlace = new Map();
  let placeShardCount = 0;
  let placeCodesToWrite = [];
  let placeIndex = [];

  if (!manifest.modules.places) {
    console.log('[precompute-links] places module disabled — skipping place link shards');
  } else {
    // Tier 2: places enabled but input files missing
    const placeLinksPath = path.join(dataDir, 'place_links.json');
    if (!fs.existsSync(placeLinksPath)) {
      throw new Error(
        `[places] module enabled in manifest but ${placeLinksPath} not found — ` +
        'run zasqua validate to check your exports'
      );
    }

    console.log(`[precompute-links] Reading ${placeLinksPath}`);
    const placeLinksRaw = fs.readFileSync(placeLinksPath, 'utf8');
    placeLinks = JSON.parse(placeLinksRaw);
    console.log(`[precompute-links] place_links.json: ${placeLinks.length} records`);

    // Group by place_code
    let nullPlaceCount = 0;
    for (const link of placeLinks) {
      const code = link.place_code;
      if (code === null || code === undefined) {
        nullPlaceCount++;
        console.warn(`[precompute-links] WARNING: link with null/undefined place_code skipped (reference_code: ${link.reference_code})`);
        continue;
      }
      if (!byPlace.has(code)) {
        byPlace.set(code, []);
      }
      byPlace.get(code).push({
        reference_code: link.reference_code,
        title: link.title,
        date_expression: link.date_expression,
        date_start: link.date_start || null,
        // "approximate" or "uncertain", copied from the description by the
        // export; the timelines mark the date with it.
        ...(link.date_certainty ? { date_certainty: link.date_certainty } : {}),
        repository_code: link.repository_code,
        role: link.role,
        ...(attributionOf([link]) ? { attribution_certainty: attributionOf([link]) } : {}),
      });
    }
    if (nullPlaceCount > 0) {
      console.warn(`[precompute-links] WARNING: Skipped ${nullPlaceCount} place_links records with null/undefined place_code`);
    }

    // Write per-place shards
    const placeShardsDir = path.join(dataDir, 'place-links');
    // Those of an earlier export go first, since the build publishes them all
    fs.rmSync(placeShardsDir, { recursive: true, force: true });
    fs.mkdirSync(placeShardsDir, { recursive: true });

    const placeCodes = Array.from(byPlace.keys());
    placeCodesToWrite = devMode ? placeCodes.slice(0, devLimit) : placeCodes;

    for (const code of placeCodesToWrite) {
      const shardPath = path.join(placeShardsDir, `${code}.json`);
      fs.writeFileSync(shardPath, JSON.stringify(byPlace.get(code)));
      placeShardCount++;
      if (placeShardCount % 5000 === 0) {
        console.log(`[precompute-links] Wrote ${placeShardCount} place-links shards...`);
      }
    }
    console.log(`[precompute-links] Wrote ${placeShardCount} place-links shards to ${placeShardsDir}`);

    // -----------------------------------------------------------------------
    // 4. Build place-index.json (fields — direct pass-through of latitude/longitude)
    // -----------------------------------------------------------------------

    const placesPath = path.join(dataDir, 'places.json');
    if (!fs.existsSync(placesPath)) {
      throw new Error(
        `[places] module enabled in manifest but ${placesPath} not found — ` +
        'run zasqua validate to check your exports'
      );
    }

    console.log(`[precompute-links] Reading ${placesPath}`);
    const placesRaw = fs.readFileSync(placesPath, 'utf8');
    places = JSON.parse(placesRaw);

    writeEmptyShards(placeShardsDir, places.map(p => p.place_code).filter(code => !byPlace.has(code)), '[]',
      devMode ? Math.max(0, devLimit - placeShardCount) : Infinity);
    console.log(`[precompute-links] places.json: ${places.length} records`);

    const externalResources = loadExternalResources({ dataDir, instanceRoot: root });
    const { locale } = siteLanguage(manifest);
    const placeIndexAll = places.map(p => ({
      id: p.id,
      display_name: p.display_name,
      place_type: p.place_type,
      latitude: p.latitude,
      longitude: p.longitude,
      place_code: p.place_code,
      // Whether the place has an identifier for any external resource that
      // applies to places; the explorer counts it for the authority facet.
      has_authority: hasExternalId(p, 'place', externalResources),
      linked_description_count: (byPlace.get(p.place_code) || []).length,
      // Left out of the file when undefined
      uncertainty_label: uncertaintyLabel(p, locale) || undefined,
    }));

    // Exclude coordinate-less singletons from the explorer index —
    // places without coordinates and with at most 1 linked document
    // add noise to the explorer without providing useful discovery.
    // The place pages still exist for direct linking.
    placeIndex = placeIndexAll.filter(p =>
      (p.latitude != null && p.longitude != null) || p.linked_description_count > 1
    );
    const excluded = placeIndexAll.length - placeIndex.length;
    if (excluded > 0) {
      console.log(`[precompute-links] Excluded ${excluded} coordinate-less singletons from place-index.json`);
    }

    const placeIndexPath = path.join(dataDir, 'place-index.json');
    fs.writeFileSync(placeIndexPath, JSON.stringify(placeIndex));
    console.log(`[precompute-links] Wrote place-index.json with ${placeIndex.length} records`);
  }

  // -------------------------------------------------------------------------
  // 5. Enriched reverse-lookup files
  //
  // Each lookup file (desc-entity-lookup.json, desc-place-lookup.json) is
  // gated on the same module flag as its upstream inputs. When a module is
  // disabled, the lookup file is not written — consistent with the Tier 1
  // skip above. This keeps the write and read sides of the two-tier guard
  // in agreement: generate-content.js reads these files only when the
  // module is enabled; precompute-links.js now writes them only when enabled.
  //
  // Before this fix (Section 5 ran unconditionally) the two sides could
  // diverge: precompute-links wrote an empty {} when disabled; generate-
  // content never read it (guard skipped it). Result: stale lookup files
  // from a prior enabled run remained on disk and would be silently
  // consumed if the manifest was toggled between runs against a reused
  // exports/ directory. Now both sides agree: file absent ↔ module disabled.
  // -------------------------------------------------------------------------

  // 5a. Entity enriched reverse lookup — only when entities module is enabled.
  // Each description maps to its people in export order, and each person
  // keeps every one of their links to the description (a person can hold
  // several roles in one document). A link carries its role and only the
  // display fields that hold a value; scripts/enrichment/link-enrichment.js
  // decides what the description page shows.
  let descToEntitiesSize = 0;
  if (manifest.modules.entities) {
    const entityByCode = new Map(entities.map(e => [e.entity_code, e]));
    const descToEntities = new Map();

    for (const link of entityLinks) {
      const refCode = link.reference_code;
      const code = link.entity_code;
      if (!descToEntities.has(refCode)) descToEntities.set(refCode, new Map());
      const entMap = descToEntities.get(refCode);
      if (!entMap.has(code)) {
        const ent = entityByCode.get(code);
        const entry = {
          code,
          display_name: ent ? ent.display_name : code,
          entity_type: ent ? ent.entity_type : 'person',
          links: [],
        };
        // The gender code chooses the form of a relation label; null or
        // absent means not recorded.
        if (ent && typeof ent.gender === 'string' && ent.gender) entry.gender = ent.gender;
        if (!ent || withoutPage.has(code)) entry.no_page = true;
        entMap.set(code, entry);
      }
      const person = entMap.get(code);
      person.links.push(compactLink(link, person.display_name, relationSources.get(link)));
    }

    const descEntityLookup = {};
    for (const [refCode, entMap] of descToEntities) {
      descEntityLookup[refCode] = Array.from(entMap.values());
    }

    const descEntityLookupPath = path.join(dataDir, 'desc-entity-lookup.json');
    fs.writeFileSync(descEntityLookupPath, JSON.stringify(descEntityLookup));
    // Each person's relations across descriptions, for the Relaciones
    // section of the entity page (enrichment/entity-relations.js).
    fs.writeFileSync(path.join(dataDir, 'entity-relations.json'), JSON.stringify(relationsByEntity));
    descToEntitiesSize = descToEntities.size;
    console.log(`[precompute-links] Wrote enriched desc-entity-lookup.json with ${descToEntities.size} keys`);
  } else {
    console.log('[precompute-links] entities module disabled — skipping desc-entity-lookup.json');
  }

  // 5b. Place enriched reverse lookup — only when places module is enabled
  let descToPlacesSize = 0;
  if (manifest.modules.places) {
    const placeByCode = new Map(places.map(p => [p.place_code, p]));
    const descToPlaces = new Map();

    for (const link of placeLinks) {
      const code = link.place_code;
      if (code === null || code === undefined) continue;
      const refCode = link.reference_code;
      if (!descToPlaces.has(refCode)) descToPlaces.set(refCode, new Map());
      const placeMap = descToPlaces.get(refCode);
      if (!placeMap.has(code)) {
        const pl = placeByCode.get(code);
        placeMap.set(code, {
          place_code: code,
          display_name: pl ? pl.display_name : code,
          links: [],
        });
      }
      placeMap.get(code).links.push(link);
    }

    const descPlaceLookup = {};
    for (const [refCode, placeMap] of descToPlaces) {
      descPlaceLookup[refCode] = Array.from(placeMap.values(), ({ links, ...place }) => {
        const attribution = attributionOf(links);
        return attribution ? { ...place, attribution } : place;
      });
    }

    const descPlaceLookupPath = path.join(dataDir, 'desc-place-lookup.json');
    fs.writeFileSync(descPlaceLookupPath, JSON.stringify(descPlaceLookup));
    descToPlacesSize = descToPlaces.size;
    console.log(`[precompute-links] Wrote enriched desc-place-lookup.json with ${descToPlaces.size} keys`);
  } else {
    console.log('[precompute-links] places module disabled — skipping desc-place-lookup.json');
  }

  // -------------------------------------------------------------------------
  // 6. Summary
  // -------------------------------------------------------------------------

  console.log(`[precompute-links] Done.`);
  console.log(`  Entity shards written      : ${entityShardCount}`);
  console.log(`  Doc-entities shards written: ${docEntitiesShardCount}`);
  console.log(`  Place shards written       : ${placeShardCount}`);
  console.log(`  entity-index records       : ${entityIndex.length}`);
  console.log(`  place-index records        : ${placeIndex.length}`);
  console.log(`  desc-entity-lookup keys    : ${descToEntitiesSize}`);
  console.log(`  desc-place-lookup keys     : ${descToPlacesSize}`);
}

module.exports = { runGuardedMain };

// Version: v1.8.1

if (require.main === module) {
  runGuardedMain().catch(err => {
    console.error('[precompute-links] Fatal error:', err);
    process.exit(1);
  });
}
