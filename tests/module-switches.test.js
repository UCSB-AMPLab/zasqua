/**
 * Module Switches
 *
 * `hierarchy`, `places_map`, `iiif`, `ocr` and `entities_graph` in zasqua.manifest.toml are applied
 * where their content is written, not where it is read, so a page or an index
 * can leave one of them out of account without any error. These tests build
 * the smoke instance with the real Hugo twice, with them off and with
 * them on, from the same data: one description with a manifest address and
 * OCR text, and one entity linked to it.
 *
 * With `ocr = false` the text must not be in the description records, which
 * are what the search index is built from. With `iiif = false` the page has
 * no viewer, keeps the manifest address in the Reuse section, and does not
 * say that the document has no digital copy. With `entities_graph = false`
 * the entity page has no graph and does not load the graph library; the
 * timeline stays. With `hierarchy = false` no page has the tree or its
 * script, and the search link stays. With `places_map = false` neither
 * the explorer nor a place page has a map or loads the map library.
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
      for (const [key, value] of [['iiif', on ? '"auto"' : 'false'], ['ocr', on ? '"auto"' : 'false'], ['entities_graph', String(on)], ['hierarchy', String(on)], ['places_map', String(on)]]) {
        const line = new RegExp(`^${key} = .*$`, 'm');
        expect(manifest).toMatch(line);
        manifest = manifest.replace(line, `${key} = ${value}`);
      }
      fs.writeFileSync(manifestPath, manifest);
      const file = path.join(root, 'exports', 'descriptions.json');
      const descriptions = JSON.parse(fs.readFileSync(file, 'utf8'));
      // The fixture has no levels: put its first description in one of its own
      const leaf = descriptions[0];
      const parent = { ...leaf, id: 990, reference_code: 'ne-smoke-fonds', title: 'Fonds', description_level: 'fonds', parent_id: null, parent_reference_code: null };
      // No importer gives these two, so the build has to find the child
      delete parent.has_children;
      delete parent.child_count;
      Object.assign(leaf, { parent_id: parent.id, parent_reference_code: parent.reference_code });
      descriptions.push(parent);
      Object.assign(leaf, { iiif_manifest_url: MANIFEST_URL, ocr_text: OCR });
      fs.writeFileSync(file, JSON.stringify(descriptions));
      const placesFile = path.join(root, 'exports', 'places.json');
      const places = JSON.parse(fs.readFileSync(placesFile, 'utf8'));
      const place = places[0];
      Object.assign(place, { latitude: 4.6, longitude: -74.08 });
      fs.writeFileSync(placesFile, JSON.stringify(places));
      refs = { description: leaf.reference_code, parent: parent.reference_code, repository: parent.repository_code, place: place.place_code, entity: 'ne-smoke-p1' };
    },
  });
  const shards = path.join(dir, 'assets', 'hugo-data', 'descriptions');
  return {
    dir,
    description: readPage(dir, refs.description),
    entity: readPage(dir, refs.entity),
    parent: readPage(dir, refs.parent),
    repository: readPage(dir, refs.repository),
    place: readPage(dir, refs.place),
    places: readPage(dir, 'lugares'),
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

describe('hierarchy and places_map switched off', () => {
  it('hierarchy: no tree or script, and the search link stays', () => {
    for (const page of [sites.off.parent, sites.off.repository]) {
      expect(page).not.toMatch(/collection-tree|tree\.js|root-descriptions-data/);
      expect(page).toMatch(/\/buscar\/\?ancestor=/);
    }
  });

  it('places_map: no map or map library, and the search and the coordinates stay', () => {
    for (const page of [sites.off.place, sites.off.places]) {
      expect(page).not.toMatch(/maplibre|maptiler\.com|id="?(place-map|explorer-map|viewport-filter-toggle)/);
    }
    expect(sites.off.places).toMatch(/id="?place-search-input/);
    expect(sites.off.places).toContain('Search by name or filter by type.');
    expect(sites.off.places).toContain('explorer-grid--no-map');
    expect(sites.off.place).not.toContain('location_off');
    expect(sites.off.place).toContain('Coordinates');
  });
});

describe('the modules switched on', () => {
  it('show the tree and the map', () => {
    for (const page of [sites.on.parent, sites.on.repository]) {
      expect(page).toMatch(/id="?collection-tree/);
      expect(page).toMatch(/id="?tree-strings/);
      expect(page).toMatch(/js\/tree\.js/);
    }
    expect(sites.on.place).toMatch(/id="?place-map/);
    expect(sites.on.places).toMatch(/id="?explorer-map/);
    expect(sites.on.places).toMatch(/id="?viewport-filter-toggle/);
    expect(sites.on.places).toContain('select a place on the map');
    expect(sites.on.places).not.toContain('explorer-grid--no-map');
  });

  it('show the text, the viewer and the graph', () => {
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
