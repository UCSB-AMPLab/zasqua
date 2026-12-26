/**
 * Hugo Site Configuration — Reading One Setting As Hugo Would
 *
 * This module deals with finding the value a site's own Hugo configuration
 * gives one setting, so that the engine can leave that setting alone when
 * the site has chosen it. lib/hugo-exec-allow.js uses it for
 * security.exec.allow and lib/hugo-link-hook.js for
 * markup.goldmark.renderHooks.link.useEmbedded.
 *
 * `siteSetting(root, section, keys, warn, environment)` returns the value
 * of `<section>.<keys...>`, or undefined when the configuration does not
 * set it. It reads, as Hugo does, the first of hugo.toml, hugo.yaml,
 * hugo.yml, hugo.json, config.toml, config.yaml, config.yml and
 * config.json in the site root, and the files in config/_default/ and in
 * the environment directory config/<environment>/, including their
 * subdirectories, which Hugo reads recursively: hugo.* and config.*, which
 * hold the whole configuration, and <section>.*, which holds that table
 * alone, or the table wrapped in [<section>] when that is the file's only
 * top-level key (Hugo accepts both since 0.162). Section file names and
 * extensions are matched without regard to case (hugo and config must be
 * lower case), and symbolic links are followed. As in
 * Hugo, the root file is read first, then config/_default/, then the
 * environment directory, each directory depth-first in name order, and a
 * later value overrides an earlier one. Keys are matched without regard to
 * case, as Hugo matches them. A file that cannot be parsed is skipped, and
 * `warn` receives a message naming the file and the setting.
 *
 * @version v1.8.0
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parse: parseToml } = require('smol-toml');
const { loadYaml } = require('./yaml');

const EXTENSIONS = ['toml', 'yaml', 'yml', 'json'];

function parseConfig(file) {
  const text = fs.readFileSync(file, 'utf8');
  const ext = path.extname(file).slice(1).toLowerCase();
  if (ext === 'toml') return parseToml(text);
  if (ext === 'json') return JSON.parse(text);
  return loadYaml(text);
}

// The member of `obj` named `name`, matched without regard to case.
function member(obj, name) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const key = Object.keys(obj).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : obj[key];
}

// The value at a path of keys below `obj`.
function dig(obj, keys) {
  return keys.reduce((o, k) => member(o, k), obj);
}

function readFirst(dir, bases, warn, setting) {
  for (const base of bases) {
    for (const ext of EXTENSIONS) {
      const file = path.join(dir, `${base}.${ext}`);
      if (!fs.existsSync(file)) continue;
      try {
        return { file, data: parseConfig(file) };
      } catch (err) {
        warn(`could not read ${file} (${err.message}); its ${setting} is not considered`);
        return null;
      }
    }
  }
  return null;
}

// Every configuration file below `dir`, depth-first in byte order of the
// names, as Hugo walks a configuration directory. Symbolic links are
// followed; an entry or directory that cannot be read is skipped.
function configFiles(dir) {
  const out = [];
  const walk = (d) => {
    let names;
    try { names = fs.readdirSync(d); } catch (err) { return; }
    names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of names) {
      const full = path.join(d, name);
      let stat;
      try { stat = fs.statSync(full); } catch (err) { continue; }
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile() && EXTENSIONS.includes(path.extname(name).slice(1).toLowerCase())) out.push(full);
    }
  };
  walk(dir);
  return out;
}

/**
 * The site's own value for one setting, or undefined when it sets none.
 *
 * @param {string} root — the site root (the instance directory)
 * @param {string} section — the top-level table, e.g. "security"
 * @param {string[]} keys — the keys below it, e.g. ["exec", "allow"]
 * @param {function} [warn] — receives a message for each unreadable file
 * @param {string} [environment] — the Hugo environment whose directory is
 *   read besides config/_default/ (default: production)
 * @returns {*}
 */
function siteSetting(root, section, keys, warn = () => {}, environment = 'production') {
  const setting = [section, ...keys].join('.');
  const found = [];
  const fromDir = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const file of configFiles(dir)) {
      const base = path.basename(file, path.extname(file));
      const whole = base === 'hugo' || base === 'config';
      if (!whole && base.toLowerCase() !== section.toLowerCase()) continue;
      let data;
      try {
        data = parseConfig(file);
      } catch (err) {
        warn(`could not read ${file} (${err.message}); its ${setting} is not considered`);
        continue;
      }
      if (whole) {
        found.push(dig(member(data, section), keys));
      } else {
        // A section file holds the table itself, or the table wrapped in
        // [<section>] when that is its only top-level key.
        const top = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data) : [];
        const isWrapped = top.length === 1 && top[0].toLowerCase() === section.toLowerCase();
        found.push(dig(isWrapped ? data[top[0]] : data, keys));
      }
    }
  };
  // Hugo's order: the root file, config/_default/, then the environment
  // directory; the last value set wins.
  const rootConfig = readFirst(root, ['hugo', 'config'], warn, setting);
  if (rootConfig) found.push(dig(member(rootConfig.data, section), keys));
  fromDir(path.join(root, 'config', '_default'));
  fromDir(path.join(root, 'config', environment));
  return found.filter((v) => v !== undefined && v !== null).pop();
}

module.exports = { siteSetting };

// Version: v1.8.0
