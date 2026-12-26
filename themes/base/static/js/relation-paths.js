/**
 * The lit paths of the entity graphs, on the canvas
 *
 * This module deals with drawing a selection (relationSelection in
 * document-relations.js) in the two entity graphs: the links between the
 * selected person or document and everyone related through it, the ring
 * around each lit document, and the names, roles and dates beside the lit
 * nodes. Everything else in the graph fades.
 *
 * The layout moves the nodes, so where a name goes is worked out on each
 * frame by `placeRelationLabels`: above its person when the documents that
 * light them are below, otherwise below, and further out or to one side
 * when that place is taken by another name or a lit node. A label keeps
 * its place from one frame to the next while the place is free, so that
 * names do not jump as the layout settles.
 *
 * Sizes are in screen pixels: force-graph applies the zoom to the canvas,
 * so each is divided by the scale.
 *
 * Load order: after document-relations.js and theme-colors.js, before the
 * graph scripts. The functions are page globals.
 *
 * @version v1.8.0
 */

var RELATION_LINK_WIDTH = 1.75;
var RELATION_FADED = 0.18;
// Between a person and a document of a lit path, so that the names around
// the document have room
var RELATION_LINK_DISTANCE = 95;
var RELATION_LABEL_WIDTH = 150;
var RELATION_NAME_COLOR = '#292524';

// Whether anything fades: a selection with no relations leaves the graph
// as it is at rest.
function hasLitPaths(selection) {
  return !!selection && selection.records.length > 0;
}

function linkEndId(end) {
  return end && typeof end === 'object' ? end.id : end;
}

// 'lit', 'own' (a link of the selected node that no relation uses) or
// 'faded'; '' when nothing fades. A link's ends can be in either order.
function relationLinkState(selection, link) {
  if (!hasLitPaths(selection)) return '';
  var s = linkEndId(link.source);
  var t = linkEndId(link.target);
  if (selection.links.has(relationLinkKey(s, t)) || selection.links.has(relationLinkKey(t, s))) return 'lit';
  return s === selection.id || t === selection.id ? 'own' : 'faded';
}

function relationNodeLit(selection, node) {
  return (node.type === 'document' ? selection.docs : selection.people).has(node.id);
}

// How strongly a node is drawn: a lit one in full, and so are the selected
// person's own documents.
function relationNodeOpacity(selection, node, neighbours) {
  if (!hasLitPaths(selection) || relationNodeLit(selection, node)) return 1;
  var own = selection.type === 'entity' && !selection.picked && node.type === 'document'
    && neighbours && neighbours.has(selection.id);
  return own ? 1 : RELATION_FADED;
}

// A lit document: a dot larger than the others, ringed in the colour of
// the paths.
var RELATION_DOC_RADIUS = 7;
function drawLitDocument(node, ctx, scale, colors) {
  [[RELATION_DOC_RADIUS + 4, colors.path], [RELATION_DOC_RADIUS + 2.5, colors.halo], [RELATION_DOC_RADIUS, colors.document]].forEach(function (c) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, c[0] / scale, 0, 2 * Math.PI);
    ctx.fillStyle = c[1];
    ctx.fill();
  });
}

// The ring around the selected person, whose dot is drawn over it.
function drawSelectedRing(node, radius, ctx, scale, colors) {
  [[radius + 4.5, colors.path], [radius + 3, colors.halo]].forEach(function (c) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, c[0] / scale, 0, 2 * Math.PI);
    ctx.fillStyle = c[1];
    ctx.fill();
  });
}

