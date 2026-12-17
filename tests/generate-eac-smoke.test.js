/**
 * Generate EAC-CPF — command-level smoke test
 *
 * Runs scripts/generate-eac.js end-to-end as the `zasqua eac` command would
 * (a subprocess reading a fixture instance's exports/ + hugo.toml, writing to
 * a temp EAC_DIR), to cover what the pure-function unit tests cannot: the
 * file I/O path, one file per entity named by entity_code, determinism across
 * runs, the agency name taken from the site title, and a record that fails
 * to build, or whose filename is already taken, being skipped with a warning
 * rather than stopping the run or overwriting the earlier file, and the
 * identity relations following the site's external-resources list from
 * vocabulary.json and hugo.toml. A packaging
 * check confirms that package.json `files` lists every script the CLI runs.
 *
 * Uses the engine-smoke fixture (3 entities: a person, a corporate body and a
 * family; title "Smoke Test Archive", no eac_* params, so it exercises the
 * neutral defaults).
 *
 * @version v1.7.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs';
import os from 'os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = join(__dirname, '..');
const SCRIPT = join(ENGINE_ROOT, 'scripts', 'generate-eac.js');
const FIXTURE = join(__dirname, 'fixtures', 'engine-smoke');

function runEac(eacDir, instanceRoot = FIXTURE) {
  return execFileSync('node', [SCRIPT], {
    env: { ...process.env, INSTANCE_ROOT: instanceRoot, EAC_DIR: eacDir },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('zasqua eac — command smoke test', () => {
  let dir, files;
  const read = (f) => fs.readFileSync(join(dir, f), 'utf8');

  beforeAll(() => {
    dir = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-smoke-'));
    runEac(dir);
    files = fs.readdirSync(dir).sort();
  });

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes one well-formed EAC-CPF file per entity, named by entity_code', () => {
    expect(files).toEqual(['ne-smoke-c1.xml', 'ne-smoke-f1.xml', 'ne-smoke-p1.xml']);
    for (const f of files) {
      const xml = read(f);
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
      expect(xml).toContain('<eac-cpf ');
      expect(xml.trimEnd().endsWith('</eac-cpf>')).toBe(true);
    }
  });

  it('uses the hugo.toml title as agencyName and emits no timestamp or institution string', () => {
    expect(files).toHaveLength(3);
    for (const f of files) {
      const xml = read(f);
      expect(xml).toContain('<agencyName>Smoke Test Archive</agencyName>');
      expect(xml).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect(xml).not.toMatch(/Neogranadina/i);
    }
  });

  it('maps each fixture type and escapes the corporate name', () => {
    const c1 = read('ne-smoke-c1.xml');
    expect(c1).toContain('<entityType>corporateBody</entityType>');
    expect(c1).toContain('<part>Smoke &amp; Sons &lt;Ltd&gt;</part>');
    const f1 = read('ne-smoke-f1.xml');
    expect(f1).toContain('<entityType>family</entityType>');
    expect(f1).toContain('<date>fl. 1700</date>');
    expect(f1).not.toContain('<dateRange>');
    const p1 = read('ne-smoke-p1.xml');
    expect(p1).toContain('viaf.org/viaf/9776644');
  });

  it('is deterministic — a second run produces byte-identical output', () => {
    expect(files).toHaveLength(3);
    const dir2 = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-smoke2-'));
    try {
      runEac(dir2);
      expect(fs.readdirSync(dir2).sort()).toEqual(files);
      for (const f of files) {
        expect(fs.readFileSync(join(dir2, f), 'utf8')).toBe(read(f));
      }
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });

  it('skips an unknown entity_type and a repeated slug, warns, and still exits 0', () => {
    const instance = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-instance-'));
    const outDir = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-skip-'));
    try {
      fs.cpSync(FIXTURE, instance, { recursive: true });
      const entitiesPath = join(instance, 'exports', 'entities.json');
      const entities = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
      entities.push({ entity_code: 'ne-smoke-x1', display_name: 'X', entity_type: 'robot' });
      entities.push({ entity_code: 'NE-SMOKE-P1', display_name: 'Duplicate', entity_type: 'person' });
      fs.writeFileSync(entitiesPath, JSON.stringify(entities, null, 2), 'utf8');

      // spawnSync keeps stderr and the exit status, which the skip warning
      // and the exit-0 rule are checked against.
      const result = spawnSync('node', [SCRIPT], {
        env: { ...process.env, INSTANCE_ROOT: instance, EAC_DIR: outDir },
        encoding: 'utf8',
      });
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('skipped ne-smoke-x1: unknown entity_type "robot"');
      expect(result.stderr).toContain('skipped NE-SMOKE-P1: slug "NE-SMOKE-P1" already written by ne-smoke-p1');
      expect(fs.readdirSync(outDir).sort()).toEqual(files);
      // The earlier file is kept, not overwritten by the duplicate.
      expect(fs.readFileSync(join(outDir, 'ne-smoke-p1.xml'), 'utf8')).toBe(read('ne-smoke-p1.xml'));
    } finally {
      fs.rmSync(instance, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('zasqua eac — external resources from the deployment', () => {
  it('links the relations through vocabulary.json and hugo.toml over the default list', () => {
    const instance = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-extres-'));
    const outDir = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-extres-out-'));
    try {
      fs.cpSync(FIXTURE, instance, { recursive: true });
      const entitiesPath = join(instance, 'exports', 'entities.json');
      const entities = JSON.parse(fs.readFileSync(entitiesPath, 'utf8'));
      entities[0].wikidata_id = 'Q42';
      entities[0].external_ids = { isni: '0000000121032683' };
      fs.writeFileSync(entitiesPath, JSON.stringify(entities), 'utf8');
      fs.writeFileSync(join(instance, 'exports', 'vocabulary.json'), JSON.stringify({
        authority_sources: [
          { key: 'isni', label: { en: 'ISNI', es: 'ISNI' }, url_template: 'https://isni.org/isni/{id}', applies_to: ['entity'] },
          { key: 'wikidata', label: { en: 'Wikidata', es: 'Wikidata' }, applies_to: ['place'] },
        ],
      }), 'utf8');
      fs.appendFileSync(join(instance, 'hugo.toml'),
        '\n[params]\n[[params.external_resources]]\nkey = "viaf"\nurl_template = "https://example.org/viaf/{id}"\n', 'utf8');
      runEac(outDir, instance);
      const p1 = fs.readFileSync(join(outDir, 'ne-smoke-p1.xml'), 'utf8');
      expect(p1).toContain('xlink:href="https://example.org/viaf/9776644"');
      expect(p1).toContain('xlink:href="https://isni.org/isni/0000000121032683"');
      expect(p1).not.toContain('wikidata');
    } finally {
      fs.rmSync(instance, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('zasqua eac — packaging', () => {
  // The published package ships only what package.json `files` lists, and
  // scripts/ is listed file by file, so a script the CLI runs but `files`
  // omits would be missing from the installed engine.
  const pkg = JSON.parse(fs.readFileSync(join(ENGINE_ROOT, 'package.json'), 'utf8'));
  const listed = (rel) => pkg.files.some((entry) => entry === rel || (entry.endsWith('/') && rel.startsWith(entry)));

  it('lists scripts/generate-eac.js in package.json files', () => {
    expect(pkg.files).toContain('scripts/generate-eac.js');
  });

  it('lists every script that bin/, lib/pipeline.js and build.sh run', () => {
    const sources = [
      ...fs.readdirSync(join(ENGINE_ROOT, 'bin')).map((f) => join(ENGINE_ROOT, 'bin', f)),
      join(ENGINE_ROOT, 'lib', 'pipeline.js'),
      join(ENGINE_ROOT, 'build.sh'),
    ];
    const scripts = new Set();
    for (const file of sources) {
      // Shell comment lines are dropped (build.sh's header names a placeholder
      // scripts/X.js); JS comments only name scripts that exist.
      const text = fs.readFileSync(file, 'utf8')
        .split('\n').filter((line) => !(file.endsWith('.sh') && /^\s*#/.test(line))).join('\n');
      for (const m of text.matchAll(/'scripts',\s*'([\w.-]+\.js)'/g)) scripts.add(`scripts/${m[1]}`);
      for (const m of text.matchAll(/scripts\/([\w./-]+\.js)/g)) scripts.add(`scripts/${m[1]}`);
    }
    expect(scripts.has('scripts/generate-eac.js')).toBe(true);
    expect(scripts.has('scripts/generate-mets.js')).toBe(true);
    expect(scripts.has('scripts/generate-places.js')).toBe(true);
    for (const rel of scripts) {
      expect(fs.existsSync(join(ENGINE_ROOT, rel)), `${rel} exists`).toBe(true);
      expect(listed(rel), `${rel} listed in package.json files`).toBe(true);
    }
  });
});

describe('zasqua eac — stale output on rerun', () => {
  // A copy of the fixture whose exports can be changed between runs.
  function setup() {
    const instance = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-stale-instance-'));
    const outDir = fs.mkdtempSync(join(os.tmpdir(), 'zasqua-eac-stale-out-'));
    fs.cpSync(FIXTURE, instance, { recursive: true });
    return { instance, outDir };
  }
  function run(instance, outDir) {
    return spawnSync('node', [SCRIPT], {
      env: { ...process.env, INSTANCE_ROOT: instance, EAC_DIR: outDir, DATA_DIR: '' },
      encoding: 'utf8',
    });
  }
  function cleanup(...dirs) {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }

  it('leaves no file for a record removed from the input, and logs how many files it removed', () => {
    const { instance, outDir } = setup();
    try {
      expect(run(instance, outDir).status).toBe(0);
      expect(fs.existsSync(join(outDir, 'ne-smoke-c1.xml'))).toBe(true);
      const inputPath = join(instance, 'exports', 'entities.json');
      const records = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
      const kept = records.filter((r) => r.entity_code !== 'ne-smoke-c1');
      expect(kept).toHaveLength(records.length - 1);
      fs.writeFileSync(inputPath, JSON.stringify(kept, null, 2), 'utf8');
      const second = run(instance, outDir);
      expect(second.status).toBe(0);
      expect(fs.existsSync(join(outDir, 'ne-smoke-c1.xml'))).toBe(false);
      expect(fs.readdirSync(outDir).sort()).toEqual(['ne-smoke-f1.xml', 'ne-smoke-p1.xml']);
      expect(second.stdout).toMatch(/Removed \d+ xml files? from/);
    } finally {
      cleanup(instance, outDir);
    }
  });

  it('refuses to clear public/ itself and leaves its files in place', () => {
    const { instance, outDir } = setup();
    try {
      const publicDir = join(instance, 'public');
      fs.mkdirSync(publicDir, { recursive: true });
      fs.writeFileSync(join(publicDir, 'sitemap.xml'), '<urlset/>', 'utf8');
      const result = run(instance, publicDir);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/refusing to clear/);
      expect(fs.existsSync(join(publicDir, 'sitemap.xml'))).toBe(true);
    } finally {
      cleanup(instance, outDir);
    }
  });

  it('keeps a file with another extension and anything in a subdirectory', () => {
    const { instance, outDir } = setup();
    try {
      fs.writeFileSync(join(outDir, 'notes.json'), 'keep', 'utf8');
      fs.mkdirSync(join(outDir, 'sub'));
      fs.writeFileSync(join(outDir, 'sub', 'inner.xml'), 'keep', 'utf8');
      expect(run(instance, outDir).status).toBe(0);
      expect(fs.readFileSync(join(outDir, 'notes.json'), 'utf8')).toBe('keep');
      expect(fs.readFileSync(join(outDir, 'sub', 'inner.xml'), 'utf8')).toBe('keep');
    } finally {
      cleanup(instance, outDir);
    }
  });

  it('removes a stale xml file that no input record produces', () => {
    const { instance, outDir } = setup();
    try {
      fs.writeFileSync(join(outDir, 'gone-record.xml'), 'stale', 'utf8');
      expect(run(instance, outDir).status).toBe(0);
      expect(fs.existsSync(join(outDir, 'gone-record.xml'))).toBe(false);
    } finally {
      cleanup(instance, outDir);
    }
  });

  it('leaves the previous output in place when the run fails before writing', () => {
    const { instance, outDir } = setup();
    try {
      expect(run(instance, outDir).status).toBe(0);
      const before = fs.readdirSync(outDir).sort();
      expect(before.length).toBeGreaterThan(0);
      fs.writeFileSync(join(instance, 'exports', 'entities.json'), '{ not json', 'utf8');
      const failed = run(instance, outDir);
      expect(failed.status).not.toBe(0);
      expect(fs.readdirSync(outDir).sort()).toEqual(before);
    } finally {
      cleanup(instance, outDir);
    }
  });
});

// Version: v1.7.0
