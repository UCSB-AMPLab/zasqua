/**
 * YAML Reader — the Engine's One Way of Parsing YAML
 *
 * This module deals with parsing the YAML the engine reads from Node: the
 * descriptive-standard profiles (the engine's and a site's overrides) and
 * the bundled vocabulary. js-yaml 5 changed defaults that a site's own
 * profile may depend on. Its default schema is YAML 1.2 core, which no
 * longer expands merge keys (`<<: *base`) or reads timestamps as dates, and
 * it throws on a document that holds nothing but blank lines and comments.
 * Every read here uses the core schema with the merge, timestamp, set,
 * omap, pairs and binary tags added, which is what js-yaml 4 read by default, and
 * with js-yaml 4's handling of map keys that are not strings: a date-like
 * key such as `2026-01-01` becomes the string js-yaml 4 made of it, where
 * js-yaml 5 refuses it as a complex key. Unquoted `no`, `on` and
 * `yes` stay strings, as they did, where the full YAML 1.1 schema would
 * read them as booleans. An empty document (blank lines, comments, bare
 * `---` or `...` markers, a byte-order mark) returns null, so a site that ships an empty override
 * still falls back to the engine's profile.
 *
 * `loadYaml(text)` returns the parsed value, or null when the text holds no
 * content.
 *
 * @version v1.7.0
 */

const yaml = require('js-yaml');

// js-yaml 4's default schema: core, plus merge keys, timestamps and the
// YAML 1.1 collection and binary tags. legacyMapTag replaces js-yaml 5's
// mapping type with js-yaml 4's, which turns a key that is not a string
// into one (a date into its String() form, a sequence into its items
// joined with commas) where js-yaml 5 refuses it.
const SCHEMA = yaml.CORE_SCHEMA.withTags([
  yaml.mergeTag, yaml.timestampTag, yaml.setTag, yaml.omapTag, yaml.pairsTag, yaml.binaryTag,
  yaml.legacyMapTag,
]);

// A line that is not blank, not a comment, and not a bare document marker
// (`---` or `...`).
const CONTENT_LINE = /^[ \t]*(?!(?:---|\.\.\.)[ \t]*(?:#.*)?$)[^#\s]/m;

/**
 * Parse YAML text as js-yaml 4 did by default; null when it holds no content.
 *
 * @param {string} text
 * @returns {*}
 */
function loadYaml(text) {
  if (!CONTENT_LINE.test(text.replace(/^\uFEFF/, ''))) return null;
  return yaml.load(text, { schema: SCHEMA });
}

module.exports = { loadYaml };

// Version: v1.7.0