// `text` in lines no wider than `width`, by `measure`; a word wider than
// that has a line of its own.
function wrapLabel(text, width, measure) {
  var lines = [];
  String(text).split(/\s+/).filter(Boolean).forEach(function (word) {
    var last = lines.length - 1;
    if (last >= 0 && measure(lines[last] + ' ' + word) <= width) lines[last] += ' ' + word;
    else lines.push(word);
  });
  return lines;
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// The box of a label on one side of its node, `out` pixels further away
// than it has to be.
function labelBox(label, side, out) {
  var gap = label.r + 3 + out;
  if (side === 'above') return { x: label.x - label.w / 2, y: label.y - gap - label.h, w: label.w, h: label.h };
  if (side === 'below') return { x: label.x - label.w / 2, y: label.y + gap, w: label.w, h: label.h };
  if (side === 'right') return { x: label.x + gap, y: label.y - label.h / 2, w: label.w, h: label.h };
  return { x: label.x - gap - label.w, y: label.y - label.h / 2, w: label.w, h: label.h };
}

// Gives each label a box that overlaps neither an earlier label's nor a
// lit node: { id, x, y, r, w, h, sides } → Map(id → { box, side, out }).
// `sides` are tried in order, first against the node and then further out;
// `places` holds the last frame's result, tried before the other places as
// near the node, unless the nodes have moved so that its side is now the
// last to try. With `bounds` ({ x, y, w, h }, the visible part of the
// canvas), a place that is cut off is taken only when no other is free. A
// label with no free place goes where it would without the others.
function placeRelationLabels(labels, places, bounds) {
  var nodes = labels.map(function (l) { return { id: l.id, x: l.x - l.r, y: l.y - l.r, w: 2 * l.r, h: 2 * l.r }; });
  var taken = [];
  var out = new Map();
  labels.forEach(function (label) {
    var tries = [];
    var last = places && places.get(label.id);
    var keep = last && last.side !== label.sides[3];
    [0, 14, 28, 44, 62, 82].forEach(function (d) {
      if (keep && last.out === d) tries.push([last.side, d]);
      label.sides.forEach(function (side) { tries.push([side, d]); });
    });
    var clear = tries.filter(function (t) {
      var box = labelBox(label, t[0], t[1]);
      return !taken.some(function (b) { return boxesOverlap(box, b); })
        && !nodes.some(function (n) { return n.id !== label.id && boxesOverlap(box, n); });
    });
    var free = clear.find(function (t) {
      var box = labelBox(label, t[0], t[1]);
      return !bounds || (box.x >= bounds.x && box.y >= bounds.y
        && box.x + box.w <= bounds.x + bounds.w && box.y + box.h <= bounds.y + bounds.h);
    }) || clear[0] || [label.sides[0], 0];
    var box = labelBox(label, free[0], free[1]);
    taken.push(box);
    out.set(label.id, { box: box, side: free[0], out: free[1] });
  });
  return out;
}

// The order in which a person's label tries the sides of their node.
function labelSides(node, selection, nodeOf) {
  var dy = 0;
  selection.docs.forEach(function (ref) {
    var doc = nodeOf(ref);
    if (doc && selection.links.has(relationLinkKey(ref, node.id))) dy += doc.y - node.y;
  });
  return dy > 0 ? ['above', 'right', 'left', 'below'] : ['below', 'right', 'left', 'above'];
}

// Writes the names, roles and dates of a selection. `opts`:
// { selection, nodeOf(id), radiusOf(node, scale), wordsOf(records), dateOf(node),
// font, colors: { path, halo }, places }. Returns the places, to be passed
// back on the next frame. Drawn after every node, so that no node covers a
// name.
function drawRelationLabels(ctx, scale, opts) {
  var selection = opts.selection;
  if (!hasLitPaths(selection)) return null;
  var labels = [];
  var fonts = {
    strong: '600 ' + 13 / scale + 'px ' + opts.font,
    name: '500 ' + 13 / scale + 'px ' + opts.font,
    word: 12.5 / scale + 'px ' + opts.font
  };
  var addLabel = function (node, sides, parts) {
    var lines = [];
    var w = 0;
    parts.forEach(function (p) {
      ctx.font = fonts[p.font];
      var measure = function (t) { return ctx.measureText(t).width * scale; };
      wrapLabel(p.text, RELATION_LABEL_WIDTH, measure).forEach(function (text) {
        lines.push({ text: text, font: p.font, color: p.color });
        w = Math.max(w, measure(text));
      });
    });
    if (!lines.length) return;
    labels.push({
      id: node.id, x: node.x * scale, y: node.y * scale, r: opts.radiusOf(node, scale),
      w: w + 4, h: lines.length * 16 + 2, sides: sides, lines: lines
    });
  };
  var visible = function (id) {
    var node = opts.nodeOf(id);
    return node && node._visible !== false && node.x !== undefined ? node : null;
  };
  // The selected person first: theirs is the name to keep in place
  var people = Array.from(selection.people).sort(function (a, b) {
    return (b === selection.id) - (a === selection.id);
  });
  people.forEach(function (code) {
    var node = visible(code);
    if (!node) return;
    var words = selection.words.has(code) ? opts.wordsOf(selection.words.get(code)) : '';
    addLabel(node, labelSides(node, selection, opts.nodeOf), [
      { text: node.label || node.id, font: code === selection.id ? 'strong' : 'name', color: RELATION_NAME_COLOR },
      { text: words, font: 'word', color: opts.colors.path }
    ]);
  });
  selection.docs.forEach(function (ref) {
    var node = visible(ref);
    if (node) addLabel(node, ['right', 'left', 'below', 'above'], [{ text: opts.dateOf(node), font: 'strong', color: RELATION_NAME_COLOR }]);
  });
  // The dates before the relatives' names: a document has little room
  labels.sort(function (a, b) {
    var rank = function (l) { return l.id === selection.id ? 0 : selection.docs.has(l.id) ? 1 : 2; };
    return rank(a) - rank(b);
  });

  // The visible part of the canvas, in the labels' scale
  var t = ctx.getTransform();
  var density = t.a / scale;
  var places = placeRelationLabels(labels, opts.places, {
    x: -t.e / density, y: -t.f / density, w: ctx.canvas.width / density, h: ctx.canvas.height / density
  });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4 / scale;
  ctx.strokeStyle = opts.colors.halo;
  labels.forEach(function (label) {
    var box = places.get(label.id).box;
    label.lines.forEach(function (line, i) {
      var x = (box.x + box.w / 2) / scale;
      var y = (box.y + 1 + 16 * i + 8) / scale;
      ctx.font = fonts[line.font];
      ctx.strokeText(line.text, x, y);
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, x, y);
    });
  });
  return places;
}

