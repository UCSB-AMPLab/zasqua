#!/usr/bin/env bash
# Zasqua Static-Site Build Script (Hugo pipeline)
#
# Runs the end-to-end static-site pipeline against the six-file data
# contract already present in the instance's exports/ directory:
# pre-computes the entity/place link shards, derives the hierarchy
# children shards, enriches the archival JSON via Node (producing the
# denormalised inputs Hugo consumes), builds the Hugo Extended site, and
# indexes the output three times with Pagefind (one index per discovery
# surface: descriptions, entity explorer, place explorer).
#
# METS generation is NOT part of this script — it is the separate `zasqua mets`
# command (scripts/generate-mets.js), run independently of the Hugo build.
#
# Data acquisition is NOT the engine's job. The build reads whatever is in
# exports/; how those six files get there — a `zasqua import` run, a copy
# from a cataloguing system, or a deployment's own fetch step — is the
# deployer's concern. The engine is storage-agnostic by construction: it
# carries no bucket name, no storage SDK, and no credentials. (Through
# v1.1.0 this script hardcoded a Backblaze B2 download from a specific
# private bucket; v1.2.0 removed it. A deployment that stores its exports
# remotely fetches them in its own deploy workflow before calling build.)
#
# The v1.0.0 rebuild replaced the Eleventy pipeline with Hugo Extended to
# fix the CI out-of-memory failure at ~192K pages. The Tailwind CSS
# compile is now handled inside Hugo via `css.TailwindCSS` (Hugo Pipes)
# rather than the standalone Tailwind binary this script previously
# downloaded.
#
# The engine/instance split moved this script into the engine package, where
# it is invoked by the Zasqua CLI (`bin/zasqua.js`) with ENGINE_ROOT set to
# the engine package directory and INSTANCE_ROOT / cwd set to the instance.
# Node script invocations use "$ENGINE_ROOT/scripts/X.js" so they resolve
# correctly regardless of the caller's working directory.
#
# The children/ shards are derived at build time from descriptions.json by
# Stage 2 (derive-children.js), which runs after precompute-links (Stage 1)
# and before npm ci (Stage 3). They are never supplied directly — they fall
# out of the parent relationships already in descriptions.json.
#
# This script is manifest-aware. Module flags (entities, places, hierarchy)
# are read from zasqua.manifest.toml via a node one-liner so Stage 1's shard
# counts and Stage 5's static/data copy are guarded on the actual module
# state. A Core-only build (all explorer modules false) no longer crashes at
# Stage 1's unpiped `ls -lh` or Stage 5's unconditional `cp -r` when the
# disabled-module artifacts are absent. All-enabled behavior is unchanged.
#
# Optional environment variables:
#   ENGINE_ROOT     — path to the engine package directory; defaults to the
#                     directory containing this script if unset
#   DEV_LIMIT       — integer cap on records processed by generate-content.js
#                     (fast local iteration; leave unset for full-corpus)
#
# Version: v1.8.1
set -euo pipefail

# Resolve ENGINE_ROOT: default to the directory that contains this script,
# so the script is self-contained whether invoked directly or via the CLI.
ENGINE_ROOT="${ENGINE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"

# ---- Data guard: the core contract files must be present in exports/ ----
# The build consumes local data only. The CLI's `zasqua build` validates the
# inputs before reaching this script (including the module-specific files —
# e.g. entities.json when entities=true), but build.sh can also be invoked
# directly (or with validation skipped). Fail fast and clearly here on the
# obvious "no data at all" case — the two always-required core files —
# rather than crashing in a later stage. The optional explorer files
# (entities/places and their links) are the validator's concern, gated on
# the manifest module flags.
MISSING=""
for f in descriptions.json repositories.json; do
  [ -f "exports/$f" ] || MISSING="${MISSING} exports/${f}"
