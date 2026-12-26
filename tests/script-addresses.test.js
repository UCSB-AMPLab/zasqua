/**
 * Versioned Script Addresses — Hugo Render Tests
 *
 * A server may let browsers keep a script for days, so a script whose
 * content changes needs a new address. The templates write every address
 * under `/js/` and `/vendor/` through the `asset-url.html` partial, which
 * adds the first twelve characters of the file's SHA-256 as `?v=`.
 *
 * A site or an overlay theme can replace a base-theme script by putting a
 * file at the same path in its own `static/`. The version must then come
 * from the copy Hugo publishes, so these tests compare each address with
 * the file in `public/`, not with the theme's source.
 *
 * Behaviors asserted:
 *
 *   1. On every page type, each local script and viewer address carries
 *      the version of the published file.
 *   2. A script the site or an overlay theme replaces carries the
 *      replacement's version, and the site's copy comes before the
 *      overlay's.
 *   3. Each page type links the scripts it needs, in order.
 *   4. No template writes a `/js/` or `/vendor/` address by hand.
 *
 * @version v1.8.0
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildSmokeInstance, readPage, BUILD_TIMEOUT_MS } from './helpers/smoke-build.js';

const LAYOUTS = fileURLToPath(new URL('../themes/base/layouts', import.meta.url));
const BASE_JS = fileURLToPath(new URL('../themes/base/static/js', import.meta.url));

const version = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);

/** Every file under `dir` with the given extension. */
function filesUnder(dir, ext) {
  return fs.readdirSync(dir, { recursive: true })
    .map((f) => path.join(dir, f))
    .filter((f) => f.endsWith(ext));
}

/** The local script and viewer addresses in a page (quotes are optional in minified HTML). */
function localAddresses(html) {
  return [...html.matchAll(/(?:src|href)=["']?(\/(?:js|vendor)\/[^"'\s>]+)/g)].map((m) => m[1]);
}

describe('script addresses', () => {
  let dir;
  let addresses;

  beforeAll(() => {
    dir = buildSmokeInstance(null, {
      prefix: 'zasqua-script-addresses-',
      prepare(d) {
        fs.mkdirSync(path.join(d, 'static', 'js'), { recursive: true });
        fs.writeFileSync(path.join(d, 'static', 'js', 'header.js'), '// The site\'s own header script.\n', 'utf8');

        // An overlay theme with its own copies of two scripts; the site's
        // header.js takes precedence over the overlay's.
        const overlay = path.join(d, 'themes', 'overlay', 'static', 'js');
        fs.mkdirSync(overlay, { recursive: true });
        fs.writeFileSync(path.join(overlay, 'header.js'), '// The overlay\'s header script.\n', 'utf8');
        fs.writeFileSync(path.join(overlay, 'search.js'), '// The overlay\'s search script.\n', 'utf8');
        const config = path.join(d, 'hugo.toml');
        const toml = fs.readFileSync(config, 'utf8').replace(/^theme = .*$/m, 'theme = ["overlay", "base"]');
        expect(toml).toContain('"overlay"');
        fs.writeFileSync(config, toml, 'utf8');

        // One description with a manifest, so its page loads the viewer.
        const file = path.join(d, 'exports', 'descriptions.json');
        const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
        rows[0].iiif_manifest_url = 'https://example.org/manifest.json';
        fs.writeFileSync(file, JSON.stringify(rows), 'utf8');
      },
    });
    const pages = filesUnder(path.join(dir, 'public'), '.html');
    addresses = new Set(pages.flatMap((p) => localAddresses(fs.readFileSync(p, 'utf8'))));
  }, BUILD_TIMEOUT_MS);

  afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  it('carry the version of the published file', () => {
    const paths = [...addresses].map((a) => a.split('?')[0]);
    for (const expected of ['/js/header.js', '/js/search.js', '/js/description.js', '/js/tree.js',
      '/js/entity-explorer.js', '/js/place-explorer.js', '/vendor/tify/tify.js', '/vendor/tify/tify.css']) {
      expect(paths).toContain(expected);
    }
    for (const address of addresses) {
      const [file] = address.split('?');
      expect(address).toBe(`${file}?v=${version(path.join(dir, 'public', file))}`);
    }
  });

  it('carry the version of the script a site replaces', () => {
    const own = version(path.join(dir, 'static', 'js', 'header.js'));
    expect(own).not.toBe(version(path.join(BASE_JS, 'header.js')));
    expect(addresses).toContain(`/js/header.js?v=${own}`);
  });

  it('carry the version of the script an overlay theme replaces', () => {
    const own = version(path.join(dir, 'themes', 'overlay', 'static', 'js', 'search.js'));
    expect(own).not.toBe(version(path.join(BASE_JS, 'search.js')));
    expect(addresses).toContain(`/js/search.js?v=${own}`);
  });

  it('name the scripts each page needs', () => {
    const scripts = (slug) => localAddresses(readPage(dir, slug)).map((a) => a.split('?')[0]);
    const shell = ['/js/theme-colors.js', '/js/date-certainty.js', '/js/header.js'];
    const graph = ['/js/relations.js', '/js/document-relations.js', '/js/relation-paths.js', '/js/relation-panel.js'];
    // The search and repository pages link their script in the page body, ahead of the shell's.
    expect(scripts('buscar')).toEqual(['/js/search.js', ...shell]);
    expect(scripts('entidades')).toEqual([...shell, ...graph,
      '/js/infinite-bipartite-explorer.js', '/js/entity-explorer.js', '/js/entidades-wiring.js']);
    expect(scripts('lugares')).toEqual([...shell, '/js/place-explorer.js']);
    expect(scripts('ne-smoke-p1')).toEqual([...shell, '/js/copy-url.js', ...graph, '/js/entity.js']);
    // This description has a manifest, so its page loads the viewer first.
    expect(scripts('co-smoke-f001')).toEqual(['/vendor/tify/tify.css', ...shell, '/vendor/tify/tify.js',
      '/js/copy-url.js', '/js/description.js']);
    expect(scripts('co-smoke')).toEqual(['/js/tree.js', ...shell]);
    expect(scripts('nl-smoke-p1')).toEqual([...shell, '/js/copy-url.js', '/js/place.js']);
  });
});

describe('templates', () => {
  it('write no script or viewer address by hand', () => {
    const byHand = filesUnder(LAYOUTS, '.html')
      .filter((f) => localAddresses(fs.readFileSync(f, 'utf8')).length > 0)
      .map((f) => path.relative(LAYOUTS, f));
    expect(byHand).toEqual([]);
  });
});

// Version: v1.8.0
