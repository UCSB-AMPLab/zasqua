/**
 * Line breaks in description field values
 *
 * This test builds the smoke instance with free-text values that hold
 * line breaks and paragraphs, and checks the rendered description page:
 *
 *   - a value with one paragraph and several lines stays in a
 *     `span.detail-value`, with `<br>` between the lines;
 *   - a value with several paragraphs is a `div.detail-value-text` with
 *     one `<p>` per paragraph;
 *   - a line break inside one item of a pipe-split list becomes `<br>`;
 *   - text in the value is escaped, and carriage returns count as breaks;
 *   - the archivist's note, a field single.html prints itself, keeps its
 *     paragraphs;
 *   - the reproduction conditions and the language keep their breaks;
 *   - the title and the bibliographic titles are shown on one line,
 *     whole: no `<br>`, nothing after the break lost.
 *
 * Hugo's minifier collapses whitespace in the built page, so the breaks
 * have to be markup.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const SLUG = 'co-smoke-f001';

function prepare(dir) {
  const file = path.join(dir, 'exports', 'descriptions.json');
  const records = JSON.parse(fs.readFileSync(file, 'utf8'));
  const r = records.find(d => d.reference_code === SLUG);
  Object.assign(r, {
    title: 'Aprobación del sermón\n- Lima, 12 de julio de 1781',
    extent: 'Folios: 214r-215v\r\nFolios: 219r-220v',
    scope_content: 'Primer párrafo, <b>con</b> marcas.\nSigue la misma idea.\n\n  \nSegundo párrafo.',
    notes: 'Nota uno|Nota dos\nsegunda línea\n\ntercer párrafo',
    archivist_note: 'Revisado.\n\nCorregido en 2026.',
    publication_title: 'Mercurio Peruano\nde historia',
    reproduction_conditions: 'Pídalo en sala.\n\nNo se presta.',
    language: 'español\nlatín en las márgenes',
  });
  fs.writeFileSync(file, JSON.stringify(records), 'utf8');
}

describe('line breaks in description field values', () => {
  let dir;
  let html;
  let field;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-line-breaks-', prepare });
    html = readPage(dir, SLUG);
    // The markup after a field's label, up to the end of its detail-field.
    field = label => {
      const i = html.indexOf(`>${label}</span>`);
      expect(i, label).toBeGreaterThan(-1);
      const rest = html.slice(i);
      return rest.slice(0, rest.search(/<div class="?detail-field|<\/section|<div class="?detail-section/) >>> 0 || rest.length);
    };
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('keeps the lines of a one-paragraph value in a span', () => {
    const extent = field('Extent');
    expect(extent).toMatch(/<span class="?detail-value"?>Folios: 214r-215v<br>Folios: 219r-220v<\/span>/);
  });

  it('gives each paragraph its own p, and escapes the text', () => {
    const scope = field('Scope and content');
    expect(scope).toMatch(/<div class="?detail-value detail-value-text"?><p>Primer párrafo, &lt;b(>|&gt;)con&lt;\/b(>|&gt;) marcas\.<br>Sigue la misma idea\.(<\/p>)?<p>Segundo párrafo\.(<\/p>)?<\/div>/);
    expect(scope).not.toContain('<b>');
  });

  it('breaks lines inside a list item', () => {
    const notes = field('Notes');
    expect(notes).toMatch(/<li><p>Nota dos<br>segunda línea(<\/p>)?<p>tercer párrafo(<\/p>)?(<\/li>)?/);
  });

  it("keeps the paragraphs of the archivist's note", () => {
    const note = field("Archivist's note");
    expect(note).toMatch(/<p>Revisado\.(<\/p>)?<p>Corregido en 2026\.(<\/p>)?<\/div>/);
  });

  it('keeps the breaks in the reproduction conditions and the language', () => {
    expect(html).toMatch(/<div class="?detail-value-text"?><p>Pídalo en sala\.(<\/p>)?<p>No se presta\.(<\/p>)?<\/div>/);
    expect(field('Language')).toMatch(/español<br>latín en las márgenes/);
  });

  it('shows the title and the bibliographic titles on one line, whole', () => {
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1];
    expect(h1).not.toContain('<br');
    expect(h1.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).toContain('Aprobación del sermón - Lima, 12 de julio de 1781');
    const pub = field('Publication');
    expect(pub).not.toContain('<br');
    expect(pub.replace(/\s+/g, ' ')).toContain('Mercurio Peruano de historia');
  });
});

// Version: v1.8.0
