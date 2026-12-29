/**
 * Infinite Bipartite Entity–Document Graph
 *
 * Drives the `/entidades/` entity-explorer graph surface. Renders a
 * focal entity node surrounded by its linked documents, with lazy
 * expansion on hover and click: expanding a document fetches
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
 * Selection: clicking a person makes them the focal entity and selects
 * them; clicking a document selects it. A selection lights the paths
 * person–document–person of the relations the site has recorded for it
 * (document-relations.js, relation-paths.js), with the names of the people
 * and the date of each document, and the rest of the graph fades. No line
 * joins two people directly: every relation goes through the document that
 * records it. The related people who are not on the canvas are added to
 * it, each linked to that document. The side panel (entity-explorer.js,
 * connected by entidades-wiring.js) shows what is selected and can narrow
 * the lit paths to one. A selection without relations fades nothing.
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
 * linkedDocs and relationCount {one,other} (Intl.PluralRules) and the
 * legend.* items. Numbers, plurals, sorting and dates follow the page's <html lang> through Intl ("March
 * 15, 1723" under en-US, "15 de marzo de 1723" under es-CO).
 *
 * @version v1.8.1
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
  var PATH_COLORS = { path: PERSON_COLOR, halo: NODE_FILL_COLOR, document: themeColor('graph-document-hover') };
  var FADED_LINK_COLOR = themeColor('graph-document-dimmed');
  // Soft pruning limit — distant branches get cleaned up only after very
  // deep exploration. The corpus's worst-case doc has 210 connected
  // entities and only one doc breaks 200, so a normal trail will never
  // hit this and the prune is mostly a long-session safety valve.
  var MAX_HOPS = 50;
  // Distance in pixels from a node's center to its tooltip; below, the
  // tooltip also has to clear the pointer.
  var TOOLTIP_GAP_ABOVE = 8;
  var TOOLTIP_GAP_BELOW = 20;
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
    this.relations = null;         // the site's relations by document, once loaded
    // relationSelection() of the selected person or document, or null
    this.selection = null;
    this.selectionSeq = 0;         // raised by each selection, so a late step can tell it was overtaken
    this.labelPlaces = null;       // where the last frame put the lit names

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

    // Focal-card role filter — set of role strings restricting which focal
    // docs are visible. Empty set = no filter. Composes with applyFilters'
    // visibility flags. Reset on refocus.
    this.focalRoleFilter = new Set();
    // Last filter args from applyFilters, kept so setFocalRoleFilter can
    // recompute visibility consistently with whatever the sidebar last sent.
    this._lastSidebarFilters = null;

    // Callbacks (wired by the entities listing template)
    this.onEntityFocused = null;
    this.onDocumentSelected = null;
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
      var marks = certaintyMarks(line, {
        forms: self._relationForms, siteLang: self._locale, strings: self._i18n.certainty,
        name: focalName, relatedName: line.related_name
      });
      html += '<div class="graph-tooltip-relation">' + marks.open + escapeHtml(focalName) + ', ' + phrase + ' ' + escapeHtml(p.name) + marks.close + '</div>';
    });
    if (lines.length > MAX_DOC_RELATIONS) {
      var more = String(this._i18n.moreRelations || '').replace('{count}', lines.length - MAX_DOC_RELATIONS);
      if (more) html += '<div class="graph-tooltip-relation graph-tooltip-relation--more">' + escapeHtml(more) + '</div>';
    }
    return html;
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
    if (loaded) this._focusCard(startingEntity);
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
      // Do NOT fix the nodes in onEngineStop, or the layout freezes. The host
      // page uses it to list the entities in view once they settle
      .onNodeHover(this.handleHover.bind(this))
      .onNodeClick(this.handleNodeClick.bind(this))
      // Pin a node where the user drops it so a hand-arranged layout stays put
      .onNodeDragEnd(function (node) { node.fx = node.x; node.fy = node.y; })
      .onZoom(this.updateTooltipPosition.bind(this))
      // The lit names are written over the nodes, and an open tooltip
      // follows its node while the layout moves it
      .onRenderFramePost(function (ctx, globalScale) {
        self.drawLabels(ctx, globalScale);
        self.updateTooltipPosition();
      })
      .linkColor(function (link) {
        var state = relationLinkState(self.selection, link);
        return state === 'lit' ? PERSON_COLOR : state === 'faded' ? FADED_LINK_COLOR : LINK_COLOR;
      })
      .linkWidth(function (link) { return relationLinkState(self.selection, link) === 'lit' ? RELATION_LINK_WIDTH : 1; })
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
    // The people and documents of a lit path get more room still, for
    // their names.
    this._charge = function (node) {
      if (hasLitPaths(self.selection) && relationNodeLit(self.selection, node)) return -320;
      return node.type === 'entity' ? -120 : -20;
    };
    this.graphInstance.d3Force('charge').strength(this._charge);
    var graphSelf = this;
    this._linkDistance = function (link) {
      if (relationLinkState(self.selection, link) === 'lit') return RELATION_LINK_DISTANCE;
      // Short links from the focal entity to its docs keep the big
      // focal ring compact. Longer links elsewhere so expanded entity
      // clusters around a doc get breathing room.
      var sId = typeof link.source === 'object' ? link.source.id : link.source;
      var tId = typeof link.target === 'object' ? link.target.id : link.target;
      var focal = graphSelf.focalEntityCode;
      if (focal && (sId === focal || tId === focal)) return 20;
      return 45;
    };
    this.graphInstance.d3Force('link').distance(this._linkDistance).strength(0.5);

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

    // What a selection fades stays faded; without one, hovering a node
    // dims all but its neighbours
    var opacity = 1.0;
    var neighboursOf = this.nodeNeighbours;
    var lit = hasLitPaths(this.selection);
    if (lit) {
      opacity = relationNodeOpacity(this.selection, node, neighboursOf.get(node.id));
    } else if (this.hoveredNode && node.id !== this.hoveredNode.id) {
      var neighbours = neighboursOf.get(this.hoveredNode.id);
      opacity = neighbours && neighbours.has(node.id) ? 1.0 : 0.15;
    }

    ctx.globalAlpha = opacity;

    // All sizes are SCREEN pixels divided by globalScale (force-graph
    // pre-applies the zoom transform to ctx, so dividing by globalScale
    // produces a constant on-screen size regardless of zoom level).
    var s = globalScale;

    if (node.type === 'entity') {
      var color = entityColors[node.entity_type] || PERSON_COLOR;
      var rScreen = this._radiusOf(node);
      var r = rScreen / s;
      if (this.selection && this.selection.id === node.id) drawSelectedRing(node, rScreen, ctx, s, PATH_COLORS);

      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();

      // Label — only when zoomed in. The hover tooltip handles the
      // name on hover, so we no longer draw a canvas label for the hovered
      // node (it produced a duplicate label below the dark tooltip). The
      // names of a lit selection are written by drawLabels.
      var showLabel = s > 1.2 && !lit;
      if (showLabel && node.label) {
        var fontSize = 11 / s;
        ctx.font = fontSize + 'px ' + this.labelFont;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#333';
        ctx.fillText(node.label, node.x, node.y + r + (2 / s));
      }

    } else if (node.type === 'document') {
      if (this.selection && relationNodeLit(this.selection, node)) {
        drawLitDocument(node, ctx, s, PATH_COLORS);
        ctx.globalAlpha = 1.0;
        return;
      }

      // Three visual states — all in screen px
      var docColor = DOC_COLOR;
      if (node.expanded === true) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 4 / s, 0, 2 * Math.PI);
        ctx.fillStyle = docColor;
        ctx.fill();
      } else if (node.expandable === true) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 3 / s, 0, 2 * Math.PI);
        ctx.fillStyle = docColor;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.5 / s, 0, 2 * Math.PI);
        ctx.fillStyle = NODE_FILL_COLOR;
        ctx.fill();
        ctx.strokeStyle = docColor;
        ctx.lineWidth = 1.2 / s;
        ctx.stroke();
      }

      // Document title shown via the dark hover tooltip — no canvas label.

    }

    ctx.globalAlpha = 1.0;
  };

  // The radius of a node in screen pixels
  InfiniteBipartiteExplorer.prototype._radiusOf = function (node) {
    if (node.type === 'document') return RELATION_DOC_RADIUS + 4;
    return Math.max(4, Math.min(11, Math.sqrt(node.linked_count || 1) * 1.5));
  };

  // The names, roles and dates of the lit nodes, over everything else
  InfiniteBipartiteExplorer.prototype.drawLabels = function (ctx, globalScale) {
    if (!hasLitPaths(this.selection)) return;
    var self = this;
    this.labelPlaces = drawRelationLabels(ctx, globalScale, {
      selection: this.selection,
      nodeOf: function (id) { return self.graphNodes.get(id); },
      radiusOf: this._radiusOf.bind(this),
      wordsOf: function (records) { return relationWords(self.relations, records, self.relationVocab()); },
      dateOf: this.documentDate.bind(this),
      font: this.labelFont || 'sans-serif',
      colors: PATH_COLORS,
      places: this.labelPlaces
    });
  };

  // A document's date as the page writes it, or ''
  InfiniteBipartiteExplorer.prototype.documentDate = function (doc) {
    return doc && doc.date_expression ? markDate(formatDate(doc.date_expression), doc.date_certainty) : '';
  };

  // What the phrases are built from, for relationRecordParts
  InfiniteBipartiteExplorer.prototype.relationVocab = function () {
    return { forms: this._relationForms, labels: this._relationLabels, lang: this._locale };
  };

  // -----------------------------------------------------------------------
  // Hit-area paint — must match screen-space sizes used in drawNode so
  // pointer events line up with the visible nodes.
  // -----------------------------------------------------------------------

  InfiniteBipartiteExplorer.prototype.drawNodeHitArea = function (node, color, ctx, globalScale) {
    // A node the filters hide is not there for the pointer either
    if (node._visible === false) return;
    var s = globalScale;
    var r;
    if (node.type === 'entity') {
      r = this._radiusOf(node) / s;
    } else {
      // generous hit area for tiny doc nodes
      r = (this.selection && relationNodeLit(this.selection, node) ? this._radiusOf(node) : 5) / s;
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
    // tooltip drift out of position. _repaint() draws one frame, which is
    // needed once the layout has cooled and force-graph has stopped drawing.
    this._repaint();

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
  // Selection
  // -----------------------------------------------------------------------

  // Selects a person or a document ('entity' or 'document'), lights its
  // paths and adds the related people who are not on the canvas. `picked`
  // narrows the paths to one (relationPathKey).
  InfiniteBipartiteExplorer.prototype.select = function (type, id, picked) {
    this.selection = relationSelection(this.relations, type, id, picked, this._hasDocument.bind(this));
    this.selectionSeq++;
    this.labelPlaces = null;
    this.dismissTooltip();
    this._recomputeVisibility();
    this._applyLayout();
    return this._addRelatedPeople();
  };

  InfiniteBipartiteExplorer.prototype._hasDocument = function (id) {
    var node = this.graphNodes.get(id);
    return !!node && node.type === 'document';
  };

  // Draws the links that are missing between a document and an entity both
  // on the canvas: one of them can have been added through another node.
  InfiniteBipartiteExplorer.prototype._completeLinks = function () {
    var self = this;
    var edges = [];
    this.graphNodes.forEach(function (node, id) {
      if (node.type !== 'document') return;
      var linked = self.nodeNeighbours.get(id);
      (self.docEntitiesMap.get(id) || []).forEach(function (code) {
        if (self.graphNodes.has(code) && !(linked && linked.has(code))) edges.push({ source: id, target: code, role: '' });
      });
    });
    if (edges.length) this.addNodesToGraph([], edges, null);
  };

  // Leaves only one path of the selection lit, or all of them for null.
  // The layout keeps its place, so that the path is where it was.
  InfiniteBipartiteExplorer.prototype.pickRelation = function (pathKey) {
    if (!this.selection) return;
    // Whatever was still loading is overtaken
    this.selectionSeq++;
    this.selection = relationSelection(this.relations, this.selection.type, this.selection.id, pathKey, this._hasDocument.bind(this));
    this.labelPlaces = null;
    // A filter does not hide the people of a path picked by name
    this._recomputeVisibility();
    this._repaint();
    return this._completePaths();
  };

  // Draws what the lit paths lack, and shows a document's card again, which
  // gives the number of people left to expand.
  InfiniteBipartiteExplorer.prototype._completePaths = async function () {
    if (relationLinksDrawn(this.relations, this.selection, this.nodeNeighbours)) return;
    var seq = this.selectionSeq;
    await this._addRelatedPeople();
    var node = this.selection && this.graphNodes.get(this.selection.id);
    if (seq === this.selectionSeq && node && node.type === 'document' && this.onDocumentSelected) this.onDocumentSelected(node);
  };

  InfiniteBipartiteExplorer.prototype.clearSelection = function () {
    this.selection = null;
    this.selectionSeq++;
    this.dismissTooltip();
    this._recomputeVisibility();
    this._applyLayout();
  };

  InfiniteBipartiteExplorer.prototype.selectDocument = async function (referenceCode) {
    var node = this.graphNodes.get(referenceCode);
    if (!node || node.type !== 'document') return;
    // refocusOn leaves the panel to a document opened while it loads
    this._documentOpened = referenceCode;
    this.selectionSeq++;
    var seq = this.selectionSeq;
    // A failed load is tried again here
    this.relations = await loadDocumentRelations();
    if (seq !== this.selectionSeq || !this.graphNodes.has(referenceCode)) return;
    var added = this.select('document', referenceCode);
    if (this.onDocumentSelected) this.onDocumentSelected(node);
    seq = this.selectionSeq;
    await added;
    // Fewer people are left to expand once the related ones are added
    if (seq === this.selectionSeq && this.onDocumentSelected) this.onDocumentSelected(node);
  };

  // The number of a document's entities that are not on the canvas
  InfiniteBipartiteExplorer.prototype.hiddenEntityCount = function (referenceCode) {
    var self = this;
    var index = this.entityIndexMap;
    return (this.docEntitiesMap.get(referenceCode) || []).filter(function (c) {
      return !self.graphNodes.has(c) && (!index || index.has(c));
    }).length;
  };

  // Adds the people of the lit paths who are not on the canvas, and the
  // links to their documents that are missing. Someone without a page is
  // not a node of the graph.
  InfiniteBipartiteExplorer.prototype._addRelatedPeople = async function () {
    var selection = this.selection;
    var seq = this.selectionSeq;
    if (!hasLitPaths(selection)) return;
    var self = this;
    var codes = Array.from(selection.people).filter(function (c) {
      return !self.graphNodes.has(c) && !relationPerson(self.relations, c).no_page;
    });
    var metas = await Promise.all(codes.map(function (c) { return self.fetchEntityMeta(c); }));
    if (seq !== this.selectionSeq) return;
    var nodes = [];
    codes.forEach(function (code, i) {
      if (self.entityIndexMap && !self.entityIndexMap.has(code)) return;
      nodes.push({ id: code, type: 'entity', label: metas[i].label, entity_type: metas[i].entity_type, linked_count: metas[i].linked_count });
    });
    var here = new Set(nodes.map(function (n) { return n.id; }));
    // One ring of new people around each document
    selection.docs.forEach(function (ref) {
      if (!self.graphNodes.has(ref)) return;
      var linked = self.nodeNeighbours.get(ref) || new Set();
      var edges = [];
      var ring = [];
      selection.people.forEach(function (code) {
        if (!selection.links.has(relationLinkKey(ref, code)) || linked.has(code)) return;
        if (here.has(code)) ring.push(nodes.find(function (n) { return n.id === code; }));
        else if (!self.graphNodes.has(code)) return;
        edges.push({ source: ref, target: code, role: '' });
      });
      if (edges.length) self.addNodesToGraph(ring, edges, ref);
    });
    this._completeLinks();
    // Whether a document has anyone left to expand
    this._resolveExpandability(Array.from(selection.docs).map(function (ref) { return self.graphNodes.get(ref); }).filter(Boolean));
    this.computeHopDistances();
    this._recomputeVisibility();
    this._applyLayout();
    this._frameSelection();
  };

  // Gives the lit paths their room in the layout. d3 reads a force's
  // distances and strengths when they are set, not on each tick.
  InfiniteBipartiteExplorer.prototype._applyLayout = function () {
    var g = this.graphInstance;
    if (!g) return;
    if (this._charge) {
      g.d3Force('charge').strength(this._charge);
      g.d3Force('link').distance(this._linkDistance);
    }
    g.d3ReheatSimulation();
    this._repaint();
  };

  // Moves the view to the lit nodes once the layout has spread them, and
  // zooms out when they do not fit.
  InfiniteBipartiteExplorer.prototype._frameSelection = function () {
    var self = this;
    var seq = this.selectionSeq;
    var g = this.graphInstance;
    if (!g) return;
    var zoom = g.zoom();
    frameRelationView(g, function () {
      if (g !== self.graphInstance || seq !== self.selectionSeq) return null;
      var rect = self.container.getBoundingClientRect();
      return relationView(self.selection, function (id) { return self.graphNodes.get(id); }, rect.width, rect.height, zoom);
    });
  };

  // Draws a frame without touching the simulation, which stops drawing
  // once the layout has cooled: setting any accessor marks the canvas for
  // redraw.
  InfiniteBipartiteExplorer.prototype._repaint = function () {
    if (this.graphInstance) this.graphInstance.linkCurvature(this.graphInstance.linkCurvature());
  };

  // -----------------------------------------------------------------------
  // Hover tooltip — the one tooltip of the graph; what is selected is shown
  // in the side panel.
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
    tooltip.style.display = 'block';
    this.positionTooltip(node);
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
      rolesSet.forEach(function (r) { if (r) roleLabelList.push(self._roleLabels[r] || String(r).replace(/^rel:/, '')); });
      if (roleLabelList.length) html += '<div class="graph-tooltip-role">' + escapeHtml(roleLabelList.join(', ')) + '</div>';
    }
    html += '<div class="graph-tooltip-name">' + escapeHtml(node.title || node.reference_code) + '</div>';
    html += '<div class="graph-tooltip-ref">' + escapeHtml(node.reference_code) + '</div>';
    html += this._docRelationLinesHtml(node.reference_code);

    tooltip.innerHTML = html;
    tooltip.classList.add('is-hover');
    tooltip.style.display = 'block';
    this.positionTooltip(node);
  };

  InfiniteBipartiteExplorer.prototype.dismissHoverTooltip = function () {
    if (!this.tooltipEl) return;
    this.tooltipEl.classList.remove('is-hover');
    this.tooltipEl.style.display = 'none';
    this.tooltipEl.innerHTML = '';
  };

  // -----------------------------------------------------------------------
  // Click handling
  // -----------------------------------------------------------------------

  // A person clicked becomes the focal entity, whose documents are drawn;
  // the focal entity itself is only selected again.
  InfiniteBipartiteExplorer.prototype.handleNodeClick = async function (node) {
    if (!node) return;
    if (node.type === 'document') return this.selectDocument(node.id);
    if (node.type !== 'entity') return;
    if (node.id === this.focalEntityCode && node.id === this._drawnFocal) {
      var seq = ++this.selectionSeq;
      this.relations = await loadDocumentRelations();
      return seq === this.selectionSeq && node.id === this.focalEntityCode ? this._focusCard(node.id) : undefined;
    }
    return this.refocusOn(node.id);
  };

  // Selects the focal entity and passes it to the side panel. The index
  // record (gender and relation count included) goes with it.
  InfiniteBipartiteExplorer.prototype._focusCard = function (entityCode) {
    var added = this.select('entity', entityCode);
    if (this.onEntityFocused) {
      this.onEntityFocused(entityCode, this._focusMeta(entityCode), this.shardCache.get(entityCode) || []);
    }
    return added;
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
  // Kept as an async function so that `expandDocument` can await it as it
  // does the other lookups.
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

  // Above the node, or below it when the frame, which hides what falls
  // outside it, has no room above; and within its sides. With no room below
  // either, it ends at the bottom of the frame. The tooltip must be displayed
  // when this is called, since a hidden one has no size.
  InfiniteBipartiteExplorer.prototype.positionTooltip = function (node) {
    var tooltip = this.tooltipEl;
    if (!tooltip || !this.graphInstance || node.x === undefined) return;
    var coords = this.graphInstance.graph2ScreenCoords(node.x, node.y);
    var half = tooltip.offsetWidth / 2;
    var x = Math.max(half, Math.min(coords.x + 12, this.container.clientWidth - half));
    var above = coords.y - TOOLTIP_GAP_ABOVE >= tooltip.offsetHeight;
    tooltip.style.left = x + 'px';
    var lowest = Math.max(0, this.container.clientHeight - tooltip.offsetHeight);
    tooltip.style.top = (above ? coords.y - TOOLTIP_GAP_ABOVE : Math.min(coords.y + TOOLTIP_GAP_BELOW, lowest)) + 'px';
    tooltip.style.transform = above ? 'translate(-50%, -100%)' : 'translate(-50%, 0)';
  };

  InfiniteBipartiteExplorer.prototype.updateTooltipPosition = function () {
    if (this.hoveredNode && this.graphInstance) this.positionTooltip(this.hoveredNode);
  };

  InfiniteBipartiteExplorer.prototype.dismissTooltip = function () {
    if (this.tooltipEl) {
      this.tooltipEl.style.display = 'none';
      this.tooltipEl.classList.remove('is-hover');
      this.tooltipEl.innerHTML = '';
    }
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
          date_start: entry.date_start || null,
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
    this._focalQuery = searchInAddress();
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
    var loaded = await Promise.all([shardFetch, this.loadDocEntitiesShard(entityCode), loadDocumentRelations()]);
    if (!current()) return false;
    this.relations = loaded[2];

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
    this.empty();
    return true;
  };

  // Takes everything off the graph, for the host to show its opening message.
  // An entity still loading is overtaken and draws nothing.
  InfiniteBipartiteExplorer.prototype.empty = function () {
    this._refocusGen = (this._refocusGen || 0) + 1;
    this.focalEntityCode = null;
    this._drawnFocal = null;
    this.focalRoleFilter = new Set();
    this.selection = null;
    this.selectionSeq++;
    this.hoveredNode = null;
    this.dismissTooltip();
    this.graphNodes.clear();
    this.graphEdges = [];
    this.hopDistance = new Map();
    if (this.graphInstance) this.graphInstance.graphData({ nodes: [], links: [] });
    this.rebuildAdjacency();
    if (this.onEmptied) this.onEmptied();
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
      if (rec.primary_function) meta.primary_function = rec.primary_function;
      // The list finds an entity by the year its dates begin in, and by no
      // other of its years; the search index has the same one
      var from = rec.date_earliest;
      if (from) meta.date_earliest = String(from);
      if (rec.date_latest) meta.date_latest = String(rec.date_latest);
      var year = typeof from === 'string' ? /^(\d{4})(?:-|$)/.exec(from.trim()) : null;
      if (typeof from === 'number') meta.year = String(Math.trunc(from));
      else if (year) meta.year = String(Number(year[1]));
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
      // A link drawn from the other end is the same one
      if (existingEdgeKeys.has(key) || existingEdgeKeys.has(e.target + '→' + e.source)) return false;
      existingEdgeKeys.add(key);
      return true;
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
      // One drawn only for a picked relation is not among the results
      if (node._visible === false || node._matches === false) return;
      if (node.x >= bounds.minX && node.x <= bounds.maxX &&
          node.y >= bounds.minY && node.y <= bounds.maxY) {
        var meta = self.entityMeta.get(id) || {};
        entities.push({
          entity_code: id,
          label: node.label || meta.label || id,
          entity_type: node.entity_type || meta.entity_type || 'person',
          primary_function: meta.primary_function,
          date_earliest: meta.date_earliest,
          date_latest: meta.date_latest,
          year: meta.year,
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
      this._completeLinks();
      this._redraw();
      if (this.selection && this.selection.id === node.id && this.onDocumentSelected) this.onDocumentSelected(node);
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
    this._completeLinks();
    this.computeHopDistances();
    this._recomputeVisibility();

    // The panel, if it still shows the document, has no one left to offer
    if (this.selection && this.selection.id === node.id && this.onDocumentSelected) this.onDocumentSelected(node);
  };

  // -----------------------------------------------------------------------
  // Refocus on a new entity
  // -----------------------------------------------------------------------

  // Back and Forward refocus on the entity the entry names, in its state
  // or, for the entry the page was opened at, in its address, without
  // adding an entry of their own. An entry that names none is the page as it
  // is opened, with nothing drawn. They refocus even on the current entity,
  // so that a click still loading is overtaken and pushes no entry over the
  // forward history.
  InfiniteBipartiteExplorer.prototype._onPopState = function (e) {
    var code = (e && e.state && e.state.entidad) || new URLSearchParams(location.search).get('entidad');
    if (code) this.refocusOn(code, { fromHistory: true });
    else this.empty();
  };

  // opts.fromHistory: the refocus comes from Back or Forward, so the
  // address already names the entity and no entry is pushed.
  InfiniteBipartiteExplorer.prototype.refocusOn = async function (entityCode, opts) {
    this.dismissTooltip();
    // A document selected while this loads stays selected
    var seq = ++this.selectionSeq;
    this._documentOpened = null;
    this.focalEntityCode = entityCode;
    this._focalQuery = searchInAddress();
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
    var loaded = await Promise.all([shardFetch, this.loadDocEntitiesShard(entityCode), loadDocumentRelations()]);
    // A later refocus has taken over: leave the graph, card and URL to it
    if (!current()) return;
    this.relations = loaded[2];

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
    this._completeLinks();
    this.computeHopDistances();

    // Update URL
    if (!(opts && opts.fromHistory)) {
      // The sidebar's filters stay in the address with it
      var params = new URLSearchParams(location.search);
      params.set('entidad', entityCode);
      history.pushState({ entidad: entityCode }, '', '?' + params.toString());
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

    // The panel goes to the new focal entity, whose roles the filter now
    // lists, unless it was closed or a document still in the graph was
    // selected while this loaded. That document's people may have been
    // pruned. Awaited by nothing: the related people are added as they load
    var selection = this.selection;
    if (seq === this.selectionSeq || (selection && (selection.id !== this._documentOpened || !this._hasDocument(selection.id)))) this._focusCard(entityCode);
    else if (selection) {
      // The graph around the document has changed, and the number left to
      // expand with it
      if (this.onDocumentSelected) this.onDocumentSelected(this.graphNodes.get(selection.id));
      this._completePaths();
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

  // Sidebar filters: entity type, function, years and search query. A role
  // belongs to a document and is filtered on the focal card instead.
  InfiniteBipartiteExplorer.prototype.applyFilters = function (filters) {
    this._lastSidebarFilters = filters || null;
    // A search that hides and shows nobody leaves the layout at rest. Moving
    // it could take entities in or out of view, for which the list under the
    // viewport filter is made again, by another search
    var shown = function (graph) {
      return Array.from(graph.graphNodes.values(), function (n) { return n._visible !== false; }).join();
    };
    var before = shown(this);
    var self = this;
    this._recomputeVisibility(function () { return shown(self) !== before; });
  };

  // Focal-card filter: which roles (relative to the focal entity) should
  // restrict visible focal docs. Empty set = no restriction.
  InfiniteBipartiteExplorer.prototype.setFocalRoleFilter = function (rolesSet) {
    this.focalRoleFilter = rolesSet instanceof Set ? rolesSet : new Set();
    this._recomputeVisibility();
  };

  // The search in the page's address, which is current when the sidebar has
  // yet to restore it: on opening the page, and on Back and Forward
  function searchInAddress() {
    return (new URLSearchParams(location.search).get('q') || '').trim().toLowerCase();
  }

  InfiniteBipartiteExplorer.prototype._recomputeVisibility = function (changed) {
    var filters = this._lastSidebarFilters || {};
    var hasTypes = filters.entityTypes && filters.entityTypes.size > 0;
    var hasFunctions = filters.functions && filters.functions.size > 0;
    var hasYears = filters.years && filters.years.size > 0;
    var hasQuery = filters.searchQuery && filters.searchQuery.trim().length > 0;
    var query = hasQuery ? filters.searchQuery.trim().toLowerCase() : '';
    var focalRoles = this.focalRoleFilter || new Set();
    var hasFocalRoles = focalRoles.size > 0;

    // The people and the document of a relation picked in the panel are
    // visible whatever the filters
    var picked = this.selection && this.selection.picked ? this.selection : null;

    var self = this;

    // First pass: entity nodes
    this.graphNodes.forEach(function (node) {
      if (node.type === 'entity') {
        var visible = true;

        if (hasTypes && !filters.entityTypes.has(node.entity_type)) {
          visible = false;
        }

        // Without a record in the index, neither is known
        var meta = self.entityMeta.get(node.id);
        if (hasFunctions && meta && !filters.functions.has(meta.primary_function)) visible = false;
        if (hasYears && meta && !filters.years.has(meta.year)) visible = false;

        // The focal entity stays under the search it was chosen in, which can
        // have found it by a name variant the graph's index does not have
        if (visible && hasQuery && !(node.id === self.focalEntityCode && query === self._focalQuery)) {
          // Pagefind has both names of a person with a qualified one
          var label = (node.label || '').toLowerCase();
          var name = ((meta || {}).name || '').toLowerCase();
          if (label.indexOf(query) === -1 && name.indexOf(query) === -1 && node.id.indexOf(query) === -1) {
            visible = false;
          }
        }

        node._visible = visible || !!(picked && picked.people.has(node.id));
        node._matches = visible;
      }
    });

    // Second pass: document nodes
    this.graphNodes.forEach(function (node) {
      if (node.type !== 'document') return;

      // Focal-role filter: doc connected to focal must have at least one
      // matching role on its focal edges. Docs not connected to focal are
      // unaffected by this filter.
      if (hasFocalRoles && self.focalDocRoles.has(node.id) && !(picked && picked.docs.has(node.id))) {
        var roles = self.focalDocRoles.get(node.id);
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

    // The node under the pointer may be hidden now
    if (this.hoveredNode && this.hoveredNode._visible === false) this.handleHover(null);

    if (!changed || changed()) {
      this._redraw();
      if (this.graphInstance) this.graphInstance.d3ReheatSimulation();
    }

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

// Version: v1.8.1
