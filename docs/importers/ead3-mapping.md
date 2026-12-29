<!--
  EAD3 Import Adapter — Element-to-Field Mapping and Reconciliation-Report Spec

  This document is the authoritative reference for the EAD3 importer
  (`lib/importers/ead3.js`). It records the verified element-to-field
  mapping table, the canonical description_level vocabulary, the
  links-only authority policy, the `--standard` flag behavior, and the
  reconciliation-report schema (import-report.json).

  All mappings in this document have been verified against the AtoM and
  ArchivesSpace EAD3 test fixtures at:
    tests/fixtures/ead3-atom/export.xml
    tests/fixtures/ead3-archivesspace/export.xml

  US English. See §8.11 of the Colombian Spanish style guide for archival
  terminology notes that apply when this adapter is used with Spanish-language
  descriptive standards.

  Version: v1.8.1
-->

# EAD3 Import Adapter: Element-to-Field Mapping

This document describes how `zasqua import ead3 <export.xml>` maps EAD3 XML
elements and attributes to the six-file JSON contract that `zasqua validate`
and `zasqua build` consume.

The adapter supports canonical EAD3 exports from two major systems:

- **AtoM** (Access to Memory): uses numbered component elements (`<c01>`,
  `<c02>`, etc., an EAD2002 convention).
- **ArchivesSpace**: uses unnumbered `<c>` for all nesting levels (the EAD3
  standard form).

Both dialects are handled transparently.

---

## 1. EAD3 Element → Contract Field Mapping

### 1.1 Repository Record (`repositories.json`)

| EAD3 Source | Contract Field | Notes |
|---|---|---|
| `<eadid @countrycode>` + `<eadid @mainagencycode>` | `code` | Joined as `{countrycode}-{mainagencycode}` (e.g. `co-test-ahr`). Falls back to `@identifier` if no countrycode/mainagencycode; then to eadid text content. |
| `<archdesc>/<did>/<repository>/<corpname>` | `name` | Minimal record. `short_name`, `country`, and `city` must be filled by the archivist after import (see §5). |
| (auto-generated) | `id` | Sequential integer, always `1` for the single repository record derived per file. |

### 1.2 Description Records (`descriptions.json`)

| EAD3 Element / Attribute | Contract Field | Notes |
|---|---|---|
| `<archdesc>/@level` | `description_level` | Mapped via the level vocabulary table in §2. |
| `<archdesc>/<did>/<unitid>` | `reference_code` | Text content of the element. May include repository code prefix in some AtoM exports. |
| `<archdesc>/<did>/<unittitle>` | `title` | Text content; HTML stripped via `sanitizeField`. |
| `<archdesc>/<did>/<unitdate>` text | `date_expression` | Free-text date label as written in the XML. |
| `<archdesc>/<did>/<unitdate @normal>` | `date_start` | `@normal` start portion (before `/`). ISO date preferred. Empty if `@normal` absent. |
| `<archdesc>/<did>/<repository>/<corpname>` | `repository_code` | Derived from eadid, propagated to all child descriptions. |
| `<archdesc>/<scopecontent>/<p>` | `scope_content` | `<p>` elements joined with `\|` (pipe), which the description page shows as a bullet list. |
| `<archdesc>/<accessrestrict>/<p>` | `access_conditions` | `<p>` texts, separated by a blank line. |
| `<archdesc>/<userestrict>/<p>` | `reproduction_conditions` | `<p>` texts, separated by a blank line. |
| `<archdesc>/<arrangement>/<p>` | `arrangement` | `<p>` texts, separated by a blank line. |
| `<archdesc>/<did>/<physdesc>/<extent>` | `extent` | Text content of `<extent>`. |
| `<archdesc>/<did>/<langmaterial>/<language>` | `language` | Text content. If `<language>` is absent, falls back to `<langmaterial>` text. |
| `<archdesc>/<originalsloc>/<p>` | `location_of_originals` | Separated by a blank line. |
| `<archdesc>/<altformavail>/<p>` | `location_of_copies` | Separated by a blank line. |
| `<archdesc>/<relatedmaterial>/<p>` or `<separatedmaterial>/<p>` | `related_materials` | First match wins; separated by a blank line. |
| `<archdesc>/<otherfindaid>/<p>` | `finding_aids` | Separated by a blank line. |
| `<archdesc>/<odd>/<p>` or `<note>/<p>` | `notes` | Pipe-joined. Bare access-point names (see the links-only authority policy in §3) are appended to this field. |
| `<archdesc>/<did>/<dao @href>` or `@xlink:href` | `iiif_manifest_url` | The first address that contains `manifest.json` or `/manifest`. Other addresses are not imported; the reconciliation report lists those that come before it, or all when none matches. See §4.4. |
| `--standard` flag | `descriptive_standard` | Applied to all descriptions. Default: `isadg`. |
| (auto-generated) | `id` | Sequential integer starting at 1 across all descriptions (fonds, then components in document order). |
| parent element's `<unitid>` | `parent_reference_code` | `null` for the root `<archdesc>`. Set to the direct parent's `reference_code` for all `<c>` / `<c01>–<c12>` elements. |