// The view that holds every lit node with room for its name, in a canvas
// of `width` by `height`: { x, y, zoom }, never closer than `zoom`. Null
// when nothing is lit.
function relationView(selection, nodeOf, width, height, zoom) {
  if (!hasLitPaths(selection)) return null;
  var xs = [];
  var ys = [];
  selection.people.forEach(add);
  selection.docs.forEach(add);
  function add(id) {
    var node = nodeOf(id);
    if (!node || node.x === undefined || node._visible === false) return;
    xs.push(node.x);
    ys.push(node.y);
  }
  if (!xs.length) return null;
  var x0 = Math.min.apply(null, xs);
  var x1 = Math.max.apply(null, xs);
  var y0 = Math.min.apply(null, ys);
  var y1 = Math.max.apply(null, ys);
  var fit = Math.min(
    Math.max(width - RELATION_LABEL_WIDTH, width / 3) / Math.max(x1 - x0, 1),
    Math.max(height - 110, height / 3) / Math.max(y1 - y0, 1)
  );
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom: Math.max(0.2, Math.min(zoom, fit)) };
}

// When the view is moved to a new selection, in ms: once the layout has
// begun to spread, and again once it has settled.
var RELATION_FRAME_TIMES = [1200, 2200];
var relationFrameTimer = null;

// Moves `graph` to `viewOf()`, a relationView or null for none. The second
// move is left out when the reader has moved or zoomed the graph since the
// first.
function frameRelationView(graph, viewOf) {
  clearTimeout(relationFrameTimer);
  var last = null;
  function frame(step) {
    relationFrameTimer = setTimeout(function () {
      if (last) {
        var at = graph.centerAt();
        var scale = graph.zoom();
        if (Math.hypot(at.x - last.x, at.y - last.y) * scale > 2 || Math.abs(scale / last.zoom - 1) > 0.02) return;
      }
      last = viewOf();
      if (!last) return;
      graph.centerAt(last.x, last.y, 500);
      graph.zoom(last.zoom, 500);
      if (step + 1 < RELATION_FRAME_TIMES.length) frame(step + 1);
    }, RELATION_FRAME_TIMES[step]);
  }
  frame(0);
}

// Version: v1.8.0
