/**
 * Entity Explorer page wiring (`/entidades/`)
 *
 * Instantiates and connects the two controllers that drive the entity
 * explorer page: `InfiniteBipartiteExplorer` (the force-graph panel,
 * from infinite-bipartite-explorer.js) and `EntityExplorer` (the
 * filter/results sidebar, from entity-explorer.js). Wires the
 * cross-controller callbacks (focus, document selection, role filter, focal clear/visibility,
 * entity selection, filter changes), the viewport-filter toggle button,
 * the graph empty-state and its example-entity buttons, and the
 * zoom-driven debounced re-search.
 *
 * Load order (constraints): this script MUST be loaded AFTER
 * infinite-bipartite-explorer.js and entity-explorer.js (it references the
 * `InfiniteBipartiteExplorer` and `EntityExplorer` globals they define),
 * and AFTER the page DOM (it runs on evaluation, not on DOMContentLoaded,
 * so its host elements — #graph-container, #entity-explorer,
 * #viewport-filter-toggle, #graph-empty-state — must already exist). The template loads all three from its end-of-body
 * scripts block in that order.
 *
 * Value handoff: every Hugo-templated value this wiring needs travels via
 * DOM / data-* attributes set by entidades/list.html — the viewport
 * button's labels from its `data-i18n` blob, the example-entity codes from
 * each button's `data-entity`.
 * This file contains only static JS and no server-rendered values; the
 * i18n strings it reads are blob-only, with no Spanish fallback.
 *
 * @version v1.8.1
 */
(function() {
  'use strict';

  var graphContainer = document.getElementById('graph-container');
  var sidebarContainer = document.getElementById('entity-explorer');

  var graph = new InfiniteBipartiteExplorer(graphContainer);
  var sidebar = new EntityExplorer(sidebarContainer);

  graph.onEntityFocused = function(entityCode, entityMeta, shard) {
    sidebar.highlightEntity(entityCode, entityMeta, shard);
  };

  sidebar.onFocalRoleFilterChanged = function(rolesSet) {
    graph.setFocalRoleFilter(rolesSet);
  };

  sidebar.onFocalCleared = function() {
    graph.clearSelection();
  };

  graph.onDocumentSelected = function(doc) {
    sidebar.showDocument(doc);
  };

  // What the card reads from the graph and does to it
  sidebar.graphSource = {
    relations: function() { return graph.relations; },
    picked: function() { return graph.selection ? graph.selection.picked : null; },
    docOf: function(ref) { return graph.graphNodes.get(ref); },
    dateOf: function(doc) { return graph.documentDate(doc); },
    pickRelation: function(path) { graph.pickRelation(path); },
    selectDocument: function(ref) { graph.selectDocument(ref); },
    hiddenEntityCount: function(ref) { return graph.hiddenEntityCount(ref); },
    expandDocument: function(ref) {
      var node = graph.graphNodes.get(ref);
      if (node) graph.expandDocument(node);
    }
  };

  graph.onFocalVisibilityChanged = function(visible) {
    var card = document.getElementById('focal-entity-card');
    if (!card) return;
    // A document's card is not about the focal entity
    if (visible || (graph.selection && graph.selection.type === 'document')) {
      card.classList.remove('is-excluded');
    } else {
      card.classList.add('is-excluded');
    }
  };

  sidebar.onEntitySelected = function(entityCode) {
    graph.refocusOn(entityCode);
  };

  sidebar.onFilterChanged = function(filters) {
    graph.applyFilters(filters);
  };

  sidebar._visibleEntitiesSource = function() { return graph.getVisibleEntities(); };

  var viewportToggle = document.getElementById('viewport-filter-toggle');
  var viewportLabel = viewportToggle && viewportToggle.querySelector('.viewport-filter-label');
  var rerunDebounced = null;
  var setViewportFilter = function() {};
  if (viewportToggle) {
    var _i18n = {};
    try { _i18n = JSON.parse(viewportToggle.dataset.i18n || '{}'); } catch (e) {}
    setViewportFilter = function(on) {
      sidebar.viewportFilter = on;
      viewportToggle.classList.toggle('is-active', sidebar.viewportFilter);
      viewportToggle.setAttribute('aria-pressed', sidebar.viewportFilter ? 'true' : 'false');
      if (viewportLabel) {
        viewportLabel.textContent = sidebar.viewportFilter
          ? (_i18n.viewportFilterActive || '')
          : (_i18n.viewportFilterLabel || '');
      }
    };
    viewportToggle.addEventListener('click', function() {
      setViewportFilter(!sidebar.viewportFilter);
      sidebar.state.page = 1;
      sidebar.search();
    });
  }

  var emptyState = document.getElementById('graph-empty-state');
  var hasUrlEntity = !!new URLSearchParams(location.search).get('entidad');
  if (emptyState) {
    if (!hasUrlEntity) emptyState.classList.add('is-active');
    emptyState.querySelectorAll('button[data-entity]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var code = btn.getAttribute('data-entity');
        if (code) graph.refocusOn(code);
      });
    });
  }

  var prevOnFocused = graph.onEntityFocused;
  graph.onEntityFocused = function(entityCode, entityMeta, shard) {
    if (emptyState) emptyState.classList.remove('is-active');
    if (prevOnFocused) prevOnFocused(entityCode, entityMeta, shard);
  };

  // Back to the page as it is opened, or an address naming an entity the
  // site has no page for
  graph.onEmptied = function() {
    sidebar.clearFocalCard();
    // The graph has dropped its role filter with the entity
    sidebar.focalRoleFilter = new Set();
    // An empty graph shows nobody, so its filter would leave an empty list
    if (sidebar.viewportFilter) {
      setViewportFilter(false);
      sidebar.state.page = 1;
      sidebar.search();
    }
    if (emptyState) emptyState.classList.add('is-active');
  };

  graph.init({ skipAutoLoad: !hasUrlEntity });
  sidebar.init();

  if (graph.graphInstance && typeof graph.graphInstance.onZoom === 'function') {
    // The list is made again when the entities in view are others: the view
    // has moved, or they have. Every search redraws the graph, which calls
    // this too, so making it again each time would never end.
    var refresh = function() {
      if (!sidebar.viewportFilter) return;
      clearTimeout(rerunDebounced);
      rerunDebounced = setTimeout(function() {
        var inView = graph.getVisibleEntities().map(function(e) { return e.entity_code; }).sort().join();
        if (!sidebar.viewportFilter || inView === sidebar.inView) return;
        sidebar.state.page = 1;
        sidebar.search();
      }, 250);
    };
    graph.graphInstance.onZoom(function() {
      graph.updateTooltipPosition && graph.updateTooltipPosition();
      refresh();
    });
    if (graph.graphInstance.onEngineStop) graph.graphInstance.onEngineStop(refresh);
  }
})();

// Version: v1.8.1
