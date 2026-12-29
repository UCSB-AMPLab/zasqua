/**
 * Entity Detail Page Controller (`/{entity_code}/`)
 *
 * Drives the entity detail page. Renders the intro sentence,
 * timeline view, and the per-entity "Red de conexiones" graph view
 * for a single focal entity. The graph view is a companion to
 * `infinite-bipartite-explorer.js` but centred on a fixed focal
 * entity rather than an explorer canvas the user can drag across.
 *
 * Pipeline context (build-time inputs):
 *   - `/data/entity-links/{entity_code}.json` — the focal shard
 *     listing every description that links to this entity.
 *   - `/data/doc-entities/{entity_code}.json` — a reference_code →
 *     [entity_codes] map for every document linked to the focal,
 *     consumed by `preCheckExpandable`, `checkExpandable`, and
 *     `expandDocument` for O(1) synchronous doc→entity lookups.
 *     Replaces the per-doc Pagefind round-trips used pre-v1.0.0:
 *     those stretched to 20–45 s on prod for large-focal entities
 *     because each check cost one Cloudflare/R2 RTT and ran
 *     serially.
 *   - `/data/entity-index.json` — one record per entity carrying
 *     display_name, entity_type, and linked_description_count.
 *     `expandDocument` reads an expanded entity's label, type, and
 *     linked count from this structured index (fetched once, memoized),
 *     keyed by entity_code.
 *
 *   - `/data/document-relations.json` — every relation between two people
 *     of the site, under the document that records it
 *     (document-relations.js, loaded before this file). Clicking a person
 *     or a document in the graph lights the paths person–document–person
 *     of its relations (relation-paths.js), adding the related people who
 *     are not in the graph, and lists the relations under the canvas
 *     (relation-panel.js). Nothing joins two people directly.
 *
 * i18n / single-source: the role-label table, role-group
 * accordion headers, and entity-type labels are NOT hardcoded here —
 * they are read from data-role-labels / data-role-group-labels /
 * data-entity-type-labels on #entity-intro (sourced from ui.yaml), and
 * every user-facing string is read from the #entity-intro data-i18n
 * blob with no Spanish fallback, so display copy lives only in the
 * locale bundles and never in this file. The entity-type for the focal
 * graph node resolves from the stable data-entity-type-raw CODE rather
 * than mapping localized badge text, which keeps it locale-invariant.
 * Numbers, plurals and dates follow the page's <html lang> through
 * Intl: "March 15, 1723" under en-US, "15 de marzo de 1723" under
 * es-CO. Role-group membership and order are read from
 * data-role-groups, with the module's roleGroups array as the fallback
 * when the attribute is absent.
 *
 * Load order: after relations.js, whose phrase helpers the timeline
 * cards use, document-relations.js, relation-paths.js and
 * relation-panel.js.
 *
 * @version v1.8.1
 */

// Render-time vocabulary read from data attributes on #entity-intro
// (data-role-labels, data-role-group-labels, data-entity-type-labels)
// and the app-label strings from its data-i18n blob. Populated once on
// DOMContentLoaded by _initEntityVocab() so the module-level timeline
// helpers (renderTimeline / renderTimelineEntry / formatDate) and the
// in-closure graph functions all read from a single source. Spanish is
// never hardcoded in this file — display copy lives only in the locale bundles.
var _entityRoleLabels = Object.create(null);       // role code → display label
var _entityRoleGroupLabels = Object.create(null);  // group id → display label
var _entityTypeLabels = Object.create(null);       // entity_type code → display label
var _entityI18n = {};             // app-label blob
// The timeline card's vocabulary: relation code → {byGender, unrecorded,
// connector, lang} for the relation phrase; the declared link attributes
// as [{key, label, lang}] in display order; the entity's gender code.
var _entityRelationForms = Object.create(null);
// The standalone label of each relation role, for a role without forms
var _entityRelationLabels = Object.create(null);
var _entityLinkAttributes = [];
var _entityGender = '';
// The entity's bare display name, which the sign of a derived relation quotes
var _entityName = '';

// Role groups, in display order, with the role codes each holds (display
// labels come from _entityRoleGroupLabels, keyed by these group IDs).
// _initEntityVocab replaces this list with data-role-groups, which the
// template builds from data/vocab/role-groups.yaml and the export's
// vocabulary.json. The array below is used only when the attribute is
// absent, as under a template override that leaves it out, and must stay
// equal to data/vocab/role-groups.yaml (tests/role-groups-parity.test.js).
var roleGroups = [
  { id: 'kinship', members: ['spouse', 'heir'] },
  { id: 'legal_representation', members: ['attorney', 'guardian', 'executor'] }
];

// Colours come from the theme tokens through theme-colors.js, which the
// layout shell loads first; the grey stands in if a layout omits it.
var themeColor = window.zasquaThemeColor || function () { return '#888'; };
var themeFont = window.zasquaThemeFont || function () { return 'sans-serif'; };

// Entity colours by type (shared with graph)
var entityColors = {
  person: themeColor('graph-person'),
  corporate_body: themeColor('graph-corporate'),
  corporate: themeColor('graph-corporate'),
  family: themeColor('graph-corporate')
};
var graphColors = {
  document: themeColor('graph-document'),
  documentHover: themeColor('graph-document-hover'),
  documentDimmed: themeColor('graph-document-dimmed'),
  entityDimmed: themeColor('graph-entity-dimmed'),
  nodeFill: themeColor('graph-node-fill'),
  link: themeColor('graph-link')
};
var pathColors = { path: themeColor('graph-person'), halo: graphColors.nodeFill, document: graphColors.documentHover };

// All grouped role values (for detecting roles in no group, which are
// listed under 'otros'). Rebuilt whenever roleGroups is replaced.
var groupedRoles = new Set();
function _indexGroupedRoles() {
  groupedRoles = new Set();
  for (var _gi = 0; _gi < roleGroups.length; _gi++) {
    for (var _mi = 0; _mi < roleGroups[_gi].members.length; _mi++) {
      groupedRoles.add(roleGroups[_gi].members[_mi]);
    }
  }
}
_indexGroupedRoles();

// label-map:start
// A code → label map read from a data-*-labels attribute. The map has no
// prototype, so a code such as "constructor" or "toString" finds no
// inherited value and `labels[code] || code` falls back to the code. Only
// string values are kept; a missing or malformed attribute gives an empty
// map.
function parseLabelMap(raw) {
  var map = Object.create(null);
  if (!raw) return map;
  var parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return map; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return map;
  Object.keys(parsed).forEach(function (key) {
    if (typeof parsed[key] === 'string') map[key] = parsed[key];
  });
  return map;
}
// label-map:end

// role-counts:start
// Role codes are compared in lowercase everywhere: in the counts, the
// filters and the label lookups, as in the vocab partial, which lowercases
// the export's role codes and group ids. roleCode gives that form ('' for
// a link without a role).
function roleCode(role) {
  return role ? String(role).trim().toLowerCase() : '';
}

// The key a link is filtered and counted under: its role code, or
// "rel:<code>" when the link carries `related_to`, so a relation is kept
// apart from a document role with the same code (the vocab partial lists
// relation roles in the groups that way). '' for a link without a role.
function roleKey(link) {
  var r = roleCode(link && link.role);
  if (!r) return '';
  return link.related_to ? 'rel:' + r : r;
}

// The label of a role key from a code → label map: a relation code the
// vocabulary does not declare reads as its bare code, never as "rel:<code>".
function roleKeyLabel(labels, key) {
  if (labels[key]) return labels[key];
  return key.indexOf('rel:') === 0 ? key.slice(4) : key;
}

// The number of links for each role key; links without a role are
// skipped. The map has no prototype, so a role code such as
// "constructor" is counted like any other.
function countRoles(links) {
  var counts = Object.create(null);
  for (var i = 0; i < links.length; i++) {
    var r = roleKey(links[i]);
    if (!r) continue;
    counts[r] = (counts[r] || 0) + 1;
  }
  return counts;
}
// role-counts:end

