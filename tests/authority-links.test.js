/**
 * External Identifiers on Record Pages — Hugo Render Tests
 *
 * The entity, place, description and repository pages show a record's
 * identifiers in external resources (authority files, gazetteers) in an
 * "External identifiers" section. Which resources there are, how each is
 * labelled and where it links come from the site's list: the engine's
 * default (themes/base/data/external_resources.yaml), then the export's
 * vocabulary.json authority_sources, then hugo.toml [params]
 * external_resources, applied by key, field by field. A record names its
 * identifiers in `external_ids`, or, during contract 1.x, in legacy
 * `<key>_id` fields.
 *
 * These tests render the real templates through Hugo, with the
 * smoke-instance build in tests/helpers/smoke-build.js, three times: with
 * the default list alone (an export shaped like 1.6.0, without
 * vocabulary.json), with a vocabulary.json, and with the same vocabulary.json
 * and a hugo.toml list over it.
 *
 * Behaviors asserted:
 *
 *   1. Default list: an export without vocabulary keeps its VIAF, Wikidata,
 *      TGN and WHG links from the legacy fields; a DBE number and an HGIS
 *      identifier, which the default does not name, are not shown, and an
 *      entity whose only identifier is one of them has no section.
 *   2. An identifier in external_ids is shown; an integer one as written;
 *      a key the list does not name is ignored; a null or blank value in
 *      external_ids counts as absent, so the legacy field is read.
 *   3. vocabulary.json: a relabel, a label override with no string member
 *      ignored, a label only in another language shown with its lang, a
 *      changed URL, applies_to narrowed, a
 *      resource turned off with [], a new key with a null url_template
 *      shown unlinked, and new keys that apply to descriptions and
 *      repositories, whose pages then show the section.
 *   4. hugo.toml over vocabulary.json: its label, URL and applies_to win;
 *      an identifier fills {id} percent-encoded as a URI component (also
 *      the ARK of a description); two keys that differ only in case stop
 *      Hugo with an error naming both.
 *   5. Description and repository pages show no section when no identifier
 *      applies to them.
 *
 * @version v1.7.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

function editJson(dir, file, edit) {
  const full = path.join(dir, 'exports', file);
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  edit(data);
  fs.writeFileSync(full, JSON.stringify(data), 'utf8');
}

/**
 * Identifiers on the fixture records, in the 1.6.0 legacy fields and in
 * external_ids.
 */
function addIdentifiers(dir) {
  editJson(dir, 'entities.json', (entities) => {
    for (const e of entities) {
      // A null or blank external_ids value counts as absent, so the legacy
      // viaf_id and wikidata_id are read.
      if (e.entity_code === 'ne-smoke-p1') Object.assign(e, { wikidata_id: 'Q42', external_ids: { viaf: null, wikidata: '  ' } });
      if (e.entity_code === 'ne-smoke-f1') Object.assign(e, { dbe_id: 12985, external_ids: { find: 'A&B#42' } });
      if (e.entity_code === 'ne-smoke-c1') e.external_ids = { lcnaf: 'n79021164', dbe: 43576, find: 'Bogotá D.C.' };
    }
  });
  editJson(dir, 'places.json', (places) => {
    for (const p of places) {
      if (p.place_code === 'nl-smoke-p1') Object.assign(p, { wikidata_id: 'Q2841', tgn_id: '1000286', hgis_id: 'lugares13k_rel:1' });
      if (p.place_code === 'nl-smoke-r1') p.external_ids = { geonames: 3686110, tgn: '  ' };
      if (p.place_code === 'nl-smoke-o1') p.external_ids = { nowhere: 'x' };
    }
  });
  editJson(dir, 'descriptions.json', (descriptions) => {
    descriptions[0].external_ids = { ark: 'ark:/12345/x1' };
  });
  editJson(dir, 'repositories.json', (repositories) => {
    repositories[0].external_ids = { isil: 'CO-Smoke' };
  });
}

const VOCABULARY = {
  authority_sources: [
    { key: 'tgn', label: { en: 'Getty TGN', es: 'TGN de Getty' }, url_template: 'https://vocab.getty.edu/tgn/{id}', applies_to: ['place'] },
    { key: 'wikidata', label: { en: 42 }, url_template: 'https://www.wikidata.org/wiki/{id}', applies_to: ['entity'] },
    { key: 'viaf', label: { fr: 'Fichier VIAF' } },
    { key: 'whg', label: { en: 'WHG', es: 'WHG' }, applies_to: [] },
    { key: 'hgis', label: { en: 'HGIS', es: 'HGIS' }, url_template: null, applies_to: ['place'], deprecated: true },
    { key: 'ark', label: { en: 'ARK', es: 'ARK' }, url_template: 'https://n2t.net/{id}', applies_to: ['description'] },
    { key: 'isil', label: { en: 'ISIL', es: 'ISIL' }, url_template: null, applies_to: ['repository'] },
  ],
};

