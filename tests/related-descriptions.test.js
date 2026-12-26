/**
 * Links Between Related Descriptions
 *
 * An export can pair related descriptions in `description_links.json`.
 * This test checks that:
 *
 *   - each description of a pair lists the other, sorted by reference
 *     code; a repeated pair counts once, and a pair of a description with
 *     itself, or naming one without a page, is left out;
 *   - both pages show the link under the related units label, before the
 *     related materials text, also when there is no text, and a title with
 *     markup is escaped;
 *   - a page without links shows no such list;
 *   - a page whose code has ? or # is built at the address its links use:
 *     those of related descriptions, breadcrumbs and search results;
 *   - the validator accepts an export without the file, rejects a
 *     malformed pair, warns about an unknown code without failing, and
 *     checks the file against its schema in strict mode.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const { FIELD_MAP } = require('../scripts/generate-pagefind-indices.js');
const { relatedDescriptions } = require('../scripts/enrichment/description-links.js');
const { validateInputs, validateSchemas } = require('../lib/validator.js');

const ROOT = path.resolve(__dirname, '..');

describe('relatedDescriptions', () => {
  const byRefCode = new Map(['a', 'b', 'B', 'c', 'hidden'].map(c => [c, { title: `Title ${c}` }]));
  const pages = new Set(['a', 'b', 'B', 'c']);

  it('lists each description of a pair on the other, sorted by reference code', () => {
    const related = relatedDescriptions([{ a: 'a', b: 'c' }, { a: 'a', b: 'b' }, { a: 'B', b: 'a' }], byRefCode, pages);
    expect(related.get('a')).toEqual([
      { reference_code: 'B', title: 'Title B' },
      { reference_code: 'b', title: 'Title b' },
      { reference_code: 'c', title: 'Title c' },
    ]);
    expect(related.get('c')).toEqual([{ reference_code: 'a', title: 'Title a' }]);
  });

  it('gives a description without a title its reference code', () => {
    const related = relatedDescriptions([{ a: 'a', b: 'b' }], new Map([['a', { title: '   ' }], ['b', { title: 'B' }]]), pages);
    expect(related.get('b')).toEqual([{ reference_code: 'a', title: 'a' }]);
  });

  it('counts a repeated pair once and leaves out self-links and descriptions without a page', () => {
    const related = relatedDescriptions(
      [{ a: 'a', b: 'b' }, { a: 'b', b: 'a' }, { a: 'c', b: 'c' }, { a: 'a', b: 'hidden' }, { a: 'gone', b: 'c' }],
      byRefCode, pages
    );
    expect([...related.keys()].sort()).toEqual(['a', 'b']);
    expect(related.get('a')).toEqual([{ reference_code: 'b', title: 'Title b' }]);
  });
});

describe('related descriptions on the page', () => {
  let dir;
  const page = {};

  beforeAll(() => {
    dir = buildSmokeInstance(null, {
      prefix: 'zasqua-related-',
      prepare(root) {
        const exp = path.join(root, 'exports');
        const file = path.join(exp, 'descriptions.json');
        const records = JSON.parse(fs.readFileSync(file, 'utf8'));
        records.find(d => d.reference_code === 'co-smoke-f001').related_materials = 'Véase el fondo hermano.';
        const f2 = records.find(d => d.reference_code === 'co-smoke-f002');
        records.push({ ...f2, id: 97, reference_code: 'co-smoke-f003', title: 'Tercer <b>fondo</b>' });
        records.push({ ...f2, id: 96, reference_code: 'co-smoke-f004', title: 'Fondo sin vínculos' });
        records.push({ ...f2, id: 95, reference_code: 'co-smoke-f005#a?', title: 'Código con signos' });
        records.push({ ...f2, id: 94, reference_code: 'co-smoke-f006', title: 'Unidad inferior', description_level: 'series', parent_id: 95, parent_reference_code: 'co-smoke-f005#a?' });
        fs.writeFileSync(file, JSON.stringify(records), 'utf8');
        fs.writeFileSync(path.join(exp, 'description_links.json'), JSON.stringify([
          { a: 'co-smoke-f001', b: 'co-smoke-f002' },
          { a: 'co-smoke-f001', b: 'co-smoke-f003' },
          { a: 'co-smoke-f002', b: 'co-smoke-gone' },
          { a: 'co-smoke-f003', b: 'co-smoke-f005#a?' },
        ]), 'utf8');
      },
    });
    for (const n of [1, 2, 3, 4]) page[n] = readPage(dir, `co-smoke-f00${n}`);
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  // The items of the list, as [address, text].
  const items = html => {
    const list = html.match(/<ul class="[^"]*related-descriptions[^"]*">([\s\S]*?)<\/ul>/);
    if (!list) return null;
    return [...list[1].matchAll(/<li><a href="?([^">]+)"?>([\s\S]*?)<\/a>\s*<span[^>]*>([\s\S]*?)<\/span>/g)]
      .map(m => [m[1], m[2], m[3]]);
  };
  const LABEL = 'Related units of description';

  it('lists the other description on both pages', () => {
    expect(items(page[1])).toEqual([
      ['/co-smoke-f002/', 'Segundo Fondo de Humo', 'co-smoke-f002'],
      ['/co-smoke-f003/', 'Tercer &lt;b>fondo&lt;/b>', 'co-smoke-f003'],
    ]);
    expect(items(page[3])).toEqual([
      ['/co-smoke-f001/', 'Fondo de Humo', 'co-smoke-f001'],
      // The address of a page has no ? or #
      ['/co-smoke-f005a/', 'Código con signos', 'co-smoke-f005#a?'],
    ]);
    expect(readPage(dir, 'co-smoke-f005a')).toContain('Código con signos');
    expect(readPage(dir, 'co-smoke-f006')).toMatch(/<a href="?\/co-smoke-f005a\/"?>Código con signos/);
    expect(FIELD_MAP.descriptions.url({ reference_code: 'co-smoke-f005#a?' })).toBe('/co-smoke-f005a/');
  });

  it('puts the links and the text under one label, the links first', () => {
    expect(page[1].split(LABEL).length - 1).toBe(1);
    const at = [LABEL, 'related-descriptions', 'Véase el fondo hermano.'].map(s => page[1].indexOf(s));
    expect(at.every(i => i > -1)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('shows the section for links alone, and leaves out a pair naming an unknown code', () => {
    expect(page[2]).toContain(LABEL);
    expect(items(page[2])).toEqual([['/co-smoke-f001/', 'Fondo de Humo', 'co-smoke-f001']]);
    expect(page[2]).not.toContain('co-smoke-gone');
  });

  it('shows neither the label nor a list on a page without links or text', () => {
    expect(page[4]).not.toContain(LABEL);
    expect(items(page[4])).toBeNull();
  });
});

describe('description_links.json in the validator', () => {
  let dir;
  const manifest = { modules: {} };
  const write = links => fs.writeFileSync(path.join(dir, 'description_links.json'), JSON.stringify(links), 'utf8');

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-related-validate-'));
    for (const f of ['descriptions.json', 'repositories.json']) {
      fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'engine-smoke', 'exports', f), path.join(dir, f));
    }
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function run() {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const errors = validateInputs(manifest, dir);
      return { errors, warnings: warn.mock.calls.map(c => c[0]) };
    } finally {
      warn.mockRestore();
    }
  }

  it('accepts an export without the file', () => {
    fs.rmSync(path.join(dir, 'description_links.json'), { force: true });
    expect(run()).toEqual({ errors: [], warnings: [] });
  });

  it('warns once per unknown code, without an error', () => {
    write([{ a: 'co-smoke-f001', b: 'co-smoke-gone' }, { a: 'co-smoke-f002', b: 'co-smoke-gone' }, { a: 'co-smoke-f001', b: 'co-smoke-f002' }]);
    const { errors, warnings } = run();
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("'co-smoke-gone' in 2 pairs");
  });

  it('counts a repeated pair once and skips a pair of a code with itself', () => {
    write([{ a: 'co-smoke-f001', b: 'gone' }, { a: 'gone', b: 'co-smoke-f001' }, { a: 'gone', b: 'gone' }]);
    const { warnings } = run();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("'gone' in 1 pair,");
  });

  it('rejects a pair without b', () => {
    write([{ a: 'co-smoke-f001' }]);
    expect(run().errors.join('\n')).toContain('missing required key: b at record 0');
  });

  it('checks the file against its schema in strict mode, which allows other keys', () => {
    write([{ a: 'co-smoke-f001', b: 'co-smoke-f002', kind: 'copy' }]);
    let errors = [];
    validateSchemas(dir, ROOT, errors);
    expect(errors.filter(e => e.includes('description_links'))).toEqual([]);
    write([{ a: 'co-smoke-f001', b: 7 }]);
    errors = [];
    validateSchemas(dir, ROOT, errors);
    expect(errors.join('\n')).toContain('schema=description_links.schema.json status=fail');
  });
});

// Version: v1.8.0
