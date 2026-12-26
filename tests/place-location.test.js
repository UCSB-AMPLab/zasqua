/**
 * Uncertain and Described Locations of Places
 *
 * A place can carry `uncertainty_m`, the radius of the circle it lies
 * within, or, when its coordinates are not known, `location_text`, where
 * it is in words. This test checks that:
 *
 *   - the radius is shown in kilometers, to one decimal below 10 km, to
 *     the whole kilometer from there and never as less than 1 km, in the
 *     site's number format; a value that is not a number above zero, or
 *     a place without coordinates, gives none;
 *   - the place page writes it after the coordinates and passes the radius
 *     to the map; a page without it has neither;
 *   - the location in words replaces the notice, and is a field in the
 *     Control section, only on a page without coordinates; its lines are
 *     kept and markup is escaped;
 *   - the places index carries the text of the radius for the tooltip,
 *     and only for the places that have one;
 *   - the map's circle has the radius given, and the map draws a marker up
 *     to 10 km and none above;
 *   - the schema rejects a radius that is not above zero.
 *
 * Version: v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { createRequire } from 'module';
import Ajv from 'ajv';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const { shownRadius, uncertaintyLabel } = require('../scripts/enrichment/place-uncertainty.js');

const ROOT = path.resolve(__dirname, '..');
const PLACE_JS = fs.readFileSync(path.join(ROOT, 'themes/base/static/js/place.js'), 'utf8');
const at = radius => ({ latitude: 4.6, longitude: -74.1, uncertainty_m: radius });

describe('the radius as text', () => {
  it.each([
    [1, '± 1 km'], [999, '± 1 km'], [1000, '± 1 km'], [1500, '± 1.5 km'], [2000, '± 2 km'],
    [9940, '± 9.9 km'], [9960, '± 10 km'], [10400, '± 10 km'], [40000, '± 40 km'], [500000, '± 500 km'],
  ])('%d m reads %s', (radius, text) => {
    expect(uncertaintyLabel(at(radius), 'en-US')).toBe(text);
  });

  it('uses the number format of the site', () => {
    expect(uncertaintyLabel(at(1500), 'es-CO')).toBe('± 1,5 km');
  });

  it('draws the circle with the minimum it states', () => {
    expect(shownRadius(at(200))).toBe(1000);
    expect(shownRadius(at(1500))).toBe(1500);
  });

  it.each([null, undefined, 0, -5, '1500', NaN])('gives none for %s', (radius) => {
    expect(uncertaintyLabel(at(radius), 'en-US')).toBe('');
    expect(shownRadius(at(radius))).toBeNull();
  });

  it('gives none for a place without coordinates', () => {
    expect(uncertaintyLabel({ latitude: null, longitude: null, uncertainty_m: 1500 }, 'en-US')).toBe('');
  });
});

describe('the place pages', () => {
  let dir;
  let index;
  const NOTICE = 'Location unavailable';
  const HEADING = 'Location description';

  beforeAll(() => {
    dir = buildSmokeInstance(null, {
      prefix: 'zasqua-place-location-',
      prepare(root) {
        const file = path.join(root, 'exports', 'places.json');
        const base = JSON.parse(fs.readFileSync(file, 'utf8'))[0];
        const place = (n, fields) => ({ ...base, id: 100 + n, place_code: `nl-smoke-l${n}`, uncertainty_m: null, location_text: null, ...fields });
        fs.writeFileSync(file, JSON.stringify([
          place(1, { uncertainty_m: 1500, location_text: 'Not shown here' }),
          place(2, {}),
          place(3, { latitude: null, longitude: null, location_text: 'Two leagues north of <b>Smoke City</b>\nby the river' }),
          place(5, { latitude: 0, longitude: 0, uncertainty_m: 1500 }),
          place(4, { latitude: null, longitude: null, uncertainty_m: 1500, location_text: '  ' }),
        ]), 'utf8');
        fs.writeFileSync(path.join(root, 'exports', 'place_links.json'), '[]', 'utf8');
      },
    });
    index = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'place-index.json'), 'utf8'));
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const page = n => readPage(dir, `nl-smoke-l${n}`);

  it('writes the radius after the coordinates and gives it to the map', () => {
    expect(page(1)).toContain('4.6, -74.1 ± 1.5 km');
    expect(page(1)).toMatch(/data-radius="?1500[" >]/);
    expect(page(1)).not.toContain('Not shown here');
    expect(page(1)).not.toContain(HEADING);
  });

  it('takes 0 as a coordinate', () => {
    expect(page(5)).toContain('0, 0 ± 1.5 km');
    expect(page(5)).toMatch(/data-lat="?0[" >]/);
    expect(page(5)).toContain('maplibre-gl.js');
    expect(page(5)).not.toContain(NOTICE);
  });

  it('leaves a place without a radius as it was', () => {
    expect(page(2)).toContain('4.6, -74.1</span>');
    expect(page(2)).not.toContain('data-radius');
  });

  it('shows the location in words in place of the notice, and in Control', () => {
    const html = page(3);
    expect(html).not.toContain(NOTICE);
    expect(html.split(HEADING).length - 1).toBe(2);
    expect(html.split('Two leagues north of &lt;b').length - 1).toBe(2);
    expect(html).toMatch(/<br>\s*by the river/);
    expect(html).not.toContain('id=place-map');
  });

  it('keeps the notice for a place with neither, and ignores its radius', () => {
    expect(page(4)).toContain(NOTICE);
    expect(page(4)).not.toContain(HEADING);
    expect(page(4)).not.toContain('km</span>');
  });

  it('gives the explorer the text of the radius, only where there is one', () => {
    const byCode = Object.fromEntries(index.map(p => [p.place_code, p]));
    expect(byCode['nl-smoke-l1'].uncertainty_label).toBe('± 1.5 km');
    expect(byCode['nl-smoke-l2']).not.toHaveProperty('uncertainty_label');
  });
});

describe('the marker in the places explorer', () => {
  it('gives the radius in its tooltip, escaped, only where there is one', () => {
    const { PlaceExplorer } = require('../themes/base/static/js/place-explorer.js');
    const self = Object.create(PlaceExplorer.prototype);
    let sent;
    Object.assign(self, {
      mapReady: true,
      map: { getSource: () => ({ setData: d => { sent = d; } }) },
      escapeHtml: s => String(s).replace(/</g, '&lt;'),
      _fmt: new Intl.NumberFormat('en'), _pr: new Intl.PluralRules('en'),
      _i18n: { document: { one: 'description', other: 'descriptions' } },
    });
    const place = { id: 1, display_name: 'A <b>', latitude: 1, longitude: 1, linked_description_count: 2 };
    self.updateMap([{ ...place, uncertainty_label: '± 40 km' }, place]);
    expect(sent.features.map(f => self.markerTooltip(f.properties))).toEqual([
      'A &lt;b> (± 40 km) \u2014 2 descriptions', 'A &lt;b> \u2014 2 descriptions',
    ]);
  });
});

describe('the map on the place page', () => {
  // Runs place.js against a stand-in for the page and for MapLibre, and
  // returns what the script asked the map to draw.
  function drawMap(radius, lon = '-74.1') {
    const drawn = { layers: [], markers: 0, options: null };
    const element = () => ({ style: {}, addEventListener() {} });
    const mapEl = { ...element(), dataset: { lat: '4.6', lon, ...(radius ? { radius: String(radius) } : {}) } };
    const maplibregl = {
      Map: class {
        constructor(options) { drawn.options = options; }
        on(event, fn) { if (event === 'load') fn(); }
        setTerrain(terrain) { drawn.terrain = terrain; }
        addSource(id, source) { drawn.source = source; }
        addLayer(layer) { drawn.layers.push(layer.id); }
      },
      Marker: class {
        setLngLat() { return this; }
        addTo() { drawn.markers++; }
      },
    };
    vm.runInNewContext(PLACE_JS, {
      window: {}, console, maplibregl,
      document: { getElementById: id => (id === 'place-map' ? mapEl : null), createElement: element },
    });
    return drawn;
  }

  // Great-circle distance in meters between two [longitude, latitude] pairs.
  function distance([lon1, lat1], [lon2, lat2]) {
    const r = Math.PI / 180;
    const h = Math.sin((lat2 - lat1) * r / 2) ** 2
      + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
  }

  it('draws a closed circle of the radius given and fits the map to it', () => {
    const { source, options, layers, terrain } = drawMap(40000);
    const ring = source.data.geometry.coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    for (const point of ring) expect(distance([-74.1, 4.6], point)).toBeCloseTo(40000, 0);
    const [[west, south], [east, north]] = options.bounds;
    expect(distance([-74.1, south], [-74.1, north])).toBeCloseTo(80000, 0);
    expect(west).toBeLessThan(-74.1);
    expect(east).toBeGreaterThan(-74.1);
    expect(options).not.toHaveProperty('zoom');
    expect(layers).toEqual(['uncertainty-fill', 'uncertainty-line']);
    expect(terrain).toBeNull();
  });

  it('repeats the world only for a circle across the date line', () => {
    expect(drawMap(40000).options.renderWorldCopies).toBe(false);
    expect(drawMap(40000, '179.9').options.renderWorldCopies).toBe(true);
    expect(drawMap(40000, '-179.9').options.renderWorldCopies).toBe(true);
  });

  it('draws the marker up to 10 km and leaves it out above', () => {
    expect(drawMap(10000).markers).toBe(1);
    expect(drawMap(10001).markers).toBe(0);
  });

  it('draws the marker alone, at the usual zoom, without a radius', () => {
    const { markers, layers, options } = drawMap(null);
    expect(markers).toBe(1);
    expect(layers).toEqual([]);
    expect(options.zoom).toBe(7);
    expect(options).not.toHaveProperty('bounds');
  });
});

describe('places.schema.json', () => {
  it('accepts a radius above zero or null, and text or null', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas/places.schema.json'), 'utf8'));
    const valid = new Ajv({ strict: false }).compile(schema);
    const place = { id: 1, place_code: 'nl-x', display_name: 'X' };
    expect(valid([{ ...place, uncertainty_m: 0.5, location_text: 'x' }, { ...place, uncertainty_m: null, location_text: null }])).toBe(true);
    expect(valid([{ ...place, uncertainty_m: 0 }])).toBe(false);
    expect(valid([{ ...place, location_text: 5 }])).toBe(false);
  });
});

// Version: v1.8.0
