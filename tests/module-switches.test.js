/**
 * Module Switches: IIIF, OCR and the Entity Graph
 *
 * `iiif`, `ocr` and `entities_graph` in zasqua.manifest.toml are applied
 * where their content is written, not where it is read, so a page or an index
 * can leave one of them out of account without any error. These tests build
 * the smoke instance with the real Hugo twice, with the three off and with
 * them on, from the same data: one description with a manifest address and
 * OCR text, and one entity linked to it.
 *
 * With `ocr = false` the text must not be in the description records, which
 * are what the search index is built from. With `iiif = false` the page has
 * no viewer, keeps the manifest address in the Reuse section, and does not
 * say that the document has no digital copy. With `entities_graph = false`
 * the entity page has no graph and does not load the graph library; the
 * timeline stays.
 *
 * @version v1.8.1
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const MANIFEST_URL = 'https://iiif.example.org/doc/manifest.json';
const OCR = 'palabraquesoloestaenelocr';

function build(on) {
  let refs;
  const dir = buildSmokeInstance(null, {
    prefix: 'zasqua-switches-',
    prepare(root) {
      const manifestPath = path.join(root, 'zasqua.manifest.toml');
      let manifest = fs.readFileSync(manifestPath, 'utf8');
      for (const [key, value] of [['iiif', on ? '"auto"' : 'false'], ['ocr', on ? '"auto"' : 'false'], ['entities_graph', String(on)]]) {
        const line = new RegExp(`^${key} = .*$`, 'm');
        expect(manifest).toMatch(line);
        manifest = manifest.replace(line, `${key} = ${value}`);
      }
      fs.writeFileSync(manifestPath, manifest);
      const file = path.join(root, 'exports', 'descriptions.json');
      const descriptions = JSON.parse(fs.readFileSync(file, 'utf8'));
      const leaf = descriptions.find(d => d.parent_reference_code) || descriptions[0];
      Object.assign(leaf, { iiif_manifest_url: MANIFEST_URL, ocr_text: OCR });
      fs.writeFileSync(file, JSON.stringify(descriptions));
      refs = { description: leaf.reference_code, entity: 'ne-smoke-p1' };
    },
  });
  const shards = path.join(dir, 'assets', 'hugo-data', 'descriptions');
  return {
    dir,
    description: readPage(dir, refs.description),
    entity: readPage(dir, refs.entity),
    records: fs.readdirSync(shards).map(f => fs.readFileSync(path.join(shards, f), 'utf8')).join(''),
  };
}

const sites = {};
beforeAll(() => {
  sites.off = build(false);
  sites.on = build(true);
}, BUILD_TIMEOUT_MS * 2);
afterAll(() => {
  for (const site of Object.values(sites)) fs.rmSync(site.dir, { recursive: true, force: true });
});

describe('the modules switched off', () => {
  it('ocr: the text is not in the records the search index is built from', () => {
    expect(sites.off.records).not.toContain(OCR);
  });

  it('iiif: no viewer, the manifest address kept, and no notice of a missing copy', () => {
    const page = sites.off.description;
    expect(page).not.toContain('desc-viewer');
    expect(page).not.toContain('tify');
    expect(page).toContain(MANIFEST_URL);
    expect(page).not.toContain('desc-notice');
  });

  it('entities_graph: no graph, no graph library, and the timeline stays', () => {
    const page = sites.off.entity;
    expect(page).not.toMatch(/entity-graph-|force-graph|entity-view-toggle/);
    expect(page).toMatch(/id="?entity-timeline"?/);
  });
});

describe('the modules switched on', () => {
  it('show all three', () => {
    expect(sites.on.records).toContain(OCR);
    expect(sites.on.description).toContain('desc-viewer');
    expect(sites.on.description).toContain('tify.js');
    expect(sites.on.entity).toContain('entity-graph-canvas');
    expect(sites.on.entity).toContain('force-graph');
    expect(sites.on.entity).toContain('entity-view-toggle');
  });
});

describe('the sentence with the links to each view', () => {
  const src = fs.readFileSync(path.join(__dirname, '../themes/base/static/js/entity.js'), 'utf8');
  const block = src.match(/\/\/ intro-views:start\n([\s\S]*?)\/\/ intro-views:end/);

  it('names the graph only when the page has one', () => {
    expect(block).not.toBeNull();
    const introViews = vm.runInNewContext(`${block[1]}; introViews`);
    expect([...introViews(true)]).toEqual(['timeline', 'graph']);
    expect([...introViews(false)]).toEqual(['timeline']);
  });
});

// Version: v1.8.1
