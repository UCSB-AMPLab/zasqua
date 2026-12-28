#!/usr/bin/env node
/**
 * Replace the Site in public/
 *
 * This script puts the site that has just been built in place of the one an
 * earlier build left in `public/`. Hugo deletes nothing from the folder it
 * writes to, so the pages of withdrawn descriptions, and the data of a module
 * since turned off, would stay and be published again. `build.sh` therefore
 * builds the site and its search indexes in a new folder,
 * `public/.zasqua-build`, and runs this script last; a build that fails
 * leaves the earlier site as it was. The folder is inside `public/` so that
 * both are on the same disk and a rename is enough to move a file.
 *
 * Each page or folder is replaced in one step, so a site served from
 * `public/` stays complete meanwhile. What it replaces is kept aside until the
 * end, and every step is undone when one fails.
 *
 * Two things in `public/` are not the site's and stay: the folders of the
 * records written by `zasqua mets`, `zasqua eac` and `zasqua places`, and
 * hidden files at the top, such as the `.git` of a site published from that
 * folder. When `public` is a link to another folder, that folder can hold more
 * than the site, so only the data of people, places and relations is deleted
 * from it: it could name a record since withdrawn.
 *
 * Env: INSTANCE_ROOT (default: the working directory); METS_DIR, EAC_DIR and
 * PLACES_DIR, where the records are when they are not in the default folders.
 *
 * @version v1.8.1
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { isUnderDir } = require('../lib/under-dir.js');

const NEW_DIR = '.zasqua-build';
const OLD_DIR = '.zasqua-earlier';

// The data in `public/data/` that names records, all of it written by the build
const RECORD_DATA = ['entity-links', 'doc-entities', 'children', 'place-links', 'document-relations.json', 'entity-index.json'];

const isDir = file => Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory());

/** The folders of records: the default ones, and those the environment names. */
function recordDirs(root, env) {
  const dirs = ['mets', 'eac', 'places'].map(name => path.join(root, 'public', name));
  for (const name of ['METS_DIR', 'EAC_DIR', 'PLACES_DIR']) {
    if (env[name]) dirs.push(path.resolve(root, env[name]));
  }
  return dirs;
}

/**
 * Put what is in `from` in the place of what is in `to`, and what was there
 * in `aside`. `holds(dir)` says whether a folder has files that stay, and
 * `stays(file)` whether a file is one of them. Each move is added to `done`.
 */
function swap(from, to, aside, { holds, stays }, done) {
  const move = (source, target) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(source, target);
    done.push([source, target]);
  };
  const names = new Set(fs.existsSync(from) ? fs.readdirSync(from) : []);
  for (const name of names) {
    const [source, target, old] = [from, to, aside].map(dir => path.join(dir, name));
    if (isDir(target) && holds(target)) {
      if (!isDir(source)) throw new Error(`the site has a file named ${name}, and ${target} is a folder with files to keep`);
      swap(source, target, old, { holds, stays }, done);
      continue;
    }
    if (fs.lstatSync(target, { throwIfNoEntry: false })) move(target, old);
    move(source, target);
  }
  for (const name of fs.readdirSync(to)) {
    const target = path.join(to, name);
    if (names.has(name) || stays(target)) continue;
    if (isDir(target) && holds(target)) swap(path.join(from, name), target, path.join(aside, name), { holds, stays }, done);
    else move(target, path.join(aside, name));
  }
}

/**
 * @param {string} publicDir
 * @param {string[]} records — the folders of records to keep
 */
function replaceOutput(publicDir, records) {
  const newDir = path.join(publicDir, NEW_DIR);
  const oldDir = path.join(publicDir, OLD_DIR);
  if (!isDir(newDir)) throw new Error(`${newDir} does not exist: no site was built`);
  // Left by a run that was stopped
  fs.rmSync(oldDir, { recursive: true, force: true });
  fs.mkdirSync(oldDir);

  let keep;
  if (fs.lstatSync(publicDir).isSymbolicLink()) {
    console.warn('[replace-output] public is a link to another folder: the pages of earlier builds are not deleted from it');
    const data = path.join(publicDir, 'data');
    const recordData = file => RECORD_DATA.some(name => isUnderDir(file, path.join(data, name)));
    // Folders are gone through, for the JSON files of the build that are in them
    keep = { holds: () => true, stays: file => (isDir(file) ? file !== data && !recordData(file) : !(file.endsWith('.json') && recordData(file))) };
  } else {
    const hidden = fs.readdirSync(publicDir).filter(name => name.startsWith('.')).map(name => path.join(publicDir, name));
    // A folder of records that is public/ itself would keep everything
    const kept = [...hidden, ...records.filter(dir => path.resolve(dir) !== path.resolve(publicDir))];
    const stays = file => kept.some(dir => isUnderDir(file, dir));
    keep = { stays, holds: dir => stays(dir) || kept.some(k => isUnderDir(k, dir)) };
  }

  const done = [];
  try {
    swap(newDir, publicDir, oldDir, keep, done);
  } catch (err) {
    for (const [source, target] of done.reverse()) fs.renameSync(target, source);
    fs.rmSync(oldDir, { recursive: true, force: true });
    throw err;
  }
  for (const dir of [newDir, oldDir]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      // The new site is in place, so the build has not failed
      console.warn(`[replace-output] ${dir} could not be deleted, and has files of an earlier site. Delete it: ${err.message}`);
    }
  }
}

module.exports = { replaceOutput, recordDirs };

if (require.main === module) {
  const root = process.env.INSTANCE_ROOT || process.cwd();
  try {
    replaceOutput(path.join(root, 'public'), recordDirs(root, process.env));
  } catch (err) {
    console.error('[replace-output] Fatal error:', (err && err.stack) || err);
    process.exit(1);
  }
}

// Version: v1.8.1
