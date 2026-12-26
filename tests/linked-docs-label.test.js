/**
 * The explorer tooltip's linked-document count
 *
 * The bipartite explorer prints "{count} linked documents" in its entity
 * tooltips. This test loads the script in a sandbox and checks that the
 * label takes the singular form for one document and the plural form
 * otherwise, in both bundles' wording; that a count given as a string
 * (Pagefind meta) is read as a number; that an unknown count prints "?"
 * with the plural form; and that a plain string from an older bundle is
 * still used.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { parse } from 'smol-toml';

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'themes/base/static/js/infinite-bipartite-explorer.js'), 'utf8');
const bundle = lang => parse(fs.readFileSync(path.join(ROOT, `themes/base/i18n/${lang}.toml`), 'utf8'));

let proto;
beforeAll(() => {
  const window = {};
  vm.runInNewContext(SRC, { window, document: {}, Intl, console });
  proto = window.InfiniteBipartiteExplorer.prototype;
});

function label(locale, linkedDocs, count) {
  const ex = Object.create(proto);
  ex._i18n = { linkedDocs };
  ex._pr = new Intl.PluralRules(locale);
  return ex._linkedDocsLabel(count);
}

describe('linked documents label', () => {
  for (const [lang, locale, one, many] of [
    ['es', 'es', '1 documento vinculado', '3 documentos vinculados'],
    ['en', 'en', '1 linked document', '3 linked documents'],
  ]) {
    it(`${lang}: singular for one, plural otherwise`, () => {
      const forms = bundle(lang).graph.linkedDocs;
      expect(label(locale, forms, 1)).toBe(one);
      expect(label(locale, forms, 3)).toBe(many);
      expect(label(locale, forms, '1')).toBe(one);
      expect(label(locale, forms, 0)).toBe(many.replace('3', '0'));
    });
  }

  it('prints ? with the plural form for an unknown count', () => {
    const forms = bundle('en').graph.linkedDocs;
    expect(label('en', forms, undefined)).toBe('? linked documents');
    expect(label('en', forms, '')).toBe('? linked documents');
  });

  it('uses a plain string from an older bundle', () => {
    expect(label('en', '{count} linked documents', 1)).toBe('1 linked documents');
  });
});

// Version: v1.8.0
