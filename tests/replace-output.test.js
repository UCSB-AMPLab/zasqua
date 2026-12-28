/**
 * Output Replacement Tests
 *
 * Tests that a build replaces the site an earlier one left in `public/`:
 * first the script alone, on small folders, and then real builds in the same
 * folder, with a record withdrawn, a module turned off, Hugo killed, and a
 * template that fails.
 *
 * @version v1.8.1
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { buildSmokeInstance, runSmokeBuild, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const require = createRequire(import.meta.url);
// The same module object as the script's, so that a test can replace a function
const fs = require('fs');
const { replaceOutput, recordDirs } = require('../scripts/replace-output.js');

const write = (root, files) => {
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), file);
  }
};
const list = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(e => !e.isDirectory()).map(e => path.relative(dir, path.join(e.parentPath, e.name))).sort();

describe('replaceOutput', () => {
  const made = [];
  const site = files => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zasqua-output-'));
    made.push(root);
    write(path.join(root, 'public'), files);
    return root;
  };
  afterEach(() => made.splice(0).forEach(d => fs.rmSync(d, { recursive: true, force: true })));

  it('leaves only the new site, the records and the hidden files', () => {
    const root = site([
      'index.html', 'co-old/index.html', 'data/entity-index.json', 'pagefind/pagefind.js',
      'mets/co-1.xml', 'eac/ne-1.xml', 'places/index.json', '.git/HEAD',
      '.zasqua-build/index.html', '.zasqua-build/co-1/index.html', '.zasqua-build/mets/index.html', '.zasqua-build/.nojekyll',
    ]);
    replaceOutput(path.join(root, 'public'), recordDirs(root, {}));
    expect(list(path.join(root, 'public'))).toEqual([
      '.git/HEAD', '.nojekyll', 'co-1/index.html', 'eac/ne-1.xml', 'index.html',
      'mets/co-1.xml', 'mets/index.html', 'places/index.json',
    ]);
    expect(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8')).toBe('.zasqua-build/index.html');
  });

  it('keeps records in a folder the environment names, and no other file beside them', () => {
    const root = site(['records/mets/co-1.xml', 'records/index.html', '.zasqua-build/index.html']);
    replaceOutput(path.join(root, 'public'), recordDirs(root, { METS_DIR: 'public/records/mets' }));
    expect(list(path.join(root, 'public'))).toEqual(['index.html', 'records/mets/co-1.xml']);
  });

  it('never deletes through a link to another folder', () => {
    const root = site(['.zasqua-build/index.html']);
    write(root, ['elsewhere/keep.txt']);
    fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'public', 'linked'));
    replaceOutput(path.join(root, 'public'), []);
    expect(list(path.join(root, 'public'))).toEqual(['index.html']);
    expect(list(path.join(root, 'elsewhere'))).toEqual(['keep.txt']);
  });

  it('deletes only the data of records when public is itself a link', () => {
    const root = site([]);
    write(root, ['web/other/index.html', 'web/index.html', 'web/data/mine.json', 'web/data/entity-index.json', 'web/data/entity-links/ne-1.json', 'web/data/entity-links/.htaccess', 'web/.zasqua-build/index.html']);
    fs.rmSync(path.join(root, 'public'), { recursive: true, force: true });
    fs.symlinkSync(path.join(root, 'web'), path.join(root, 'public'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    replaceOutput(path.join(root, 'public'), []);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(list(path.join(root, 'web'))).toEqual(['data/entity-links/.htaccess', 'data/mine.json', 'index.html', 'other/index.html']);
    expect(fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8')).toBe('web/.zasqua-build/index.html');
  });

  it('puts the earlier site back when the new one cannot be moved', () => {
    const root = site(['index.html', 'co-old/index.html', 'mets/co-1.xml', '.zasqua-build/index.html', '.zasqua-build/co-new/index.html', '.zasqua-build/zz/index.html']);
    const before = list(path.join(root, 'public'));
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).includes(`.zasqua-build${path.sep}zz`)) throw new Error('disk error');
      return rename(from, to);
    });
    expect(() => replaceOutput(path.join(root, 'public'), recordDirs(root, {}))).toThrow(/disk error/);
    spy.mockRestore();
    expect(list(path.join(root, 'public'))).toEqual(before);
    expect(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8')).toBe('index.html');
  });

  it('never has a page missing while it replaces the site', () => {
    const root = site(['a/index.html', 'b/index.html', '.zasqua-build/a/index.html', '.zasqua-build/b/index.html']);
    const rename = fs.renameSync;
    let missing = 0;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      rename(from, to);
      missing = Math.max(missing, ['a', 'b'].filter(d => !fs.existsSync(path.join(root, 'public', d))).length);
    });
    replaceOutput(path.join(root, 'public'), []);
    spy.mockRestore();
    // One folder at a time is between its two moves
    expect(missing).toBe(1);
  });

  it('stops when a file of the site has the name of a folder of records', () => {
    const root = site(['mets/co-1.xml', 'index.html', '.zasqua-build/index.html', '.zasqua-build/mets']);
    expect(() => replaceOutput(path.join(root, 'public'), recordDirs(root, {}))).toThrow(/a file named mets/);
    expect(fs.readFileSync(path.join(root, 'public', 'mets', 'co-1.xml'), 'utf8')).toBe('mets/co-1.xml');
    expect(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8')).toBe('index.html');
  });

  it('deletes nothing when no site was built', () => {
    const root = site(['index.html']);
    expect(() => replaceOutput(path.join(root, 'public'), [])).toThrow(/no site was built/);
    expect(list(path.join(root, 'public'))).toEqual(['index.html']);
  });
});

describe('a site built again in the same folder', () => {
  let dir;
  const pub = (...parts) => path.join(dir, 'public', ...parts);
  const edit = (file, change) => fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));
  beforeAll(() => { dir = buildSmokeInstance(null, { prefix: 'zasqua-again-' }); }, BUILD_TIMEOUT_MS);
  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('has no page or data of a withdrawn record or a module turned off, and keeps the records', () => {
    write(dir, ['public/co-withdrawn/index.html', 'public/mets/co-1.xml', 'public/.git/HEAD']);
    expect(fs.existsSync(pub('data', 'entity-index.json'))).toBe(true);
    edit('zasqua.manifest.toml', s => s.replace(/^entities = true$/m, 'entities = false').replace(/^entities_graph = true$/m, 'entities_graph = false'));
    runSmokeBuild(dir);
    expect(fs.existsSync(pub('index.html'))).toBe(true);
    expect(fs.existsSync(pub('co-withdrawn'))).toBe(false);
    for (const left of ['entity-index.json', 'entity-links', 'doc-entities', 'document-relations.json']) {
      expect(fs.existsSync(pub('data', left)), left).toBe(false);
    }
    expect(fs.existsSync(pub('mets', 'co-1.xml'))).toBe(true);
    expect(fs.existsSync(pub('.git', 'HEAD'))).toBe(true);
    expect(fs.existsSync(pub('.zasqua-build'))).toBe(false);
  }, BUILD_TIMEOUT_MS);

  // A stand-in for one command of the build
  const stub = (name, script) => {
    const file = path.join(dir, '.stub-bin', name);
    const earlier = fs.existsSync(file) ? fs.readFileSync(file) : null;
    fs.writeFileSync(file, `#!/usr/bin/env bash\n${script}\n`, { mode: 0o755 });
    return () => (earlier ? fs.writeFileSync(file, earlier) : fs.rmSync(file));
  };

  it('stays as it was when Hugo is killed', () => {
    const before = list(pub());
    const restore = stub('hugo', '[ "$1" = version ] && exit 0\nmkdir -p public/.zasqua-build; echo half > public/.zasqua-build/index.html');
    expect(() => runSmokeBuild(dir)).toThrow(/Hugo stopped before it finished/);
    restore();
    expect(list(pub())).toEqual(before);
  }, BUILD_TIMEOUT_MS);

  it('stays as it was when a template fails', () => {
    const before = list(pub());
    write(dir, ['layouts/index.html']);
    fs.writeFileSync(path.join(dir, 'layouts', 'index.html'), '{{ errorf "stop here" }}');
    expect(() => runSmokeBuild(dir)).toThrow(/stop here/);
    expect(list(pub())).toEqual(before);
  }, BUILD_TIMEOUT_MS);
});

// Version: v1.8.1
