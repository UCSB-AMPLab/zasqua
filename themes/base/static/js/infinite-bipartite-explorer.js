/**
 * Infinite Bipartite Entity–Document Graph
 *
 * Drives the `/entidades/` entity-explorer graph surface. Renders a
 * focal entity node surrounded by its linked documents, with lazy
 * expansion on hover and click: clicking a document node fetches
 * that document's other linked entities and grafts them onto the
 * graph, and the user can keep pulling on threads until the canvas
 * is dense with connected nodes. Companion to
 * `static/js/entity-explorer.js` (the sidebar) — the two are wired
 * together inside an IIFE in the entities listing template.
 *
 * Pipeline context (build-time inputs):
 *   - `/data/entity-links/{entity_code}.json` — the focal shard,
 *     emitted per-entity by the Hugo build pipeline.
 *   - `/data/doc-entities/{entity_code}.json` — per-focal
 *     reference_code → [entity_codes] map, emitted alongside the
 *     entity-links shard. Replaces the per-doc Pagefind round-trips
 *     used pre-v1.0.0 to resolve whether a doc node has further
 *     entities the user could expand into; those stretched to
 *     20–45 s on Bolívar-class focals on prod because each check
 *     cost one CDN round-trip and ran serially per doc.
 *   - `/data/entity-index.json` — one record per entity carrying
 *     display_name, entity_type, and linked_description_count, and
 *     gender and relation_count when the entity has them.
 *     `fetchEntityMeta` reads a node's label, type, linked count,
 *     gender and relation count from this structured index (fetched
 *     once, memoized), keyed by entity_code.
 *
 * Relations: the entity hover tooltip gives the entity's number of
 * relations (graph.relationCount); the document hover tooltip gives a
 * line per relation of the focal entity recorded in that description,
 * at most three, then graph.moreRelations. The phrases are built by
 * relations.js, which the page loads before this file, from the label
 * forms in data-relation-forms and the focal entity's gender.
 *
 * Graph behaviour highlights: lazy node loading, hop-distance
 * pruning at MAX_HOPS, BFS distance recomputation on focal change,
 * separate hover tooltip renderers for entity and document nodes,
 * and URL state sync so the current focal is shareable.
 *
 * i18n / single-source: the role-label table and entity-type
 * labels are NOT hardcoded — they are read from data-role-labels /
 * data-entity-type-labels on the #graph-container host (ui.yaml, keyed
 * by code). Every tooltip, legend, and count string is read from
 * the #graph-container data-i18n blob with no Spanish fallback:
 * linkedDocs / refocus, the legend.* items, expand / loading, and the
 * connectedTo {one,other} plural (Intl.PluralRules). Numbers, plurals,
 * sorting and dates follow the page's <html lang> through Intl ("March
 * 15, 1723" under en-US, "15 de marzo de 1723" under es-CO).
 *
 * @version v1.8.0
 */