All text content fields are run through `sanitizeField` at import time: HTML tags
and attributes are stripped, `</p>` and `<br>` are converted to newlines, and HTML entities
are decoded. The `{{` and `{%` sequences are left untouched (Go template auto-escaping handles
these as plain text).

### 1.3 Component Hierarchy

Each `<c>` / `<c01>`–`<c12>` child element within `<dsc>` (or within another component)
produces one description record. The `parent_reference_code` is set to the `reference_code`
of the enclosing component, enabling `zasqua build` to derive the `children/` shards.

A component without a `<unitid>` is left out, because a description needs a
reference code. The components inside it are kept, under the nearest enclosing
component that has a code. `import-report.json` lists each component left out,
with its title and level, in `components_without_unitid`. When a component has several
`<unitid>` elements, the code is the first one without a `@localtype`, or the first with text when all have one. When the `<archdesc>`
itself has no `<unitid>`, the import stops.

**Example (AtoM c01/c02 nesting):**

```
archdesc unitid="co-ahr-f001"          → descriptions[0].reference_code = "co-ahr-f001"
  dsc
    c01 unitid="co-ahr-f001-s01"       → descriptions[1].parent_reference_code = "co-ahr-f001"
      c02 unitid="co-ahr-f001-s01-001" → descriptions[2].parent_reference_code = "co-ahr-f001-s01"
```

---

## 2. EAD3 `@level` → Canonical `description_level` Vocabulary

| EAD3 `@level` | Canonical `description_level` | Notes |
|---|---|---|
| `fonds` | `fonds` | |
| `subfonds` | `subfonds` | |
| `series` | `series` | |
| `subseries` | `subseries` | |
| `file` | `file` | |
| `recordgrp` | `file` | EAD3 synonym for file-level groupings |
| `item` | `item` | |
| `collection` | `collection` | ArchivesSpace default for resource-level records |
| `subgrp` | `subseries` | |
| `class` | `section` | AtoM convention |
| `otherlevel` | `item` (fallback) or `@otherlevel` value | When `@otherlevel` is present, its value is used directly (lowercased). If absent, defaults to `item`. |

The canonical keys are defined in `themes/base/data/standards/isadg.yaml` and used
across all standards profiles. Importers always map to these keys; display labels are
resolved at build time from the active standard profile.

---

## 3. Links-Only Authority Policy

The EAD3 adapter **never mints authority records**. It does not create new entries in
`entities.json` or `places.json`. When the site already has people and places, the import
writes them to its output unchanged, so an import into `exports/` keeps them.

### 3.1 When a link IS emitted

An `entity_link` or `place_link` record is written **only** when these conditions hold:

1. The name element inside `<controlaccess>` (`<persname>`, `<corpname>`, `<famname>` or
   `<geogname>`) carries an `@identifier` attribute.
2. The `@identifier` value matches an existing `entity_code` (for `persname`, `corpname`,
   `famname`) or `place_code` (for `geogname`) in the instance's authority files.
3. The authority files (`entities.json`, `places.json`) are in one of these folders. The
   importer uses the first one where the file has records: the output folder (`--out`),
   the site's data folder (`exports/`, or the one named by `DATA_DIR`), or the folder where
   you run the command.
4. The site's `zasqua.manifest.toml` has the module on: `entities` for people and
   organizations, `places` for places. With the module off the names stay in the notes,
   as in §3.4.

The file is copied to the output, so its records must follow the
[data contract](../data-contract.md): with the module on, a list of codes alone does not
pass the conformance check. If the file cannot be read as a list of records, the import stops and changes nothing.

### 3.2 Match key

The `@identifier` value is compared directly (string equality) against the authority code:

```
<persname identifier="ne-abc12" relator="creator">López Gutiérrez, Juan</persname>
  → entity_links: { entity_code: "ne-abc12", reference_code: "...", role: "creator",
                    name_as_recorded: "López Gutiérrez, Juan" }
```

The name as the finding aid writes it is kept in `name_as_recorded`; several `<part>`
elements are joined with commas. Every link also carries the title, dates and repository of its description. A place link has no
such field; its name is in the import report, under `access_points.carried_list`.

### 3.3 Role from `@relator`

The `role` field in `entity_links` / `place_links` is taken from the `@relator` attribute.
If `@relator` is absent, `"subject"` is used as the default for entity links and `"place"`
for geographic links.

### 3.4 Bare / unmatched names

A `<controlaccess>` element is **bare** if it carries no `@identifier`, or if its
`@identifier` does not match any authority code. Bare names are:

- **Not** added to `entity_links` or `place_links`.
- **Not** used to mint new authority records.
- **Added** to the description's `notes` field as one note in the site's language, with
  the names separated by semicolons: `Other names in the finding aid: {names}`. The text
  is `otherNames` in the `[import]` section of `i18n/`, where a site can change it.
- **Tallied** in the reconciliation report under `access_points.skipped`.

This preserves the information in the record without contaminating the authority graph
with unverified names.

---

### 3.5 Internal elements