// timeline-card:start
// relationPhraseParts, firstUpper, hasOwn and dateSortKey come from
// relations.js, which the page loads first.
// The timeline draws one card per description, holding the entity's links
// to it in shard order; the first link gives the date and the title. With
// a role filter on, a card is drawn when one of its links passes it, and
// then shows every link, so the card reads the same under any filter.
function timelineCards(links, activeRoles) {
  var byRef = new Map();
  var order = [];
  for (var i = 0; i < links.length; i++) {
    var ref = links[i] && links[i].reference_code;
    if (!ref) continue;
    if (!byRef.has(ref)) { byRef.set(ref, []); order.push(ref); }
    byRef.get(ref).push(links[i]);
  }
  var filtering = activeRoles && activeRoles.size > 0;
  var cards = [];
  for (var j = 0; j < order.length; j++) {
    var cardLinks = byRef.get(order[j]);
    if (filtering && !cardLinks.some(function (l) { return activeRoles.has(roleKey(l) || 'unknown'); })) continue;
    cards.push({ reference_code: order[j], first: cardDescription(cardLinks), links: cardLinks });
  }
  return cards;
}

// The description's fields for a card, each from the first of its links
// that has it: the export copies them onto every link, but each is
// optional.
var CARD_FIELDS = ['title', 'date_expression', 'date_start', 'date_certainty'];
function cardDescription(cardLinks) {
  var out = { reference_code: cardLinks[0].reference_code };
  CARD_FIELDS.forEach(function (field) {
    for (var i = 0; i < cardLinks.length; i++) {
      var v = cardLinks[i][field];
      if (v !== null && v !== undefined && String(v).trim() !== '') { out[field] = v; return; }
    }
  });
  return out;
}

// The number of distinct descriptions among an entity's links.
function descriptionCount(links) {
  var seen = Object.create(null);
  var n = 0;
  for (var i = 0; i < links.length; i++) {
    var ref = links[i] && links[i].reference_code;
    if (ref && !seen[ref]) { seen[ref] = true; n++; }
  }
  return n;
}

// What a card shows, gathered from its links, each value once: the role
// keys for the badges, one relation phrase per role and other party, the
// certainty of each phrase, the names as written (on the card), and in the fold the honorifics, the
// attribute values by key, the roles as written and the notes. The shard
// leaves out what repeats the display name or the role.
function timelineCardFields(card, forms, gender, siteLang) {
  var out = { keys: [], phrases: [], names: [], honorifics: [], attributes: Object.create(null), rolesAsWritten: [], notes: [] };
  var seenPhrase = Object.create(null);
  var linksByPhrase = Object.create(null);
  var push = function (list, value) {
    var v = value === null || value === undefined ? '' : String(value).trim();
    if (v && list.indexOf(v) === -1) list.push(v);
  };
  card.links.forEach(function (link) {
    var key = roleKey(link);
    if (key && out.keys.indexOf(key) === -1) out.keys.push(key);
    if (link.related_to && link.related_name) {
      var id = roleCode(link.role) + '\u0000' + link.related_to;
      (linksByPhrase[id] = linksByPhrase[id] || []).push(link);
      if (!seenPhrase[id]) {
        var parts = relationPhraseParts(forms, roleCode(link.role), gender, link.related_name, siteLang);
        if (parts) {
          seenPhrase[id] = true;
          parts.code = link.related_to;
          parts.id = id;
          // The other party has no page to link to
          if (link.related_no_page) parts.unlinked = true;
          out.phrases.push(parts);
        }
      }
    }
    push(out.names, link.name_as_recorded);
    push(out.honorifics, link.honorific);
    push(out.rolesAsWritten, link.role_raw);
    push(out.notes, link.role_note);
    var attrs = link.attributes;
    if (attrs && typeof attrs === 'object') {
      Object.keys(attrs).forEach(function (k) {
        if (!hasOwn(out.attributes, k)) out.attributes[k] = [];
        push(out.attributes[k], attrs[k]);
      });
    }
  });
  // How certain it is that the description is about this entity: nothing
  // when a link is certain, else the surer value. As attributionOf in
  // scripts/enrichment/relation-certainty.js.
  var values = card.links.map(function (l) { return String(l.attribution_certainty || '').trim().toLowerCase(); });
  if (values.every(function (v) { return v === 'probable' || v === 'possible'; })) {
    out.attribution = values.indexOf('probable') !== -1 ? 'probable' : 'possible';
  }
  // The certainty of each phrase, over the card's links that record it
  out.phrases.forEach(function (p) {
    var merged = mergeCertainty(linksByPhrase[p.id]);
    if (merged.certainty) {
      p.certainty = merged;
      p.relatedName = linksByPhrase[p.id][0].related_name;
    }
    delete p.id;
  });
  return out;
}
// timeline-card:end

// Read the render-time vocabulary + app-label blob off #entity-intro.
// Called once on DOMContentLoaded before any render runs.
function _initEntityVocab() {
  var introEl = document.getElementById('entity-intro');
  if (!introEl) return;
  _entityRoleLabels = parseLabelMap(introEl.dataset.roleLabels);
  _entityRoleGroupLabels = parseLabelMap(introEl.dataset.roleGroupLabels);
  _entityTypeLabels = parseLabelMap(introEl.dataset.entityTypeLabels);
  _entityRelationLabels = parseObjectMap(introEl.dataset.relationLabels);
  try { _entityI18n = JSON.parse(introEl.dataset.i18n || '{}'); } catch (e) {}
  try {
    var forms = JSON.parse(introEl.dataset.relationForms || '{}');
    if (forms && typeof forms === 'object' && !Array.isArray(forms)) {
      _entityRelationForms = Object.create(null);
      Object.keys(forms).forEach(function (k) { _entityRelationForms[k] = forms[k]; });
    }
  } catch (e) {}
  try {
    var attrs = JSON.parse(introEl.dataset.linkAttributes || '[]');
    if (Array.isArray(attrs)) _entityLinkAttributes = attrs.filter(function (a) { return a && a.key && a.label; });
  } catch (e) {}
  _entityGender = introEl.dataset.gender || '';
  _entityName = introEl.dataset.name || '';
  if (introEl.dataset.roleGroups) {
    try {
      var groups = JSON.parse(introEl.dataset.roleGroups);
      if (Array.isArray(groups)) {
        roleGroups = groups.filter(function (g) {
          return g && typeof g.id === 'string' && Array.isArray(g.members);
        });
        _indexGroupedRoles();
      }
    } catch (e) {}
  }
}

// CLDR plural selection helper — chooses the one/other form from a
// {one, other} sub-table and substitutes the {count} token with the
// locale-formatted number. Returns '' if the dict is missing (blob-only,
// no Spanish fallback).
var _entityPr = null;
function _entityPlural(dict, n) {
  if (!dict || typeof dict !== 'object') return '';
  if (!_entityPr) {
    _entityPr = new Intl.PluralRules(_pageLocale());
  }
  var form = dict[_entityPr.select(n)] || dict.other || '';
  return form.replace('{count}', _getEntityFmt().format(n));
}

// Number formatter in the page's language — initialised on first use so
// document.documentElement is available. Shared by all functions in this
// file via closure.
var _entityFmt = null;

function _getEntityFmt() {
  if (!_entityFmt) {
    _entityFmt = new Intl.NumberFormat(_pageLocale());
  }
  return _entityFmt;
}