(function () {
  'use strict';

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

  // Role + entity-type display labels are NOT hardcoded here — they are
  // read from data-role-labels / data-entity-type-labels on the
  // #graph-container host (sourced from ui.yaml, keyed by code) into
  // this._roleLabels / this._typeLabels in the constructor. Single-
  // source vocab; no Spanish fallback.

  // Colours come from the theme tokens through theme-colors.js, which the
  // layout shell loads first; the grey stands in if a layout omits it.
  var themeColor = window.zasquaThemeColor || function () { return '#888'; };
  var themeFont = window.zasquaThemeFont || function () { return 'sans-serif'; };

  var PERSON_COLOR = themeColor('graph-person');
  var CORPORATE_COLOR = themeColor('graph-corporate');
  var entityColors = {
    person: PERSON_COLOR,
    corporate_body: CORPORATE_COLOR,
    corporate: CORPORATE_COLOR,
    family: CORPORATE_COLOR
  };

  var DOC_COLOR = themeColor('graph-document');
  var NODE_FILL_COLOR = themeColor('graph-node-fill');
  var LINK_COLOR = themeColor('graph-link-faint');
  // Soft pruning limit — distant branches get cleaned up only after very
  // deep exploration. The corpus's worst-case doc has 210 connected
  // entities and only one doc breaks 200, so a normal trail will never
  // hit this and the prune is mostly a long-session safety valve.
  var MAX_HOPS = 50;
  var DEFAULT_ENTITY = 'ne-69501';
  // Relation lines a document tooltip lists before «y {count} más»
  var MAX_DOC_RELATIONS = 3;

  // The number of descriptions in an entity's links shard, each once however
  // many of the entity's links it has, as entity-index.json counts them.
  function distinctDescriptions(shard) {
    var seen = Object.create(null);
    var n = 0;
    for (var i = 0; i < shard.length; i++) {
      var ref = shard[i] && shard[i].reference_code;
      if (ref && !seen[ref]) { seen[ref] = true; n++; }
    }
    return n;
  }

  // -----------------------------------------------------------------------
  // InfiniteBipartiteExplorer
  // -----------------------------------------------------------------------

  function InfiniteBipartiteExplorer(container) {
    this.container = container;
    this.tooltipEl = document.getElementById('graph-tooltip');
    this.legendEl = document.getElementById('graph-legend');

    // Locale-aware formatters, in the language of <html lang>
    var _locale = document.documentElement.lang || undefined;
    this._locale = _locale;
    this._coll = new Intl.Collator(_locale);
    this._pr = new Intl.PluralRules(_locale);

    // App-label strings from data-i18n blob injected by the template
    this._i18n = {};
    try {
      this._i18n = JSON.parse((container && container.dataset.i18n) || '{}');
    } catch (e) {
      console.warn('[graph] Could not parse data-i18n');
    }

    // Render-time vocab from data-* attributes (ui.yaml single-source).
    this._roleLabels = parseLabelMap(container && container.dataset.roleLabels);
    this._typeLabels = parseLabelMap(container && container.dataset.entityTypeLabels);
    // Label forms and connector of each relation role (vocab relationForms),
    // for the relation lines in the document tooltip (relations.js)
    this._relationForms = parseObjectMap(container && container.dataset.relationForms);
    // Standalone labels of the relation roles (vocab relationRoles), for a
    // role without forms
    this._relationLabels = parseObjectMap(container && container.dataset.relationLabels);

    // Graph state
    this.graphInstance = null;
    this.graphNodes = new Map();   // id -> node object
    this.graphEdges = [];          // [{source, target, role}]
    this.nodeNeighbours = new Map(); // id -> Set of neighbour ids
    this.nodeLinks = new Map();    // id -> Set of link objects

    // Caches
    this.shardCache = new Map();   // entityCode -> links array
    this.docEntitiesShards = new Set(); // focal codes whose sidecar has been merged
    this.docEntitiesMap = new Map();    // refCode -> [entityCodes] (merged across focals)
    this.entityMeta = new Map();   // entityCode -> {label, name, entity_type, linked_count, gender, thin, relation_count}
    this.entityIndexPromise = null; // memoized fetch of /data/entity-index.json
    this.entityIndexMap = null;     // entity_code -> index record (built once)
    // Focal doc → aggregated role set. The entity-links shard format is
    // one entry per (focal × doc × role) triple, so a single doc can
    // appear with multiple roles. Tooltip reads this instead of an
    // arbitrarily-picked single role off the node object.
    this.focalDocRoles = new Map(); // refCode -> Set<role>

    // State
    this.focalEntityCode = null;
    this.hopDistance = new Map();
    this.hoveredNode = null;
    this.selectedNode = null;

    // Focal-card role filter — set of role strings restricting which focal
    // docs are visible. Empty set = no filter. Composes with applyFilters'
    // entity-type / search-query visibility flags. Reset on refocus.
    this.focalRoleFilter = new Set();
    // Last filter args from applyFilters, kept so setFocalRoleFilter can
    // recompute visibility consistently with whatever the sidebar last sent.
    this._lastSidebarFilters = null;

    // Callbacks (wired by the entities listing template)
    this.onEntityFocused = null;
    this.onFiltersNeeded = null;
  }

  // graph.linkedDocs = "{count} documentos vinculados" (flat). Substitutes
  // the formatted count, or '?' when the count is unknown. Blob-only.
  // graph.linkedDocs {one,other} — selects the CLDR form for the count
  // and substitutes the {count} token; an unknown count prints "?" with
  // the plural form. A plain string (an older bundle) is used as is.
  InfiniteBipartiteExplorer.prototype._linkedDocsLabel = function (count) {
    // The count can come from Pagefind meta as a string ("5").
    if (typeof count === 'string' && count.trim() !== '') count = Number(count);
    var known = typeof count === 'number' && isFinite(count);
    var tpl = this._i18n.linkedDocs;
    if (tpl && typeof tpl === 'object') {
      tpl = (known ? tpl[this._pr.select(count)] : null) || tpl.other || '';
    }
    return String(tpl || '').replace('{count}', known ? count : '?');
  };

  // The metadata the focus callback passes the card: the index record when
  // it loaded, else a fallback with the code as label, and always the
  // count of descriptions in the shard, which the index's equals.
  // An entity whose metadata fell back on a failed index load takes its
  // record once a later call has loaded the index.
  InfiniteBipartiteExplorer.prototype._focusMeta = function (entityCode) {
    if (!this.entityMeta.has(entityCode) && this.entityIndexMap) {
      var recovered = metaFromRecord(entityCode, this.entityIndexMap.get(entityCode));
      this.entityMeta.set(entityCode, recovered);
      // The node drawn with the fallback takes the label and type too
      var node = this.graphNodes.get(entityCode);
      if (node) {
        node.label = recovered.label;
        node.entity_type = recovered.entity_type;
        // Its type decides whether the sidebar's type filter shows it
        this._recomputeVisibility();
      }
    }
    var meta = this.entityMeta.get(entityCode) || { label: entityCode, entity_type: 'person' };
    return Object.assign({}, meta, { linked_count: distinctDescriptions(this.shardCache.get(entityCode) || []) });
  };

  // graph.relationCount {one,other} for n, or '' when there is none.
  InfiniteBipartiteExplorer.prototype._relationCountLabel = function (n) {
    var dict = this._i18n.relationCount;
    if (!n || !dict || typeof dict !== 'object') return '';
    var form = dict[this._pr.select(n)] || dict.other || '';
    return form.replace('{count}', new Intl.NumberFormat(this._locale).format(n));
  };

  // The lines of the focal entity's relations recorded in a description,
  // «{focal}, {form} {connector} {other}», at most MAX_DOC_RELATIONS, then
  // «y {count} más». Empty when the focal entity has none there.
  InfiniteBipartiteExplorer.prototype._docRelationLinesHtml = function (referenceCode) {
    var focal = this.focalEntityCode;
    var shard = focal ? this.shardCache.get(focal) : null;
    if (!shard) return '';
    var lines = documentRelationLines(shard, referenceCode);
    if (!lines.length) return '';
    var meta = this.entityMeta.get(focal) || {};
    // The bare name: a qualified one would hold a relation phrase itself
    var focalName = meta.name || meta.label || focal;
    var html = '';
    var self = this;
    lines.slice(0, MAX_DOC_RELATIONS).forEach(function (line) {
      var p = relationLineParts(self._relationForms, line, meta.gender, self._locale, self._relationLabels);
      var phrase = escapeHtml(p.form + (p.connector ? ' ' + p.connector : ''));
      if (p.lang) phrase = '<span lang="' + escapeHtml(p.lang) + '">' + phrase + '</span>';
      html += '<div class="graph-tooltip-relation">' + escapeHtml(focalName) + ', ' + phrase + ' ' + escapeHtml(p.name) + '</div>';
    });
    if (lines.length > MAX_DOC_RELATIONS) {
      var more = String(this._i18n.moreRelations || '').replace('{count}', lines.length - MAX_DOC_RELATIONS);
      if (more) html += '<div class="graph-tooltip-relation graph-tooltip-relation--more">' + escapeHtml(more) + '</div>';
    }
    return html;
  };

  // graph.connectedTo {one,other} — selects the CLDR form for n and
  // substitutes the {count} token. Returns '' if the dict is missing.
  InfiniteBipartiteExplorer.prototype._connectedToLabel = function (n) {
    var dict = this._i18n.connectedTo;
    if (!dict || typeof dict !== 'object') return '';
    var form = dict[this._pr.select(n)] || dict.other || '';
    return form.replace('{count}', n);
  };

  // -----------------------------------------------------------------------
  // Initialisation
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.init = async function (opts) {
    var self = this;
    opts = opts || {};

    // Expandability is resolved from a per-focal doc-entities sidecar
    // (`/data/doc-entities/{focal}.json`) merged into `this.docEntitiesMap`
    // at focus time. No Pagefind descriptions index is loaded by this
    // controller — doc-node expandability is an O(1) synchronous lookup.
    this.docEntitiesShards = this.docEntitiesShards || new Set();
    this.docEntitiesMap = this.docEntitiesMap || new Map();

    this.initGraph();
    this.renderLegend();

    // Force dimension update after layout settles. Force-graph reads container
    // dimensions at construction; if flexbox hadn't computed yet, the canvas
    // gets stuck at small internal pixel size and CSS-upscales. Update on
    // multiple animation frames to catch async layout.
    var updateSize = function () {
      if (!self.graphInstance) return;
      var rect = self.container.getBoundingClientRect();
      var w = Math.round(rect.width);
      var h = Math.round(rect.height);
      if (w > 0 && h > 0) {
        self.graphInstance.width(w).height(h);
      }
    };
    requestAnimationFrame(function () {
      updateSize();
      requestAnimationFrame(function () {
        updateSize();
        // Use zoom(1) instead of zoomToFit — fit can produce extreme zooms
        // for sparse graphs which makes everything appear at wrong scale.
        if (self.graphInstance) self.graphInstance.zoom(1);
      });
    });

    // Back button navigation
    window.addEventListener('popstate', function (e) { self._onPopState(e); });

    // Skip auto-load when the host wants the empty-state overlay to show
    // first (no ?entidad= URL param). User interaction will trigger
    // refocusOn() which populates the graph.
    if (opts.skipAutoLoad) return;

    // Determine starting entity
    var startingEntity = DEFAULT_ENTITY;
    var urlParam = new URLSearchParams(location.search).get('entidad');
    if (urlParam) {
      startingEntity = urlParam;
    } else {
      try {
        var cg = await fetch('/data/curated-entity-graph.json');
        if (cg.ok) {
          var cgData = await cg.json();
          if (cgData.nodes && cgData.nodes.length > 0) {
            startingEntity = cgData.nodes[0].id;
          }
        }
      } catch (e) {
        // fall back to DEFAULT_ENTITY
      }
    }

    var loaded = await this.loadEntity(startingEntity);

    // Fire focal callback so the sidebar/overlay shows the initial entity
    // immediately, not just after the user clicks something; not when a
    // refocus has overtaken the initial load.
    if (loaded && this.onEntityFocused) {
      this.onEntityFocused(
        startingEntity,
        this._focusMeta(startingEntity),
        this.shardCache.get(startingEntity) || []
      );
    }
  };

  // -----------------------------------------------------------------------
  // Graph initialisation
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.initGraph = function () {
    var self = this;

    // ForceGraph is loaded via CDN as window.ForceGraph
    /* global ForceGraph */
    var initialWidth = this.container.clientWidth || 800;
    var initialHeight = this.container.clientHeight || 600;
    // Canvas labels use the font the page computes for the graph's
    // container, since a canvas does not inherit CSS fonts.
    this.labelFont = themeFont(this.container);

    this.graphInstance = new ForceGraph(this.container)
      .width(initialWidth)
      .height(initialHeight)
      .graphData({ nodes: [], links: [] })
      .nodeId('id')
      .nodeCanvasObjectMode(function () { return 'replace'; })
      .nodeCanvasObject(this.drawNode.bind(this))
      .nodePointerAreaPaint(this.drawNodeHitArea.bind(this))
      .d3AlphaDecay(0.02)    // Slow decay keeps the layout settling gently rather than snapping
      .d3VelocityDecay(0.3)  // Moderate friction so nodes glide into place without overshooting
      // Do NOT set cooldownTime — omit entirely so the simulation runs continuously
      // Do NOT set onEngineStop — omit entirely so the layout never freezes
      .onNodeHover(this.handleHover.bind(this))
      .onNodeClick(this.handleNodeClick.bind(this))
      // Pin a node where the user drops it so a hand-arranged layout stays put
      .onNodeDragEnd(function (node) { node.fx = node.x; node.fy = node.y; })
      .onZoom(this.updateTooltipPosition.bind(this))
      .onBackgroundClick(this.dismissTooltip.bind(this))
      .linkColor(function () { return LINK_COLOR; })
      .linkWidth(1)
      // Hide a link if either of its endpoints is filtered out. Without
      // this, filtering an entity leaves its incident edges as orphaned
      // spokes radiating from invisible nodes.
      .linkVisibility(function (link) {
        var s = typeof link.source === 'object' ? link.source : self.graphNodes.get(link.source);
        var t = typeof link.target === 'object' ? link.target : self.graphNodes.get(link.target);
        if (!s || !t) return false;
        return s._visible !== false && t._visible !== false;
      });

    // Per-node charge: stronger repulsion for entity nodes (so expanded
    // clusters of ~10–20 entities around a doc actually spread out) while
    // keeping doc nodes weak so the focal entity's large doc ring stays
    // compact.
    this.graphInstance.d3Force('charge').strength(function (node) {
      if (node.type === 'entity') return -120;
      return -20;
    });
    var graphSelf = this;
    this.graphInstance.d3Force('link').distance(function (link) {
      // Short links from the focal entity to its docs keep the big
      // focal ring compact. Longer links elsewhere so expanded entity
      // clusters around a doc get breathing room.
      var sId = typeof link.source === 'object' ? link.source.id : link.source;
      var tId = typeof link.target === 'object' ? link.target.id : link.target;
      var focal = graphSelf.focalEntityCode;
      if (focal && (sId === focal || tId === focal)) return 20;
      return 45;
    }).strength(0.5);

    // Resize observer — use getBoundingClientRect for sub-pixel accuracy
    new ResizeObserver(function () {
      if (!self.graphInstance) return;
      var rect = self.container.getBoundingClientRect();
      var w = Math.round(rect.width);
      var h = Math.round(rect.height);
      if (w > 0 && h > 0) {
        self.graphInstance.width(w).height(h);
      }
    }).observe(this.container);
  };

  // -----------------------------------------------------------------------
  // Node rendering (canvas)
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.drawNode = function (node, ctx, globalScale) {
    // Visibility: _visible flag (set by applyFilters)
    if (node._visible === false) return;

    // Hover dimming
    var opacity;
    if (this.hoveredNode && node.id !== this.hoveredNode.id) {
      var neighbours = this.nodeNeighbours.get(this.hoveredNode.id);
      var isNeighbour = neighbours && neighbours.has(node.id);
      opacity = isNeighbour ? 1.0 : 0.15;
    } else {
      opacity = 1.0;
    }

    ctx.globalAlpha = opacity;

    // All sizes are SCREEN pixels divided by globalScale (force-graph
    // pre-applies the zoom transform to ctx, so dividing by globalScale
    // produces a constant on-screen size regardless of zoom level).
    var s = globalScale;

    if (node.type === 'entity') {
      var color = entityColors[node.entity_type] || PERSON_COLOR;
      var rScreen = Math.max(4, Math.min(11, Math.sqrt(node.linked_count || 1) * 1.5));
      var r = rScreen / s;

      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();

      // Label — only when zoomed in. The hover tooltip handles the
      // name on hover, so we no longer draw a canvas label for the hovered
      // node (it produced a duplicate label below the dark tooltip).
      var showLabel = s > 1.2;
      if (showLabel && node.label) {
        var fontSize = 11 / s;
        ctx.font = fontSize + 'px ' + this.labelFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#333';
        ctx.fillText(node.label, node.x, node.y + r + (2 / s));
      }

    } else if (node.type === 'document') {
      // Three visual states — all in screen px
      if (node.expanded === true) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 4 / s, 0, 2 * Math.PI);
        ctx.fillStyle = DOC_COLOR;
        ctx.fill();
      } else if (node.expandable === true) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 3 / s, 0, 2 * Math.PI);
        ctx.fillStyle = DOC_COLOR;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.5 / s, 0, 2 * Math.PI);
        ctx.fillStyle = NODE_FILL_COLOR;
        ctx.fill();
        ctx.strokeStyle = DOC_COLOR;
        ctx.lineWidth = 1.2 / s;
        ctx.stroke();
      }

      // Document title shown via the dark hover tooltip — no canvas label.

    }

    ctx.globalAlpha = 1.0;
  };

  // -----------------------------------------------------------------------
  // Hit-area paint — must match screen-space sizes used in drawNode so
  // pointer events line up with the visible nodes.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.drawNodeHitArea = function (node, color, ctx, globalScale) {
    var s = globalScale;
    var r;
    if (node.type === 'entity') {
      r = Math.max(4, Math.min(11, Math.sqrt(node.linked_count || 1) * 1.5)) / s;
    } else {
      r = 5 / s; // generous hit area for tiny doc nodes
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
    ctx.fill();
  };

  // -----------------------------------------------------------------------
  // Hover handling
  // -----------------------------------------------------------------------

  // force-graph (standalone) has no refresh() method — trigger a redraw by
  // re-applying the current graphData. This is cheap and reliable.
  InfiniteBipartiteExplorer.prototype._redraw = function () {
    if (!this.graphInstance) return;
    var data = this.graphInstance.graphData();
    this.graphInstance.graphData(data);
  };

  InfiniteBipartiteExplorer.prototype.handleHover = function (node) {
    this.hoveredNode = node || null;
    this.container.style.cursor = node ? 'pointer' : 'grab';
    // Do NOT call _redraw() here. Re-applying graphData on every hover
    // perturbs the d3 force simulation, which makes nodes wiggle and the
    // tooltip drift out of position. The canvas redraws on every animation
    // frame anyway because the simulation runs continuously, so drawNode
    // will pick up the new this.hoveredNode value on the next frame.

    // Show a hover tooltip in addition to the dimming. The click tooltip
    // (selectedNode) takes priority — never overwrite it from a hover.
    if (this.selectedNode) return;
    if (!node) {
      this.dismissHoverTooltip();
      return;
    }
    if (node.type === 'entity') {
      this.showEntityHoverTooltip(node);
    } else if (node.type === 'document') {
      this.showDocumentHoverTooltip(node);
    } else {
      this.dismissHoverTooltip();
    }
  };

  // -----------------------------------------------------------------------
  // Hover tooltip — uses the same #graph-tooltip element as the click
  // tooltip, but is dismissed automatically on mouseout. The click tooltip
  // sets selectedNode and takes priority; while a click tooltip is open the
  // hover handler bails out early.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.showEntityHoverTooltip = function (node) {
    var tooltip = this.tooltipEl;
    if (!tooltip) return;

    var color = entityColors[node.entity_type] || PERSON_COLOR;

    var html = '';
    html += '<div class="graph-tooltip-header">';
    html += '<span class="entity-type-badge" style="background:' + color + ';color:#fff">';
    html += escapeHtml(this._typeLabels[node.entity_type] || node.entity_type || '');
    html += '</span></div>';
    html += '<div class="graph-tooltip-name">' + escapeHtml(node.label || node.id) + '</div>';
    html += '<div class="graph-tooltip-meta">' + escapeHtml(this._linkedDocsLabel(node.linked_count)) + '</div>';
    var relMeta = this.entityMeta.get(node.id);
    var relCount = this._relationCountLabel(relMeta && relMeta.relation_count);
    if (relCount) html += '<div class="graph-tooltip-relation">' + escapeHtml(relCount) + '</div>';

    tooltip.innerHTML = html;
    tooltip.classList.add('is-hover');
    this.positionTooltip(node);
    tooltip.style.display = 'block';
  };

  InfiniteBipartiteExplorer.prototype.showDocumentHoverTooltip = function (node) {
    var tooltip = this.tooltipEl;
    if (!tooltip) return;

    var html = '';
    if (node.date_expression) {
      html += '<div class="graph-tooltip-date">' + escapeHtml(markDate(formatDate(node.date_expression), node.date_certainty)) + '</div>';
    }
    var rolesSet = this.focalDocRoles.get(node.reference_code);
    var self = this;
    if (rolesSet && rolesSet.size > 0) {
      var roleLabelList = [];
      // An undeclared relation code reads as its bare code, not "rel:<code>"
      rolesSet.forEach(function (r) { roleLabelList.push(self._roleLabels[r] || String(r).replace(/^rel:/, '')); });
      html += '<div class="graph-tooltip-role">' + escapeHtml(roleLabelList.join(', ')) + '</div>';
    }
    html += '<div class="graph-tooltip-name">' + escapeHtml(node.title || node.reference_code) + '</div>';
    html += '<div class="graph-tooltip-ref">' + escapeHtml(node.reference_code) + '</div>';
    html += this._docRelationLinesHtml(node.reference_code);

    tooltip.innerHTML = html;
    tooltip.classList.add('is-hover');
    this.positionTooltip(node);
    tooltip.style.display = 'block';
  };

  InfiniteBipartiteExplorer.prototype.dismissHoverTooltip = function () {
    if (this.selectedNode) return; // click tooltip is open, leave it alone
    if (!this.tooltipEl) return;
    this.tooltipEl.classList.remove('is-hover');
    this.tooltipEl.style.display = 'none';
    this.tooltipEl.innerHTML = '';
  };

  // -----------------------------------------------------------------------
  // Click handling
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.handleNodeClick = function (node) {
    if (!node) return;
    if (node.type === 'entity') {
      // Always show the tooltip — non-focal entities get an explicit
      // "Centrar aquí" button instead of being refocused immediately on
      // click. Mirrors the doc-click pattern (which surfaces a "Desplegar"
      // confirmation button).
      this.showEntityTooltip(node);
    } else if (node.type === 'document') {
      this.showDocumentTooltip(node);
    }
  };

  // -----------------------------------------------------------------------
  // Entity tooltip
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.showEntityTooltip = function (node) {
    this.dismissTooltip();
    var tooltip = this.tooltipEl;
    if (!tooltip) return;

    var self = this;
    var typeLabel = entityColors[node.entity_type] || PERSON_COLOR;
    var isFocal = node.id === this.focalEntityCode;

    tooltip.innerHTML = '';

    var header = document.createElement('div');
    header.className = 'graph-tooltip-header';
    var badge = document.createElement('span');
    badge.className = 'entity-type-badge';
    badge.style.background = typeLabel;
    badge.style.color = '#fff';
    badge.textContent = this._typeLabels[node.entity_type] || node.entity_type || '';
    header.appendChild(badge);
    tooltip.appendChild(header);

    var name = document.createElement('div');
    name.className = 'graph-tooltip-name';
    name.textContent = node.label || node.id;
    tooltip.appendChild(name);

    var ref = document.createElement('div');
    ref.className = 'graph-tooltip-ref';
    ref.textContent = node.id;
    tooltip.appendChild(ref);

    var meta = document.createElement('div');
    meta.className = 'graph-tooltip-meta';
    meta.textContent = this._linkedDocsLabel(node.linked_count);
    tooltip.appendChild(meta);

    // For non-focal entities, surface a single explicit refocus action
    // (mirrors the doc-click "Desplegar" pattern). The focal entity
    // doesn't get this button — it's already the centre of the graph.
    if (!isFocal) {
      var actions = document.createElement('div');
      actions.className = 'graph-tooltip-actions';
      var refocusBtn = document.createElement('button');
      refocusBtn.type = 'button';
      refocusBtn.className = 'graph-tooltip-btn';
      refocusBtn.textContent = this._i18n.refocus || '';
      refocusBtn.addEventListener('click', function () {
        self.refocusOn(node.id);
      });
      actions.appendChild(refocusBtn);
      tooltip.appendChild(actions);
    }

    this.positionTooltip(node);
    tooltip.style.display = 'block';
    this.selectedNode = node;
  };

  // -----------------------------------------------------------------------
  // Document tooltip
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.showDocumentTooltip = function (node) {
    this.dismissTooltip();
    var self = this;
    var tooltip = this.tooltipEl;
    if (!tooltip) return;

    // Match the entity-page tooltip pattern (entity.js):
    // - title is a link
    // - actions appended via the sidecar map lookup (O(1) sync; the `.then`
    //   is retained for code shape but resolves synchronously)
    var html = '';
    if (node.date_expression) {
      html += '<div class="graph-tooltip-date">' + escapeHtml(markDate(formatDate(node.date_expression), node.date_certainty)) + '</div>';
    }
    var rolesSet = this.focalDocRoles.get(node.reference_code);
    if (rolesSet && rolesSet.size > 0) {
      var roleLabelList = [];
      // An undeclared relation code reads as its bare code, not "rel:<code>"
      rolesSet.forEach(function (r) { roleLabelList.push(self._roleLabels[r] || String(r).replace(/^rel:/, '')); });
      html += '<div class="graph-tooltip-role">' + escapeHtml(roleLabelList.join(', ')) + '</div>';
    }
    html += '<div class="graph-tooltip-name"><a href="/' + escapeHtml(node.reference_code) + '/" target="_blank">' + escapeHtml(node.title || node.reference_code) + '</a></div>';
    html += '<div class="graph-tooltip-ref">' + escapeHtml(node.reference_code) + '</div>';

    tooltip.innerHTML = html;
    this.positionTooltip(node);
    tooltip.style.display = 'block';
    this.selectedNode = node;

    if (node.expanded) return;

    // Resolve expandability lazily, then append the action button if any
    // new entities are reachable from this document.
    this.lookupDocEntities(node.reference_code).then(function (codes) {
      if (self.selectedNode !== node) return; // user moved on
      var newCodes = codes.filter(function (c) { return !self.graphNodes.has(c); });
      node.expandable = newCodes.length > 0;
      if (newCodes.length === 0) return;

      var actions = document.createElement('div');
      actions.className = 'graph-tooltip-actions';
      var span = document.createElement('span');
      // connectedTo is injected as a {one, other} plural dict (data-i18n);
      // select the CLDR form for this count. Blob-only, no fallback.
      span.textContent = self._connectedToLabel(newCodes.length) + ' ';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'graph-tooltip-btn';
      btn.textContent = self._i18n.expand || '';
      btn.addEventListener('click', function () {
        btn.textContent = self._i18n.loading || '';
        btn.disabled = true;
        self.expandDocument(node);
      });
      actions.appendChild(span);
      actions.appendChild(btn);
      tooltip.appendChild(actions);
    });
  };

  // -----------------------------------------------------------------------
  // Expandability lookup via doc-entities sidecar
  //
  // Returns the list of entity codes linked to `refCode`, read from the
  // per-focal sidecar map merged into `this.docEntitiesMap` by
  // `loadDocEntitiesShard`. Returns `[]` for docs whose focal sidecar
  // hasn't been loaded (shouldn't happen — every focal's entity-links
  // shard is fetched in parallel with its doc-entities sidecar) or for
  // docs that genuinely link to no other entities.
  //
  // Kept as an async function so the two call sites (the hover tooltip
  // `showDocumentTooltip` and the click handler `expandDocument`) don't
  // need rewriting when the Promise<> shape disappears; JavaScript
  // auto-wraps the synchronous return in a resolved Promise.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.lookupDocEntities = async function (refCode) {
    return this.docEntitiesMap.get(refCode) || [];
  };

  // -----------------------------------------------------------------------
  // Per-focal doc-entities sidecar fetch + merge. Called alongside
  // `/data/entity-links/{focal}.json` whenever the IBE focuses on a new
  // entity (initial load or refocus). Idempotent: a focal whose sidecar
  // has already been merged is skipped, so refocusing back to a known
  // focal is free.
  // -----------------------------------------------------------------------

  // A second call while the first is pending returns the same promise, so a
  // refocus back to a focal waits for its sidecar instead of drawing its
  // documents as not expandable.
  InfiniteBipartiteExplorer.prototype.loadDocEntitiesShard = function (entityCode) {
    this._docEntitiesPending = this._docEntitiesPending || new Map();
    if (this._docEntitiesPending.has(entityCode)) return this._docEntitiesPending.get(entityCode);
    var p = this._loadDocEntitiesShard(entityCode);
    this._docEntitiesPending.set(entityCode, p);
    return p;
  };

  InfiniteBipartiteExplorer.prototype._loadDocEntitiesShard = async function (entityCode) {
    if (this.docEntitiesShards.has(entityCode)) return;
    this.docEntitiesShards.add(entityCode);
    try {
      var res = await fetch('/data/doc-entities/' + entityCode + '.json');
      if (!res.ok) return;
      var shard = await res.json();
      for (var ref in shard) {
        if (!Object.prototype.hasOwnProperty.call(shard, ref)) continue;
        // First writer wins; per-focal shards share entity code membership
        // for the same reference_code, so merging is a no-op in practice.
        if (!this.docEntitiesMap.has(ref)) {
          this.docEntitiesMap.set(ref, shard[ref]);
        }
      }
    } catch (e) {
      // Sidecar unreachable — doc nodes for this focal render hollow
      // (expandable=false). Non-fatal: the graph still works.
    }
  };

  // -----------------------------------------------------------------------
  // Tooltip positioning and dismissal
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.positionTooltip = function (node) {
    var tooltip = this.tooltipEl;
    if (!tooltip || !this.graphInstance || node.x === undefined) return;
    var coords = this.graphInstance.graph2ScreenCoords(node.x, node.y);
    tooltip.style.left = (coords.x + 12) + 'px';
    tooltip.style.top = (coords.y - 8) + 'px';
    tooltip.style.transform = 'translate(-50%, -100%)';
  };

  InfiniteBipartiteExplorer.prototype.updateTooltipPosition = function () {
    if (this.selectedNode && this.graphInstance) {
      this.positionTooltip(this.selectedNode);
    }
  };

  InfiniteBipartiteExplorer.prototype.dismissTooltip = function () {
    if (this.tooltipEl) {
      this.tooltipEl.style.display = 'none';
      this.tooltipEl.classList.remove('is-hover');
      this.tooltipEl.innerHTML = '';
    }
    this.selectedNode = null;
  };

  // -----------------------------------------------------------------------
  // Entity loading
  // -----------------------------------------------------------------------

  // -----------------------------------------------------------------------
  // Shard projection: (focal × doc × role) triples → {nodes, edges, roles}
  //
  // The entity-links shard is intentionally granular at the edge level —
  // one JSON entry per relationship. A doc linked to the focal in two roles
  // (e.g. both `creator` and `subject`) appears twice in the shard. The
  // bipartite graph is `focal -- {role-labelled edges} -- doc`; each unique
  // doc should be ONE node, each shard entry is ONE edge. Also accumulates
  // a per-doc role set on `this.focalDocRoles` so the tooltip can render
  // "Creador, Materia" for multi-role docs instead of arbitrarily picking
  // one. Safe to call repeatedly — role accumulation is idempotent.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.buildFocalBipartite = function (entityCode, shardEntries) {
    var seen = new Set();
    var docNodes = [];
    var docEdges = [];
    for (var i = 0; i < shardEntries.length; i++) {
      var entry = shardEntries[i];
      var ref = entry.reference_code;
      if (!seen.has(ref)) {
        seen.add(ref);
        docNodes.push({
          id: ref,
          type: 'document',
          title: entry.title,
          date_expression: entry.date_expression,
          date_certainty: entry.date_certainty || '',
          reference_code: ref,
          repository_code: entry.repository_code,
          expandable: undefined,  // resolved synchronously from doc-entities sidecar
          expanded: false
        });
      }
      if (!this.focalDocRoles.has(ref)) this.focalDocRoles.set(ref, new Set());
      // Role keys as the role filter uses them: the code in lowercase, or
      // "rel:<code>" for a link that carries related_to
      this.focalDocRoles.get(ref).add(entry.role ? (entry.related_to ? 'rel:' : '') + String(entry.role).toLowerCase() : entry.role);
      docEdges.push({ source: entityCode, target: ref, role: entry.role, related_to: entry.related_to || null });
    }
    return { docNodes: docNodes, docEdges: docEdges };
  };

  // Resolves true when it drew the entity, false when a refocus overtook
  // it, which then leaves the graph to the refocus.
  InfiniteBipartiteExplorer.prototype.loadEntity = async function (entityCode) {
    this.focalEntityCode = entityCode;
    var gen = this._refocusGen = (this._refocusGen || 0) + 1;
    var selfGen = this;
    var current = function () { return selfGen._refocusGen === gen; };
    // Role aggregations are per-focal; clear on focal change so a doc
    // that re-appears under a different focal doesn't inherit stale roles.
    this.focalDocRoles.clear();

    // Fetch entity-links shard + doc-entities sidecar in parallel.
    // Doc-entities sidecar merges into this.docEntitiesMap for O(1)
    // expandability lookup on the doc nodes about to be projected.
    var self = this;
    var shardFetch = this.shardCache.has(entityCode)
      ? Promise.resolve()
      : fetch('/data/entity-links/' + entityCode + '.json')
          .then(function (res) { return res.ok ? res.json() : []; })
          .catch(function () { return []; })
          .then(function (data) { if (current()) self.shardCache.set(entityCode, data); });
    await Promise.all([shardFetch, this.loadDocEntitiesShard(entityCode)]);
    if (!current()) return false;

    var shard = this.shardCache.get(entityCode) || [];

    // Focal entity: render all linked documents (matches entity detail page)
    var capped = shard.slice().sort(function (a, b) {
      var da = a.date_expression || '';
      var db = b.date_expression || '';
      return self._coll.compare(db, da);
    });

    // Entity node metadata
    var meta = await this.fetchEntityMeta(entityCode);
    if (!current()) return false;
    if (this._leaveMissingEntity(entityCode)) return false;
    var entityNode = {
      id: entityCode,
      type: 'entity',
      label: meta.label,
      entity_type: meta.entity_type,
      linked_count: distinctDescriptions(shard)
    };

    var projection = this.buildFocalBipartite(entityCode, capped);
    var newNodes = [entityNode].concat(projection.docNodes);
    this.addNodesToGraph(newNodes, projection.docEdges, entityCode);
    this._drawnFocal = entityCode;
    return true;
  };

  // -----------------------------------------------------------------------
  // Entity metadata fetch (with cache)
  // -----------------------------------------------------------------------

  // Load and index /data/entity-index.json once. The index carries
  // display_name, entity_type, and linked_description_count per entity —
  // the same three fields the node needs — as structured data emitted by
  // scripts/precompute-links.js. A single index fetch (memoized) serves
  // every node, replacing one rendered-HTML page fetch per entity.
  InfiniteBipartiteExplorer.prototype.loadEntityIndex = function () {
    var self = this;
    if (this.entityIndexPromise) return this.entityIndexPromise;
    this.entityIndexPromise = fetch('/data/entity-index.json')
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
        self.entityIndexMap = map;
        return map;
      })
      .catch(function () {
        // Do not memoize a failed load: clear the promise so a later expansion
        // refetches. A transient fetch failure must not permanently blank
        // expanded-entity metadata; entityIndexMap stays null so callers keep
        // retrying through loadEntityIndex().
        self.entityIndexPromise = null;
        return new Map();
      });
    return this.entityIndexPromise;
  };

  InfiniteBipartiteExplorer.prototype.fetchEntityMeta = async function (entityCode) {
    if (this.entityMeta.has(entityCode)) {
      return this.entityMeta.get(entityCode);
    }

    var index = this.entityIndexMap || await this.loadEntityIndex();
    // A failed load gives an empty map and leaves entityIndexMap null: the
    // fallback is returned but not cached, so a later call reads the index
    var indexLoaded = this.entityIndexMap !== null;
    var meta = metaFromRecord(entityCode, index.get(entityCode));
    if (indexLoaded) this.entityMeta.set(entityCode, meta);
    return meta;
  };

  // An address or an example button can name an entity the site has no page
  // for, which the index leaves out. Drawing it would give a node named by
  // its code and a card linking to a missing page, so the graph is emptied,
  // whatever it held, and the host shows its opening message.
  // Returns whether the entity is missing; false when the index did not load.
  InfiniteBipartiteExplorer.prototype._leaveMissingEntity = function (entityCode) {
    if (!this.entityIndexMap || this.entityIndexMap.has(entityCode)) return false;
    this.entityMeta.delete(entityCode);
    this.focalEntityCode = null;
    this._drawnFocal = null;
    this.focalRoleFilter = new Set();
    this.dismissTooltip();
    this.graphNodes.clear();
    this.graphEdges = [];
    this.hopDistance = new Map();
    if (this.graphInstance) this.graphInstance.graphData({ nodes: [], links: [] });
    this.rebuildAdjacency();
    if (this.onEntityMissing) this.onEntityMissing(entityCode);
    return true;
  };

  // A node's metadata from its entity-index.json record, or the fallback
  // (the code as label, a person, no count) when there is none.
  function metaFromRecord(entityCode, rec) {
    var meta = { label: entityCode, entity_type: 'person', linked_count: 0 };
    if (rec) {
      // `label` names the node, where the person stands alone; `name` is
      // for phrases about them
      if (rec.display_name) meta.label = meta.name = rec.display_name;
      if (rec.qualified_name) meta.label = rec.qualified_name;
      if (rec.thin) meta.thin = true;
      if (rec.entity_type) meta.entity_type = rec.entity_type;
      if (rec.linked_description_count != null) {
        meta.linked_count = rec.linked_description_count;
      }
      if (rec.gender) meta.gender = rec.gender;
      if (rec.relation_count) meta.relation_count = rec.relation_count;
    }
    return meta;
  }

  // -----------------------------------------------------------------------
  // Incremental node addition (adapted from entity.js lines 716-760)
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.addNodesToGraph = function (newNodes, newEdges, anchorId) {
    var currentData = this.graphInstance.graphData();
    var existingNodeIds = new Set(currentData.nodes.map(function (n) { return n.id; }));
    var existingEdgeKeys = new Set(currentData.links.map(function (l) {
      var s = typeof l.source === 'object' ? l.source.id : l.source;
      var t = typeof l.target === 'object' ? l.target.id : l.target;
      return s + '→' + t;
    }));

    // Filter duplicates
    var filteredNodes = newNodes.filter(function (n) { return !existingNodeIds.has(n.id); });
    var filteredEdges = newEdges.filter(function (e) {
      var key = e.source + '→' + e.target;
      return !existingEdgeKeys.has(key);
    });

    // Position new nodes around the anchor on a ring whose radius scales
    // with node count, with a small jitter so coincident positions don't
    // deadlock the (deliberately weak) charge force.
    var anchor = currentData.nodes.find(function (n) { return n.id === anchorId; });
    if (anchor && filteredNodes.length > 0) {
      var n = filteredNodes.length;
      // ~12px arc-length per neighbour, with floor and ceiling
      var radius = Math.max(30, Math.min(260, (12 * n) / (2 * Math.PI) + 30));
      filteredNodes.forEach(function (node, i) {
        var angle = (2 * Math.PI * i) / n + (Math.random() - 0.5) * 0.2;
        var r = radius + (Math.random() - 0.5) * 10;
        node.x = anchor.x + r * Math.cos(angle);
        node.y = anchor.y + r * Math.sin(angle);
      });
    }

    // Update internal maps
    var self = this;
    filteredNodes.forEach(function (n) { self.graphNodes.set(n.id, n); });
    filteredEdges.forEach(function (e) { self.graphEdges.push(e); });

    this.graphInstance.graphData({
      nodes: currentData.nodes.concat(filteredNodes),
      links: currentData.links.concat(filteredEdges)
    });
    this.graphInstance.d3ReheatSimulation();
    this.rebuildAdjacency();

    // Resolve expandability for freshly-added doc nodes from the
    // merged doc-entities sidecar (O(1) per node, synchronous). Nodes
    // whose ref is missing from the map fall back to hollow — this only
    // happens if the sidecar fetch failed or the doc was dragged in from
    // a focal whose sidecar hasn't been loaded yet.
    var newDocNodes = filteredNodes.filter(function (n) {
      return n.type === 'document' && n.expandable === undefined;
    });
    if (newDocNodes.length > 0) this._resolveExpandability(newDocNodes);
  };

  // -----------------------------------------------------------------------
  // Visible-viewport entity codes — used by the entity explorer's
  // "filter to graph viewport" toggle. Returns the set of entity codes
  // whose nodes currently render inside the canvas viewport rectangle.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.getVisibleEntityCodes = function () {
    var codes = new Set();
    var bounds = this._getViewportBounds();
    if (!bounds) return codes;
    this.graphNodes.forEach(function (node, id) {
      if (node.type !== 'entity') return;
      if (node.x === undefined || node.y === undefined) return;
      if (node._visible === false) return;
      if (node.x >= bounds.minX && node.x <= bounds.maxX &&
          node.y >= bounds.minY && node.y <= bounds.maxY) {
        codes.add(id);
      }
    });
    return codes;
  };

  // Returns full entity records for nodes currently inside the viewport,
  // including label, type, and linked_count, so the explorer can render
  // result cards without going through Pagefind.
  InfiniteBipartiteExplorer.prototype.getVisibleEntities = function () {
    var entities = [];
    var bounds = this._getViewportBounds();
    if (!bounds) return entities;
    var self = this;
    this.graphNodes.forEach(function (node, id) {
      if (node.type !== 'entity') return;
      if (node.x === undefined || node.y === undefined) return;
      if (node._visible === false) return;
      if (node.x >= bounds.minX && node.x <= bounds.maxX &&
          node.y >= bounds.minY && node.y <= bounds.maxY) {
        var meta = self.entityMeta.get(id) || {};
        entities.push({
          entity_code: id,
          label: node.label || meta.label || id,
          entity_type: node.entity_type || meta.entity_type || 'person',
          linked_count: node.linked_count || meta.linked_count || 0,
          thin: !!meta.thin
        });
      }
    });
    return entities;
  };

  InfiniteBipartiteExplorer.prototype._getViewportBounds = function () {
    if (!this.graphInstance) return null;
    var rect = this.container.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    var topLeft, bottomRight;
    try {
      topLeft = this.graphInstance.screen2GraphCoords(0, 0);
      bottomRight = this.graphInstance.screen2GraphCoords(rect.width, rect.height);
    } catch (e) {
      return null;
    }
    return {
      minX: Math.min(topLeft.x, bottomRight.x),
      maxX: Math.max(topLeft.x, bottomRight.x),
      minY: Math.min(topLeft.y, bottomRight.y),
      maxY: Math.max(topLeft.y, bottomRight.y)
    };
  };

  // -----------------------------------------------------------------------
  // Expandability resolution from the merged doc-entities sidecar map.
  //
  // Synchronous and O(docs × avg_codes). For Bolívar's 899 docs × ~3
  // linked entities average, this is well under 3K ops and runs in a
  // single tick. Replaces the prior sequential Pagefind loop whose wall
  // time scaled linearly with CDN latency × doc count (20–45 s on prod
  // for the same focal).
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype._resolveExpandability = function (docNodes) {
    var map = this.docEntitiesMap;
    var graphNodes = this.graphNodes;
    var dirty = false;
    for (var i = 0; i < docNodes.length; i++) {
      var node = docNodes[i];
      if (!graphNodes.has(node.id)) continue;
      var codes = map.get(node.reference_code);
      if (!codes || codes.length === 0) {
        node.expandable = false;
      } else {
        node.expandable = false;
        for (var j = 0; j < codes.length; j++) {
          if (!graphNodes.has(codes[j])) { node.expandable = true; break; }
        }
      }
      dirty = true;
    }
    if (dirty) this._redraw();
  };

  // -----------------------------------------------------------------------
  // Adjacency rebuild
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.rebuildAdjacency = function () {
    var nodeNeighbours = new Map();
    var nodeLinks = new Map();

    var data = this.graphInstance.graphData();
    data.links.forEach(function (l) {
      var s = typeof l.source === 'object' ? l.source.id : l.source;
      var t = typeof l.target === 'object' ? l.target.id : l.target;

      if (!nodeNeighbours.has(s)) nodeNeighbours.set(s, new Set());
      if (!nodeNeighbours.has(t)) nodeNeighbours.set(t, new Set());
      nodeNeighbours.get(s).add(t);
      nodeNeighbours.get(t).add(s);

      if (!nodeLinks.has(s)) nodeLinks.set(s, new Set());
      if (!nodeLinks.has(t)) nodeLinks.set(t, new Set());
      nodeLinks.get(s).add(l);
      nodeLinks.get(t).add(l);
    });

    this.nodeNeighbours = nodeNeighbours;
    this.nodeLinks = nodeLinks;
  };

  // -----------------------------------------------------------------------
  // Legend rendering
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.renderLegend = function () {
    var el = this.legendEl;
    if (!el) return;

    var _i18n = this._i18n;
    el.innerHTML = [
      legendItem(PERSON_COLOR, 'filled', _i18n.legendPerson || ''),
      legendItem(CORPORATE_COLOR, 'filled', _i18n.legendCorporateFamily || ''),
      legendItem(DOC_COLOR, 'filled', _i18n.legendDocExpandable || ''),
      legendItem(DOC_COLOR, 'hollow', _i18n.legendDocPlain || '')
    ].join('');

    function legendItem(color, style, label) {
      var dotStyle;
      if (style === 'hollow') {
        dotStyle = 'background:transparent;border:1.5px solid ' + color + ';';
      } else {
        dotStyle = 'background:' + color + ';';
      }
      return '<span class="graph-legend-item">'
        + '<span class="graph-legend-dot" style="' + dotStyle + '"></span>'
        + '<span>' + label + '</span>'
        + '</span>';
    }
  };

  // -----------------------------------------------------------------------
  // Date formatter — the page's language is the one in <html lang>, which
  // Hugo writes from the site's [ui] language setting.
  // -----------------------------------------------------------------------

  // Marks a description's date as approximate or uncertain
  // (date-certainty.js); the date is returned unchanged without it.
  function markDate(text, certainty) {
    return window.zasquaMarkDate ? window.zasquaMarkDate(text, certainty) : text;
  }

  function formatDate(dateStr) {
    return narrativeDate(dateStr, (document.documentElement && document.documentElement.lang) || undefined);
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

  // -----------------------------------------------------------------------
  // HTML escape helper
  // -----------------------------------------------------------------------

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // -----------------------------------------------------------------------
  // Expand document — load entity connections
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.expandDocument = async function (node) {
    this.dismissTooltip();

    // Synchronous lookup via the merged doc-entities sidecar map. The
    // `await` is preserved so the call shape matches the remaining async
    // `fetchEntityMeta` / `addNodesToGraph` chain below.
    var entityCodes = await this.lookupDocEntities(node.reference_code);
    // Filter out entities already in the graph
    var self0 = this;
    var newCodes = entityCodes.filter(function (c) { return !self0.graphNodes.has(c); });

    if (newCodes.length === 0) {
      // Mark as expanded even if no new entities — all connections already loaded
      node.expanded = true;
      this._redraw();
      return;
    }

    // No cap — expand all connected entities (the explorer is infinite by name)

    // Batch-fetch entity metadata via Promise.all (pattern from entity.js lines 669-684)
    var self = this;
    var metaResults = await Promise.all(newCodes.map(function (code) {
      return self.fetchEntityMeta(code);
    }));

    // A refocus during the load may have taken the document off the graph
    if (!this.graphNodes.has(node.id)) return;

    // A linked code without a record in the index has no page, so it gets no
    // node, as on the entity page's graph
    var index = this.entityIndexMap;
    var known = newCodes.map(function (code, i) { return { code: code, meta: metaResults[i] }; })
      .filter(function (e) { return !index || index.has(e.code); });

    var newEntityNodes = known.map(function (e) {
      var code = e.code;
      var meta = e.meta;
      return {
        id: code,
        type: 'entity',
        label: meta.label,
        entity_type: meta.entity_type,
        linked_count: meta.linked_count
      };
    });

    var newEdges = known.map(function (e) {
      return { source: node.reference_code, target: e.code, role: '' };
    });

    // Mark document as expanded
    node.expanded = true;

    this.addNodesToGraph(newEntityNodes, newEdges, node.id);
    this.computeHopDistances();

    // While a refocus is loading, the card is left for it to fill
    if (this.onEntityFocused && this._drawnFocal === this.focalEntityCode) {
      this.onEntityFocused(
        this.focalEntityCode,
        this._focusMeta(this.focalEntityCode),
        this.shardCache.get(this.focalEntityCode) || []
      );
    }
  };

  // -----------------------------------------------------------------------
  // Refocus on a new entity
  // -----------------------------------------------------------------------

  // Back and Forward refocus on the entity the entry names, in its state
  // or, for the entry the page was opened at, in its address, without
  // adding an entry of their own. They refocus even on the current entity,
  // so that a click still loading is overtaken and pushes no entry over the
  // forward history.
  InfiniteBipartiteExplorer.prototype._onPopState = function (e) {
    var code = (e && e.state && e.state.entidad) || new URLSearchParams(location.search).get('entidad');
    if (code) this.refocusOn(code, { fromHistory: true });
  };

  // opts.fromHistory: the refocus comes from Back or Forward, so the
  // address already names the entity and no entry is pushed.
  InfiniteBipartiteExplorer.prototype.refocusOn = async function (entityCode, opts) {
    this.dismissTooltip();
    this.focalEntityCode = entityCode;
    // Each refocus gets a number; one that a later refocus has overtaken,
    // even to the same entity, stops at its next await and writes nothing
    var gen = this._refocusGen = (this._refocusGen || 0) + 1;
    var selfGen = this;
    var current = function () { return selfGen._refocusGen === gen; };
    // Role aggregations are per-focal; clear on focal change. Mirrors
    // the loadEntity reset so the tooltip never shows stale roles from
    // a previous focal.
    this.focalDocRoles.clear();

    // Fetch entity-links shard + doc-entities sidecar in parallel.
    var selfRefocus = this;
    var shardFetch = this.shardCache.has(entityCode)
      ? Promise.resolve()
      : fetch('/data/entity-links/' + entityCode + '.json')
          .then(function (res) { return res.ok ? res.json() : []; })
          .catch(function () { return []; })
          .then(function (data) { if (current()) selfRefocus.shardCache.set(entityCode, data); });
    await Promise.all([shardFetch, this.loadDocEntitiesShard(entityCode)]);
    // A later refocus has taken over: leave the graph, card and URL to it
    if (!current()) return;

    var shard = this.shardCache.get(entityCode) || [];
    // Focal entity: render all linked documents (matches entity detail page)
    var capped = shard.slice().sort(function (a, b) {
      var da = a.date_expression || '';
      var db = b.date_expression || '';
      return selfRefocus._coll.compare(db, da);
    });

    // The index record: label, type, gender and relation count. On a failed
    // index load it is a fallback, not cached, with no count of its own.
    var meta = await this.fetchEntityMeta(entityCode);
    if (!current()) return;
    if (this._leaveMissingEntity(entityCode)) return;
    var fromIndex = this.entityMeta.has(entityCode);

    // Prune distant nodes, after the last await, once this refocus is known
    // to be the latest
    this.pruneDistantNodes(entityCode);

    // Ensure entity node exists (may not if it was pruned as too distant)
    if (!this.graphNodes.has(entityCode)) {
      var entityNodeForRefocus = {
        id: entityCode,
        type: 'entity',
        label: meta.label,
        entity_type: meta.entity_type,
        linked_count: distinctDescriptions(shard)
      };
      this.addNodesToGraph([entityNodeForRefocus], [], entityCode);
    } else {
      // Update linked_count on existing node, and its label and type once
      // the index has them
      var existingNode = this.graphNodes.get(entityCode);
      existingNode.linked_count = distinctDescriptions(shard);
      if (fromIndex) {
        existingNode.label = meta.label;
        existingNode.entity_type = meta.entity_type;
      }
    }

    var self = this;
    var projection = this.buildFocalBipartite(entityCode, capped);

    this.addNodesToGraph(projection.docNodes, projection.docEdges, entityCode);
    this.computeHopDistances();

    // Update URL
    if (!(opts && opts.fromHistory)) {
      history.pushState({ entidad: entityCode }, '', '?entidad=' + entityCode);
    }

    // Pan to entity node
    var node = this.graphNodes.get(entityCode);
    if (node && node.x !== undefined && this.graphInstance) {
      this.graphInstance.centerAt(node.x, node.y, 400);
    }

    // Reset focal-card role filter on focal change; a refocus on the entity
    // already drawn (Back to its own entry) keeps it, as the sidebar does
    if (this._drawnFocal !== entityCode) this.focalRoleFilter = new Set();
    this._drawnFocal = entityCode;

    // Apply the sidebar and role filters to the graph as it now stands: a
    // filter change during the load was computed against the entity then
    // drawn, and a recovered node may have changed type
    this._recomputeVisibility();

    // Fire callback for sidebar sync, with the index record (gender and
    // relation count included) even when the node was already drawn
    if (this.onEntityFocused) {
      var entityMeta = this._focusMeta(entityCode);
      this.onEntityFocused(entityCode, entityMeta, shard);
    }
  };

  // -----------------------------------------------------------------------
  // Prune nodes > MAX_HOPS from new focal
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.pruneDistantNodes = function (focalId) {
    this.computeHopDistances(focalId);

    var self = this;
    var toRemove = new Set();

    this.graphNodes.forEach(function (node, id) {
      var hop = self.hopDistance.get(id);
      if (hop === undefined || hop > MAX_HOPS) {
        toRemove.add(id);
      }
    });

    if (toRemove.size === 0) return;

    // Reset the `expanded` flag on any surviving doc nodes whose connected
    // entities are about to be removed — otherwise, if the user navigates
    // back to such a doc later, the tooltip thinks it's already fully
    // expanded and won't offer to re-fetch its entities.
    this.graphNodes.forEach(function (node) {
      if (node.type !== 'document' || !node.expanded) return;
      var neighbours = self.nodeNeighbours.get(node.id) || new Set();
      var lostAnEntity = false;
      neighbours.forEach(function (nid) {
        if (toRemove.has(nid)) {
          var n = self.graphNodes.get(nid);
          if (n && n.type === 'entity') lostAnEntity = true;
        }
      });
      if (lostAnEntity) {
        node.expanded = false;
        node.expandable = undefined; // force re-resolve on next hover
      }
    });

    // Remove from internal maps. Force-graph mutates link source/target
    // from string ids to resolved node objects after the first settle, so
    // normalise before the Set lookup — matching the pattern used for
    // graphData.links below. Without this, pruned edges were never
    // removed from the tracking array (unbounded memory growth bug).
    toRemove.forEach(function (id) { self.graphNodes.delete(id); });
    this.graphEdges = this.graphEdges.filter(function (e) {
      var s = typeof e.source === 'object' ? e.source.id : e.source;
      var t = typeof e.target === 'object' ? e.target.id : e.target;
      return !toRemove.has(s) && !toRemove.has(t);
    });

    // Remove from graphInstance
    var current = this.graphInstance.graphData();
    this.graphInstance.graphData({
      nodes: current.nodes.filter(function (n) { return !toRemove.has(n.id); }),
      links: current.links.filter(function (l) {
        var s = typeof l.source === 'object' ? l.source.id : l.source;
        var t = typeof l.target === 'object' ? l.target.id : l.target;
        return !toRemove.has(s) && !toRemove.has(t);
      })
    });

    this.graphInstance.d3ReheatSimulation();
    this.rebuildAdjacency();
  };

  // -----------------------------------------------------------------------
  // BFS hop-distance computation
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.computeHopDistances = function (focalId) {
    var startId = focalId || this.focalEntityCode;
    if (!startId) return;

    var hopMap = new Map();
    hopMap.set(startId, 0);
    var queue = [startId];

    while (queue.length) {
      var curr = queue.shift();
      var currHop = hopMap.get(curr);
      var neighbours = this.nodeNeighbours.get(curr) || new Set();
      neighbours.forEach(function (nb) {
        if (!hopMap.has(nb)) {
          hopMap.set(nb, currHop + 1);
          queue.push(nb);
        }
      });
    }

    this.hopDistance = hopMap;
  };

  // -----------------------------------------------------------------------
  // Filter application
  // -----------------------------------------------------------------------

  // Sidebar filters: entity-type / search-query (no longer roles — role
  // is per-document and lives on the focal-card filter instead).
  InfiniteBipartiteExplorer.prototype.applyFilters = function (filters) {
    this._lastSidebarFilters = filters || null;
    this._recomputeVisibility();
  };

  // Focal-card filter: which roles (relative to the focal entity) should
  // restrict visible focal docs. Empty set = no restriction.
  InfiniteBipartiteExplorer.prototype.setFocalRoleFilter = function (rolesSet) {
    this.focalRoleFilter = rolesSet instanceof Set ? rolesSet : new Set();
    this._recomputeVisibility();
  };

  InfiniteBipartiteExplorer.prototype._recomputeVisibility = function () {
    var filters = this._lastSidebarFilters || {};
    var hasTypes = filters.entityTypes && filters.entityTypes.size > 0;
    var hasQuery = filters.searchQuery && filters.searchQuery.trim().length > 0;
    var query = hasQuery ? filters.searchQuery.trim().toLowerCase() : '';
    var focalRoles = this.focalRoleFilter || new Set();
    var hasFocalRoles = focalRoles.size > 0;
    var focalCode = this.focalEntityCode;

    var self = this;

    // First pass: entity nodes
    this.graphNodes.forEach(function (node) {
      if (node.type === 'entity') {
        var visible = true;

        if (hasTypes && !filters.entityTypes.has(node.entity_type)) {
          visible = false;
        }

        if (visible && hasQuery) {
          // Pagefind has both names of a person with a qualified one
          var label = (node.label || '').toLowerCase();
          var name = ((self.entityMeta.get(node.id) || {}).name || '').toLowerCase();
          if (label.indexOf(query) === -1 && name.indexOf(query) === -1 && node.id.indexOf(query) === -1) {
            visible = false;
          }
        }

        node._visible = visible;
      }
    });

    // Build a quick lookup for focal-edge roles per doc
    // (only if focal-role filter active)
    var focalDocRoles = null;
    if (hasFocalRoles && focalCode && this.graphInstance) {
      focalDocRoles = new Map(); // docId -> Set<role>
      var data = this.graphInstance.graphData();
      data.links.forEach(function (l) {
        var s = typeof l.source === 'object' ? l.source.id : l.source;
        var t = typeof l.target === 'object' ? l.target.id : l.target;
        var docId = null;
        if (s === focalCode) docId = t;
        else if (t === focalCode) docId = s;
        if (!docId) return;
        var n = self.graphNodes.get(docId);
        if (!n || n.type !== 'document') return;
        if (!focalDocRoles.has(docId)) focalDocRoles.set(docId, new Set());
        focalDocRoles.get(docId).add(l.role ? (l.related_to ? 'rel:' : '') + String(l.role).toLowerCase() : l.role);
      });
    }

    // Second pass: document nodes
    this.graphNodes.forEach(function (node) {
      if (node.type !== 'document') return;

      // Focal-role filter: doc connected to focal must have at least one
      // matching role on its focal edges. Docs not connected to focal are
      // unaffected by this filter.
      if (hasFocalRoles && focalDocRoles && focalDocRoles.has(node.id)) {
        var roles = focalDocRoles.get(node.id);
        var anyMatch = false;
        roles.forEach(function (r) { if (focalRoles.has(r)) anyMatch = true; });
        if (!anyMatch) {
          node._visible = false;
          return;
        }
      }

      // Standard rule: doc visible if at least one connected entity is visible
      var neighbours = self.nodeNeighbours.get(node.id) || new Set();
      var anyVisible = false;
      neighbours.forEach(function (nid) {
        var n = self.graphNodes.get(nid);
        if (n && n.type === 'entity' && n._visible !== false) anyVisible = true;
      });
      node._visible = anyVisible;
    });

    this._redraw();
    if (this.graphInstance) this.graphInstance.d3ReheatSimulation();

    // Notify observers whether the focal entity is currently included
    // in the filtered set so the right-column card can shade itself.
    if (typeof this.onFocalVisibilityChanged === 'function' && this.focalEntityCode) {
      var focal = this.graphNodes.get(this.focalEntityCode);
      this.onFocalVisibilityChanged(focal ? focal._visible !== false : true);
    }
  };

  // -----------------------------------------------------------------------
  // Expose globally
  // -----------------------------------------------------------------------

  window.InfiniteBipartiteExplorer = InfiniteBipartiteExplorer;

})();

// Version: v1.8.0
