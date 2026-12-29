/**
 * Texts from the i18n Bundles for the Commands Outside Hugo
 *
 * `zasqua mets` and `zasqua import` write sentences that a visitor reads, and
 * Hugo's `i18n` function is not there to give them. This module finds the
 * texts of one section of the bundles as Hugo finds those of the pages: the
 * bundle of the full locale (`es-CO.toml`) before the one of its language
 * (`es.toml`), and for each of them the site's own `i18n/` before those of
 * its themes, in the order `hugo.toml` lists them. The engine's bundle stands
 * where the site lists `base`, and last when it does not. A text found in
 * none of them is given in English.
 *
 * Public API:
 *
 *   bundleTexts(section, { language, locale, instanceRoot })
 *     Returns the texts of the section as { key: text }. A plural table gives
 *     its `other` form.
 *
 * @version v1.8.1
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parse: parseToml } = require('smol-toml');
const { themeChain } = require('./standards');

const I18N_DIR = path.join(__dirname, '..', 'themes', 'base', 'i18n');

// One run asks for the same texts for every record, so they are kept
const cache = new Map();

function readSection(file, section) {
  if (!fs.existsSync(file)) return {};
  const texts = {};
  for (const [key, value] of Object.entries(parseToml(fs.readFileSync(file, 'utf8'))[section] || {})) {
    const text = value && typeof value === 'object' ? value.other : value;
    if (typeof text === 'string') texts[key] = text;
  }
  return texts;
}

function bundleTexts(section, { language = 'es', locale = language, instanceRoot } = {}) {
  const key = JSON.stringify([section, language, locale, instanceRoot]);
  if (!cache.has(key)) {
    const chain = (instanceRoot ? themeChain(instanceRoot) : []);
    if (!chain.includes('base')) chain.push('base');
    const dirs = chain.map(name => (name === 'base' ? I18N_DIR : path.join(instanceRoot, 'themes', name, 'i18n')));
    if (instanceRoot) dirs.unshift(path.join(instanceRoot, 'i18n'));
    // Lowest precedence first, so that a later file replaces an earlier one
    const files = [locale, language].flatMap(name => dirs.map(dir => path.join(dir, `${name}.toml`))).reverse();
    cache.set(key, Object.assign({}, ...[path.join(I18N_DIR, 'en.toml'), ...files].map(file => readSection(file, section))));
  }
  return cache.get(key);
}

module.exports = { bundleTexts };

// Version: v1.8.1