done
if [ -n "$MISSING" ]; then
  echo "ERROR: no data found — missing required contract file(s):${MISSING}" >&2
  echo "Add your contract files to exports/ (six files; each may be an empty [] array)," >&2
  echo "or run 'zasqua import <format> <src> --out exports/' to generate them." >&2
  exit 1
fi

# Ensure output directories exist for all optional module artifacts so that
# Stage 5's cp -r finds the directories regardless of module config.
mkdir -p exports/children exports/entity-links exports/place-links exports/doc-entities

# ---- Read manifest module flags ----
# Gate Stage 1 shard counts and Stage 5 copies on what the manifest actually
# says. A deployer with entities=false should never see build.sh try to list
# or copy entity-index.json — it was never written by precompute-links.
#
# ENGINE_ROOT points at the local engine package; loadManifest reads
# zasqua.manifest.toml from process.cwd() (INSTANCE_ROOT / the instance dir).
MANIFEST_ROOT="${INSTANCE_ROOT:-$(pwd)}"
MODULE_ENTITIES=$(node -e \
  "const {loadManifest}=require('$ENGINE_ROOT/lib/manifest.js');\
const m=loadManifest('$MANIFEST_ROOT');\
process.stdout.write(m.modules.entities?'true':'false')")
MODULE_PLACES=$(node -e \
  "const {loadManifest}=require('$ENGINE_ROOT/lib/manifest.js');\
const m=loadManifest('$MANIFEST_ROOT');\
process.stdout.write(m.modules.places?'true':'false')")

echo "Manifest flags: entities=${MODULE_ENTITIES} places=${MODULE_PLACES}"

# ---- Stage 1: precompute entity/place link shards ----
echo "=== Stage 1: precompute-links.js ==="
node "$ENGINE_ROOT/scripts/precompute-links.js"
# Report shard counts only for enabled modules. The ls | wc -l lines are
# piped (wc exits 0 regardless of ls exit code), so they were safe before,
# but they print misleading "0" for absent dirs. Guard on module flag instead.
if [ "$MODULE_ENTITIES" = "true" ]; then
  echo "Entity shards:      $(ls exports/entity-links/ 2>/dev/null | wc -l)"
  echo "Doc-entities shards: $(ls exports/doc-entities/ 2>/dev/null | wc -l)"
  [ -f exports/entity-index.json ] && ls -lh exports/entity-index.json
fi
if [ "$MODULE_PLACES" = "true" ]; then
  echo "Place shards:       $(ls exports/place-links/ 2>/dev/null | wc -l)"
  [ -f exports/place-index.json ] && ls -lh exports/place-index.json
fi

# ---- Stage 2: derive children/ shards from descriptions.json ----
# The children/ shards are derived at build time from the parent_id /
# parent_reference_code relationships in descriptions.json. This makes the
# hierarchy self-contained in the deployer's data export.
echo "=== Stage 2: derive-children.js ==="
node "$ENGINE_ROOT/scripts/derive-children.js"
echo "Derived children shards: $(ls exports/children/ 2>/dev/null | wc -l)"

# ---- Stage 3: npm dependencies ----
# `zasqua build` runs from the instance's own node_modules, so the packages
# are normally installed already; reinstalling them on every build costs a
# minute and re-downloads Hugo. npm ci is skipped only when the install is
# known to match the lockfile and to work: npm wrote
# node_modules/.package-lock.json at its last install, package-lock.json has
# not changed since (a pull that updates the lockfile makes it newer),
# `npm ls --all` finds nothing missing or out of range, and the installed
# hugo, tailwindcss and pagefind in node_modules/.bin run. Stage 6 calls hugo
# from there (the CLI puts node_modules/.bin first on PATH), Hugo's
# css.TailwindCSS looks for tailwindcss there first, and Stage 7 starts the
# Pagefind binary. npm ls passes even when the Hugo binary failed to download
# during the install, an optional native module of Tailwind is missing, or
# the platform package of Pagefind (@pagefind/<platform>, an optional
# dependency that holds its binary) was not installed; running the three
# executables catches each. `pagefind --version` starts that binary, so it
# fails when the platform package is missing. (An `npm install --no-save`
# after the last install can leave a version the lockfile does not name; npm
# ci then does not run; an instance that installs only with npm ci never
# meets that.)
if [ -f node_modules/.package-lock.json ] && [ -f package-lock.json ] \
   && [ ! package-lock.json -nt node_modules/.package-lock.json ] \
   && npm ls --all >/dev/null 2>&1 \
   && node_modules/.bin/hugo version >/dev/null 2>&1 \
   && node_modules/.bin/tailwindcss --help >/dev/null 2>&1 \
   && node_modules/.bin/pagefind --version >/dev/null 2>&1; then
  echo "=== Stage 3: npm dependencies already installed; skipping npm ci ==="