const HUGO_LIST = `[params]
[[params.external_resources]]
key = "tgn"
label = { en = "Thesaurus of Geographic Names", es = "Tesauro de Nombres Geográficos" }
[[params.external_resources]]
key = "whg"
applies_to = ["place"]
[[params.external_resources]]
key = "viaf"
url_template = "https://example.org/viaf/{id}"
[[params.external_resources]]
key = "isil"
url_template = "https://example.org/isil/{id}"
[[params.external_resources]]
key = "find"
label = { en = "Finder", es = "Buscador" }
url_template = "https://example.org/find?q={id}"
applies_to = ["entity"]
`;

const writeVocabulary = (dir) => {
  addIdentifiers(dir);
  fs.writeFileSync(path.join(dir, 'exports', 'vocabulary.json'), JSON.stringify(VOCABULARY), 'utf8');
};

const ENTITY_SECTION = /id="?autoridades[" >]/;
const HEADING = /External identifiers/;
const href = (url) => new RegExp(`href="?${url.replace(/[.?*+^$()[\]{}|\\/]/g, '\\$&')}[" >]`);

function pages(dir) {
  const out = {};
  for (const slug of ['ne-smoke-p1', 'ne-smoke-f1', 'ne-smoke-c1', 'nl-smoke-p1', 'nl-smoke-r1', 'nl-smoke-o1', 'co-smoke-f001', 'co-smoke-f002', 'co-smoke']) {
    out[slug] = readPage(dir, slug);
  }
  return out;
}

describe('external identifiers with the default list', () => {
  let dir;
  let page;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-extids-default-', prepare: addIdentifiers });
    page = pages(dir);
  }, BUILD_TIMEOUT_MS);

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('links the legacy VIAF and Wikidata ids of an entity, labelled from the list, when external_ids gives them no value', () => {
    const p = page['ne-smoke-p1'];
    expect(p).toMatch(ENTITY_SECTION);
    expect(p).toMatch(href('https://viaf.org/viaf/9776644'));
    expect(p).toMatch(href('https://www.wikidata.org/wiki/Q42'));
    expect(p).toContain('View in VIAF');
    expect(p).toContain('View in Wikidata');
    expect(p.indexOf('viaf.org')).toBeLessThan(p.indexOf('wikidata.org'));
  });

  it('shows no DBE number, and no section for an entity whose only id is one', () => {
    expect(page['ne-smoke-f1']).not.toMatch(ENTITY_SECTION);
    expect(page['ne-smoke-f1']).not.toContain('rah.es');
  });

  it('links an identifier from external_ids and ignores a key the list does not name', () => {
    const c = page['ne-smoke-c1'];
    expect(c).toMatch(href('https://id.loc.gov/authorities/names/n79021164'));
    expect(c).toContain('View in LCNAF (Library of Congress)');
    expect(c).not.toContain('43576');
  });

  it('keeps the place links of a 1.6.0 export: Wikidata, TGN and WHG, in list order', () => {
    const p = page['nl-smoke-p1'];
    expect(p).toMatch(HEADING);
    expect(p).toMatch(href('https://www.wikidata.org/wiki/Q2841'));
    expect(p).toMatch(href('https://vocab.getty.edu/page/tgn/1000286'));
    expect(p).toMatch(href('https://whgazetteer.org/places/176861/detail'));
    expect(p.indexOf('wikidata.org')).toBeLessThan(p.indexOf('vocab.getty.edu'));
    expect(p.indexOf('vocab.getty.edu')).toBeLessThan(p.indexOf('whgazetteer.org'));
    expect(p).not.toContain('/portal');
  });

  it('shows no HGIS identifier, which the default list does not name', () => {
    expect(page['nl-smoke-p1']).not.toContain('lugares13k_rel');
    expect(page['nl-smoke-p1']).not.toContain('HGIS');
  });

  it('shows an integer identifier as written, and skips a blank one', () => {
    const r = page['nl-smoke-r1'];
    expect(r).toMatch(href('https://www.geonames.org/3686110'));
    expect(r).toMatch(/authority-row-code"?>3686110</);
    expect(r).not.toContain('vocab.getty.edu');
  });

  it('shows no section for a place whose only identifier names no resource in the list', () => {
    expect(page['nl-smoke-o1']).not.toMatch(HEADING);
  });

  it('shows no section on description and repository pages when no resource applies to them', () => {
    for (const slug of ['co-smoke-f001', 'co-smoke-f002', 'co-smoke']) {
      expect(page[slug]).not.toMatch(HEADING);
      expect(page[slug]).not.toContain('authority-row');
    }
  });
});

