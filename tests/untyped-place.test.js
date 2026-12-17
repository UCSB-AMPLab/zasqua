/**
 * Untyped Place Tests
 *
 * `place_type` is optional in the data contract, and an export may carry
 * places with the field missing or null (every place of a federation that
 * has not typed its places yet). These tests build the smoke instance with
 * one place whose `place_type` and `fclass` are null (as in an export
 * from a federation that has typed none of its places) and one whose
 * `place_type` field is absent, and
 * check that the build finishes, that the two untyped pages render with no
 * type badge, and that a typed place keeps its badge. The last test pins
 * the LPF generator's existing guard: it writes no `types` member for an
 * untyped place, and that a place with no fclass is written without a
 * fclasses member instead of being refused.
 *
 * @version v1.7.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
const { buildPlaceFeature } = require('../scripts/generate-places.js');

const TYPED = 'nl-smoke-p1';
const NULL_TYPE = 'nl-smoke-r1';
const NO_TYPE = 'nl-smoke-o1';

// The type badge in the place page header.
const BADGE = /<span class="?level-badge"?>/;

describe('place without place_type', () => {
  let dir;

  beforeAll(() => {
    dir = buildSmokeInstance(null, {
      prefix: 'zasqua-untyped-',
      prepare: (d) => {
        const file = path.join(d, 'exports', 'places.json');
        const places = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const p of places) {
          if (p.place_code === NULL_TYPE) { p.place_type = null; p.fclass = null; }
          if (p.place_code === NO_TYPE) delete p.place_type;
        }
        fs.writeFileSync(file, JSON.stringify(places), 'utf8');
      },
    });
  }, BUILD_TIMEOUT_MS);

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('renders a place whose place_type is null, with no type badge', () => {
    const html = readPage(dir, NULL_TYPE);
    expect(html).toMatch(/Smoke River/);
    expect(html).not.toMatch(BADGE);
  });

  it('renders a place with no place_type field, with no type badge', () => {
    expect(readPage(dir, NO_TYPE)).not.toMatch(BADGE);
  });

  it('keeps the type badge on a typed place', () => {
    expect(readPage(dir, TYPED)).toMatch(BADGE);
  });
});

describe('LPF feature for an untyped place', () => {
  it('leaves out types when place_type is null or missing', () => {
    for (const place_type of [null, undefined]) {
      const f = buildPlaceFeature({ place_code: 'nl-x1', label: 'X', display_name: 'X', fclass: 'P', place_type });
      expect(f.types).toBeUndefined();
    }
  });

  it('writes a place with a null fclass without fclasses', () => {
    const f = buildPlaceFeature({ place_code: 'nl-x1', display_name: 'X', fclass: null, place_type: null });
    expect(f.properties).toEqual({ title: 'X' });
  });
});
