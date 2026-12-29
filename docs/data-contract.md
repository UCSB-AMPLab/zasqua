<!--
  Zasqua Data Contract v1.3 — Field Reference

  This document is the human-readable companion to the JSON Schema files
  in schemas/. It describes every field in the contract files that
  `zasqua validate --strict` enforces. The schemas are the machine-readable
  source of truth; this document is derived against them so prose and
  enforcement cannot drift.

  When the schema and prior prose disagree, the schema is authoritative.
  If you add or change a field, update the corresponding schemas/*.schema.json
  first, then update this document to match.

  Contract version: 1.3 (independent of engine package version)

  Version: v1.8.1
-->

# Zasqua Data Contract v1.3

**Zasqua data contract v1.3** is the specification for the JSON files
that a Zasqua instance consumes: six record files and three optional files
for the links between descriptions, the publisher and the vocabulary. Every importer, cataloguing system, and
data-preparation tool that feeds Zasqua must produce files conforming to
this contract. The contract is versioned independently of the
`@ucsb-ampl/zasqua` engine package version.

## Versioning

| Item | Version |
|------|---------|
| Data contract | **1.3** |
| Schema files | `schemas/*.schema.json` |
| Engine package | independent (see `package.json`) |

The contract version advances independently of the engine. A **major-version
increment** (e.g. 1.0 → 2.0) marks a breaking change: removing a required
field, changing a required field's type, or renaming a required field.
Adding new optional fields or relaxing constraints is a non-breaking change
within the same major version.

### Changes in 1.3

Every file that conforms to 1.2 conforms to 1.3, unless a record already
carried a field of its own with one of the names below and a value the 1.3
schema rejects.

- `publication_note` on descriptions: publications about or based on the
  unit of description (ISAD(G) 3.5.4), shown in the Related materials
  section.
- `date_certainty` on descriptions, and copied onto each record of
  `entity_links.json` and `place_links.json`: `approximate` or
  `uncertain`. The site marks the date "ca. …" or "… [?]" wherever it shows
  it.
- `date_start` on place links, as entity links already carried it.
- The link fields the description page reads: `name_as_recorded`,
  `honorific`, `role_note`, `sequence` and `attributes` on entity links,
  and `link_attributes` in `vocabulary.json`.
- `related_to` and `relation_certainty` on entity links: the other person
  in a relation the description records, and how the relation is known.
- `attribution_certainty` on entity links and place links: `probable` or
  `possible` when it is not certain that the description is about the
  person or place.
- `gender` on entities, and `relation_roles` and `genders` in
  `vocabulary.json`: what the site uses to write a relation as a phrase.
- `known_only_from_relation` and `qualified_name` on entities: a person
  known only through a relation, and a fuller name for one known only by a
  given name.
- `uncertainty_m` and `location_text` on places: how far from its
  coordinates a place may lie, and where it is in words when it has no
  coordinates.
- `description_links.json`, an optional file: the links between related
  descriptions, shown on the pages of both.

### Changes in 1.2

Every file that conforms to 1.1 conforms to 1.2, unless a record already
carried a field of its own named `external_ids` with a value the 1.2 schema
rejects (anything but a map of strings, integers from 0 to
9007199254740991, and nulls), or a `vocabulary.json` `authority_sources`
entry already carried fields of its own named `uri_template` or
`id_pattern` with a value the 1.2 schema rejects (anything but a string or
null).

- `external_ids` on descriptions, repositories, entities and places: one
  map of the record's identifiers in external resources (authority files,
  gazetteers), keyed by resource key. See
  [External identifiers](#external-identifiers).
- The engine reads `authority_sources` in `vocabulary.json`: it decides
  which external resources a site shows and links. Entries can carry
  `uri_template` and `id_pattern`.
- The fixed identifier fields (`viaf_id`, `wikidata_id`, `dbe_id`,
  `tgn_id`, `whg_id`, `hgis_id`) are still accepted, and read as
  `external_ids` members during 1.x. They will be removed in 2.0.

### Changes in 1.1

Every file that conforms to 1.0 conforms to 1.1.

- Two optional files: `publisher.json` and `vocabulary.json`.
- `repositories.json` records can carry the full institution record:
  display title, subtitle, images, other names, institution type,
  `contact`, the ISDIAH description and access fields, image and catalogue
  licences, funders, attribution, `home_order` and timestamps.
- Optional text fields of `repositories.json` accept null.
- `former_codes` on entities and places and `former_reference_codes` on
  descriptions list the addresses a record was published under before.
- `modified_at` (from older exports) gives way to `updated_at`, and
  `image_reproduction_text` to `attribution`. Both older fields are still
  accepted; Fisqua writes `image_reproduction_text` during the transition.

The canonical schema `$id` — the logical identifier and contract-version
namespace embedded inside each schema file — is:

```
https://ucsb-amplab.github.io/zasqua/schemas/v1.3/<file>.schema.json
```

This is not an on-disk filesystem path. The `v1.3` segment in the URL is
the `$id` identifier for the contract version, not a directory on disk.
The schema files live at `schemas/*.schema.json` in the engine repository
(flat directory, no `v1.3/` subdirectory).

## The Six Contract Files

All six files live in the `exports/` directory of your instance. All are
JSON arrays — an empty array `[]` is valid when the corresponding module
is disabled.

| File | Module | Always required |
|------|--------|----------------|
| `descriptions.json` | Core | Yes |
| `repositories.json` | Core | Yes |
| `entities.json` | Entities | No (empty array if entities disabled) |
| `entity_links.json` | Entities | No (empty array if entities disabled) |
| `places.json` | Places | No (empty array if places disabled) |
| `place_links.json` | Places | No (empty array if places disabled) |

`description_links.json` is optional: an array of links between related
descriptions. Without it, the site shows no such links.

Two further files are optional and are single JSON objects, not arrays:
`publisher.json` (the institution that publishes the site) and
`vocabulary.json` (labels for types, roles and authority sources). When they
are absent, the engine uses its own strings.

Run `zasqua validate --strict` to validate every file present against these
schemas using ajv (JSON Schema draft-07). A passing run prints
`validate schema=<file> status=pass` for each file.

---

## `descriptions.json`

**Schema:** `schemas/descriptions.schema.json`
**Type:** Array of description objects
**Module:** Core (always required)

One record per archival description (fonds, subfonds, series, file, item, etc.).
`reference_code` is the primary identifier and becomes the URL slug for the
published page.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | integer or string | Yes | Stable internal identifier, unique within the file: an integer in exports from the retired Django backend, a UUID string in exports from Fisqua. The build never depends on which. |
| `reference_code` | string | Yes | Unique identifier; becomes the URL slug (e.g. `co-ahrb-aht-009-d001`). |
| `local_identifier` | string or null | No | Institution-specific reference code per ISAD(G) 3.1.1 / DACS 2.1 ("local identifier"). Use it to preserve the archive's original code (which may contain spaces or punctuation) when `reference_code` is a slugified form. Rendered in the identity area, and shown as the item number before a leaf item's title in the collection tree. Null or an empty string shows no number. When the key is absent from a record, the tree falls back to a number parsed from `reference_code`; that fallback is deprecated and will be removed in 2.0.0. |
| `title` | string | Yes | Title of the unit of description per ISAD(G) 3.1.2. |
| `description_level` | string | Yes | Level of arrangement. Must be a canonical key from the `isadg.yaml` vocabulary (e.g. `fonds`, `series`, `item`). |
| `parent_reference_code` | string or null | Yes | `reference_code` of the parent description; `null` for top-level (fonds) descriptions. |
| `repository_code` | string | Yes | `code` of the holding repository (foreign key to `repositories.json`). |
| `country` | string | No | Country code or name; used as a search facet. |
| `date_expression` | string | No | Free-text date or date range per ISAD(G) 3.1.3 (e.g. `1573 .. 1574`). |
| `date_start` | string or null | No | ISO date string representing the start of the date range (e.g. `1573-01-01`); `null` when no date is known. Used as the chronological sort key. |
| `date_certainty` | string or null | No | How certain the date is: `approximate` when the source gives it as circa, `uncertain` when the source questions it. Null or an empty string when the date is as stated. The site shows an approximate date as "ca. 12 de marzo de 1750" and an uncertain one as "12 de marzo de 1750 [?]" (the forms are the i18n keys `dateCertainty.approximate` and `dateCertainty.uncertain`), on the description page, in the citation, in search results and in the collection tree. In METS records it is written with the EDTF signs, `1750~` and `1750?`, and explained in a `dc:description`. Other values get no mark; `zasqua validate` warns about them. |
| `children_level` | string or null | No | The description level that most of this description's published children have, as a key from the standards profiles (for example `file`, `item`, `subseries`, `collection`); `null` when it has no children. The collection tree uses it to name what the count under a container counts ("12 files"). When absent or null, the tree uses the most common `description_level` among the children it has loaded. |
| `has_children` | boolean | No | Whether the description has child descriptions in the hierarchy. The build sets it to `true` when the export has any. |
| `has_digital` | boolean | No | Whether digitized images are available for this description. |
| `scope_content` | string | No | Scope and content note per ISAD(G) 3.3.1. |
| `extent` | string | No | Extent and medium per ISAD(G) 3.1.5 (e.g. `3 boxes, 450 folios`). |
| `arrangement` | string | No | System of arrangement per ISAD(G) 3.3.4. |
| `access_conditions` | string | No | Conditions governing access per ISAD(G) 3.4.1. |
| `reproduction_conditions` | string | No | Conditions governing reproduction per ISAD(G) 3.4.2. |
| `language` | string | No | Language(s) of the material per ISAD(G) 3.4.3. |
| `location_of_originals` | string | No | Existence and location of originals per ISAD(G) 3.5.1. |
| `location_of_copies` | string | No | Existence and location of copies per ISAD(G) 3.5.2. |
| `related_materials` | string or null | No | Related units of description per ISAD(G) 3.5.3, as text: for units that are not described on this site. Descriptions on this site are linked through [`description_links.json`](#description_linksjson); the page shows both under one label, the links first. |
| `publication_note` | string or null | No | Publications about or based on the unit of description per ISAD(G) 3.5.4. Shown in the Related materials section, after related materials. Null or an empty string shows nothing. |
| `finding_aids` | string | No | Finding aids per ISAD(G) 3.4.5. |
| `notes` | string | No | General notes per ISAD(G) 3.6.1. |
| `iiif_manifest_url` | string | No | URL of the IIIF Presentation manifest for the digitized material. Enables the deep-zoom viewer when the `iiif` module is active. |
| `mets_url` | string or null | No | URL of the description's METS document, shown in the reuse section. **Engine-derived** from `[params].mets_base_url` (`${mets_base_url}/{reference_code}.xml`), so you do not need to supply it. Three-state: when `mets_base_url` is **set**, every record's link is derived from it and any supplied `mets_url` is ignored (uniform URLs); when `mets_base_url` is **unset**, a supplied `mets_url` is respected, else it defaults to `/mets/{reference_code}.xml`. A `mets_url` of null or an empty string counts as absent. |
| `creator_display` | string | No | Pre-formatted creator string (ISAD(G) 3.2.1), populated by upstream cataloging — **not** produced by `zasqua import`. Feeds METS `dc:creator`. May be a multi-value `;`-joined display string (not DC-atomic). |
| `place_display` | string | No | Pre-formatted place string, populated by upstream cataloging — not produced by `zasqua import`. Feeds METS `dc:subject`. |
| `imprint` | string | No | Publication imprint for bibliographic items, populated by upstream cataloging — not produced by `zasqua import`. Feeds METS `dc:publisher`. |
| `ocr_text` | string | No | Full-text OCR content for Pagefind indexing. Active when the `ocr` module is enabled. May contain `{{ }}` / `{% %}` template syntax — passed through unchanged. |
| `archivist_note` | string | No | Archivist's note per ISAD(G) 3.7.1 — how the description was prepared and by whom, including sources consulted. Rendered in the Control section. |
| `rules_conventions` | string | No | Rules or conventions per ISAD(G) 3.7.2 (the descriptive standard followed, e.g. ISAD(G), DACS, RAD). Rendered in the Control section. |
| `date_of_description` | string | No | Date(s) of description per ISAD(G) 3.7.3. When present, it is shown in the Control section in place of the build-derived last-modified date. |
| `modified_at` | string | No | ISO date (YYYY-MM-DD) of the last backend modification; used for per-page ETag stability. |
| `former_reference_codes` | array of strings | No | Reference codes the description was published under before, each as it appeared in the page address. The engine does not build pages for them; a deployment can redirect them to the current address. |
| `parent_id` | integer, string or null | No | Id of the parent description, in the same type as `id`; `null` for top-level descriptions. |
| `external_ids` | object | No | The record's identifiers in external resources, keyed by resource key (e.g. `{"viaf": "9776644"}`); each value a string, an integer from 0 to 9007199254740991, or null. Shown and linked as the site's list of external resources says; keys it does not name are ignored. See [External identifiers](#external-identifiers). |

---

## `repositories.json`

**Schema:** `schemas/repositories.schema.json`
**Type:** Array of repository objects
**Module:** Core (always required)

One record per archival repository. Descriptions reference repositories by
the `code` field via `repository_code`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | integer or string | Yes | Stable internal identifier, unique within the file: an integer in exports from the retired Django backend, a UUID string in exports from Fisqua. The build never depends on which. |
| `code` | string | Yes | Repository identifier (e.g. `co-ahrb`); the join key for `descriptions.repository_code`. |
| `name` | string | Yes | Full display name of the repository. |
| `short_name` | string or null | No | Abbreviated display name; falls back to `name` when absent. |
| `display_title` | string or null | No | Title shown on the repository page and its home card; falls back to `name`. |
| `subtitle` | bilingual | No | One-sentence description under the title on the repository page and the home card. A plain string, as 1.0 exports send it, is also accepted. |
| `hero_image_url` | string or null | No | Absolute URL of the image behind the repository page header and on its home card. |
| `logo_url` | string or null | No | Absolute URL of the repository's logo, shown in the identification section. |
| `other_names` | array of strings | No | Other forms of the name (ISDIAH 5.1.3–5.1.4), shown joined with commas. |
| `institution_type` | string or null | No | Type of institution (ISDIAH 5.1.5). |
| `contact` | object | No | `street_address`, `city`, `region`, `country`, `country_code` (ISO 3166-1 alpha-3), `postal_code`, `telephone`, `email`, `website`; each a string or null. The page header shows the place, the contact strip shows the website, email and telephone, and the contact block shows the address. |
| `country` | string or null | No | Country where the repository is located. Duplicates `contact.country`; read when `contact` is absent. |
| `country_code` | string or null | No | ISO 3166-1 alpha-3 code. Duplicates `contact.country_code`. |
| `city` | string or null | No | City where the repository is located. Duplicates `contact.city`; read when `contact` is absent. |
| `address` | string or null | No | Street address. Duplicates `contact.street_address`. |
| `website` | string or null | No | Website. Duplicates `contact.website`. |
| `holdings` | bilingual | No | Holdings (ISDIAH 5.3.7). Markdown. |
| `history` | bilingual | No | History of the institution (ISDIAH 5.3.1). Markdown. |
| `access` | object | No | `opening_times`, `conditions` and `accessibility`, each bilingual Markdown (ISDIAH 5.4). |
| `reproduction_services` | bilingual | No | Reproduction services (ISDIAH 5.5.2). Markdown. |
| `image_licence` | object | No | `uri` (string or null) and `label` (bilingual) of the licence of the repository's digital images. |
| `catalogue_licence` | object | No | `uri` and `label` of the licence of the repository's catalogue and descriptions. Feeds the licence line on description pages and METS `dc:rights`; without it the site states that the catalogues are freely accessible. |
| `funders` | array | No | One object per funder: `name` (string, required), `programme`, `project_id`, `url` (each a string or null). |
| `attribution` | bilingual | No | The credit line printed with the repository's images, as the exporter composes it. |
| `description_language` | string or null | No | Language of the repository record: a language code, normally ISO 639-2 (e.g. `spa`). A value the engine does not recognise is shown as the code itself. |
| `home_order` | integer or null | No | Position of the repository's card on the home page; cards without it follow, by name. |
| `created_at`, `updated_at` | string or null | No | ISO 8601 timestamps of the repository record. |
| `description_count` | integer | No | Total number of descriptions held by this repository. Used on repository landing pages. |
| `image_reproduction_text` | string or null | No | Repository-specific reproduction-rights text. Fisqua still writes it beside `attribution` while instances move to engine 1.6.0. Feeds METS `dc:rights` for that repository's **digitised** descriptions (`has_digital = true`) and stands in for `attribution` when that is absent. |
| `root_descriptions` | array | No | The `reference_code` of each description in the first column of the collection tree on the repository's page, in order. A code that `descriptions.json` does not have is left out. When absent or empty, the first column has every description of the repository without a parent. |
| `modified_at` | string or null | No | ISO date (YYYY-MM-DD) of the last backend modification, from older exports; `updated_at` takes its place. |
| `descriptive_standard` | string or null | No | The descriptive standard applied to this repository's holdings (e.g. `isadg`, `dacs`, `rad`). |
| `external_ids` | object | No | The record's identifiers in external resources, keyed by resource key (e.g. `{"viaf": "9776644"}`); each value a string, an integer from 0 to 9007199254740991, or null. Shown and linked as the site's list of external resources says; keys it does not name are ignored. See [External identifiers](#external-identifiers). |

A **bilingual** field is an object keyed by language code, for example
`{ "es": "…", "en": null }`. The engine shows the member for the site's
language; when that member is empty and another is not, it shows the other
inside an element marked with its `lang`. A field whose members are all
null or empty counts as absent, and so does any null or blank string.

---

## `entities.json`

**Schema:** `schemas/entities.schema.json`
**Type:** Array of entity objects
**Module:** Entities (optional; empty array when the `entities` module is disabled)

One record per entity authority record (ISAAR-CPF: persons, corporate bodies,
families). `entity_code` is the primary identifier and becomes the URL slug.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `entity_code` | string | Yes | Unique identifier with `ne-` prefix (e.g. `ne-da5jn`); becomes the URL slug at `/{entity_code}/`. |
| `display_name` | string | Yes | Full display name used in page titles, list cards, and graph labels. Feeds the EAC-CPF authorized `nameEntry`. |
| `entity_type` | string | Yes | Entity type: `person`, `corporate`, or `family`. Feeds EAC-CPF `entityType`. `corporate` is the contract value; the EAC-CPF exporter also accepts `corporate_body` and `corporateBody`. |
| `sort_name` | string | No | Normalized name used for alphabetical sorting (typically surname-first for persons). |
| `primary_function` | string | No | Primary function or occupation; used as a Pagefind facet. |
| `functions` | array | No | Array of function objects (`{function, count}`); displayed in the entity detail page. Each non-empty `function` feeds an EAC-CPF `function` term; counts are not exported. |
| `dates_of_existence` | string | No | Free-text dates of existence per ISAAR-CPF 5.2.1. Feeds the text of EAC-CPF `existDates`. |
| `date_earliest` | string or null | No | Earliest year of activity (YYYY or YYYY-MM-DD); used for date facets. Feeds the EAC-CPF `existDates` `standardDate`; the EAC-CPF exporter accepts an integer year as well as the string forms. |
| `date_latest` | string or null | No | Latest year of activity (YYYY or YYYY-MM-DD); used for date facets. Feeds the EAC-CPF `existDates` `standardDate`; the EAC-CPF exporter accepts an integer year as well as the string forms. |
| `surname` | string | No | Surname component of a person's name; used in structured name display. Feeds an EAC-CPF name `part` (`localType="surname"`). |
| `given_name` | string | No | Given name component; used in structured name display. Feeds an EAC-CPF name `part` (`localType="forename"`). |
| `honorific` | string | No | Title or honorific (e.g. `Don`, `Doña`); used in structured name display. Feeds an EAC-CPF name `part` (`localType="honorific"`). |
| `name_variants` | array | No | Array of name variant strings; included in Pagefind metadata. Each distinct variant feeds a further EAC-CPF `nameEntry`. |
| `history` | string | No | Biographical or administrative history per ISAAR-CPF 5.2.2. Feeds EAC-CPF `biogHist`. |
| `viaf_id` | string or null | No | VIAF identifier. Read as `external_ids.viaf` when `external_ids` lacks it; deprecated, to be removed in 2.0. |
| `wikidata_id` | string or null | No | Wikidata identifier (e.g. `Q12345`). Read as `external_ids.wikidata` when `external_ids` lacks it; deprecated, to be removed in 2.0. |
| `dbe_id` | integer or null | No | DBE (Diccionario Biográfico Español) identifier; `null` when absent. Read as `external_ids.dbe` when `external_ids` lacks it, so it is shown only when the site's list names `dbe`, which the engine's default does not; deprecated, to be removed in 2.0. |
| `modified_at` | string | No | ISO date (YYYY-MM-DD) of the last backend modification; used for per-page ETag stability. |
| `known_only_from_relation` | boolean or null | No | `true` for a person the archive knows only through a relation to someone else. Their page says which relation when the person has a link of their own with `related_to`; a link from the other person's side alone does not give it. One linked to fewer distinct descriptions than the site's `thin_record_min_descriptions` (default 2) gets no page, no entry in the entities explorer and search, and no EAC-CPF record; the descriptions still name them, without a link. |
| `qualified_name` | string or null | No | The name with what tells the person apart, for someone known only by a given name (e.g. `Juana, hija de Ana de Lugo`). Shown where the person stands alone: the page's heading and title, the explorer's cards and graphs, and search. Relation phrases and description pages keep `display_name`. |
| `gender` | string or null | No | The person's gender as recorded: a code from `genders` in `vocabulary.json` (`female`, `male`). It chooses the form of a relation phrase ("wife of", "husband of"); the page does not state it. Null when it is not recorded, or for an entity that is not a person: the phrase then takes the `unrecorded` form. |
| `former_codes` | array of strings | No | Codes the entity was published under before, each as it appeared in the page address. The engine does not build pages for them; a deployment can redirect them to the current address. |
| `external_ids` | object | No | The record's identifiers in external resources, keyed by resource key (e.g. `{"viaf": "9776644"}`); each value a string, an integer from 0 to 9007199254740991, or null. Shown and linked as the site's list of external resources says; keys it does not name are ignored. See [External identifiers](#external-identifiers). |

---

## `entity_links.json`

**Schema:** `schemas/entity_links.schema.json`
**Type:** Array of entity link objects
**Module:** Entities (optional; empty array when the `entities` module is disabled)

One row per entity appearance in a description. Many rows may share the same
`entity_code` or the same `reference_code`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `entity_code` | string | Yes | Foreign key to `entities.entity_code` (e.g. `ne-da5jn`). |
| `reference_code` | string | Yes | Foreign key to `descriptions.reference_code` (e.g. `co-ahrb-aht-009-d001`). |
| `role` | string | Yes | Role of the entity in the description (e.g. `plaintiff`, `notary`). Must match a key in the instance's role vocabulary. |
| `title` | string | No | Cached title of the description; used in entity detail page list cards without a separate fetch. |
| `date_expression` | string | No | Cached date expression from the description; displayed on list cards. |
| `date_start` | string or null | No | Cached `date_start` from the description; sorts the entity page's timeline. |
| `date_certainty` | string or null | No | Cached `date_certainty` from the description; marks the date in the timeline and the graph tooltips. Without it the date has no mark. |
| `repository_code` | string | No | Cached repository code from the description; displayed as a badge on list cards. |
| `role_raw` | string | No | The role as the description writes it. The description page shows it when, ignoring case and accents, it does not repeat the role's code or one of its labels. |
| `name_as_recorded` | string | No | The name as the description writes it. The description page shows it when it differs from the entity's display name, ignoring case and, in Latin script, accents. |
| `honorific` | string | No | An honorific the description gives the person ("don", "doña", "capitán"). |
| `role_note` | string | No | A note on the person's part in the description. |
| `sequence` | integer or null | No | The person's position among the description's links; 0 or null when unordered. On the description page, rows are ordered by role group, then by sequence (rows with one first, lowest first), then in file order. |
| `attributes` | object | No | Attributes of the person in this description, keyed by the keys `vocabulary.json` declares in `link_attributes`, each value a string or null. Keys it does not declare are not shown. |
| `related_to` | string or null | No | For a relation between two people that the description records: the `entity_code` of the other person. `role` is then a code from `relation_roles` in `vocabulary.json`, this person's part in the relation (`spouse`), and the site writes it as a phrase, "wife of Gómez de Cifuentes", when the role has an `unrecorded` form there. Without that form, the description page writes the role alone and the entity page adds the other person's name after it. When the name cannot be found, the description page writes the role alone and the entity page uses the `entity_code` as the name. The description page finds the name only when the other person has a link of their own to the description. Null, empty or absent on a link that is not a relation. |
| `relation_certainty` | string or null | No | How the relation in `related_to` is known, for this person's side of it. Null when the document states it. See [Certainty of a relation](#certainty-of-a-relation). |
| `attribution_certainty` | string or null | No | How certain it is that the description is about this person or entity: `probable` or `possible`, the less certain of the two (case and surrounding spaces are ignored). Null when the source is certain. The site writes "probable attribution" or "possible attribution" beside the name on the description page and beside the role on the entity page. When a description has several links to one person or entity, nothing is written if any of them is certain or has another value; otherwise the more certain value is used. |

### Certainty of a relation

A relation can be recorded from both sides, each a link of its own: the
wife's link names the husband in `related_to`, and the husband's names the
wife. An export may also carry one side only. `relation_certainty` belongs
to one side.

| Value | Meaning | Sign on the site |
|-------|---------|------------------|
| null | The document states the relation. | None |
| `doubtful` | The reading of the document is doubtful. | `[?]` after the phrase |
| `inferred` | The cataloguer inferred the relation; the document does not state it. | Square brackets around the phrase |
| `derived` | The document gives only the other person's role, and this one is its reciprocal. | `⇄` after the phrase |

A line under the phrases explains the signs. On the entity page, a relation
recorded in several descriptions has one line; when they differ in
certainty, the sign follows each description instead of the phrase, and
`inferred` is then written `[ ]`.

When several links record the same relation in one description, there is no
sign if any of them is stated; otherwise the first one's sign is used. Any
value not in the table is read as stated. A value on a link without
`related_to` has no sign.

For a `derived` side, the site also gives what the document says, taken
from the other person's links to the same description whose `related_to`
names this person. One of the two roles has to name the other as its
`inverse` in `relation_roles` of `vocabulary.json` (a pair in which each
names the other is preferred), the other person's role needs an
`unrecorded` form in the site's language, and those links, combined by the
rule above, have to be stated or `doubtful`. Otherwise the sign says only
that the role is reciprocal, as it does on an entity-page line whose
descriptions give different wordings.

---

## `places.json`

**Schema:** `schemas/places.schema.json`
**Type:** Array of place objects
**Module:** Places (optional; empty array when the `places` module is disabled)

One record per geographic authority record. `place_code` is the primary
identifier and becomes the URL slug.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | integer or string | Yes | Stable internal identifier, unique within the file: an integer in exports from the retired Django backend, a UUID string in exports from Fisqua. The build never depends on which. |
| `place_code` | string | Yes | Unique identifier with `nl-` prefix (e.g. `nl-qfsbu`); becomes the URL slug at `/{place_code}/`. |
| `display_name` | string | Yes | Display name used in page titles, markers, and list cards. Feeds the Linked Places `title` and first, cited name. |
| `label` | string | No | Short name of the place. Feeds a further Linked Places name when it differs from `display_name`. |
| `place_type` | string or null | No | Place type (e.g. `city`, `administrative_division`, `region`, `country`, `geographical_feature`, `river`, `other`). Feeds Linked Places `types`: the term comes from the `place_types` entry in `vocabulary.json` when it gives an external URI, and otherwise from the engine's Getty AAT concepts for `city`, `river` and `region`. A type found in neither is not exported, and a place without a type has no `types`. |
| `fclass` | string or null | No | GeoNames feature class: one of `A`, `H`, `L`, `P`, `R`, `S`, `T`. `zasqua places` writes it to Linked Places `fclasses`; a place without one is written with no `fclasses`, and a place with any other value is skipped with a warning. |
| `latitude` | number or null | No | WGS 84 latitude; `null` for places without known coordinates. Places without coordinates are valid — the map skips them. Feeds the Linked Places Point geometry, which is `null` when both coordinates are. |
| `longitude` | number or null | No | WGS 84 longitude; `null` for places without known coordinates. Feeds the Linked Places Point geometry. |
| `uncertainty_m` | number or null | No | Radius in meters, above 0, of the circle the place lies within, around its coordinates; `null` when none is recorded. The place page draws the circle on its map and writes the radius after the coordinates; the places explorer writes it in the marker's tooltip. It is shown in kilometers, to one decimal below 10 km and never as less than 1 km ("± 1.5 km", "± 40 km"). Above 10 km the map shows the circle without a marker. Ignored for a place without coordinates. |
| `location_text` | string or null | No | Where the place is, in words, for a place whose coordinates are not known. The place page shows it in place of the map. Ignored for a place with coordinates. |
| `country_code` | string or null | No | ISO 3166-1 alpha-2 or alpha-3 country code; the place page shows the country's name in the site's language. Not yet exported; would feed Linked Places `ccodes` when populated. |
| `name_variants` | array | No | Array of name variant strings; included in Pagefind metadata. Each distinct variant feeds a further Linked Places name. |
| `wikidata_id` | string or null | No | Wikidata identifier (e.g. `Q12345`). Read as `external_ids.wikidata` when `external_ids` lacks it; deprecated, to be removed in 2.0. |
| `tgn_id` | string or null | No | Getty Thesaurus of Geographic Names identifier. Read as `external_ids.tgn` when `external_ids` lacks it; deprecated, to be removed in 2.0. |
| `whg_id` | string or null | No | World Historical Gazetteer identifier. Read as `external_ids.whg` when `external_ids` lacks it; deprecated, to be removed in 2.0. |
| `hgis_id` | string or null | No | HGIS de las Indias identifier. Read as `external_ids.hgis` when `external_ids` lacks it, so it is shown only when the site's list names `hgis`, which the engine's default does not; deprecated, to be removed in 2.0. |
| `modified_at` | string | No | ISO date (YYYY-MM-DD) of the last backend modification; used for per-page ETag stability. |
| `former_codes` | array of strings | No | Codes the place was published under before, each as it appeared in the page address. The engine does not build pages for them; a deployment can redirect them to the current address. |
| `external_ids` | object | No | The record's identifiers in external resources, keyed by resource key (e.g. `{"viaf": "9776644"}`); each value a string, an integer from 0 to 9007199254740991, or null. Shown and linked as the site's list of external resources says; keys it does not name are ignored. See [External identifiers](#external-identifiers). |

The Linked Places `when` comes from the dated descriptions linked to the
place in `place_links.json` (their `date_start` and `date_expression`). Every
place is written as its own file; `index.json`, the LPF-conformant corpus for
bulk ingest, holds only the places that carry a `when`. A place no dated
description mentions has neither a `when` nor a citation year, so its own
file is not a conformant LPF record, and it is left out of `index.json`. The
contract carries no language for place names, so a name declares a
`lang` only when the deployer sets `places_language` in `hugo.toml`.

---

## `place_links.json`

**Schema:** `schemas/place_links.schema.json`
**Type:** Array of place link objects
**Module:** Places (optional; empty array when the `places` module is disabled)

One row per place mention in a description.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `place_code` | string | Yes | Foreign key to `places.place_code` (e.g. `nl-qfsbu`). Note: join is on `place_code`, not `id`. |
| `reference_code` | string | Yes | Foreign key to `descriptions.reference_code` (e.g. `co-ahrb-aht-009-d001`). |
| `title` | string | No | Cached title of the description; used in place detail page list cards. |
| `date_expression` | string | No | Cached date expression from the description; displayed on list cards. |
| `date_start` | string or null | No | Cached `date_start` from the description; sorts the place page's timeline. |
| `date_certainty` | string or null | No | Cached `date_certainty` from the description; marks the date in the timeline. Without it the date has no mark. |
| `repository_code` | string | No | Cached repository code; displayed as a badge on list cards. |
| `role` | string | No | Optional role of the place in the description (mapped to the place role vocabulary). |
| `attribution_certainty` | string or null | No | How certain it is that the description is about this place: `probable` or `possible`, the less certain of the two (case and surrounding spaces are ignored). Null when the source is certain. The site writes "probable attribution" or "possible attribution" beside the name on the description page and beside the role on the place page. When a description has several links to one place, nothing is written on the description page if any of them is certain or has another value; otherwise the more certain value is used. The place page marks each link by its own value. |

---

## `description_links.json`

**Schema:** `schemas/description_links.schema.json`
**Type:** Array of description link objects
**Module:** Core (optional)

One row per pair of related descriptions. A link has no direction: each
description's page lists the other one, by title and reference code, in the
related units of description (ISAD(G) 3.5.3).

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `a` | string | Yes | `reference_code` of one of the two descriptions. |
| `b` | string | Yes | `reference_code` of the other. |

A producer writes each pair once, with the code that sorts first as `a`, both
codes compared by code unit (JavaScript's default sort), and the array sorted
by `a`, then `b`. It writes no pair of a description with itself, and only
pairs whose two descriptions are in `descriptions.json`. The engine does not
depend on the order: it counts a repeated pair once, whichever way round,
skips a pair of a description with itself, and leaves out a pair naming a
code that `descriptions.json` lacks, about which `zasqua validate` warns.
Keys other than `a` and `b` are ignored.

---

## `publisher.json`

**Schema:** `schemas/publisher.schema.json`
**Type:** Object
**Optional**

The institution that publishes the site. The footer, the colophon and the
description pages read it; without it they use the engine's own strings.

| Field | Type | Description |
|-------|------|-------------|
| `federation` | string or null | Code of the publishing federation in the cataloguing system (e.g. `example`). |
| `legal_name` | string or null | Legal name, used in the footer copyright line and the colophon. |
| `display_name` | string or null | Short name; the alt text of the publisher's logo. |
| `tax_id` | string or null | Tax identifier as it should be printed (e.g. `NIT 000.000.000-0`). |
| `location` | string or null | City and country as printed in the colophon. |
| `website` | string or null | Website; the link of the publisher's logo. |
| `email` | string or null | Contact address shown in the colophon. |
| `logo_url` | string or null | Absolute URL of the logo shown in the footer and the colophon. |
| `description` | bilingual | Paragraph about the publisher in the colophon. |
| `terms_of_use` | bilingual | Terms of use in the colophon's licence section. |
| `privacy` | bilingual | Privacy statement in the colophon. |
| `takedown` | bilingual | How to request that content be taken down. |
| `citation_template` | object | `site` and `record`, each bilingual: templates for citing the site and a record. Both are Markdown; the engine renders them first and fills the placeholders afterwards, so a field value appears as written, even if it contains asterisks or HTML. Placeholders: `{title}`, `{date}`, `{reference_code}`, `{repository}`, `{url}`, `{site}`, `{version}`, `{year}`. Without a template the citation section is not shown. |
| `credits` | array | In display order, one object per credit: `name` (string, required), `role` (required: `partner`, `funder`, `developer` or `host`), `url` and `logo_url` (each a string or null). |

In the record template, `{title}`, `{date}`, `{reference_code}` and `{repository}` are the record's title, date, reference code and repository (display title, else name), and `{url}` is the record page's address. In the site template those four are left as written and `{url}` is the site's address. In both, `{site}` is the site title, `{version}` the `version` setting in `hugo.toml`, and `{year}` the year of the build. A placeholder the engine does not know is left as written.

---

## `vocabulary.json`

**Schema:** `schemas/vocabulary.schema.json`
**Type:** Object of arrays
**Optional**

Labels for the controlled values that the record files use as codes. Every
entry has a `label` (bilingual, except in `relation_roles`, where each
language has several forms). An entry that is no longer recommended
carries `"deprecated": true`; approved entries omit the member. A deprecated
value is still labelled wherever a record uses it.

| Array | Key | Further fields |
|-------|-----|----------------|
| `entity_types` | `code` | — |
| `place_types` | `code` | `external` (optional): `uri` of the equivalent concept in an external vocabulary, with `scheme` and `label`, each a string or null. |
| `role_groups` | `code` | `order` (integer): position of the group on entity pages. |
| `entity_roles` | `code` | `group`: the `code` of a role group, or null. Roles without a group are listed after the grouped ones. |
| `place_roles` | `code` | — |
| `relation_roles` | `code` | `label` (forms by language), `connector`, `inverse`, `group`. See [Relation roles](#relation-roles). |
| `genders` | `code` | — |
| `link_attributes` | `key` | `order` (number or null): position among a person's attributes on the description page (attributes without one follow, in file order); `hide_when_group` (a relation role group, or null): the attribute is not shown on a row that carries a relation in that group. The description page shows an attribute only when this array declares its key. |
| `authority_sources` | `key` | `url_template` (a URL with `{id}`, or null for a resource the site records without linking), `uri_template` (optional: the linked-data URI with `{id}`, when it differs from `url_template`), `id_pattern` (optional: a regular expression a whole identifier must match before the EAC-CPF and Linked Places records link it), `applies_to` (array of record kinds: `entity`, `place`, `description`, `repository`). See [External identifiers](#external-identifiers). |

The engine uses these labels in place of its bundled ones, entry by entry.
It keeps its own label for a code the file leaves out and for an entry
whose label is empty in every language. The role filters on entity pages
are grouped by each role's `group` and ordered by each group's `order`; a
role without a `group` member is left in the engine's group for it. The
engine's own groups are a small neutral default (kinship and legal
representation), so a deployment names its groups here. Relation roles join
the group their `relation_roles` entry names; the filters count a link that
carries `related_to` apart from a document role with the same code.
`otros` names the group of roles without a group; a role with
`group: "otros"` counts as having no group, and a `role_groups` entry with
the code `otros` sets only that group's heading, never its position.
`authority_sources` is applied to the engine's list of external resources
as [External identifiers](#external-identifiers) describes.

### Relation roles

A relation role is one person's part in a relation to another person. An
entity link that carries `related_to` has one as its `role`. The site
writes it as a phrase made of a form of the label, the connector and the
other person's name: "wife" + "of" + "Gómez de Cifuentes".

```json
{
  "code": "spouse",
  "label": {
    "en": { "female": "wife", "male": "husband", "unrecorded": "spouse" },
    "es": { "female": "esposa", "male": "esposo", "unrecorded": "cónyuge" }
  },
  "connector": { "en": "of", "es": "de" },
  "inverse": "spouse",
  "group": "kinship"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `label` | object | For each language, the forms of the label: one per code in `genders`, `unrecorded` for a person whose gender is not recorded, and optionally `alone`, for the role without a name after it ("person with a guarantor"). A missing gender form is replaced by `unrecorded`, and so is a missing `alone`. A role without an `unrecorded` form in any language is never written as a phrase. |
| `connector` | object | For each language, the word between the form and the name ("of", "for", "by"). Without one, the name follows the form directly. |
| `inverse` | string or null | The code of the other person's role: `parent` for `child`. It need not be mutual: `curador` gives `ward`, and `ward` gives `tutor`. Used to find what the document says for a `derived` relation; see [Certainty of a relation](#certainty-of-a-relation). |
| `group` | string or null | The `code` of a role group, under which the entity page lists the relation and its filter. |

The forms and the connector of a phrase are always taken from one
language: the site's or, when it has no `unrecorded` form, another
language that has one.

`genders` lists the codes that `gender` on entities may hold, each with a
label. Without the array, the engine reads `female` and `male`. The site
does not show these labels.

---

## External identifiers

A record names its identifiers in external resources (authority files and
gazetteers such as VIAF or the Getty Thesaurus of Geographic Names) in one
map, `external_ids`, keyed by resource key:

```json
"external_ids": { "viaf": "9776644", "geonames": 3686110 }
```

Each value is a string, an integer or null. An integer must lie between 0
and 9007199254740991, the largest integer JavaScript reads without changing
it; a larger identifier, or one with leading zeros, must be written as a
string. The engine writes integers as written; a number that is not such
an integer (a fraction, a negative number, or one too large to be read
exactly) counts as absent, with a warning. A null, empty or
whitespace-only value counts as absent. All four record files
(descriptions, repositories, entities, places) accept the member.

**The list of external resources.** Which resources a site shows, how each
is labelled and where an identifier links come from a list the engine
builds in three steps:

1. The engine's default, `themes/base/data/external_resources.yaml`:

   | Key | Label | Address | Record kinds |
   |-----|-------|---------|--------------|
   | `viaf` | VIAF | `https://viaf.org/viaf/{id}` | entity |
   | `wikidata` | Wikidata | `https://www.wikidata.org/wiki/{id}` | entity, place |
   | `lcnaf` | LCNAF (Library of Congress) | `https://id.loc.gov/authorities/names/{id}` | entity |
   | `ulan` | ULAN | `https://vocab.getty.edu/page/ulan/{id}` | entity |
   | `tgn` | TGN | `https://vocab.getty.edu/page/tgn/{id}` | place |
   | `geonames` | GeoNames | `https://www.geonames.org/{id}` | place |
   | `whg` | WHG | `https://whgazetteer.org/places/{id}/detail` | place |

   Wikidata, LCNAF, ULAN, TGN and GeoNames have a separate `uri_template`
   for the EAC-CPF and Linked Places records (for example
   `http://vocab.getty.edu/tgn/{id}`), and every entry has an
   `id_pattern`. The entries also serve as examples of the shape for a
   site's own list.
2. The `authority_sources` array of `vocabulary.json`.
3. The `external_resources` tables of `hugo.toml` `[params]`, for a site
   whose export carries no vocabulary or that changes it:

   ```toml
   [[params.external_resources]]
   key = "tgn"
   label = { en = "Getty TGN", es = "TGN de Getty" }
   url_template = "https://vocab.getty.edu/tgn/{id}"
   applies_to = ["place"]
   ```

Each step is applied over the one before, entry by entry, matched by `key`.
A field the entry gives replaces the earlier value, and a field it omits
keeps it. `applies_to` is replaced as a whole, so `applies_to = []` turns a
resource off. A key the earlier steps lack is added; it needs `applies_to`
to be shown anywhere. The order follows the latest step that names a key:
the `hugo.toml` keys in their order, then the `vocabulary.json` keys it does
not name, in theirs, then the default's remaining keys, so a deployment's
list sets the order of the resources it names. A null or empty
`url_template` keeps the resource but shows its identifiers without a link,
and gives no EAC-CPF or Linked Places link (TOML has no null, so in
`hugo.toml` the empty string stands for it). A label with no member that
is a non-empty string, a template without `{id}`, an `id_pattern` that is not a valid
regular expression and an `applies_to` that is not a list count as
omitted. Entries marked `deprecated` are shown and linked like any other.
Keys are case-sensitive, and a list in which two keys differ only in case
(`viaf` and `VIAF`) is refused: the build stops with an error that names
both.

**Addresses.** The identifier replaces `{id}` in a template
percent-encoded: every character other than the letters A–Z and a–z,
the digits, `-`, `.`, `_`, `~`, `/` and `:` is written as `%` and two
hexadecimal digits for each byte of its UTF-8 form, and a space as
`%20`. An identifier such as `A&B#42` therefore stays one value
(`A%26B%2342`) instead of adding a query parameter and a fragment.
Slashes and colons are kept, because they are legal in a path and in a
query, and the resolvers of ARKs, Handles and DOIs expect them as
written (`ark:/12345/x1`).

**Where identifiers appear.** The entity, place, description and repository
pages show, in list order, one row per resource that applies to the
record's kind and for which the record has an identifier: a link, or the
label and the identifier unlinked when the resource has no `url_template`.
The label is the member for the site's language, else `en`, else `es`, else
the first other member alphabetically; only a non-empty string counts, and
a label with none shows the key. The EAC-CPF relations take their labels
the same way. A page shows no section when there is none.
The places explorer's authority filter counts the same rows.
`zasqua eac` writes an identity relation and `zasqua places` a `closeMatch`
link for each linked identifier, to the resource's `uri_template`, else its
`url_template`; an identifier that does not match the resource's
`id_pattern` is left out with a warning. A key in `external_ids` that the
list does not name is ignored everywhere.

**Fields from earlier exports.** During contract 1.x, a record whose
`external_ids` lacks one of the keys `viaf`, `dbe`, `wikidata`, `tgn`,
`whg` or `hgis`, or gives it null or a blank value, is read from the
contract 1.1 field of that name (`viaf_id`, `dbe_id`, `wikidata_id`,
`tgn_id`, `whg_id`, `hgis_id`), so exports written before `external_ids`
keep their links. Other `<key>_id` fields are never read as identifiers.
The fallback will be removed in 2.0.

---

## Conformance and Validation

```
# Default validate: key+type pre-pass + manifest check + i18n bundle
zasqua validate

# Strict validate: all of the above plus full JSON Schema (draft-07) pass
zasqua validate --strict
```

The `--strict` pass validates every file in `exports/` against the
corresponding schema in `schemas/`. Conformance errors are printed as:

```
validate schema=descriptions.schema.json status=fail error="/0/reference_code must be string"
```

A non-zero exit code means the data does not conform and the build should
not proceed.

---

## Cross-File Constraints

The data the curator prepares must satisfy the following referential integrity
constraints. Enforcing these constraints — ensuring that every cross-file
reference resolves before data reaches Zasqua — is the responsibility of the
importer or curator upstream. Zasqua publishes faithfully and does not resolve
cross-file references; `zasqua validate` performs per-file key-and-type
checking plus JSON Schema (`--strict`) validation only. It does NOT enforce
cross-file foreign keys; it warns about codes in `description_links.json`
that `descriptions.json` lacks.

The curator must ensure:

- Every `repository_code` in `descriptions.json` matches a `code` in
  `repositories.json`.
- Every `entity_code` in `entity_links.json` matches an `entity_code`
  in `entities.json` (when entities are enabled).
- Every `place_code` in `place_links.json` matches a `place_code`
  in `places.json` (when places are enabled).
- Every `reference_code` in `entity_links.json` and `place_links.json`
  matches a `reference_code` in `descriptions.json`.
