/**
 * YAML Reader Tests
 *
 * lib/yaml.js parses the YAML the engine reads from Node as js-yaml 4 did
 * by default and returns null for a document with no content, so that a
 * site's standards profile reads as it did before js-yaml 5. These tests
 * check merge keys, timestamps, keys such as `no` and `on` (strings, not
 * booleans), date, number, boolean, null and sequence map keys (strings, as
 * js-yaml 4 made them), a byte-order mark, empty and comment-only documents, and that an
 * empty site override of a standards profile falls back to the engine's
 * profile instead of stopping the METS generator.
 *
 * @version v1.7.0
 */

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { loadYaml } = require('../lib/yaml.js');
const { loadStandardData } = require('../lib/standards.js');

describe('loadYaml', () => {
  it('expands merge keys', () => {
    const doc = 'base: &b {item: Image}\ndc_types: {<<: *b, file: Text}\n';
    expect(loadYaml(doc).dc_types).toEqual({ item: 'Image', file: 'Text' });
  });

  it('reads a timestamp as a date', () => {
    expect(loadYaml('d: 2001-12-14\n').d).toBeInstanceOf(Date);
  });

  it('keeps unquoted no, on and yes as strings', () => {
    expect(loadYaml('dc_types: {no: A, on: B, yes: C}\n').dc_types).toEqual({ no: 'A', on: 'B', yes: 'C' });
  });

  it('reads the set, omap, pairs and binary tags instead of refusing them', () => {
    const doc = 's: !!set {a, b}\no: !!omap [{a: 1}]\np: !!pairs [{a: 1}]\nb: !!binary aGk=\n';
    const r = loadYaml(doc);
    expect([...(r.s instanceof Set ? r.s : Object.keys(r.s))]).toEqual(['a', 'b']);
    expect(r.o).toEqual([{ a: 1 }]);
    expect(r.p).toEqual([['a', 1]]);
    expect(r.b).toBeTruthy();
  });

  it('reads a date-like map key as js-yaml 4 did: the date as a string', () => {
    const r = loadYaml('revisions: {2026-01-01: revised}\ndc_types: {item: Image}\n');
    expect(r.revisions).toEqual({ [String(new Date(Date.UTC(2026, 0, 1)))]: 'revised' });
    expect(r.dc_types).toEqual({ item: 'Image' });
  });

  it('reads number, boolean and null map keys as strings, as js-yaml 4 did', () => {
    expect(loadYaml('{1: a, 2.5: b, 0x10: c, true: d, null: e}\n'))
      .toEqual({ 1: 'a', '2.5': 'b', 16: 'c', true: 'd', null: 'e' });
  });

  it('reads a sequence key as its items joined with commas, as js-yaml 4 did', () => {
    expect(loadYaml('? [a, b]\n: c\n')).toEqual({ 'a,b': 'c' });
  });

  it('reads a document that starts with a byte-order mark', () => {
    expect(loadYaml('\uFEFFdc_types: {item: Image}\n')).toEqual({ dc_types: { item: 'Image' } });
  });

  it('returns null for an empty or comment-only document', () => {
    for (const text of ['', '\n\n', '# a comment\n  # another\n', '\uFEFF# only a comment\n', '# empty\n...\n', '---\n# empty\n...\n']) {
      expect(loadYaml(text), JSON.stringify(text)).toBeNull();
    }
  });
});

describe('empty standards override', () => {
  let dir;
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('falls back to the engine profile', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-empty-profile-'));
    const std = path.join(dir, 'themes', 'site', 'data', 'standards');
    fs.mkdirSync(std, { recursive: true });
    fs.writeFileSync(path.join(std, 'isadg.yaml'), '# overrides to come\n');
    const data = loadStandardData('isadg', dir);
    expect(data.level_order.length).toBeGreaterThan(0);
    expect(Object.keys(data.dc_types).length).toBeGreaterThan(0);
  });
});
