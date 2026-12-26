/**
 * Role Labels by Language — the `roles` Maps Hugo Reads
 *
 * This module deals with finding, for each site language, the role labels
 * Hugo will read from data/vocab/<lang>.yaml, so that the build scripts can
 * compare a role as written in a document with the labels the site shows.
 * The description page (generate-content.js) and the entity-links shards
 * the timeline reads (precompute-links.js) hide a role as written that
 * repeats one of these labels.
 *
 * Hugo takes a data file from the project's own data/ first, then from the
 * themes in the order hugo.toml's `theme` lists them; "base" is the
 * engine's own theme, which is read last when the list leaves it out.
 * role-groups.yaml is not a language file and is skipped. A file that
 * cannot be read is skipped with a warning, and its labels are not
 * compared.
 *
 * @version v1.8.0
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { loadYaml } = require('./yaml');
const { siteSetting } = require('./hugo-config');

const BASE_VOCAB_DIR = path.join(__dirname, '..', 'themes', 'base', 'data', 'vocab');

/**
 * @param {string} instanceRoot — the site root, where hugo.toml is
 * @returns {object} language → the `roles` map (code → label)
 */
function vocabRolesByLang(instanceRoot) {
  let themes = siteSetting(instanceRoot, 'theme', []);
  if (typeof themes === 'string') themes = [themes];
  if (!Array.isArray(themes)) themes = [];
  const dirs = [path.join(instanceRoot, 'data', 'vocab')];
  for (const name of themes) {
    if (typeof name !== 'string') continue;
    dirs.push(name === 'base'
      ? BASE_VOCAB_DIR
      : path.join(instanceRoot, 'themes', name, 'data', 'vocab'));
  }
  if (!themes.includes('base')) dirs.push(BASE_VOCAB_DIR);
  const byLang = {};
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      const m = file.match(/^([^.]+)\.ya?ml$/i);
      if (!m || m[1].toLowerCase() === 'role-groups' || byLang[m[1]]) continue;
      try {
        const data = loadYaml(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (data && data.roles && typeof data.roles === 'object') byLang[m[1]] = data.roles;
      } catch (err) {
        console.warn(`[vocab-roles] WARN: could not read ${path.join(dir, file)} (${err.message}); its role labels are not compared`);
      }
    }
  }
  return byLang;
}

module.exports = { vocabRolesByLang };

// Version: v1.8.0