else
  echo "=== Stage 3: npm ci ==="
  npm ci
fi

# ---- Stage 4: enrichment (Node) ----
# Writes sharded descriptions + single-file entities + single-file places
# to assets/hugo-data/ where Hugo's content adapters consume them.
echo "=== Stage 4: generate-content.js ==="
node "$ENGINE_ROOT/scripts/generate-content.js"

# ---- Stage 5: populate runtime data shards under static/data/ ----
# Hugo's static passthrough serves these as-is for client JS (tree.js,
# entity-explorer.js, place-explorer.js, entity.js, place.js) to fetch
# at runtime. Previously these were served from /data/ by Eleventy's
# default passthrough of the top-level data/ directory; Hugo's data/
# is reserved for small UI lookups, so runtime shards live under
# static/data/ instead.
#
# Module-aware copy: disabled-module artifacts are skipped so a Core-only
# build never cp's entity-links/ or place-links/ (which precompute-links
# did not write).
echo "=== Stage 5: populate static/data/ runtime shards ==="
mkdir -p static/data
# Remove all optional-module artifact dirs and files before re-populating so
# that stale artifacts from a previous enabled run do not survive a manifest
# change to disabled.
rm -rf static/data/children \
       static/data/entity-links static/data/doc-entities static/data/entity-index.json \
       static/data/document-relations.json \
       static/data/place-links static/data/place-index.json
# children/ is copied whatever the hierarchy flag says: a site's own copy of a
# page can show the tree, and `zasqua dev` serves what the last build copied
cp -r exports/children static/data/children
# Entity artifacts: only when entities module is enabled
if [ "$MODULE_ENTITIES" = "true" ]; then
  [ -d exports/entity-links  ] && cp -r exports/entity-links  static/data/entity-links
  [ -d exports/doc-entities  ] && cp -r exports/doc-entities  static/data/doc-entities
  [ -f exports/entity-index.json ] && cp exports/entity-index.json static/data/entity-index.json
  [ -f exports/document-relations.json ] && cp exports/document-relations.json static/data/document-relations.json
fi
# Place artifacts: only when places module is enabled
if [ "$MODULE_PLACES" = "true" ]; then
  [ -d exports/place-links   ] && cp -r exports/place-links   static/data/place-links
  [ -f exports/place-index.json ] && cp exports/place-index.json static/data/place-index.json
fi
if [ -f exports/graph.json ]; then cp exports/graph.json static/data/graph.json; fi

