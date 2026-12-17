/**
 * External Resources — the List and the Identifiers, in Node
 *
 * The engine names no authority file in its code. Which external resources
 * a site links records to comes from the default list the engine ships
 * (themes/base/data/external_resources.yaml), changed by the export's
 * vocabulary.json and by hugo.toml, and each record names its identifiers in
 * `external_ids`, or, during contract 1.x, in legacy `<key>_id` fields.
 * lib/external-resources.js holds that rule for every Node script; the
 * templates apply it in _partials/external-resources.html (see
 * authority-links.test.js).
 *
 * Behaviors asserted:
 *
 *   1. The default list: its keys, order and shape, the keys Fisqua exports
 *      among them.
 *   2. Merging by key, field by field: relabel, a changed URL, a field left
 *      out keeps the default, applies_to replaced whole, [] turns a resource
 *      off, a new key added at the end, deprecated entries kept, a null
 *      url_template, values that count as omitted.
 *   3. loadExternalResources applies vocabulary.json, then hugo.toml, and
 *      survives files it cannot parse.
 *   4. Identifiers: from external_ids, from the six contract 1.1 <key>_id
 *      fields and no others, external_ids first, null and blank values
 *      absent (so the legacy field is read), safe non-negative integers as
 *      strings and other numbers absent with one warning per key, unknown
 *      keys ignored; keys that differ only in case refused.
 *   5. externalLinks and hasExternalId by record kind; labels chosen by the
 *      site language, en, es, then the other members alphabetically, with
 *      only non-empty strings counting; identifiers percent-encoded as URI
 *      components in addresses; id_pattern matches whole identifiers.
 *   6. The contract schemas accept external_ids on the four record files
 *      with string, integer (0 to 9007199254740991) and null values, and
 *      reject anything else.
 *   7. The Pagefind places facet has_authority and the explorer's
 *      place-index.json has_authority follow the list.
 *
 * @version v1.7.0
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Ajv = require('ajv');
const {
  mergeResources, loadDefaultResources, loadExternalResources, resolveIds, externalLinks,
  hasExternalId, matchesIdPattern, labelText,
} = require('../lib/external-resources.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = path.resolve(__dirname, '..');

const DEFAULTS = mergeResources(loadDefaultResources());
const byKey = (list, key) => list.find((r) => r.key === key);

function tmpDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-extres-'));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the default list', () => {
  it('lists the engine defaults in order', () => {
    expect(DEFAULTS.map((r) => r.key)).toEqual(['viaf', 'wikidata', 'lcnaf', 'ulan', 'tgn', 'geonames', 'whg']);
  });

  it('gives every entry a bilingual label, a URL with {id} and record kinds', () => {
    for (const r of DEFAULTS) {
      expect(r.label.es).toBeTruthy();
      expect(r.label.en).toBeTruthy();
      expect(r.url_template).toContain('{id}');
      expect(r.applies_to.length).toBeGreaterThan(0);
      expect(r.deprecated).toBe(false);
    }
    expect(byKey(DEFAULTS, 'wikidata').applies_to).toEqual(['entity', 'place']);
    expect(byKey(DEFAULTS, 'tgn').applies_to).toEqual(['place']);
  });

  it('keeps the linked-data URIs separate from the page addresses where they differ', () => {
    expect(byKey(DEFAULTS, 'tgn').uri_template).toBe('http://vocab.getty.edu/tgn/{id}');
    expect(byKey(DEFAULTS, 'wikidata').uri_template).toBe('http://www.wikidata.org/entity/{id}');
    expect(byKey(DEFAULTS, 'viaf').uri_template).toBeNull();
  });
});

describe('mergeResources', () => {
  it('applies a deployment entry field by field', () => {
    const merged = mergeResources(DEFAULTS, [
      { key: 'viaf', label: { es: 'Fichero VIAF', en: 'VIAF file' } },
      { key: 'tgn', url_template: 'https://example.org/tgn/{id}' },
    ]);
    const viaf = byKey(merged, 'viaf');
    expect(viaf.label).toEqual({ es: 'Fichero VIAF', en: 'VIAF file' });
    expect(viaf.url_template).toBe('https://viaf.org/viaf/{id}');
    const tgn = byKey(merged, 'tgn');
    expect(tgn.url_template).toBe('https://example.org/tgn/{id}');
    expect(tgn.label).toEqual({ es: 'TGN', en: 'TGN' });
    expect(tgn.uri_template).toBe('http://vocab.getty.edu/tgn/{id}');
  });

  it('replaces applies_to as a whole, and [] turns a resource off', () => {
    const merged = mergeResources(DEFAULTS, [
      { key: 'wikidata', applies_to: ['entity'] },
      { key: 'whg', applies_to: [] },
    ]);
    expect(byKey(merged, 'wikidata').applies_to).toEqual(['entity']);
    expect(byKey(merged, 'whg').applies_to).toEqual([]);
  });

  it('adds a new key, placing the keys a deployment names in its order before the remaining defaults', () => {
    const merged = mergeResources(DEFAULTS, [
      { key: 'hgis', label: { es: 'HGIS', en: 'HGIS' }, url_template: null, applies_to: ['place'] },
      { key: 'isni', label: 'ISNI', url_template: 'https://isni.org/isni/{id}', applies_to: ['entity'] },
    ]);
    expect(merged.map((r) => r.key)).toEqual(['hgis', 'isni', 'viaf', 'wikidata', 'lcnaf', 'ulan', 'tgn', 'geonames', 'whg']);
    expect(byKey(merged, 'hgis').url_template).toBeNull();
  });

  it('follows the latest list that names a key: hugo.toml, then vocabulary.json, then the defaults', () => {
    const vocabulary = ['wikidata', 'viaf', 'tgn', 'hgis', 'whg', 'dbe'].map((key) => ({ key, applies_to: ['entity'] }));
    const config = [{ key: 'whg' }, { key: 'viaf' }];
    expect(mergeResources(DEFAULTS, vocabulary).map((r) => r.key))
      .toEqual(['wikidata', 'viaf', 'tgn', 'hgis', 'whg', 'dbe', 'lcnaf', 'ulan', 'geonames']);
    expect(mergeResources(DEFAULTS, vocabulary, config).map((r) => r.key))
      .toEqual(['whg', 'viaf', 'wikidata', 'tgn', 'hgis', 'dbe', 'lcnaf', 'ulan', 'geonames']);
  });

  it('gives a new key without label, template or kinds the key, no link and no kinds', () => {
    const merged = mergeResources([], [{ key: 'bare' }]);
    expect(merged).toEqual([{
      key: 'bare', label: 'bare', url_template: null, uri_template: null, id_pattern: null,
      applies_to: [], deprecated: false,
    }]);
  });

  it('records the identifier without a link when the template is null or blank', () => {
    const merged = mergeResources(DEFAULTS, [{ key: 'viaf', url_template: null }, { key: 'tgn', url_template: '' }]);
    expect(byKey(merged, 'viaf').url_template).toBeNull();
    expect(byKey(merged, 'tgn').url_template).toBeNull();
  });

  it('keeps deprecated entries', () => {
    const merged = mergeResources(DEFAULTS, [{ key: 'ulan', deprecated: true }]);
    expect(byKey(merged, 'ulan').deprecated).toBe(true);
    expect(byKey(merged, 'ulan').url_template).toContain('{id}');
  });

  it('treats an empty label, a template without {id}, a bad pattern and a non-list applies_to as omitted', () => {
    const merged = mergeResources(DEFAULTS, [{
      key: 'tgn', label: { es: '', en: null }, url_template: 'https://example.org/', id_pattern: '(',
      applies_to: 'place',
    }]);
    const tgn = byKey(merged, 'tgn');
    expect(tgn.label).toEqual({ es: 'TGN', en: 'TGN' });
    expect(tgn.url_template).toBe('https://vocab.getty.edu/page/tgn/{id}');
    expect(tgn.id_pattern).toBe('[0-9]+');
    expect(tgn.applies_to).toEqual(['place']);
  });

  it('refuses keys that differ only in case, naming both', () => {
    expect(() => mergeResources(DEFAULTS, [{ key: 'VIAF', applies_to: ['entity'] }]))
      .toThrow(/"viaf".*"VIAF"|"VIAF".*"viaf"/);
    expect(() => mergeResources([{ key: 'a' }], [{ key: 'b' }], [{ key: 'A' }])).toThrow(/"a"/);
  });

  it('skips entries without a key', () => {
    expect(mergeResources([{ label: 'x' }, null, 'x', { key: '  ' }])).toEqual([]);
  });
});

describe('loadExternalResources', () => {
  it('returns the default list without vocabulary.json or hugo.toml', () => {
    const dir = tmpDir({});
    expect(loadExternalResources({ dataDir: dir, instanceRoot: dir })).toEqual(DEFAULTS);
  });

  it('applies vocabulary.json, then hugo.toml', () => {
    const dir = tmpDir({
      'exports/vocabulary.json': {
        authority_sources: [
          { key: 'tgn', label: { es: 'TGN de Getty', en: 'Getty TGN' }, url_template: 'https://vocab.getty.edu/tgn/{id}', applies_to: ['place'] },
          { key: 'hgis', label: { es: 'HGIS', en: 'HGIS' }, url_template: 'https://example.org/hgis/{id}', applies_to: ['place'] },
        ],
      },
      'hugo.toml': [
        'title = "T"',
        '[params]',
        '[[params.external_resources]]',
        'key = "hgis"',
        'url_template = ""',
        '[[params.external_resources]]',
        'key = "whg"',
        'applies_to = []',
      ].join('\n'),
    });
    const merged = loadExternalResources({ dataDir: path.join(dir, 'exports'), instanceRoot: dir });
    expect(byKey(merged, 'tgn').label.en).toBe('Getty TGN');
    expect(byKey(merged, 'tgn').url_template).toBe('https://vocab.getty.edu/tgn/{id}');
    expect(byKey(merged, 'hgis').url_template).toBeNull();
    expect(byKey(merged, 'whg').applies_to).toEqual([]);
    expect(merged.slice(0, 3).map((r) => r.key)).toEqual(['hgis', 'whg', 'tgn']);
  });

  it('warns about a file it cannot parse and still applies the default', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = tmpDir({ 'vocabulary.json': '{', 'hugo.toml': '[params' });
    expect(loadExternalResources({ dataDir: dir, instanceRoot: dir })).toEqual(DEFAULTS);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('resolveIds', () => {
  it('reads external_ids, and the legacy <key>_id field for a key it lacks', () => {
    const ids = resolveIds({ external_ids: { viaf: '1' }, wikidata_id: 'Q2', viaf_id: '9' }, DEFAULTS);
    expect(ids).toEqual({ viaf: '1', wikidata: 'Q2' });
  });

  it('falls back to the legacy field when the external_ids value is blank', () => {
    expect(resolveIds({ external_ids: { tgn: '  ' }, tgn_id: '1000' }, DEFAULTS)).toEqual({ tgn: '1000' });
  });

  it('reads the legacy field when external_ids gives the key null or an empty string', () => {
    expect(resolveIds({ external_ids: { viaf: null, wikidata: '' }, viaf_id: '9', wikidata_id: 'Q2' }, DEFAULTS))
      .toEqual({ viaf: '9', wikidata: 'Q2' });
  });

  it('treats null, empty and whitespace-only values as absent', () => {
    expect(resolveIds({ viaf_id: null, wikidata_id: '', tgn_id: '   ', external_ids: { whg: null } }, DEFAULTS)).toEqual({});
  });

  it('writes an integer identifier as a string and trims strings', () => {
    expect(resolveIds({ external_ids: { geonames: 3686110, viaf: ' 12 ' } }, DEFAULTS)).toEqual({ viaf: '12', geonames: '3686110' });
  });

  it('ignores keys the list does not name, in external_ids and legacy fields', () => {
    expect(resolveIds({ external_ids: { dbe: 33228 }, dbe_id: 33228, hgis_id: 'x' }, DEFAULTS)).toEqual({});
  });

  it('ignores values that are neither strings nor numbers', () => {
    expect(resolveIds({ external_ids: { viaf: { id: 1 }, tgn: true } }, DEFAULTS)).toEqual({});
  });

  it('reads the legacy field only for the six contract 1.1 identifier fields', () => {
    const list = mergeResources(DEFAULTS, [
      { key: 'parent', url_template: 'https://example.org/{id}', applies_to: ['description'] },
      { key: 'dbe', url_template: 'https://dbe.example/{id}', applies_to: ['entity'] },
      { key: 'hgis', applies_to: ['place'] },
    ]);
    expect(resolveIds({ parent_id: 123 }, list)).toEqual({});
    expect(externalLinks({ parent_id: 123 }, 'description', list)).toEqual([]);
    expect(resolveIds({ lcnaf_id: 'n1', geonames_id: 5 }, list)).toEqual({});
    expect(resolveIds({ viaf_id: '1', dbe_id: 2, wikidata_id: 'Q3', tgn_id: '4', whg_id: '5', hgis_id: 'h6' }, list))
      .toEqual({ viaf: '1', wikidata: 'Q3', tgn: '4', whg: '5', dbe: '2', hgis: 'h6' });
  });

  it('accepts only safe non-negative integers as numeric identifiers, warning once per key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const list = mergeResources(DEFAULTS, [{ key: 'ztest', applies_to: ['entity'] }]);
      expect(resolveIds({ external_ids: { ztest: 9007199254740993 } }, list)).toEqual({});
      expect(resolveIds({ external_ids: { ztest: -4 } }, list)).toEqual({});
      expect(resolveIds({ external_ids: { ztest: 1.5 } }, list)).toEqual({});
      expect(resolveIds({ external_ids: { ztest: 9007199254740991 } }, list)).toEqual({ ztest: '9007199254740991' });
      expect(resolveIds({ external_ids: { ztest: 0 } }, list)).toEqual({ ztest: '0' });
      const calls = warn.mock.calls.filter((c) => String(c[0]).includes('ztest'));
      expect(calls).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('externalLinks and hasExternalId', () => {
  const place = { tgn_id: '1000', wikidata_id: 'Q5', external_ids: { geonames: 3686110 }, viaf_id: '1' };

  it('lists the resources that apply to the record kind, in list order', () => {
    const links = externalLinks(place, 'place', DEFAULTS, 'en');
    expect(links.map((l) => [l.key, l.label, l.id, l.url, l.uri])).toEqual([
      ['wikidata', 'Wikidata', 'Q5', 'https://www.wikidata.org/wiki/Q5', 'http://www.wikidata.org/entity/Q5'],
      ['tgn', 'TGN', '1000', 'https://vocab.getty.edu/page/tgn/1000', 'http://vocab.getty.edu/tgn/1000'],
      ['geonames', 'GeoNames', '3686110', 'https://www.geonames.org/3686110', 'https://sws.geonames.org/3686110/'],
    ]);
  });

  it('percent-encodes the identifier as a URI component in the URL and the URI', () => {
    const list = mergeResources(DEFAULTS, [
      { key: 'find', url_template: 'https://example.org/find?q={id}', uri_template: 'https://example.org/id/{id}', applies_to: ['place'] },
    ]);
    const [amp] = externalLinks({ external_ids: { find: 'A&B#42' } }, 'place', list).filter((l) => l.key === 'find');
    expect(amp.id).toBe('A&B#42');
    expect(amp.url).toBe('https://example.org/find?q=A%26B%2342');
    expect(amp.uri).toBe('https://example.org/id/A%26B%2342');
    const [other] = externalLinks({ external_ids: { find: "Bogotá D.C. (x)!*'~_-/:+" } }, 'place', list);
    expect(other.url).toBe('https://example.org/find?q=Bogot%C3%A1%20D.C.%20%28x%29%21%2A%27~_-/:%2B');
  });

  it('encodes an unpaired surrogate as U+FFFD instead of throwing', () => {
    const list = mergeResources(DEFAULTS, [
      { key: 'find', url_template: 'https://example.org/find?q={id}', applies_to: ['place'] },
    ]);
    const url = (id) => externalLinks({ external_ids: { find: id } }, 'place', list)[0].url;
    expect(url('\ud800')).toBe('https://example.org/find?q=%EF%BF%BD');
    expect(url('a\udc00b')).toBe('https://example.org/find?q=a%EF%BF%BDb');
    expect(url('\ud83d\ude00')).toBe('https://example.org/find?q=%F0%9F%98%80');
  });

  it('gives no URL or URI for a resource without a url_template', () => {
    const list = mergeResources(DEFAULTS, [{ key: 'tgn', url_template: null }]);
    const tgn = externalLinks(place, 'place', list).find((l) => l.key === 'tgn');
    expect(tgn).toMatchObject({ id: '1000', url: null, uri: null });
  });

  it('labels in the language asked, the other language when it is empty', () => {
    const list = mergeResources(DEFAULTS, [{ key: 'tgn', label: { es: 'TGN de Getty', en: '' } }]);
    expect(externalLinks(place, 'place', list, 'es').find((l) => l.key === 'tgn').label).toBe('TGN de Getty');
    expect(externalLinks(place, 'place', list, 'en').find((l) => l.key === 'tgn').label).toBe('TGN de Getty');
  });

  it('keeps the earlier label when an override has no member that is a non-empty string', () => {
    const list = mergeResources(DEFAULTS, [{ key: 'viaf', label: { en: 42 } }, { key: 'tgn', label: { es: '  ', en: null } }]);
    expect(byKey(list, 'viaf').label).toEqual({ es: 'VIAF', en: 'VIAF' });
    expect(byKey(list, 'tgn').label).toEqual({ es: 'TGN', en: 'TGN' });
  });

  it('chooses the site language, then en, then es, then the other members alphabetically, then the key', () => {
    const list = mergeResources(DEFAULTS, [{ key: 'viaf', label: { fr: 'Fichier VIAF' } }]);
    expect(externalLinks({ viaf_id: '1' }, 'entity', list, 'en')[0].label).toBe('Fichier VIAF');
    expect(labelText({ es: 'B', en: 'A' }, 'es')).toBe('B');
    expect(labelText({ es: 'B', en: 'A' }, 'fr')).toBe('A');
    expect(labelText({ es: 'B', en: 7 }, 'fr')).toBe('B');
    expect(labelText({ pt: 'P', de: 'D' }, 'en')).toBe('D');
    expect(labelText({ en: 42 }, 'en')).toBe('');
    const bare = mergeResources([], [{ key: 'isni', label: { en: 42 }, applies_to: ['entity'], url_template: 'https://isni.org/isni/{id}' }]);
    expect(externalLinks({ external_ids: { isni: '1' } }, 'entity', bare, 'en')[0].label).toBe('isni');
  });

  it('counts an identifier for any resource that applies to the kind', () => {
    expect(hasExternalId(place, 'place', DEFAULTS)).toBe(true);
    expect(hasExternalId({ viaf_id: '1' }, 'place', DEFAULTS)).toBe(false);
    expect(hasExternalId({ viaf_id: '1' }, 'entity', DEFAULTS)).toBe(true);
    const unlinked = mergeResources(DEFAULTS, [{ key: 'hgis', applies_to: ['place'] }]);
    expect(hasExternalId({ hgis_id: 'h:1' }, 'place', unlinked)).toBe(true);
    expect(hasExternalId({}, 'description', DEFAULTS)).toBe(false);
  });

  it('matches id_pattern against the whole identifier', () => {
    const wikidata = byKey(DEFAULTS, 'wikidata');
    expect(matchesIdPattern(wikidata, 'Q42')).toBe(true);
    expect(matchesIdPattern(wikidata, 'https://www.wikidata.org/wiki/Q42')).toBe(false);
    expect(matchesIdPattern(byKey(DEFAULTS, 'lcnaf'), 'n79021164')).toBe(true);
    expect(matchesIdPattern(byKey(DEFAULTS, 'lcnaf'), 'anything')).toBe(false);
    const open = byKey(mergeResources(DEFAULTS, [{ key: 'isni', applies_to: ['entity'] }]), 'isni');
    expect(matchesIdPattern(open, 'anything')).toBe(true);
  });
});

describe('contract schemas: external_ids', () => {
  const schema = (name) => JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, 'schemas', `${name}.schema.json`), 'utf8'));
  const check = (name, data) => new Ajv({ allErrors: true, strict: false }).compile(schema(name))(data);
  const ids = { viaf: '9776644', geonames: 3686110 };
  const records = {
    entities: { entity_code: 'ne-x', display_name: 'X', entity_type: 'person' },
    places: { id: 1, place_code: 'nl-x', display_name: 'X' },
    descriptions: { id: 1, reference_code: 'co-x', title: 'X', description_level: 'fonds', parent_reference_code: null, repository_code: 'co' },
    repositories: { id: 1, code: 'co', name: 'X' },
  };

  const errorsAt = (name, record, value) => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema(name));
    validate([{ ...record, external_ids: { viaf: value } }]);
    return (validate.errors || []).filter((e) => e.instancePath === '/0/external_ids/viaf');
  };

  for (const [name, record] of Object.entries(records)) {
    it(`accepts string, integer and null values in external_ids on ${name}.json`, () => {
      expect(check(name, [{ ...record, external_ids: { ...ids, wikidata: null } }])).toBe(true);
      expect(check(name, [{ ...record, external_ids: { viaf: 0 } }])).toBe(true);
      expect(check(name, [{ ...record, external_ids: { viaf: Number.MAX_SAFE_INTEGER } }])).toBe(true);
    });

    it(`rejects object, array, boolean and fractional values in external_ids on ${name}.json`, () => {
      for (const value of [{ id: 1 }, ['1'], true, 1.5]) {
        expect(errorsAt(name, record, value).length, JSON.stringify(value)).toBeGreaterThan(0);
      }
    });

    it(`rejects an integer outside 0 to 9007199254740991 in external_ids on ${name}.json`, () => {
      expect(errorsAt(name, record, Number.MAX_SAFE_INTEGER + 1).map((e) => e.keyword)).toContain('maximum');
      expect(errorsAt(name, record, -1).map((e) => e.keyword)).toContain('minimum');
    });

    it(`rejects external_ids on ${name}.json that is not an object`, () => {
      expect(check(name, [{ ...record, external_ids: ['viaf'] }])).toBe(false);
      expect(check(name, [{ ...record, external_ids: 'viaf:1' }])).toBe(false);
    });
  }

  it('still accepts the legacy identifier fields', () => {
    expect(check('places', [{ ...records.places, tgn_id: '1000', hgis_id: null }])).toBe(true);
    expect(check('entities', [{ ...records.entities, viaf_id: '1', dbe_id: 2 }])).toBe(true);
  });

  it('accepts uri_template and id_pattern on a vocabulary authority source', () => {
    expect(check('vocabulary', { authority_sources: [{ key: 'tgn', label: { es: 'TGN' }, uri_template: 'http://x/{id}', id_pattern: '[0-9]+' }] })).toBe(true);
  });
});

describe('has_authority in the places index', () => {
  it('Pagefind: true for an identifier of a resource that applies to places, from either field', () => {
    const { FIELD_MAP } = require('../scripts/generate-pagefind-indices.js');
    const facet = (r) => FIELD_MAP.places.filters(r).has_authority[0];
    expect(facet({ tgn_id: '1000' })).toBe('true');
    expect(facet({ external_ids: { geonames: '3686110' } })).toBe('true');
    expect(facet({ viaf_id: '1', hgis_id: 'h:1', external_ids: { dbe: '2' } })).toBe('false');
    expect(facet({ wikidata_id: '', whg_id: null })).toBe('false');
  });

  it('place-index.json: has_authority from the list, the vocabulary applied', async () => {
    const { runGuardedMain } = require('../scripts/precompute-links.js');
    const smoke = path.join(__dirname, 'fixtures', 'engine-smoke');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-extres-index-'));
    fs.cpSync(smoke, dir, { recursive: true });
    const manifestPath = path.join(dir, 'zasqua.manifest.toml');
    fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, 'utf8').replace(/^places = false$/m, 'places = true'));
    const placesPath = path.join(dir, 'exports', 'places.json');
    const places = JSON.parse(fs.readFileSync(placesPath, 'utf8'));
    // nl-smoke-p1 keeps only an HGIS identifier, which the vocabulary adds
    // to the list; nl-smoke-r1 gets coordinates, so the index keeps it, and
    // only an identifier the list does not name.
    places[0].whg_id = '';
    places[0].hgis_id = 'h:1';
    places[1].latitude = 5;
    places[1].longitude = -73;
    places[1].external_ids = { dbe: '2' };
    fs.writeFileSync(placesPath, JSON.stringify(places));
    fs.writeFileSync(path.join(dir, 'exports', 'vocabulary.json'), JSON.stringify({
      authority_sources: [{ key: 'hgis', label: { es: 'HGIS' }, url_template: null, applies_to: ['place'] }],
    }));
    const saved = process.env.DATA_DIR;
    delete process.env.DATA_DIR;
    vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runGuardedMain(dir);
    } finally {
      if (saved !== undefined) process.env.DATA_DIR = saved;
    }
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'exports', 'place-index.json'), 'utf8'));
    const flag = Object.fromEntries(index.map((p) => [p.place_code, p.has_authority]));
    expect(flag).toEqual({ 'nl-smoke-p1': true, 'nl-smoke-r1': false });
    for (const p of index) expect(p).not.toHaveProperty('has_tgn');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// Version: v1.7.0