An element with `audience="internal"` is for the staff of the repository. The importer
leaves it out with all it contains, whether it is a note, a name or a whole component, and
says how many it left out. An `<ead>` or `<archdesc>` marked this way stops the import. The
mark is ignored on the header (`<eadheader>`, `<control>`), from which only the code of
the repository is read.

---

## 4. `--standard` Flag

```
zasqua import ead3 export.xml --standard isadg
zasqua import ead3 export.xml --standard dacs
zasqua import ead3 export.xml --standard rad
```

The `--standard` value is written to `descriptive_standard` on every description record
in the output. The default is `isadg` when the flag is omitted.

`descriptive_standard` is a repository-level field in the Zasqua data model. The adapter
writes it on each description record for compatibility; archivists
should verify the value and optionally move it to `repositories.json` if their pipeline
requires repository-level standard assignment.

---

## 5. Genuinely Ambiguous Mappings

These mappings involve judgment calls that the adapter cannot resolve automatically. The
adapter follows the "surface, do not invent" principle and documents them in the
reconciliation report.

### 5.1 `<dao>` → `iiif_manifest_url`

Not all digital object links are IIIF manifests. The adapter applies this heuristic:

- If the `@href` (or `@xlink:href`) contains `/manifest.json` or `/manifest`, the URL
  is written to `iiif_manifest_url`.
- Otherwise, the URL is logged in the reconciliation report under `dialect_quirks` as
  `dao href detected (non-IIIF): {url}` and the field is left empty.

Archivists should review the import report and add non-IIIF DAO URLs to the `notes` or
`mets_url` field in the generated `descriptions.json` as appropriate.

### 5.2 Repository record completeness

EAD3's `<repository>/<corpname>` provides only a display name. The adapter creates a
minimal repository record with `id`, `code`, and `name`. The optional fields
`short_name`, `country`, and `city` (used in the UI repository landing page) must be
filled by the archivist after import by editing the generated `repositories.json` before
promoting it to `exports/`.

### 5.3 `<unitdatestructured>` → `date_start`

When `<unitdatestructured>/<daterange>` is present without a `@standarddate` attribute,
`date_start` will be empty. The adapter does not attempt to parse free-text date ranges.

---

## 6. Reconciliation Report Schema (`import-report.json`)

The adapter writes `import-report.json` to the staging directory alongside the six
contract files.

```json
{
  "format": "ead3",
  "dialect": "atom" | "archivesspace",
  "standard": "isadg",
  "descriptions_count": 3,
  "repositories_count": 1,
  "access_points": {
    "carried": 2,
    "skipped": 1,
    "skipped_list": [
      {
        "element": "persname",
        "text": "Martínez Herrera, Pedro",
        "reason": "no @identifier"
      }
    ]
  },
  "internal_elements": 0,
  "dialect_quirks": [
    "numbered component elements (c01/c02) detected — treated as <c> per EAD3 recommendation",
    "dao xlink:href detected on 1 component(s)"
  ]
}
```

| Field | Description |
|---|---|
| `format` | Always `"ead3"`. |
| `dialect` | `"atom"` if numbered `<c01>`/`<c02>` elements were detected; `"archivesspace"` if only unnumbered `<c>`. |
| `standard` | The value passed to `--standard`. |
| `descriptions_count` | Total description records written. |
| `repositories_count` | Always 1 (one repository per EAD3 export file). |
| `access_points.carried` | Number of `<controlaccess>` elements that produced an `entity_link` or `place_link` (matched `@identifier`). |
| `access_points.carried_list` | Array of `{ element, text, code, reference_code }` objects, one per linked access point, with the name as the finding aid writes it. |
| `access_points.skipped` | Number of `<controlaccess>` elements that were bare or unmatched — dropped to prose. |
| `access_points.skipped_list` | Array of `{ element, text, reason }` objects, one per skipped access point. `reason` is `"no @identifier"` or `"@identifier '{code}' not in authority file"`; the second also covers a code whose module is off. |
| `internal_elements` | Number of elements with `audience="internal"` that were left out (section 3.5). One inside another is not counted. |
| `dialect_quirks` | Array of strings noting non-standard features encountered (numbered components, non-IIIF DAOs, etc.). |

---

## 7. Security Notes

### Text content injection

All text fields from the EAD3 XML are run through `sanitizeField` from
`lib/sanitize.js` before being written to the output JSON. This strips HTML
tags, event attributes, and script elements from any untrusted markup that may appear
in EAD3 exports from third-party systems. The site's own people and places are copied as
they are, also with `--sanitize`.

### XML external entity / DOCTYPE expansion

`fast-xml-parser` does not resolve external entities or fetch external DTDs by default.
No entity-processing option is enabled in the adapter's parser configuration. This
prevents XML External Entity (XXE) and billion-laughs expansion attacks from untrusted
EAD3 files.

### False authority records from bare names

The links-only policy (§3) is the primary mitigation. The adapter explicitly tests that
bare names produce zero `entity_links` records, and the test suite asserts this via the
`ead3.test.js` fixture that includes one bare `<persname>` with no `@identifier`.

---

<!-- Version: v1.8.1 -->