describe('external identifiers with the vocabulary list', () => {
  let dir;
  let page;

  beforeAll(() => {
    dir = buildSmokeInstance(null, { prefix: 'zasqua-extids-vocab-', prepare: writeVocabulary });
    page = pages(dir);
  }, BUILD_TIMEOUT_MS);

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the earlier label when an override has no member that is a non-empty string', () => {
    expect(page['ne-smoke-p1']).toContain('View in Wikidata');
    expect(page['ne-smoke-p1']).not.toContain('42<');
  });

  it('shows a label member in another language, marked with it, when the site language, en and es are missing', () => {
    expect(page['ne-smoke-p1']).toMatch(/View in <span lang="?fr"?>Fichier VIAF<\/span>/);
  });

  it('relabels a resource and changes its URL', () => {
    const p = page['nl-smoke-p1'];
    expect(p).toMatch(href('https://vocab.getty.edu/tgn/1000286'));
    expect(p).toMatch(/authority-row-label"?>Getty TGN</);
    expect(p).not.toContain('/page/tgn/');
  });

  it('narrows applies_to: Wikidata stays on entities and leaves places', () => {
    expect(page['ne-smoke-p1']).toMatch(href('https://www.wikidata.org/wiki/Q42'));
    expect(page['nl-smoke-p1']).not.toContain('Q2841');
  });

  it('turns a resource off with applies_to []', () => {
    expect(page['nl-smoke-p1']).not.toContain('whgazetteer.org');
  });

  it('shows a new key without a url_template as a static row, deprecated or not', () => {
    const p = page['nl-smoke-p1'];
    expect(p).toMatch(/authority-row-static"?><span class="?authority-row-label"?>HGIS<\/span>\s*<span class="?authority-row-code"?>lugares13k_rel:1</);
    expect(p).not.toMatch(/href="?[^ >]*lugares13k/);
  });

  it('orders the resources the vocabulary names as it lists them', () => {
    const p = page['ne-smoke-p1'];
    const wikidata = p.indexOf('https://www.wikidata.org/wiki/Q42');
    const viaf = p.indexOf('https://viaf.org/viaf/9776644');
    expect(wikidata).toBeGreaterThan(-1);
    expect(viaf).toBeGreaterThan(wikidata);
  });

  it('keeps default resources the vocabulary does not mention', () => {
    expect(page['ne-smoke-p1']).toMatch(href('https://viaf.org/viaf/9776644'));
    expect(page['nl-smoke-r1']).toMatch(href('https://www.geonames.org/3686110'));
  });

  it('shows the section on a description page for a resource that applies to descriptions', () => {
    const d = page['co-smoke-f001'];
    expect(d).toMatch(HEADING);
    expect(d).toMatch(href('https://n2t.net/ark:/12345/x1'));
    expect(page['co-smoke-f002']).not.toMatch(HEADING);
  });

  it('shows the section on a repository page, unlinked for a null url_template', () => {
    const r = page['co-smoke'];
    expect(r).toMatch(HEADING);
    expect(r).toMatch(/authority-row-label"?>ISIL<\/span>\s*<span class="?authority-row-code"?>CO-Smoke</);
    expect(r).not.toMatch(/href="?[^ >]*CO-Smoke/);
  });
});

describe('external identifiers with a hugo.toml list over the vocabulary', () => {
  let dir;
  let page;

  beforeAll(() => {
    dir = buildSmokeInstance(HUGO_LIST, { prefix: 'zasqua-extids-hugo-', prepare: writeVocabulary });
    page = pages(dir);
  }, BUILD_TIMEOUT_MS);

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('takes the hugo.toml label and keeps the vocabulary URL', () => {
    const p = page['nl-smoke-p1'];
    expect(p).toMatch(/authority-row-label"?>Thesaurus of Geographic Names</);
    expect(p).toMatch(href('https://vocab.getty.edu/tgn/1000286'));
  });

  it('turns a resource back on with its applies_to', () => {
    expect(page['nl-smoke-p1']).toMatch(href('https://whgazetteer.org/places/176861/detail'));
  });

  it('changes a default URL', () => {
    expect(page['ne-smoke-p1']).toMatch(href('https://example.org/viaf/9776644'));
    expect(page['ne-smoke-p1']).not.toContain('viaf.org');
  });

  it('links an identifier the vocabulary left unlinked', () => {
    expect(page['co-smoke']).toMatch(href('https://example.org/isil/CO-Smoke'));
  });

  it('percent-encodes the identifier as a URI component in the address', () => {
    expect(page['ne-smoke-f1']).toMatch(href('https://example.org/find?q=A%26B%2342'));
    expect(page['ne-smoke-c1']).toMatch(href('https://example.org/find?q=Bogot%C3%A1%20D.C.'));
  });

  it('stops Hugo with an error naming both keys when two keys differ only in case', () => {
    fs.appendFileSync(path.join(dir, 'hugo.toml'), '\n[[params.external_resources]]\nkey = "VIAF"\napplies_to = ["entity"]\n');
    const engineRoot = path.resolve(__dirname, '..');
    const r = spawnSync('hugo', ['--minify'], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${engineRoot}/node_modules/.bin:${process.env.PATH}`,
        HUGO_SECURITY_EXEC_ALLOW: '^((dart-)?sass|go|git|node|postcss|tailwindcss)$',
      },
      encoding: 'utf8',
    });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/differ only in case: "viaf" and "VIAF"/);
  }, BUILD_TIMEOUT_MS);
});

// Version: v1.7.0
