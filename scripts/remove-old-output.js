#!/usr/bin/env node
/**
 * Remove Old Entity Output
 *
 * This script deletes from `public/` what an earlier build left there for
 * entities that no longer have it. Hugo writes into `public/` without
 * deleting anything, so when a person known only from a relation falls
 * below the site's minimum (lib/thin-records.js), their old page stays
 * reachable, and so do the entity shards that the browser reads.
 *
 * It runs in `build.sh` after Hugo, so a build that fails leaves the earlier
 * output as it was. Two things go: `public/{code}/index.html` for each
 * entity without a page, with its directory when nothing else is in it,
 * and each file in `entity-links/`, `doc-entities/`, `children/` and
 * `place-links/` under `public/data/`, the entity index and the file of
 * relations, that `static/data/` does not
 * have. A page stays when the site supplies that file itself in `static/` (a
 * redirect), or when it is not the entity's: a description, a place or a page
 * of the site can have the same address.
 *
 * Env: INSTANCE_ROOT (default: the working directory), DATA_DIR (default:
 * `exports/` in it).
 *
 * @version v1.8.1
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { loadManifest } = require('../lib/manifest.js');
const { loadCodesWithoutPage } = require('../lib/thin-records.js');

// The entity template writes the entity's code on the page; Hugo's minifier
// leaves the quotes out when it can. A page from a site's own template that
// does not write the code is kept.
function isEntityPage(html, code) {
  return [`"${code}"`, `'${code}'`, `${code} `, `${code}>`].some(v => html.includes(`data-entity-code=${v}`));
}

/** @returns {number} how many pages were deleted */
function removeOldPages(publicDir, codes, staticDir) {
  let removed = 0;
  for (const code of codes) {
    // The code names a directory in public/, so it must be a single path part
    if (typeof code !== 'string' || !code || code === '.' || code === '..' || /[\\/]/.test(code)) continue;
    const dir = path.join(publicDir, code);
    const page = path.join(dir, 'index.html');
    // Never through a link to a directory outside the site
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (!fs.existsSync(page) || fs.existsSync(path.join(staticDir, code, 'index.html'))) continue;
    if (!isEntityPage(fs.readFileSync(page, 'utf8'), code)) continue;
    fs.unlinkSync(page);
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    removed++;
  }
  return removed;
}

/** @returns {number} how many data files were deleted */
function removeOldShards(publicDir, staticDir) {
  let removed = 0;
  // Never through a link to a directory outside the site
  const real = dir => fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory();
  if (!real(path.join(publicDir, 'data'))) return removed;
  for (const kind of ['entity-links', 'doc-entities', 'children', 'place-links']) {
    const dir = path.join(publicDir, 'data', kind);
    const source = path.join(staticDir, 'data', kind);
    if (!real(dir)) continue;
    const current = new Set(fs.existsSync(source) ? fs.readdirSync(source) : []);
    // Where the disk ignores case, "nl-Cali.json" can be the file Hugo has
    // just written as "nl-cali.json"
    const byLower = new Map([...current].map(f => [f.toLowerCase(), f]));
    const isCurrent = file => {
      if (current.has(file)) return true;
      const same = byLower.get(file.toLowerCase());
      const now = same && fs.statSync(path.join(dir, same), { throwIfNoEntry: false });
      return Boolean(now) && now.ino === fs.statSync(path.join(dir, file)).ino;
    };
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json') || isCurrent(file)) continue;
      fs.unlinkSync(path.join(dir, file));
      removed++;
    }
  }
  for (const file of ['document-relations.json', 'entity-index.json']) {
    const old = path.join(publicDir, 'data', file);
    if (!fs.existsSync(old) || fs.existsSync(path.join(staticDir, 'data', file))) continue;
    fs.unlinkSync(old);
    removed++;
  }
  return removed;
}

function main() {
  const root = process.env.INSTANCE_ROOT || process.cwd();
  const dataDir = process.env.DATA_DIR || path.join(root, 'exports');
  const publicDir = path.join(root, 'public');
  const staticDir = path.join(root, 'static');
  let pages = 0;
  if (loadManifest(root).modules.entities) {
    const entities = JSON.parse(fs.readFileSync(path.join(dataDir, 'entities.json'), 'utf8'));
    pages = removeOldPages(publicDir, loadCodesWithoutPage({ dataDir, instanceRoot: root, entities }), staticDir);
  }
  const shards = removeOldShards(publicDir, staticDir);
  if (pages || shards) console.log(`[remove-old-output] Removed ${pages} entity pages and ${shards} data files of an earlier build`);
}

module.exports = { removeOldPages, removeOldShards };

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error('[remove-old-output] Fatal error:', (err && err.stack) || err);
    process.exit(1);
  }
}

// Version: v1.8.1