document.addEventListener('DOMContentLoaded', async function() {
  var timelineEl = document.getElementById('entity-timeline');
  if (!timelineEl) return;

  var entityCode = timelineEl.dataset.entityCode;
  if (!entityCode) return;

  // Initialise locale-aware formatters now that DOM is ready
  _getEntityFmt();

  // Read the render-time vocabulary + app-label blob off #entity-intro
  // before any render runs — single source, no hardcoded Spanish.
  _initEntityVocab();

  // Doc-entities sidecar map: reference_code → [entity_codes]. Populated
  // by the parallel fetch below and consulted by `preCheckExpandable`,
  // `checkExpandable`, and `expandDocument` for O(1) expandability
  // resolution. Declared at the top of the scope so the graph-view
  // closures can see it.
  var docEntitiesMap = {};

  var links;
  // Fetch the entity-links shard + doc-entities sidecar in parallel.
  // The sidecar is optional (graph still renders without it; every doc
  // node just falls back to hollow), so a fetch failure on the sidecar
  // is non-fatal, and it is not fetched when the template leaves the graph
  // out because the entities_graph module is off. The entity-links shard is
  // mandatory.
  var hasGraph = !!document.getElementById('entity-graph-frame');
  var linksPromise = fetch('/data/entity-links/' + entityCode + '.json')
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  var docEntitiesPromise = !hasGraph ? {} : fetch('/data/doc-entities/' + entityCode + '.json')
    .then(function (res) { return res.ok ? res.json() : {}; })
    .catch(function () { return {}; });
  try {
    var fetched = await Promise.all([linksPromise, docEntitiesPromise]);
    links = fetched[0];
    docEntitiesMap = fetched[1] || {};
  } catch (err) {
    console.error('[entity] Failed to load shard:', err);
    timelineEl.innerHTML = '<p class="text-stone-500 text-sm">' + escapeHtml(_entityI18n.shardError || '') + '</p>';
    return;
  }

  if (!links.length) {
    timelineEl.innerHTML = '<p class="text-stone-500 text-sm">' + escapeHtml(_entityI18n.noLinkedDescriptions || '') + '</p>';
    var viewToggle = document.getElementById('entity-view-toggle');
    if (viewToggle) viewToggle.style.display = 'none';
    return;
  }

  // State
  var activeRoles = new Set();
  var currentView = 'timeline';
  var graphInstance = null;

  // Initial render
  renderTimeline(timelineEl, links, activeRoles);
  buildIntro(links);
  buildRoleFilters(links);
  wireToggleButtons();

  // Auto-switch to graph if ?vista=red
  if (hasGraph && new URLSearchParams(window.location.search).get('vista') === 'red') {
    setTimeout(function() { switchView('graph'); }, 0);
  }

  // --- Intro sentence with view links ---

  // intro-views:start
  // The views the sentence links to, in order
  function introViews(withGraph) {
    return withGraph ? ['timeline', 'graph'] : ['timeline'];
  }
  // intro-views:end

  function buildIntro(allLinks) {
    var introEl = document.getElementById('entity-intro');
    if (!introEl) return;

    var entityType = (introEl.dataset.entityType || '').toLowerCase();
    var code = introEl.dataset.entityCode;
    // One description with several of the entity's links counts once,
    // as the timeline draws it once
    var count = descriptionCount(allLinks);

    // Build intro sentence: focalIntro is a {one, other} pair carrying
    // {type} and {count}; the plural helper picks the form and fills the count
    var text = _entityPlural(_entityI18n.focalIntro, count)
      .replace('{type}', escapeHtml(entityType));

    introEl.innerHTML = text;

    // "una línea de tiempo" and "una red" links
    var viewText = { timeline: _entityI18n.viewTimeline, graph: _entityI18n.viewGraph };
    introViews(hasGraph).forEach(function(view, i) {
      if (i) introEl.appendChild(document.createTextNode(', '));
      var link = document.createElement('button');
      link.type = 'button';
      link.className = 'entity-view-link' + (view === currentView ? ' active' : '');
      link.textContent = viewText[view] || '';
      link.dataset.view = view;
      link.addEventListener('click', function() { switchView(view); });
      introEl.appendChild(link);
    });

    introEl.appendChild(document.createTextNode(_entityI18n.sep || ''));

    // "un filtro en el sistema de búsquedas" link
    var searchLink = document.createElement('a');
    searchLink.className = 'entity-view-link';
    searchLink.href = '/buscar/?entidad=' + encodeURIComponent(code);
    searchLink.textContent = _entityI18n.viewSearch || '';
    introEl.appendChild(searchLink);

    introEl.appendChild(document.createTextNode(_entityI18n.tail || ''));
  }

  // --- Segmented control ---

  function wireToggleButtons() {
    var toggleEl = document.getElementById('entity-view-toggle');
    if (!toggleEl) return;
    var btns = toggleEl.querySelectorAll('.entity-toggle-btn');
    btns.forEach(function(btn) {
      btn.addEventListener('click', function() {
        switchView(btn.dataset.view);
      });
    });
  }

  function switchView(view) {
    if (view === currentView) return;
    currentView = view;

    // Update prose link styles
    var viewLinks = document.querySelectorAll('.entity-view-link[data-view]');
    viewLinks.forEach(function(link) {
      link.classList.toggle('active', link.dataset.view === view);
    });

    // Update segmented control styles
    var toggleBtns = document.querySelectorAll('.entity-toggle-btn[data-view]');
    toggleBtns.forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.view === view);
    });

    var timelineFrame = document.getElementById('entity-timeline-frame');
    var graphFrame = document.getElementById('entity-graph-frame');

    if (view === 'timeline') {
      timelineFrame.style.display = '';
      graphFrame.style.display = 'none';
      renderTimeline(timelineEl, links, activeRoles);
    } else {
      timelineFrame.style.display = 'none';
      graphFrame.style.display = '';
      renderGraph(links, activeRoles);
    }
  }

  // --- Role filters (collapsible role-group accordion) ---

  function buildRoleFilters(allLinks) {
    var filtersEl = document.getElementById('entity-role-filters');
    if (!filtersEl) return;

    // Count roles from all links
    var roleCounts = countRoles(allLinks);

    // Build visible groups (only those with at least one role present in data)
    var visibleGroups = [];
    for (var gi = 0; gi < roleGroups.length; gi++) {
      var group = roleGroups[gi];
      var members = [];
      for (var mi = 0; mi < group.members.length; mi++) {
        var role = group.members[mi];
        if (roleCounts[role] > 0) {
          members.push({ role: role, count: roleCounts[role] });
        }
      }
      if (members.length === 0) continue;
      members.sort(function(a, b) { return b.count - a.count; });
      var total = 0;
      for (var ti = 0; ti < members.length; ti++) total += members[ti].count;
      visibleGroups.push({ id: group.id, label: _entityRoleGroupLabels[group.id] || group.id, members: members, total: total });
    }

    // Collect ungrouped roles (present in data but not in any group)
    var otrosMembers = [];
    var allRoles = Object.keys(roleCounts);
    for (var oi = 0; oi < allRoles.length; oi++) {
      var or_ = allRoles[oi];
      if (!groupedRoles.has(or_) && roleCounts[or_] > 0) {
        otrosMembers.push({ role: or_, count: roleCounts[or_] });
      }
    }
    if (otrosMembers.length > 0) {
      otrosMembers.sort(function(a, b) { return b.count - a.count; });
      var otrosTotal = 0;
      for (var oti = 0; oti < otrosMembers.length; oti++) otrosTotal += otrosMembers[oti].count;
      var otrosId = 'otros';
      visibleGroups.push({ id: otrosId, label: _entityRoleGroupLabels[otrosId] || otrosId, members: otrosMembers, total: otrosTotal });
    }

    if (visibleGroups.length === 0) { filtersEl.innerHTML = ''; return; }

    var wrap = document.createElement('div');
    wrap.className = 'focal-role-facet';

    // Header with title and clear button
    var header = document.createElement('div');
    header.className = 'focal-role-facet-header';

    var title = document.createElement('span');
    title.className = 'focal-role-facet-title';
    title.textContent = _entityI18n.filterByRole || '';
    header.appendChild(title);

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'focal-role-facet-clear';
    // Short-form "Clear" — ui.clearShort (shared sort/clear vocab,
    // distinct from the long "Limpiar filtros" → search.clearFilters).
    // Read blob-only off #entity-intro, no Spanish fallback.
    clearBtn.textContent = _entityI18n.clearShort;
    clearBtn.style.display = activeRoles.size > 0 ? '' : 'none';
    clearBtn.addEventListener('click', function() {
      activeRoles = new Set();
      applyFilters();
      buildRoleFilters(allLinks);
    });
    header.appendChild(clearBtn);
    wrap.appendChild(header);

    // Build each group
    for (var vgi = 0; vgi < visibleGroups.length; vgi++) {
      (function(grp) {
        var groupEl = document.createElement('div');
        groupEl.className = 'focal-role-group';

        var groupHeader = document.createElement('div');
        groupHeader.className = 'focal-role-group-header';

        // Group-level checkbox: tri-state (all/some/none)
        var allChecked = grp.members.every(function(m) { return activeRoles.has(m.role); });
        var someChecked = grp.members.some(function(m) { return activeRoles.has(m.role); });

        var groupCheckbox = document.createElement('input');
        groupCheckbox.type = 'checkbox';
        groupCheckbox.className = 'focal-role-group-checkbox';
        groupCheckbox.checked = allChecked;
        groupCheckbox.indeterminate = someChecked && !allChecked;
        groupCheckbox.addEventListener('click', function(e) { e.stopPropagation(); });
        groupCheckbox.addEventListener('change', function() {
          if (groupCheckbox.checked) {
            for (var ci = 0; ci < grp.members.length; ci++) activeRoles.add(grp.members[ci].role);
          } else {
            for (var ci = 0; ci < grp.members.length; ci++) activeRoles.delete(grp.members[ci].role);
          }
          applyFilters();
          buildRoleFilters(allLinks);
        });
        groupHeader.appendChild(groupCheckbox);

        var groupLabel = document.createElement('span');
        groupLabel.className = 'focal-role-group-label';
        groupLabel.textContent = grp.label;
        groupHeader.appendChild(groupLabel);

        var groupCount = document.createElement('span');
        groupCount.className = 'focal-role-group-count';
        groupCount.textContent = '(' + _getEntityFmt().format(grp.total) + ')';
        groupHeader.appendChild(groupCount);

        var chevron = document.createElement('span');
        chevron.className = 'focal-role-group-chevron';
        // Expand group if any of its members are active
        var expanded = someChecked;
        chevron.textContent = expanded ? '\u2212' : '+';
        groupHeader.appendChild(chevron);

        // Toggle expand/collapse on header click
        groupHeader.addEventListener('click', function() {
          var isExpanded = groupEl.classList.toggle('is-expanded');
          chevron.textContent = isExpanded ? '\u2212' : '+';
        });

        // All groups collapsed on load, unless a member is active
        if (expanded) groupEl.classList.add('is-expanded');

        groupEl.appendChild(groupHeader);

        // Member checkboxes
        var memberList = document.createElement('div');
        memberList.className = 'focal-role-group-members';
        for (var mbi = 0; mbi < grp.members.length; mbi++) {
          (function(m) {
            var optLabel = document.createElement('label');
            optLabel.className = 'focal-role-option';

            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = m.role;
            cb.checked = activeRoles.has(m.role);
            cb.addEventListener('change', function() {
              if (cb.checked) {
                activeRoles.add(m.role);
              } else {
                activeRoles.delete(m.role);
              }
              applyFilters();
              buildRoleFilters(allLinks);
            });
            optLabel.appendChild(cb);

            var text = document.createElement('span');
            text.className = 'focal-role-option-label';
            text.textContent = roleKeyLabel(_entityRoleLabels, m.role);
            optLabel.appendChild(text);

            var cnt = document.createElement('span');
            cnt.className = 'focal-role-option-count';
            cnt.textContent = '(' + _getEntityFmt().format(m.count) + ')';
            optLabel.appendChild(cnt);

            memberList.appendChild(optLabel);
          })(grp.members[mbi]);
        }
        groupEl.appendChild(memberList);

        wrap.appendChild(groupEl);
      })(visibleGroups[vgi]);
    }

    filtersEl.innerHTML = '';
    filtersEl.appendChild(wrap);
  }

  function applyFilters() {
    if (currentView === 'timeline') {
      renderTimeline(timelineEl, links, activeRoles);
    } else {
      renderGraph(links, activeRoles);
    }
  }

  // --- Graph view ---

  // Graph state persists across re-renders
  var graphNodes = new Map();  // id → node object
  var graphEdges = [];         // { source, target, role }
  var nodeNeighbours = new Map();  // id → Set of neighbour ids
  var nodeLinks = new Map();       // id → Set of link objects
  var shardCache = new Map();  // entity_code → links array
  var peopleLoaded = new Set(); // entity codes whose two files have been read
  var graphBuild = 0;          // raised each time renderGraph replaces the graph
  var relations = null;        // the site's relations by document, once loaded
  var selection = null;        // relationSelection() of what is selected
  var selectionSeq = 0;        // raised by each selection, so a late step can tell it was overtaken
  var labelPlaces = null;      // where the last frame put the lit names
  var charge = null;           // the layout's forces, set again when a selection changes them
  var linkDistance = null;

  // Setting an accessor marks the canvas for redraw; force-graph stops
  // drawing once the layout has cooled.
  function repaintGraph() {
    if (graphInstance) graphInstance.linkCurvature(graphInstance.linkCurvature());
  }

  function nodeOf(id) { return graphNodes.get(id); }
  function hasDocument(id) { return graphNodes.has(id) && graphNodes.get(id).type === 'document'; }

  function relationVocab() {
    return { forms: _entityRelationForms, labels: _entityRelationLabels, lang: _pageLocale() };
  }

  function documentDate(doc) {
    var date = doc && (doc.date || doc.date_expression);
    return date ? markDate(formatDate(date), doc.date_certainty) : '';
  }

  // The radius of a node in screen pixels; its dot grows with the zoom
  function nodeRadius(node, scale) {
    return node.type === 'document' ? RELATION_DOC_RADIUS + 4 : Math.sqrt(2) * 2.5 * scale;
  }

  // Entity index, fetched once and memoized. /data/entity-index.json
  // carries display_name, entity_type, and linked_description_count per
  // entity (emitted by scripts/precompute-links.js) — the fields an
  // expanded-entity node needs, keyed by entity_code. One index fetch
  // serves every expansion.
  var entityIndexPromise = null;
  var entityIndexMap = null;
  function loadEntityIndex() {
    if (entityIndexPromise) return entityIndexPromise;
    entityIndexPromise = fetch('/data/entity-index.json')
      .then(function (res) {
        if (!res.ok) throw new Error('entity-index.json HTTP ' + res.status);
        return res.json();
      })
      .then(function (records) {
        var map = new Map();
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if (r && r.entity_code) map.set(r.entity_code, r);
        }
        entityIndexMap = map;
        return map;
      })
      .catch(function () {
        // Do not memoize a failed load: clear the promise so a later expansion
        // refetches. A transient fetch failure must not permanently blank
        // expanded-entity metadata for the page session; entityIndexMap stays
        // null so callers keep retrying through loadEntityIndex().
        entityIndexPromise = null;
        return new Map();
      });
    return entityIndexPromise;
  }

  function renderGraph(allLinks, activeFilters) {
    var canvas = document.getElementById('entity-graph-canvas');
    if (!canvas) return;

    graphBuild++;
    // The selection goes with the graph being replaced
    clearSelection();

    var filtered = filterLinks(allLinks, activeFilters);

    if (filtered.length === 0) {
      canvas.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#78716c;font-size:0.875rem">' + escapeHtml(_entityI18n.graphEmpty || '') + '</div>';
      if (graphInstance) { graphInstance._destructor && graphInstance._destructor(); graphInstance = null; }
      return;
    }

    // Reset graph data
    graphNodes.clear();
    graphEdges = [];

    // Central entity node. Read the entity-type CODE from the stable
    // data-entity-type-raw attribute (person / corporate_body / family)
    // rather than mapping the localized badge text, which keeps it
    // locale-invariant. Colours/type labels key off the code.
    var introEl = document.getElementById('entity-intro');
    var mappedType = (introEl && introEl.dataset.entityTypeRaw) || 'person';
    var entityNameEl = document.querySelector('.detail-title');

    graphNodes.set(entityCode, {
      id: entityCode,
      type: 'entity',
      label: entityNameEl ? entityNameEl.textContent.trim() : entityCode,
      entityType: mappedType,
      color: entityColors[mappedType] || entityColors.person
    });

    // Document nodes from this entity's links. A document's title and date
    // come from any of its links, as on its timeline card.
    var linksByDocument = new Map();
    allLinks.forEach(function (l) {
      if (!linksByDocument.has(l.reference_code)) linksByDocument.set(l.reference_code, []);
      linksByDocument.get(l.reference_code).push(l);
    });
    for (var i = 0; i < filtered.length; i++) {
      var link = filtered[i];
      if (!graphNodes.has(link.reference_code)) {
        var shown = cardDescription(linksByDocument.get(link.reference_code));
        shown.role = link.role;
        graphNodes.set(link.reference_code, documentNode(shown));
        graphEdges.push({ source: entityCode, target: link.reference_code, role: link.role });
      }
      var docNode = graphNodes.get(link.reference_code);
      var key = roleKey(link);
      if (key && docNode.roleKeys && docNode.roleKeys.indexOf(key) === -1) docNode.roleKeys.push(key);
    }

    rebuildForceGraph(canvas);
  }

  // A document's node from a link to it
  function documentNode(link) {
    return {
      id: link.reference_code,
      type: 'document',
      label: link.title || link.reference_code,
      date: link.date_expression || '',
      date_certainty: link.date_certainty || '',
      date_start: link.date_start || null,
      role: link.role || '',
      // Every role key this entity has in the document, for the panel
      roleKeys: [],
      expandable: null,  // null = unchecked, true/false after lookup
      color: graphColors.document
    };
  }

  function rebuildAdjacency() {
    nodeNeighbours.clear();
    nodeLinks.clear();
    for (var i = 0; i < graphEdges.length; i++) {
      var edge = graphEdges[i];
      for (var nid of [edge.source, edge.target]) {
        if (!nodeNeighbours.has(nid)) nodeNeighbours.set(nid, new Set());
        if (!nodeLinks.has(nid)) nodeLinks.set(nid, new Set());
      }
      nodeNeighbours.get(edge.source).add(edge.target);
      nodeNeighbours.get(edge.target).add(edge.source);
      nodeLinks.get(edge.source).add(edge);
      nodeLinks.get(edge.target).add(edge);
    }
  }

  function rebuildForceGraph(canvas) {
    canvas.innerHTML = '';

    var nodes = Array.from(graphNodes.values());
    var edges = graphEdges.map(function(e) { return Object.assign({}, e); });

    rebuildAdjacency();

    var highlightedNodes = new Set();
    var highlightedLinks = new Set();

    if (graphInstance) { graphInstance._destructor && graphInstance._destructor(); }

    var width = canvas.clientWidth || 600;
    var height = canvas.clientHeight || 480;

    // Canvas labels use the font the page computes for the graph's
    // container, since a canvas does not inherit CSS fonts.
    var labelFont = themeFont(canvas);

    graphInstance = new ForceGraph(canvas)
      .width(width)
      .height(height)
      .graphData({ nodes: nodes, links: edges })
      .nodeId('id')
      .nodeLabel(function(node) {
        if (node.type === 'entity') {
          return '<strong>' + escapeHtml(node.label) + '</strong>';
        }
        var label = '<strong>' + escapeHtml(node.label) + '</strong>';
        if (node.date) label = escapeHtml(markDate(formatDate(node.date), node.date_certainty)) + '<br>' + label;
        return label;
      })
      .nodeVal(function(node) { return node.type === 'entity' ? 2 : 0.3; })
      .nodeRelSize(2.5)
      .nodeCanvasObjectMode(function() { return 'replace'; })
      .nodeCanvasObject(function(node, ctx, globalScale) {
        var r = Math.sqrt(node.type === 'entity' ? 2 : 0.3) * 2.5;
        // What a selection fades stays faded; without one, hovering a node
        // dims all but its neighbours
        var lit = hasLitPaths(selection);
        var dimmed = !lit && highlightedNodes.size > 0 && !highlightedNodes.has(node.id);
        ctx.globalAlpha = relationNodeOpacity(selection, node, nodeNeighbours.get(node.id));

        if (node.type === 'document' && selection && relationNodeLit(selection, node)) {
          drawLitDocument(node, ctx, globalScale, pathColors);
        } else if (node.type === 'document') {
          // Filled = has connections to other entities (pre-checked or already expanded)
          var neighbours = nodeNeighbours.get(node.id);
          var entityNeighbourCount = 0;
          if (neighbours) neighbours.forEach(function(nid) {
            var n = graphNodes.get(nid);
            if (n && n.type === 'entity') entityNeighbourCount++;
          });
          var filled = entityNeighbourCount > 1 || node.expandable === true;

          var hovered = !lit && highlightedNodes.has(node.id);
          var docColor = dimmed ? graphColors.documentDimmed : hovered ? graphColors.documentHover : node.color;

          ctx.beginPath();
          ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
          if (filled) {
            ctx.fillStyle = docColor;
            ctx.fill();
          } else {
            ctx.fillStyle = graphColors.nodeFill;
            ctx.fill();
            ctx.strokeStyle = docColor;
            ctx.lineWidth = 1.2 / globalScale;
            ctx.stroke();
          }
        } else {
          // Entity node: filled circle + label. The names of a lit
          // selection are written over every node, after them all.
          if (selection && selection.id === node.id) drawSelectedRing(node, r * globalScale, ctx, globalScale, pathColors);
          ctx.beginPath();
          ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
          ctx.fillStyle = dimmed ? graphColors.entityDimmed : node.color;
          ctx.fill();

          var show = !lit && (globalScale > 1.2 || highlightedNodes.has(node.id));
          if (show) {
            var fontSize = 10 / globalScale;
            ctx.font = 'bold ' + fontSize + 'px ' + labelFont;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = highlightedNodes.has(node.id) ? '#333' : '#777';
            ctx.fillText(node.label, node.x, node.y + r + 1);
          }
        }
        ctx.globalAlpha = 1;
      })
      .linkColor(function(link) {
        var state = relationLinkState(selection, link);
        if (state) return state === 'lit' ? pathColors.path : state === 'own' ? graphColors.link : graphColors.documentDimmed;
        if (highlightedLinks.has(link)) return '#888';
        if (highlightedNodes.size > 0) return 'rgba(0,0,0,0.03)';
        return graphColors.link;
      })
      .linkWidth(function(link) {
        var state = relationLinkState(selection, link);
        if (state) return state === 'lit' ? RELATION_LINK_WIDTH : 0.8;
        return highlightedLinks.has(link) ? 2 : 0.8;
      })
      .enableNodeDrag(true)
      .enableZoomInteraction(true)
      .cooldownTime(5000)
      .d3AlphaDecay(0.02)
      .d3VelocityDecay(0.3)
      .onNodeHover(function(node) {
        canvas.style.cursor = node ? 'pointer' : '';
        highlightedNodes.clear();
        highlightedLinks.clear();
        if (node) {
          highlightedNodes.add(node.id);
          var neighbours = nodeNeighbours.get(node.id);
          if (neighbours) neighbours.forEach(function(n) { highlightedNodes.add(n); });
          var nLinks = nodeLinks.get(node.id);
          if (nLinks) nLinks.forEach(function(l) { highlightedLinks.add(l); });
        }
        repaintGraph();
      })
      .onNodeClick(function(node) {
        if (!node) return;
        graphInstance.centerAt(node.x, node.y, 400);
        selectNode(node);
      })
      .onNodeDragEnd(function(node) { node.fx = node.x; node.fy = node.y; })
      // The lit names are written over the nodes
      .onRenderFramePost(function(ctx, globalScale) {
        if (!hasLitPaths(selection)) return;
        labelPlaces = drawRelationLabels(ctx, globalScale, {
          selection: selection, nodeOf: nodeOf, radiusOf: nodeRadius, dateOf: documentDate,
          wordsOf: function(records) { return relationWords(relations, records, relationVocab()); },
          font: labelFont, colors: pathColors, places: labelPlaces
        });
      });

    // The people and documents of a lit path get room for their names
    charge = function(node) {
      return hasLitPaths(selection) && relationNodeLit(selection, node) ? -320 : -20;
    };
    linkDistance = function(link) {
      return relationLinkState(selection, link) === 'lit' ? RELATION_LINK_DISTANCE : 20;
    };
    graphInstance.d3Force('charge').strength(charge);
    graphInstance.d3Force('link').distance(linkDistance).strength(0.5);

    // Zoom to fit early so the graph doesn't start as a distant speck
    setTimeout(function() {
      if (graphInstance) graphInstance.zoomToFit(0, 30);
    }, 300);

    // Resize
    new ResizeObserver(function() {
      if (graphInstance && canvas.clientWidth > 0) {
        graphInstance.width(canvas.clientWidth).height(canvas.clientHeight);
      }
    }).observe(canvas);

    // Pre-check which documents have expandable connections
    preCheckExpandable();
  }

  function preCheckExpandable() {
    // Synchronous resolution from the pre-loaded doc-entities sidecar.
    // For each doc node whose expandability hasn't been resolved, look
    // up its linked entity codes and mark `expandable = true` iff at
    // least one of those entities isn't already in the graph. Replaces
    // the prior serialised Pagefind round-trip loop whose wall time
    // scaled linearly with CDN latency × doc count.
    graphNodes.forEach(function(node) {
      if (node.type !== 'document' || node.expandable !== null) return;
      var codes = docEntitiesMap[node.id];
      if (!codes || codes.length === 0) {
        node.expandable = false;
        return;
      }
      node.expandable = false;
      for (var j = 0; j < codes.length; j++) {
        if (!graphNodes.has(codes[j])) { node.expandable = true; break; }
      }
    });
  }

  // --- Selection ---

  // Selects a node of the graph: lights the paths of its relations, adds
  // the related people who are missing, and shows it in the panel under
  // the canvas.
  async function selectNode(node) {
    var seq = ++selectionSeq;
    // Another person's files name the documents of their relations and the
    // entities in them
    var loaded = await Promise.all([
      loadDocumentRelations(),
      node.type === 'entity' && node.id !== entityCode ? loadPerson(node.id) : null
    ]);
    if (seq !== selectionSeq) return;
    relations = loaded[0];
    labelPlaces = null;
    selection = relationSelection(relations, node.type, node.id, null, hasDocument);
    showPanel(node);
    await lightSelection();
    // Fewer people are left to expand once the related ones are added
    if (seq === selectionSeq && node.type === 'document') showPanel(node);
  }

  function clearSelection() {
    selectionSeq++;
    selection = null;
    labelPlaces = null;
    var panel = document.getElementById('entity-graph-panel');
    if (panel) { panel.innerHTML = ''; panel.hidden = true; }
    applyLayout();
  }

  // Leaves one path lit, or all of them for null. A document the graph
  // does not have is added first, and the people through it.
  async function pickRelation(node, path) {
    var ref = path && path.split('\u0000')[0];
    var added = ref && !graphNodes.has(ref);
    // Whatever was still loading is overtaken
    selectionSeq++;
    if (added) {
      var doc = documentOf(node.id, ref);
      graphNodes.set(ref, documentNode(Object.assign({ reference_code: ref }, doc)));
      graphEdges.push({ source: node.id, target: ref, role: '' });
      syncGraph(node.id);
    }
    selection = relationSelection(relations, node.type, node.id, path, hasDocument);
    labelPlaces = null;
    var seq = selectionSeq;
    if (added || !relationLinksDrawn(relations, selection, nodeNeighbours)) {
      await lightSelection();
      // Fewer people are left to expand
      if (seq === selectionSeq && node.type === 'document') showPanel(node);
    } else repaintGraph();
    return seq;
  }

  // Adds the people of the lit paths who are not in the graph and spreads
  // the paths. Someone without a page is not a node of the graph.
  async function lightSelection() {
    var current = selection;
    var seq = selectionSeq;
    if (hasLitPaths(current)) {
      var index = entityIndexMap || await loadEntityIndex();
      if (seq !== selectionSeq) return;
      current.docs.forEach(function(ref) {
        var linked = nodeNeighbours.get(ref);
        current.people.forEach(function(code) {
          if (!current.links.has(relationLinkKey(ref, code)) || (linked && linked.has(code))) return;
          if (!graphNodes.has(code) && !addEntityNode(code, index)) return;
          graphEdges.push({ source: code, target: ref, role: '' });
        });
        syncGraph(ref);
      });
      completeLinks();
      resolveExpandable();
    }
    applyLayout();
    var graph = graphInstance;
    if (!graph) return;
    var zoom = Math.min(graph.zoom(), 1.5);
    frameRelationView(graph, function() {
      var canvas = document.getElementById('entity-graph-canvas');
      if (graph !== graphInstance || seq !== selectionSeq || !canvas) return null;
      return relationView(selection, nodeOf, canvas.clientWidth, canvas.clientHeight, zoom);
    });
  }

  // Gives the lit paths their room in the layout. d3 reads a force's
  // distances and strengths when they are set, not on each tick.
  function applyLayout() {
    if (!graphInstance || !charge) return;
    graphInstance.d3Force('charge').strength(charge);
    graphInstance.d3Force('link').distance(linkDistance);
    graphInstance.d3ReheatSimulation();
    repaintGraph();
  }

  // --- Panel under the canvas ---

  // A document's title and dates by reference code: its node's, or the
  // links of the person whose relations are listed.
  function documentOf(person, ref) {
    var node = graphNodes.get(ref);
    if (node) return { title: node.label, date: node.date, date_certainty: node.date_certainty, date_start: node.date_start };
    var shard = person === entityCode ? links : shardCache.get(person) || [];
    return shard.find(function(l) { return l.reference_code === ref; }) || null;
  }

  function panelOptions(node) {
    return {
      data: relations,
      vocab: relationVocab(),
      strings: { heading: _entityI18n.cardRelations, certainty: _entityI18n.certainty },
      picked: selection && selection.picked,
      onPick: function(path) { pickRelation(node, path); },
      docOf: function(ref) { return documentOf(node.id, ref); },
      dateOf: documentDate,
      onDocument: async function(ref) {
        if (!graphNodes.has(ref)) {
          var seq = await pickRelation(node, relationPathKey((relations.byPerson.get(node.id) || []).find(function(r) { return r.doc === ref; })));
          if (seq !== selectionSeq) return;
        }
        selectNode(graphNodes.get(ref));
      }
    };
  }

  function showPanel(node) {
    var panel = document.getElementById('entity-graph-panel');
    if (!panel) return;
    redrawPanel(panel, panel.dataset.shown === node.id && !panel.hidden, function() { drawPanel(panel, node); });
    panel.dataset.shown = node.id;
  }

  function drawPanel(panel, node) {
    var html = node.type === 'document' ? documentPanelHtml(node) : entityPanelHtml(node);
    panel.innerHTML = html;
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'selected-entity-close entity-graph-panel-close';
    close.setAttribute('aria-label', _entityI18n.deselect || '');
    close.textContent = '\u2715';
    close.addEventListener('click', clearSelection);
    panel.appendChild(close);
    var list = node.type === 'document'
      ? documentRelationsElement(node.id, panelOptions(node))
      : personRelationsElement(node.id, panelOptions(node));
    if (list) panel.appendChild(list);
    if (node.type === 'document') appendExpand(panel, node);
    panel.hidden = false;
  }

  function entityPanelHtml(node) {
    // Count the documents in the graph shared with the central entity
    var neighbours = nodeNeighbours.get(node.id);
    var central = nodeNeighbours.get(entityCode);
    var sharedDocs = 0;
    if (neighbours) neighbours.forEach(function(nid) {
      var n = graphNodes.get(nid);
      if (n && n.type === 'document' && central && central.has(nid)) sharedDocs++;
    });

    // Central entity name
    var centralNode = graphNodes.get(entityCode);
    var centralName = centralNode ? centralNode.label : entityCode;

    var html = '';
    html += '<div class="graph-tooltip-role">' + escapeHtml(_entityTypeLabels[node.entityType] || node.entityType) + '</div>';
    html += '<div class="graph-tooltip-name"><a href="/' + escapeHtml(node.id) + '/">' + escapeHtml(node.label) + '</a></div>';
    html += '<div class="graph-tooltip-ref">' + escapeHtml(node.id) + '</div>';
    if (sharedDocs > 0 && node.id !== entityCode) {
      // entity.sharedDocsSentence {one,other} — tokens {name} {count}.
      var _shared = _entityPlural(_entityI18n.sharedDocsSentence, sharedDocs)
        .replace('{name}', escapeHtml(centralName));
      html += '<div class="graph-tooltip-actions">';
      html += _shared;
      html += '</div>';
    }
    var totalLinked = node.linkedCount || 0;
    var otherDocs = totalLinked - sharedDocs;
    if (otherDocs > 0 && node.id !== entityCode) {
      // entity.connectedOtherDocs {one,other} — {type} resolved from the
      // type-labels attr by CODE (lowercased to match the mid-sentence
      // Spanish wording "Esta {type} …"), {count} from PluralRules.
      var _typeWord = (_entityTypeLabels[node.entityType] || node.entityType || '').toLowerCase();
      var _other = _entityPlural(_entityI18n.connectedOtherDocs, otherDocs)
        .replace('{type}', escapeHtml(_typeWord));
      html += '<div class="graph-tooltip-actions">';
      html += _other;
      html += '<a href="/' + escapeHtml(node.id) + '/?vista=red" class="graph-tooltip-btn">' + escapeHtml(_entityI18n.openInExplorer || '') + '</a>';
      html += '</div>';
    }

    return html;
  }

  function documentPanelHtml(node) {
    var html = '';
    if (node.date) {
      html += '<div class="graph-tooltip-date">' + escapeHtml(markDate(formatDate(node.date), node.date_certainty)) + '</div>';
    }
    // The roles towards other people are in the list of relations
    var roles = (node.roleKeys || []).filter(function (k) { return k.indexOf('rel:') !== 0; });
    if (roles.length) {
      html += '<div class="graph-tooltip-role">' + escapeHtml(roles.map(function (k) { return roleKeyLabel(_entityRoleLabels, k); }).join(', ')) + '</div>';
    }
    html += '<div class="graph-tooltip-name"><a href="/' + escapeHtml(node.id.replace(/[?#]/g, '')) + '/">' + escapeHtml(node.label) + '</a></div>';
    html += '<div class="graph-tooltip-ref">' + escapeHtml(node.id) + '</div>';

    return html;
  }

  // The number of entities a document would add, and the button that adds
  // them.
  function appendExpand(panel, node) {
    var count = checkExpandable(node.id);
    if (!count) return;
    var actions = document.createElement('div');
    actions.className = 'graph-tooltip-actions';
    // graph.connectedToSite {one,other} — {count} via PluralRules.
    var span = document.createElement('span');
    span.textContent = _entityPlural(_entityI18n.connectedToSite, count) + ' ';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'graph-tooltip-btn';
    btn.textContent = _entityI18n.expand || '';
    btn.addEventListener('click', async function() {
      btn.textContent = _entityI18n.loading || '';
      btn.disabled = true;
      var build = graphBuild;
      await expandDocument(node.id);
      // Something else may have been selected while the data was fetched
      if (build === graphBuild && selection && selection.id === node.id) showPanel(node);
    });
    actions.appendChild(span);
    actions.appendChild(btn);
    panel.appendChild(actions);
  }

  // The number of a document's entities that can still be added to the
  // graph.
  function checkExpandable(refCode) {
    var codes = docEntitiesMap[refCode];
    if (!codes || codes.length === 0) return 0;
    var count = 0;
    for (var i = 0; i < codes.length; i++) {
      if (!graphNodes.has(codes[i]) && (!entityIndexMap || entityIndexMap.has(codes[i]))) count++;
    }
    return count;
  }

  // --- Expand document: load connected entities ---

  // Changes nothing when the graph is replaced while the data is fetched.
  async function expandDocument(refCode) {
    var build = graphBuild;
    // Look up the document's linked entities from the pre-loaded
    // doc-entities sidecar (O(1)). Replaces the prior per-click
    // Pagefind descriptions round-trip.
    var entityCodes = docEntitiesMap[refCode] || [];
    if (entityCodes.length === 0) return;

    var newEntities = entityCodes.filter(function(c) { return !graphNodes.has(c); });
    if (newEntities.length === 0) return;

    // Resolve name + type + linked count for each new entity from the
    // entity index (display_name / entity_type / linked_description_count),
    // keyed by entity_code. A code absent from the index is SKIPPED — node
    // and edge both omitted: the entity-links/doc-entities shards are built
    // from entity_links.json while the index and the /{entity_code}/ pages
    // are built from entities.json, and nothing cross-checks that every
    // linked code has an authority record. A node without one is a dead end
    // (its page 404s), so omission is the correct failure mode here, as it is
    // in infinite-bipartite-explorer.js.
    var index = entityIndexMap || await loadEntityIndex();
    if (build !== graphBuild) return;
    for (var i = 0; i < newEntities.length; i++) {
      addEntityNode(newEntities[i], index);
    }
    syncGraph(refCode);
    completeLinks();
    resolveExpandable();
    var anchor = graphNodes.get(refCode);
    if (graphInstance && anchor && anchor.x !== undefined) graphInstance.centerAt(anchor.x, anchor.y, 400);
  }

  // Adds an entity to the graph's nodes from its index record; false when
  // there is none. A node already there is kept: it has its place.
  function addEntityNode(code, index) {
    if (graphNodes.has(code)) return true;
    var rec = index.get(code);
    if (!rec) return false;
    var type = rec.entity_type || 'person';
    graphNodes.set(code, {
      id: code,
      type: 'entity',
      label: rec.qualified_name || rec.display_name || code,
      entityType: type,
      linkedCount: rec.linked_description_count != null ? rec.linked_description_count : 0,
      color: entityColors[type] || entityColors.person
    });
    return true;
  }

  // Draws the links that are missing between a document and an entity both
  // in the graph: one of them can have been added through another node.
  function completeLinks() {
    graphNodes.forEach(function(node, id) {
      if (node.type !== 'document') return;
      var linked = nodeNeighbours.get(id);
      (docEntitiesMap[id] || []).forEach(function(code) {
        if (graphNodes.has(code) && !(linked && linked.has(code))) graphEdges.push({ source: code, target: id, role: '' });
      });
    });
    syncGraph(null);
  }

  // Whether each document still has someone to add
  function resolveExpandable() {
    graphNodes.forEach(function(node) {
      if (node.type === 'document') node.expandable = checkExpandable(node.id) > 0;
    });
  }

  // Passes the nodes and links the graph does not draw yet to it, the new
  // nodes in a ring around `anchorId`, without rebuilding it.
  function syncGraph(anchorId) {
    rebuildAdjacency();
    if (!graphInstance) return;
    var data = graphInstance.graphData();
    var drawn = new Set(data.nodes.map(function(n) { return n.id; }));
    var keys = new Set(data.links.map(function(l) { return linkEndId(l.source) + '\u2192' + linkEndId(l.target); }));
    var nodes = Array.from(graphNodes.values()).filter(function(n) { return !drawn.has(n.id); });
    var edges = graphEdges.filter(function(e) { return !keys.has(e.source + '\u2192' + e.target); });
    if (!nodes.length && !edges.length) return;
    var anchor = graphNodes.get(anchorId);
    if (anchor && anchor.x !== undefined) {
      nodes.forEach(function(node, i) {
        var angle = (2 * Math.PI * i) / nodes.length;
        node.x = anchor.x + 30 * Math.cos(angle);
        node.y = anchor.y + 30 * Math.sin(angle);
      });
    }
    graphInstance.graphData({
      nodes: data.nodes.concat(nodes),
      links: data.links.concat(edges.map(function(e) { return Object.assign({}, e); }))
    });
    graphInstance.d3ReheatSimulation();
  }

  // A person's links and the entities of their documents, fetched once; a
  // file that cannot be read is asked for again the next time.
  async function loadPerson(code) {
    if (peopleLoaded.has(code)) return;
    var files = await Promise.all(['entity-links', 'doc-entities'].map(function(kind) {
      return fetch('/data/' + kind + '/' + code + '.json')
        .then(function(res) { return res.ok ? res.json() : null; })
        .catch(function() { return null; });
    }));
    if (files[0]) shardCache.set(code, files[0]);
    if (files[0] && files[1]) peopleLoaded.add(code);
    Object.keys(files[1] || {}).forEach(function(ref) {
      if (!docEntitiesMap[ref]) docEntitiesMap[ref] = files[1][ref];
    });
  }

  // --- Helpers ---

  function filterLinks(allLinks, active) {
    if (active.size === 0) return allLinks;
    return allLinks.filter(function(link) {
      return active.has(roleKey(link) || 'unknown');
    });
  }

});

// --- Timeline rendering ---

// timeline-render:start

function renderTimeline(container, links, activeRoles) {
  var cards = timelineCards(links || [], activeRoles);

  if (cards.length === 0) {
    container.innerHTML = '<p class="text-stone-500 text-sm" style="padding:16px 0">' + escapeHtml(_entityI18n.timelineFilteredEmpty || '') + '</p>';
    return;
  }

  // Three-bucket chronological sort, on each card's description:
  //   1. date_start (ISO YYYY-MM-DD, signed for years before the common
  //      era) — true chronological order; Array.prototype.sort is stable,
  //      so cards with one date keep the shard's order.
  //   2. date_expression only — sorted as text, for exports without
  //      date_start.
  //   3. No usable date on either field.
  // Display still uses date_expression; only the sort key changes.
  var datedByStart = [];
  var datedByExprOnly = [];
  var undated = [];
  for (var i = 0; i < cards.length; i++) {
    var first = cards[i].first;
    first.sortKey = dateSortKey(first.date_start);
    if (first.sortKey !== null) {
      datedByStart.push(cards[i]);
    } else if (first.date_expression) {
      datedByExprOnly.push(cards[i]);
    } else {
      undated.push(cards[i]);
    }
  }

  datedByStart.sort(function(a, b) {
    return a.first.sortKey - b.first.sortKey;
  });
  datedByExprOnly.sort(function(a, b) {
    return a.first.date_expression.localeCompare(b.first.date_expression);
  });

  var all = datedByStart.concat(datedByExprOnly, undated.length > 0 ? [null] : [], undated);
  var html = '';
  var signs = false;
  for (var j = 0; j < all.length; j++) {
    if (all[j] === null) {
      html += '<div class="timeline-no-date">' + escapeHtml(_entityI18n.noDateLabel || '') + '</div>';
      continue;
    }
    var isLast = (j === all.length - 1);
    var entry = renderTimelineEntry(all[j], isLast);
    if (entry.indexOf('class="cert-sign') !== -1) signs = true;
    html += entry;
  }
  if (signs) html += '<p class="cert-key">' + escapeHtml((_entityI18n.certainty || {}).key || '') + '</p>';

  container.innerHTML = html;
}

// A line of values as written, each in «» quotes, after the label.
function asRecordedLine(values) {
  return '<div class="timeline-asrecorded">' + escapeHtml(_entityI18n.asRecorded || '') +
    values.map(function (v, i) { return (i ? ',' : '') + ' <q>' + escapeHtml(v) + '</q>'; }).join('') + '</div>';
}

function renderTimelineEntry(card, isLast) {
  var first = card.first;
  var slug = card.reference_code.replace(/[?#]/g, '');
  var f = timelineCardFields(card, _entityRelationForms, _entityGender, _pageLocale());
  var html = '<div class="timeline-entry' + (isLast ? ' timeline-entry-last' : '') + '">';

  // Left dot + vertical line
  html += '<div class="timeline-track">';
  html += '<div class="timeline-dot"><div class="timeline-dot-inner"></div></div>';
  if (!isLast) html += '<div class="timeline-line"></div>';
  html += '</div>';

  // Card: date, a badge per role, the relation phrases, title, the name
  // as written, the fold, ref
  html += '<div class="timeline-card">';
  if (first.date_expression) {
    html += '<div class="timeline-date">' + escapeHtml(markDate(formatDate(first.date_expression), first.date_certainty)) + '</div>';
  }
  f.keys.forEach(function (key) {
    // A relation reads with its relation label, under its rel: key
    html += '<span class="timeline-role-badge">' + escapeHtml(roleKeyLabel(_entityRoleLabels, key)) + '</span>';
  });
  // Beside the badges: next to the title it would read as doubt about who
  // wrote the document
  var attribution = (_entityI18n.attribution || {})[f.attribution] || '';
  if (attribution) {
    html += f.keys.length ? ' <span class="timeline-attribution">' + escapeHtml(attribution) + '</span>'
      : '<p class="timeline-attribution">' + escapeHtml(firstUpper(attribution)) + '</p>';
  }
  f.phrases.forEach(function (p) {
    var marks = certaintyMarks(p.certainty, {
      forms: _entityRelationForms, siteLang: _pageLocale(), strings: _entityI18n.certainty,
      name: _entityName, relatedName: p.relatedName
    });
    // The signs are in the site's language, whatever the phrase's is
    html += '<p class="timeline-relation">' + marks.open + (p.lang ? '<span lang="' + escapeHtml(p.lang) + '">' : '') +
      escapeHtml(firstUpper(p.form)) + (p.connector ? ' ' + escapeHtml(p.connector) : '') +
      ' ' + (p.unlinked ? escapeHtml(p.name)
        : '<a href="/' + escapeHtml(String(p.code).replace(/[?#]/g, '')) + '/">' + escapeHtml(p.name) + '</a>') + (p.lang ? '</span>' : '') + marks.close + '</p>';
  });
  // A description without a title is linked by its reference code
  html += '<a href="/' + slug + '/" class="timeline-title">' + escapeHtml(first.title || card.reference_code) + '</a>';
  if (f.names.length) html += asRecordedLine(f.names);

  var fold = '';
  if (f.honorifics.length) {
    fold += '<div class="timeline-meta">' + f.honorifics.map(escapeHtml).join('<span class="sep" aria-hidden="true">·</span>') + '</div>';
  }
  var attrLines = '';
  _entityLinkAttributes.forEach(function (a) {
    var values = hasOwn(f.attributes, a.key) ? f.attributes[a.key] : null;
    if (!values || !values.length) return;
    attrLines += '<div class="timeline-attr"><span class="timeline-attr-label"' + (a.lang ? ' lang="' + escapeHtml(a.lang) + '"' : '') + '>' +
      escapeHtml(a.label) + '</span>' + escapeHtml(values.join('; ')) + '</div>';
  });
  if (attrLines) fold += '<div class="timeline-attrs">' + attrLines + '</div>';
  if (f.rolesAsWritten.length) fold += asRecordedLine(f.rolesAsWritten);
  f.notes.forEach(function (n) { fold += '<div class="timeline-note">' + escapeHtml(n) + '</div>'; });
  if (fold) {
    html += '<details class="timeline-details"><summary>' + escapeHtml(_entityI18n.timelineMore || '') +
      ' <span class="material-symbols-outlined" aria-hidden="true">expand_more</span></summary>' + fold + '</details>';
  }

  html += '<div class="timeline-ref">' + escapeHtml(card.reference_code) + '</div>';
  html += '</div>';

  html += '</div>';
  return html;
}
// timeline-render:end

// The page's language is the one in <html lang>, which Hugo writes from
// the site's [ui] language setting.
function _pageLocale() {
  return (document.documentElement && document.documentElement.lang) || undefined;
}

// Marks a description's date as approximate or uncertain
// (date-certainty.js); the date is returned unchanged without it.
function markDate(text, certainty) {
  return window.zasquaMarkDate ? window.zasquaMarkDate(text, certainty) : text;
}

function formatDate(dateStr) {
  return narrativeDate(dateStr, _pageLocale());
}

// narrative-date:start
// Formats an archival date string ("1723-03-15", "1723-03", or a range
// joined by " .. ") as prose in `locale`, with the month names and word
// order Intl takes from CLDR: "15 de marzo de 1723" in es-CO, "March 15,
// 1723" in en-US. The year is copied from the input so that years before
// 1000 keep four digits. Anything else passes through unchanged. This
// block is identical in entity.js, infinite-bipartite-explorer.js and
// place.js, and matches scripts/enrichment/date-format.js; tests check all four.
var _narrativeDateFmts = {};
function narrativeDate(dateStr, locale) {
  if (!dateStr) return '';
  if (dateStr.indexOf(' .. ') !== -1) {
    var range = dateStr.split(' .. ');
    return narrativeDate(range[0], locale) + ' – ' + narrativeDate(range[1], locale);
  }
  var m = dateStr.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!m) return dateStr;
  var month = parseInt(m[2], 10);
  var day = m[3] ? parseInt(m[3], 10) : 0;
  if (month < 1 || month > 12) return dateStr;
  // 2000 is a leap year, so 29 February is a valid stand-in date.
  var date = new Date(Date.UTC(2000, month - 1, day || 1));
  if (day && date.getUTCDate() !== day) return dateStr;
  var key = (locale || '') + (day ? '|ymd' : '|ym');
  if (!_narrativeDateFmts[key]) {
    var opts = { timeZone: 'UTC', calendar: 'gregory', year: 'numeric', month: 'long' };
    if (day) opts.day = 'numeric';
    _narrativeDateFmts[key] = new Intl.DateTimeFormat(locale || undefined, opts);
  }
  var year = m[1];
  return _narrativeDateFmts[key].formatToParts(date).map(function (p) {
    return p.type === 'year' ? year : p.value;
  }).join('');
}
// narrative-date:end

function escapeHtml(str) {
  if (str === null || str === undefined || str === '') return '';
  return String(str).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
}

// Version: v1.8.1