# ---- Stage 6: Hugo build ----
# Requires Hugo Extended (css.TailwindCSS + SCSS support). The build
# writes hugo_stats.json; css.TailwindCSS compiles main.css from the
# class set; Pagefind indices are built in stage 7.
# Hugo 0.165 and later run no external tool unless security.exec.allow
# names it, and the default list no longer names tailwindcss. Security
# settings are read only from the site's own configuration, never from a
# theme, so the engine grants the tools it needs through Hugo's environment
# override. It does so only when neither the environment nor the site's own
# Hugo configuration sets the list: a HUGO_SECURITY_EXEC_ALLOW already in the
# environment is kept, even when empty (Hugo then runs nothing), and a site
# whose hugo.toml (or other Hugo configuration file, or the environment
# directory config/production/, or config/<HUGO_ENVIRONMENT>/) sets
# security.exec.allow keeps its own list, with a warning when that list leaves out tailwindcss.
# lib/hugo-exec-allow.js makes the decision; lib/pipeline.js applies the
# same rule for `zasqua dev`.
EXEC_ALLOW=$(node "$ENGINE_ROOT/lib/hugo-exec-allow.js" "${INSTANCE_ROOT:-$(pwd)}" production)
if [ -n "$EXEC_ALLOW" ]; then
  export HUGO_SECURITY_EXEC_ALLOW="$EXEC_ALLOW"
fi
# Hugo 0.171 and later render Markdown links through a built-in link hook
# unless a site says otherwise. Through markdownify, which the prose fields
# and the citation use, the hook resolves a fragment link against the home
# page and leaves character references such as "&amp;" undecoded, so the
# engine sets markup.goldmark.renderHooks.link.useEmbedded to "never"
# through Hugo's environment override. It does so only when neither the
# environment nor the site's own Hugo configuration sets the value;
# lib/hugo-link-hook.js makes the decision, and lib/pipeline.js applies the
# same rule for `zasqua dev`.
LINK_HOOK=$(node "$ENGINE_ROOT/lib/hugo-link-hook.js" "${INSTANCE_ROOT:-$(pwd)}" production)
if [ -n "$LINK_HOOK" ]; then
  export HUGO_MARKUP_GOLDMARK_RENDERHOOKS_LINK_USEEMBEDDED="$LINK_HOOK"
fi
echo "=== Stage 6: hugo --minify ==="
# Hugo deletes nothing from the folder it writes to, so the site is built in a
# new one, and replace-output.js puts it in place of the earlier site at the
# end. When a stage fails the new folder is deleted, and the earlier site stays
# as it was. The command that starts Hugo reports success also when Hugo is
# killed, for lack of memory for example, so the build looks for the line
# Hugo prints last, which --quiet would leave out.
export SITE_OUT_DIR="public/.zasqua-build"
HUGO_LOG=$(mktemp)
trap 'rm -rf "$SITE_OUT_DIR" "$HUGO_LOG"' EXIT
rm -rf "$SITE_OUT_DIR"
hugo --minify --quiet=false --destination "$SITE_OUT_DIR" | tee "$HUGO_LOG"
if ! grep -q "^Total in " "$HUGO_LOG"; then
  echo "ERROR: Hugo stopped before it finished the site. It may have run out of memory." >&2
  exit 1
fi

# ---- Stage 7: Pagefind indices (Node API) ----
# The Node-API generator reads enriched JSON under assets/hugo-data/ and
# writes three corpus-pure bundles to pagefind*/ in SITE_OUT_DIR via Pagefind's
# addCustomRecord. The JSON is the search contract — empirical parity was
# verified against a side-by-side HTML-scan baseline during v1.0.0
# development.
echo "=== Stage 7: generate-pagefind-indices.js (Node API, 3 bundles) ==="
node "$ENGINE_ROOT/scripts/generate-pagefind-indices.js"

node "$ENGINE_ROOT/scripts/replace-output.js"

# ---- Done ----
# Note: METS generation is NOT a build stage. It is the separate `zasqua mets`
# command (scripts/generate-mets.js), which reads exports/ + hugo.toml and
# writes to METS_DIR independently of the Hugo build — so it can run on its own
# step/cadence and target a different host (e.g. a manifests bucket) without
# being swept into the site output. A single-bucket deployer runs it after
# `zasqua build` into the default public/mets/.
echo "=== Build complete ==="
echo "Pages:     $(find public -name 'index.html' | wc -l)"
echo "Site size: $(du -sh public | cut -f1)"

# Version: v1.8.1
