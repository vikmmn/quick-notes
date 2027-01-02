// Serendipity: the drawing engine. Layers of vector strokes and fills, drawn as SVG.
//
// A note's drawing is a list of layers, bottom first:
//   { id, name, vis, lock, op (opacity 0–1), blend ('normal', 'multiply'…), clip (masked by the layer below), items: [...] }
// Items, bottom first, in note coordinates:
//   stroke { id, t: 's', b: brush, c: colour, s: size, o: opacity, f: 1 if drawn with a pen (real pressure), st: smoothing 0–1 (optional),
//            th: how much pressure thins the line 0–1 (optional), g: group id,
//            dk: Pressure › Darkness 0–1 (optional, 3.49): the colour is darker where the point's width number is high, lighter where low,
//   text   { id, t: 'x', txt, x, y (top-left corner), r: angle (radians), fs: font size, font: CSS font family, c, o, g }
//            (artistic text: a drawing object in its layer, in front of or behind other layers, masked, lassoed…)
//   shapes { id, t: 'b', op: 'union'|'subtract'|'intersect'|'exclude', k: [items, bottom one first], c, o, g }
//            (a non-destructive boolean: the parts stay whole and can be released; each part remembers its layer in L)
//   (3.65, #147/#148) Any item may have mi: the id of the line, vector path or fill that clips it (a mask: it shows only
//            inside that shape's area; it stays an ordinary item on its own layer, so every tool still edits it). A shape
//            that clips others may have mh: 1 (not drawn, only clipping). An artboard (or paper) with cl: 1 clips what is on it.
//   image  { id, t: 'i', src (a link, or Attachments/<name> in Drive), x, y (top-left corner), w, h, r: angle, o, g } p: [[x, y, pressure], …] }
//   fill   { id, t: 'f', c, o, g, d: [[[x, y], …], …], pt: a fill pattern's id (optional) }   (one or more closed outlines)
//   A stroke may have cv: a mathematical curve (curves.js; 3.42): its points then come from the curve's control points,
//   so a nudge moves a control point (a straight line: its end) and never bends it; slicing leaves curves.
//   A stroke may have cs: the id of a home-made pen tip or line style. Those (and fill patterns) are "defs":
//     { id, k: 'tip' | 'line' | 'pat', name, items: [strokes, drawn in the def's own little space], rot (tip turns with the stroke), sp (tip spacing), sz (pattern tile size) }
//     tip: a round box, −50…50 across; line: one repeat, 0…400 along and −50…50 across; pattern: one tile, 0…100 both ways
//     (drawn in hundredths of the size they are used at, so the pen's maths works at a normal scale).
//     A note keeps a copy of every def it uses, in its saved drawing.
// Saved inside the note's Markdown file as <!-- qn:ink {"v":2,"layers":[…]} -->.
// Older notes (groups of strokes, positions relative to the group) are converted when they are opened.
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var LIB = function () { return window.QNLib; };
  var CV = function () { return window.QNCurves; };
  function cvApply(it) { if (it.cv && CV()) CV().apply(it); return it; }

  // ---------- Brushes ----------
  var BRUSH = {
    pen:         { label: 'Pen',         size: 1.6, thin: 0.45, smooth: 0.5,  stream: 0.45 },
    pencil:      { label: 'Pencil',      size: 1.1, thin: 0.2,  smooth: 0.35, stream: 0.3, grain: true },
    marker:      { label: 'Marker',      size: 2.4, thin: 0,    smooth: 0.6,  stream: 0.5 },
    brush:       { label: 'Brush',       size: 2.8, thin: 0.75, smooth: 0.62, stream: 0.5, taper: true },
    highlighter: { label: 'Highlighter', size: 4.2, thin: 0,    smooth: 0.6,  stream: 0.5, blend: 'multiply' }
  };
  var BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-burn', 'color-dodge', 'difference'];

  function uid(p) { return (p || 'i') + Math.random().toString(36).slice(2, 9); }
  function newLayer(name) { return { id: uid('L'), name: name || 'Layer 1', vis: true, lock: false, op: 1, blend: 'normal', clip: false, items: [] }; }
  function colorOf(c) { return !c || c === 'ink' ? 'var(--ink)' : c; }
  // (3.49.0, #176, Founder's choice 5 Dec) Pressure › Darkness: the colour itself changes along the line with how hard the
  // pen pressed, worked out from each point's width number (no new number per point): a hard press darkens it towards
  // black, a light one lightens it towards white, by up to 70% at Darkness 100. The ink stays fully opaque (Opacity is
  // separate and still uses the strength number). Drawn as the line in its own colour, with short runs of it in their
  // shades painted over it, clipped to the line's outline (so no seams at the joins).
  var DK_MIX = 0.7;
  function dkT(it, w) { return Math.max(-1, Math.min(1, (+it.dk || 0) * ((w == null ? 0.5 : w) * 2 - 1))); }
  function dkRuns(it) { // short runs of the line's points, each with its shade (-1 lighter … 1 darker), in tenths
    var P = it.p, n = P.length, step = Math.max(2, Math.round(n / 16)), out = [];
    if (n === 1) return [{ pts: [P[0], P[0]], t: Math.round(dkT(it, P[0][2]) * 10) / 10 }];
    for (var i = 0; i < n - 1; i += step) {
      var seg = P.slice(i, Math.min(n, i + step + 1)), a = 0;
      seg.forEach(function (q) { a += q[2] == null ? 0.5 : q[2]; });
      var t = Math.round(dkT(it, a / seg.length) * 10) / 10, prev = out[out.length - 1];
      if (prev && prev.t === t) prev.pts = prev.pts.concat(seg.slice(1)); // the same shade as the run before: one run
      else out.push({ pts: seg, t: t });
    }
    return out;
  }
  function dkBase(runs) { // the shade covering most of the line: the line is filled with it, and runs of it aren't painted again
    var len = {}, best = 0, bt = 0;
    runs.forEach(function (r) { len[r.t] = (len[r.t] || 0) + r.pts.length; if (len[r.t] > best) { best = len[r.t]; bt = r.t; } });
    return bt;
  }
  function hexRgb(c) {
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c || '').trim()); if (!m) return null;
    var h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mixRgb(rgb, t) { // t > 0 towards black, t < 0 towards white
    var a = Math.abs(t) * DK_MIX, to = t > 0 ? 0 : 255;
    return '#' + rgb.map(function (v) { var x = Math.round(v + (to - v) * a); return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  }
  function dkColor(c, t) { // a CSS colour for the page
    if (!t) return colorOf(c);
    var rgb = hexRgb(c); if (rgb) return mixRgb(rgb, t);
    var a = Math.round(Math.abs(t) * DK_MIX * 100);
    return 'color-mix(in srgb, ' + colorOf(c) + ' ' + (100 - a) + '%, ' + (t > 0 ? '#000' : '#fff') + ')';
  }
  var dkCv = null, dkRgbC = {};
  function dkCanvasColor(col, t) { // for canvases (the live line and the page picture), which can't read var(--ink)
    if (!t) return col;
    var rgb = dkRgbC[col];
    if (!rgb) {
      if (!dkCv) dkCv = document.createElement('canvas').getContext('2d');
      dkCv.fillStyle = '#000'; dkCv.fillStyle = col; var f = String(dkCv.fillStyle), m = /\d+(\.\d+)?/g, v = f.match(m);
      rgb = dkRgbC[col] = hexRgb(f) || (v && v.length >= 3 ? [+v[0], +v[1], +v[2]] : [0, 0, 0]);
    }
    return mixRgb(rgb, t);
  }
  function dkPaint(ctx, it, P, col) { // the shades over a line already filled on a canvas (P: its outline as a Path2D, or null for the current path)
    var W = widthOf(it) * 2.2;
    ctx.save(); if (P) ctx.clip(P, 'nonzero'); else ctx.clip();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = W;
    var runs = dkRuns(it), bt = dkBase(runs);
    if (bt) { ctx.fillStyle = dkCanvasColor(col, bt); ctx.fillRect(-1e7, -1e7, 2e7, 2e7); }
    runs.forEach(function (r) {
      if (r.t === bt) return;
      ctx.strokeStyle = dkCanvasColor(col, r.t); ctx.beginPath(); ctx.moveTo(r.pts[0][0], r.pts[0][1]);
      for (var i = 1; i < r.pts.length; i++) ctx.lineTo(r.pts[i][0], r.pts[i][1]);
      ctx.stroke();
    });
    ctx.restore();
  }
  function boundsOfPts(P) { var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; P.forEach(function (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; }
  function widthOf(it) { return (it.s || 3) * ((BRUSH[it.b] || BRUSH.pen).size); }

  // ---------- Reading and saving ----------
  var DEFS = {};
  // A note's copy only fills a gap: the one in this device's own collection (maybe just edited) wins.
  function addDefs(list, weak) { (list || []).forEach(function (d) { if (d && d.id && d.items && !(weak && DEFS[d.id])) DEFS[d.id] = d; }); }
  // (3.46) Keeping what this version does not understand, so an older app never deletes a newer app's drawing.
  // - An item of a type this version does not know (and a collective holding one) is taken out of the layer's items and kept in
  //   the layer's hidden list `_xi` ({ a: the id of the known item before it, it: the item }); no tool ever sees it (it is not
  //   drawn, picked, erased or counted), and saving puts it back in its place, unchanged.
  // - Fields an item or a layer has that this version does not know stay on it and are written back.
  // - Top-level keys of the drawing file (next to layers and defs) are kept on the first layer as `_xt` and written back.
  // A drawing with none of these is written exactly as before.
  var KNOWN_T = { s: 1, f: 1, x: 1, i: 1, b: 1 };
  var LAYER_KEYS = { id: 1, name: 1, vis: 1, lock: 1, op: 1, blend: 1, clip: 1, gid: 1, gname: 1, items: 1, _xi: 1, _xt: 1, _ab: 1 };
  var TOP_KEYS = { v: 1, layers: 1, defs: 1, groups: 1 };
  // (3.52, #145) Artboards: frames on the page, each { id, n: name, x, y, w, h } (page units). What belongs to an artboard is
  // worked out from where things are, so nothing new is saved on lines, layers or text boxes. In the Drive file they are one
  // list next to the layers ("ab", written after defs, where 3.46 to 3.51 put an unknown top-level key back, so those versions
  // keep it untouched and write the same text). In memory (and on this device) the list is the field _ab of one layer
  // (the first that has it), so undo, the device copy and merging carry it with the layers. The list and each artboard in it
  // are never changed in place: a change makes new ones (versions for undo share them).
  function validAb(a) { return !!a && typeof a === 'object' && !Array.isArray(a) && typeof a.id === 'string' && a.id && [a.x, a.y, a.w, a.h].every(function (v) { return typeof v === 'number' && isFinite(v); }) && a.w > 0 && a.h > 0; }
  function abFrom(list, into) { (Array.isArray(list) ? list : []).forEach(function (a) { if (validAb(a) && !into.some(function (b) { return b.id === a.id; })) into.push(a); }); return into; }
  // Every key this version puts on an item. pc and cva stay on this device (they are not written to Drive); the rest is what toJSON writes.
  var ITEM_KEYS = { id: 1, t: 1, c: 1, L: 1, cs: 1, pt: 1, o: 1, g: 1, co: 1, lk: 1, d: 1, ps: 1, pd: 1, pr: 1, pc: 1, op: 1, k: 1, src: 1, x: 1, y: 1, w: 1, h: 1, r: 1, cp: 1, mk: 1, ttl: 1, pg: 1, of: 1, txt: 1, fs: 1, font: 1, b: 1, s: 1, f: 1, st: 1, th: 1, cv: 1, cva: 1, p: 1, dk: 1, ab: 1, mi: 1, mh: 1, vs: 1, sh: 1, sp: 1, tp: 1, tl: 1, xo: 1, fx: 1, ra: 1, hp: 1, gp: 1, lw: 1, ow: 1 };
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function setKey(o, k, v) { Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true }); } // also safe for a key named __proto__
  function unknownType(it) { return !!it && typeof it === 'object' && !Array.isArray(it) && ((it.t != null && !has(KNOWN_T, it.t)) || (it.t === 'b' && Array.isArray(it.k) && it.k.some(unknownType))); }
  function normalize(raw) {
    var top = null;
    if (raw && !Array.isArray(raw) && raw.defs) addDefs(raw.defs, true);
    var abs = [];
    if (raw && !Array.isArray(raw) && raw.layers) {
      if (Array.isArray(raw.ab)) abFrom(raw.ab, abs);
      Object.keys(raw).forEach(function (k) { if (!has(TOP_KEYS, k) && !(k === 'ab' && Array.isArray(raw.ab))) { top = top || {}; setKey(top, k, raw[k]); } });
      raw = raw.layers;
    }
    if (!Array.isArray(raw) || !raw.length) return [newLayer()];
    if (raw[0] && raw[0].items) {
      var made = raw.map(function (l, i) {
        var keep = [], xi = [], last = null;
        (Array.isArray(l._xi) ? l._xi : []).forEach(function (e) { if (e && typeof e === 'object' && e.it && typeof e.it === 'object') xi.push({ a: e.a == null ? null : e.a, it: e.it }); });
        (l.items || []).forEach(function (it) {
          if (unknownType(it)) xi.push({ a: last, it: it });
          else if (validItem(it)) { keep.push(it); last = it.id == null ? null : it.id; }
        });
        var o = { id: l.id || uid('L'), name: l.name || 'Layer ' + (i + 1), vis: l.vis !== false, lock: !!l.lock, op: l.op == null ? 1 : +l.op,
          blend: l.blend || 'normal', clip: !!l.clip, gid: l.gid || undefined, gname: l.gname || undefined, items: keep };
        Object.keys(l).forEach(function (k) { if (!has(LAYER_KEYS, k)) setKey(o, k, l[k]); });
        if (xi.length) o._xi = xi;
        if (l._xt && typeof l._xt === 'object') {
          var xt = l._xt;
          if (Array.isArray(xt.ab)) { abFrom(xt.ab, abs); xt = {}; Object.keys(l._xt).forEach(function (k) { if (k !== 'ab') setKey(xt, k, l._xt[k]); }); } // (3.52) artboards kept by 3.46–3.51 on this device
          if (Object.keys(xt).length) o._xt = xt;
        }
        abFrom(l._ab, abs);
        return o;
      });
      if (top && made.length) made[0]._xt = top;
      if (abs.length) made[0]._ab = abs;
      return made;
    }
    // Version 1: groups of strokes, each placed at the group's position.
    var L = newLayer();
    raw.forEach(function (g) {
      var gid = g.strokes && g.strokes.length > 1 ? g.id : null;
      (g.strokes || []).forEach(function (s) {
        var it = { id: uid('s'), t: 's', b: s.h ? 'highlighter' : 'pen', c: s.c, s: s.s, o: s.h ? 0.35 : 1,
          p: s.p.map(function (q) { return [q[0] + (g.x || 0), q[1] + (g.y || 0), q[2] == null ? 0.5 : q[2]]; }) };
        if (s.h) it.s = s.s * 3 / BRUSH.highlighter.size;
        if (s.f) it.f = 1;
        if (gid) it.g = gid;
        L.items.push(it);
      });
    });
    return [L];
  }
  function validItem(it) {
    if (!it) return false;
    if (it.t === 'b') { it.k = (it.k || []).filter(validItem); return it.k.length > 1; }
    return it.t === 'f' ? it.d && it.d.length : it.t === 'x' ? !!it.txt : it.t === 'i' ? !!it.src && it.w > 0 : it.p && it.p.length;
  }
  function hasInk(layers) { return Array.isArray(layers) && layers.some(function (l) { return (l.items && l.items.length) || (l._xi && l._xi.length) || l._xt || (l._ab && l._ab.length); }); } // (3.52) a page with only artboards keeps them // (3.46) a drawing holding only things this version can't show is still a drawing
  function r1(v) { return Math.round(v * 10) / 10; }
  function toJSON(layers) {
    var used = {};
    function ser(it) {
        var x = { id: it.id, t: it.t, c: it.c };
        if (it.L) x.L = it.L;
        if (it.cs) { x.cs = it.cs; used[it.cs] = 1; }
        if (it.pt) { x.pt = it.pt; used[it.pt] = 1; }
        if (it.o != null && it.o !== 1) x.o = Math.round(it.o * 100) / 100;
        if (it.g) x.g = it.g;
        if (it.ab) x.ab = it.ab; // (3.63, #238) the artboard (or paper) it belongs to
        if (it.mi) x.mi = it.mi; // (3.65, #147) the shape that clips it
        if (it.mh) x.mh = 1; // (3.65) a clipping shape that is not drawn
        if (it.co != null && it.co !== 1) x.co = Math.round(it.co * 100) / 100; // the collective's opacity
        if (it.lk) x.lk = it.lk; // locked: 'e' can't be erased, 's' can't be selected
        if (it.t === 'f') { x.d = it.d.map(function (ring) { return ring.map(function (q) { return [r1(q[0]), r1(q[1])]; }); }); if (it.ps) x.ps = Math.round(it.ps * 100) / 100; if (it.pd) x.pd = Math.round(it.pd * 100) / 100; if (it.pr) x.pr = Math.round(it.pr); }
        else if (it.t === 'b') { x.op = it.op; x.k = it.k.map(ser); }
        else if (it.t === 'i') { x.src = it.src; x.x = r1(it.x); x.y = r1(it.y); x.w = r1(it.w); x.h = r1(it.h); if (it.r) x.r = Math.round(it.r * 1000) / 1000; if (it.cp) x.cp = it.cp.map(function (v) { return Math.round(v * 1e4) / 1e4; }); if (it.mk) { x.mk = it.mk; if (it.ttl) x.ttl = it.ttl; if (it.pg) x.pg = it.pg; if (it.of) x.of = it.of; } }
        else if (it.t === 'x') { x.txt = it.txt; x.x = r1(it.x); x.y = r1(it.y); if (it.r) x.r = Math.round(it.r * 1000) / 1000; x.fs = r1(it.fs); x.font = it.font;
          if (tpOk(it)) { var tq = { k: ser(it.tp.k), o: Math.round(Math.max(0, Math.min(1, +it.tp.o || 0)) * 1000) / 1000 }; if (it.tp.sd) tq.sd = 1; if (it.tp.sh) tq.sh = 1; if (it.tp.lf) tq.lf = r1(+it.tp.lf); x.tp = tq; } } // (3.69) text on a path: the path it follows, last (3.46–3.68 keep it, drawing the text straight)
        else {
          x.b = it.b; x.s = r1(it.s);
          if (it.f) x.f = 1;
          if (it.st != null) x.st = Math.round(it.st * 100) / 100;
          if (it.th != null) x.th = Math.round(it.th * 100) / 100;
          if (it.cv) { var cv0 = it.cv, cx = { k: cv0.k, c: cv0.c.map(function (q) { return [r1(q[0]), r1(q[1])]; }) };
            if (cv0.w) cx.w = cv0.w.map(function (v) { return Math.round(v * 1000) / 1000; }); if (cv0.kn) cx.kn = cv0.kn.map(function (v) { return Math.round(v * 1e5) / 1e5; });
            if (cv0.cl) cx.cl = 1; if (cv0.pa) { cx.pa = 1; if (typeof cv0.nt === 'string') cx.nt = cv0.nt; } if (cv0.pr != null) cx.pr = cv0.pr; if (cv0.q3 != null) cx.q3 = cv0.q3; x.cv = cx; }
          // Each point: x, y, width (pressure, after the pen's pressure and tilt settings), and, when the pen's pressure or
          // tilt changes how strong the ink is, a fourth number: the ink's strength there (0–1).
          x.p = it.p.map(function (q) { var o = [r1(q[0]), r1(q[1]), Math.round((q[2] == null ? 0.5 : q[2]) * 100) / 100]; if (q[3] != null) o.push(Math.round(q[3] * 100) / 100); return o; });
          if (it.dk) x.dk = Math.round(it.dk * 100) / 100; // (3.49, #176) Pressure › Darkness; after the points, where 3.46–3.48 put it back too
          if (tlOk(it)) x.tl = it.tl.map(function (v) { return Math.round(v * 100) / 100; }); // (3.70, #91) the pen's tilt at each point, for a tip's spacing; 3.46–3.69 keep it untouched
          if (xoOk(it)) x.xo = JSON.parse(JSON.stringify(it.xo)); // (3.72) outlines made from Text art: the text they came from (3.46–3.71 keep it untouched)
          // (3.66) a vector path's exact stroke and fill, and a live shape's settings: last, where 3.46–3.65 write them back unchanged
          if (it.vs && typeof it.vs === 'object') x.vs = shSave(it.vs);
          var shv = shOf(it); if (shv) x.sh = shSave(shv);
          var spv = spSave(it); if (spv) x.sp = spv; // (3.68) a compound path's other outlines (holes, pieces), with the three nodes they follow
        }
        if (it.fx && typeof it.fx === 'object') x.fx = shSave(it.fx); // (3.87) soft edge and shadow: after the known fields, where 3.46 to 3.86 write it back unchanged
        if (typeof it.ra === 'number' && it.ra && isFinite(it.ra)) x.ra = Math.round(it.ra * 1e4) / 1e4; // (3.94, Founder OK 30 Dec) how far a line, a path or a fill has been turned (radians): only the box round it reads it; 3.46 to 3.93 write it back unchanged
        if (+it.gp > 0) x.gp = Math.min(5, Math.round(+it.gp)); // (3.100, Founder OK 31 Dec) in Nest: space above this card
        if (it.lw && typeof it.lw.m === 'string') x.lw = it.lw; // (3.105, Founder OK 1 Jan) a card of another note: the last words it saw there, { m: words, s: paper, c: colour }
        if (typeof it.ow === 'string') x.ow = it.ow; // (3.105, Founder OK 1 Jan) ... and words of its own; 3.46 to 3.104 write both back unchanged
        if (it.hp) x.hp = 1; // (3.98, Founder OK 31 Dec) a picture placed by hand: Tidy leaves it; older versions write it back unchanged
        for (var uk in it) if (has(it, uk) && !has(ITEM_KEYS, uk) && !has(x, uk)) setKey(x, uk, it[uk]); // (3.46) fields from a newer version, unchanged
        return x;
    }
    // (3.46) Put back the items of types this version doesn't know, each after the known item it followed.
    function withHidden(l, list) {
      var xi = l._xi; if (!Array.isArray(xi) || !xi.length) return list;
      var ids = {}, after = {}, head = [], tail = [], res;
      l.items.forEach(function (it) { if (it && it.id != null) ids[it.id] = 1; });
      xi.forEach(function (e) {
        if (!e || !e.it) return;
        if (e.a == null) head.push(e.it); else if (has(ids, e.a)) (has(after, e.a) ? after[e.a] : (after[e.a] = [])).push(e.it); else tail.push(e.it);
      });
      res = head;
      l.items.forEach(function (it, i) { res.push(list[i]); if (it && it.id != null && has(after, it.id)) { res.push.apply(res, after[it.id]); delete after[it.id]; } });
      return res.concat(tail);
    }
    var out = { v: 2, layers: layers.map(function (l) {
      var o = { id: l.id, name: l.name, items: withHidden(l, l.items.map(ser)) };
      Object.keys(l).forEach(function (k) { if (!has(LAYER_KEYS, k)) setKey(o, k, l[k]); }); // (3.46) layer fields from a newer version
      if (!l.vis) o.vis = false;
      if (l.lock) o.lock = true;
      if (l.op !== 1) o.op = Math.round(l.op * 100) / 100;
      if (l.blend && l.blend !== 'normal') o.blend = l.blend;
      if (l.clip) o.clip = true;
      if (l.gid) { o.gid = l.gid; o.gname = l.gname || 'Group'; }
      return o;
    }) };
    var defs = Object.keys(used).map(function (id) { return DEFS[id]; }).filter(Boolean);
    if (defs.length) out.defs = defs;
    var abl = []; layers.forEach(function (l) { abFrom(l._ab, abl); }); // (3.52, #145) artboards, after defs (see validAb)
    if (abl.length) out.ab = abl.map(function (a) {
      var x = { id: a.id }; if (a.n) x.n = String(a.n); x.x = r1(a.x); x.y = r1(a.y); x.w = r1(a.w); x.h = r1(a.h);
      for (var k in a) if (has(a, k) && !has(x, k) && k !== 'n') setKey(x, k, a[k]); // fields from a newer version, unchanged
      return x;
    });
    for (var li = 0; li < layers.length; li++) { // (3.46) top-level keys from a newer version
      var xt = layers[li] && layers[li]._xt;
      if (xt && typeof xt === 'object') { Object.keys(xt).forEach(function (k) { if (!has(TOP_KEYS, k) && !has(out, k)) setKey(out, k, xt[k]); }); break; }
    }
    return out;
  }

  // ---------- Drawing ----------
  var cache = new WeakMap(), boxCache = new WeakMap();
  // (3.63, #238) Pieces left by rubbing out or slicing: they keep the artboard their line belonged to (a new id, but not a new thing).
  var PIECE = new WeakSet();
  // (3.52, #145) An item moved with an artboard: [the item it was moved from, dx, dy]. Its outline is the old one shifted, worked
  // out only when something asks for it (writing the shifted outlines of a full artboard at once took about a second on a slower tablet).
  var abSrc = new WeakMap();
  function shiftD(d, dx, dy) { // a path written as numbers with one decimal ("M1.5 -2.0L…Z"), shifted; null if written another way
    var DX = Math.round(dx * 10), DY = Math.round(dy * 10), out = '', i = 0, n = d.length, k = 0, st = 0;
    while (i < n) {
      var c = d.charCodeAt(i);
      if ((c >= 48 && c <= 57) || c === 45) {
        if (st < i) out += d.slice(st, i);
        var j = i, neg = c === 45, v = 0, fr = -1;
        if (neg) j++;
        while (j < n) { var e = d.charCodeAt(j); if (e >= 48 && e <= 57) { v = v * 10 + e - 48; if (fr >= 0) fr++; j++; } else if (e === 46 && fr < 0) { fr = 0; j++; } else break; }
        if (fr !== 1) return null;
        v = (neg ? -v : v) + (k++ % 2 ? DY : DX);
        var a = v < 0 ? -v : v; out += (v < 0 ? '-' : '') + Math.floor(a / 10) + '.' + (a % 10);
        i = st = j;
      } else i++;
    }
    return out + d.slice(st);
  }
  var staleItems = new WeakSet(); // changed in place since last drawn (3.38: a redraw makes these afresh)
  function invalidate(it) { vecC.delete(it); tpC.delete(it); abSrc.delete(it); cache.delete(it); boxCache.delete(it); staleItems.add(it); inkJSON.delete(it); thumbOk.delete(it); svgC.delete(it); EFFK.delete(it); }
  var EFFK; // (3.87) see "Soft edge and shadow"
  // (3.48.0, #175) Each line's page markup is kept too (same rule as the saved text below): opening a note again, adding a
  // layer or any full redraw no longer works out every line's outline markup again (fading lines were the slowest).
  var svgC = new WeakMap();
  // (3.44.6, #175) Items already in a Layers-panel picture; dropped on the same changes as the saved text below.
  var thumbOk = new WeakSet();
  // (3.44.4, #175) Saving on the device: each item's text is kept from the last save and used again while the item is
  // unchanged (before, the whole drawing was written out as text again after every stroke: 1,300 lines took most of
  // a save). This leans on the rule undo already depends on: a saved item is never changed in place; a change makes a
  // copy (own) or goes through invalidate(). An item an open drawing is still changing (owned) is never kept.
  var inkJSON = new WeakMap(), inkLive = [];
  function itemJSON(it) {
    if (!it || typeof it !== 'object') return JSON.stringify(it === undefined ? null : it) || 'null';
    for (var i = 0; i < inkLive.length; i++) if (inkLive[i](it)) return JSON.stringify(it);
    var s = inkJSON.get(it); if (s === undefined) { s = devJSON(it); inkJSON.set(it, s); }
    return s;
  }
  // (3.45.1, #175) The copy of a drawing kept on this device wrote every pen point with all its decimals (about 9 MB on the
  // busiest note, written whole on every save). A stroke's points are now written to the same precision the Drive file
  // already uses (toJSON: x and y to 0.1, pressure and ink strength to 0.01), so reopening gives exactly what another
  // device gets from Drive, and what is sent to Drive is unchanged. Curves (cv) keep their points as they are.
  function devJSON(it) {
    if (it.t !== 's' || !Array.isArray(it.p) || it.cv) return JSON.stringify(it);
    var c = {}; Object.keys(it).forEach(function (k) { c[k] = it[k]; });
    c.p = it.p.map(function (q) {
      if (!q || typeof q.length !== 'number') return q;
      var o = [r1(q[0]), r1(q[1])];
      for (var i = 2; i < q.length; i++) o.push(q[i] == null ? q[i] : Math.round(q[i] * 100) / 100);
      return o;
    });
    return JSON.stringify(c);
  }
  function inkText(layers) { // exactly the text JSON.stringify(layers) gives, with each item's part reused
    if (!Array.isArray(layers)) return JSON.stringify(layers || []);
    return '[' + layers.map(function (l) {
      if (!l || typeof l !== 'object' || Array.isArray(l) || !Array.isArray(l.items)) return JSON.stringify(l === undefined ? null : l) || 'null';
      return '{' + Object.keys(l).map(function (k) {
        if (k === 'items') return '"items":[' + l.items.map(itemJSON).join(',') + ']';
        var v = JSON.stringify(l[k]); return v === undefined ? null : JSON.stringify(k) + ':' + v;
      }).filter(function (x) { return x !== null; }).join(',') + '}';
    }).join(',') + ']';
  }
  // (3.70, #175) The same text cut into pieces between items, so the device copy can write only the pieces a change touched.
  // A cut falls after an item whose id ends a piece (worked out from the id alone, about one item in 16), so adding or
  // removing a line changes only the piece it is in. inkPieces(l).join('') === inkText(l), always.
  function idCut(it) {
    var id = it && it.id; if (typeof id !== 'string') return false;
    var h = 0; for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
    return (h & 15) === 15;
  }
  function inkPieces(layers) {
    if (!Array.isArray(layers)) return [JSON.stringify(layers || [])];
    var out = [], cur = ['['];
    layers.forEach(function (l, li) {
      if (li) cur.push(',');
      if (!l || typeof l !== 'object' || Array.isArray(l) || !Array.isArray(l.items)) { cur.push(JSON.stringify(l === undefined ? null : l) || 'null'); return; }
      cur.push('{'); var first = true;
      Object.keys(l).forEach(function (k) {
        if (k === 'items') {
          if (!first) cur.push(','); first = false;
          cur.push('"items":[');
          l.items.forEach(function (it, i) { if (i) cur.push(','); cur.push(itemJSON(it)); if (idCut(it)) { out.push(cur.join('')); cur = []; } });
          cur.push(']'); return;
        }
        var v = JSON.stringify(l[k]); if (v === undefined) return;
        if (!first) cur.push(','); first = false;
        cur.push(JSON.stringify(k) + ':' + v);
      });
      cur.push('}');
    });
    cur.push(']'); out.push(cur.join(''));
    return out;
  }
  // The outline of a stroke (perfect-freehand), for the saved drawing and for the live stroke while drawing.
  function outline(it, pts, last) {
    var B = BRUSH[it.b] || BRUSH.pen;
    return pts.length ? LIB().getStroke(pts, {
      size: widthOf(it), thinning: it.f ? (it.th != null ? it.th : Math.min(0.7, B.thin + 0.1)) : B.thin, smoothing: B.smooth, streamline: it.st != null ? it.st : B.stream,
      simulatePressure: !it.f && B.thin > 0, last: last,
      start: B.taper ? { taper: widthOf(it) * 3 } : undefined, end: B.taper ? { taper: widthOf(it) * 4 } : undefined
    }) : [];
  }
  // ---- Artistic text: measured with the font it uses ----
  var mctx = null;
  function textSize(it) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = it.fs + 'px ' + (it.font || 'sans-serif');
    var lines = String(it.txt || '').split('\n'), w = 0;
    lines.forEach(function (l) { w = Math.max(w, mctx.measureText(l).width); });
    return { w: Math.max(w, it.fs * 0.4), h: lines.length * it.fs * 1.25 };
  }
  function boxy(it) { return it.t === 'x' || it.t === 'i'; } // placed by a corner, a size and an angle
  function textCorners(it) {
    if (it.t === 'x' && tpOk(it)) { var lb = tpLayout(it).box; return [[lb[0], lb[1]], [lb[2], lb[1]], [lb[2], lb[3]], [lb[0], lb[3]]]; } // (3.69) on a path: its letters' box
    var s = it.t === 'i' ? { w: it.w, h: it.h } : textSize(it), c = Math.cos(it.r || 0), sn = Math.sin(it.r || 0);
    return [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]].map(function (q) { return [it.x + q[0] * c - q[1] * sn, it.y + q[0] * sn + q[1] * c]; });
  }
  function xmlEsc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  // ---- (3.69) SVG in: an SVG's shapes as vector paths ----
  // Paths, rectangles (round corners too), circles, ellipses, lines, polylines and polygons, inside groups, <use>, nested
  // <svg> and transforms, with fill, stroke, width, opacity, ends, corners, dashes and linear/radial gradients (from
  // attributes, style="" and simple <style> rules: tag, .class, #id). Text, pictures, filters and masks are left out
  // (counted). Units: the SVG's own user units = page units; ctm0 places the whole thing.
  function svgParse(text, ctm0) {
    var doc; try { doc = new DOMParser().parseFromString(String(text), 'image/svg+xml'); } catch (e) { return null; }
    var root = doc && doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) return null;
    var ids = {}, all = root.getElementsByTagName('*'), i;
    for (i = 0; i < all.length; i++) { var idv = all[i].getAttribute('id'); if (idv && !ids[idv]) ids[idv] = all[i]; }
    var rules = [];
    [].forEach.call(root.getElementsByTagName('style'), function (st) {
      String(st.textContent || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^{}]+)\{([^{}]*)\}/g, function (m, sel, body) {
        var dec = decl(body); sel.split(',').forEach(function (q) { q = q.trim(); if (/^[.#]?[\w-]+$/.test(q)) rules.push({ s: q, d: dec }); }); return '';
      });
    });
    function decl(body) { var o = {}; String(body || '').split(';').forEach(function (kv) { var k = kv.indexOf(':'); if (k > 0) o[kv.slice(0, k).trim().toLowerCase()] = kv.slice(k + 1).trim().replace(/\s*!important$/, ''); }); return o; }
    var PROPS = ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule', 'display', 'visibility', 'color'];
    var INH = { fill: 1, stroke: 1, 'stroke-width': 1, 'fill-opacity': 1, 'stroke-opacity': 1, 'stroke-linecap': 1, 'stroke-linejoin': 1, 'stroke-dasharray': 1, 'fill-rule': 1, visibility: 1, color: 1 };
    function styleOf(el, up) {
      var st = {}, k; for (k in up) if (INH[k]) st[k] = up[k];
      st.opacity = 1;
      var tag = el.nodeName.toLowerCase(), cls = (el.getAttribute('class') || '').split(/\s+/), idn = el.getAttribute('id');
      rules.forEach(function (r) { var ok = r.s === tag || (r.s[0] === '.' && cls.indexOf(r.s.slice(1)) > -1) || (r.s[0] === '#' && r.s.slice(1) === idn); if (ok) for (var q in r.d) st[q] = r.d[q]; });
      PROPS.forEach(function (q) { var v = el.getAttribute(q); if (v != null && v !== '') st[q] = v; });
      var inl = decl(el.getAttribute('style')); for (k in inl) st[k] = inl[k];
      st.opacity = Math.max(0, Math.min(1, parseFloat(st.opacity))); if (!isFinite(st.opacity)) st.opacity = 1;
      st.op = (up.op == null ? 1 : up.op) * st.opacity;
      return st;
    }
    var cvs = null;
    function colour(v, st) { // → [#rrggbb, alpha] or null (none) or { g: gradient element }
      v = String(v == null ? '' : v).trim();
      if (!v || v === 'none' || v === 'transparent') return null;
      var u = /^url\(\s*['"]?#([^)'"]+)['"]?\s*\)/.exec(v); if (u) { var ge = ids[u[1]]; return ge && /gradient$/i.test(ge.nodeName) ? { g: ge } : null; }
      if (v === 'currentColor') v = st.color || '#000000';
      if (!cvs) cvs = document.createElement('canvas').getContext('2d');
      cvs.fillStyle = '#000000'; cvs.fillStyle = v; var c = cvs.fillStyle;
      if (c[0] === '#') return [c, 1];
      var m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return ['#000000', 1];
      var n = m[1].split(',').map(function (x) { return parseFloat(x); }), hx = function (x) { return ('0' + Math.max(0, Math.min(255, Math.round(x))).toString(16)).slice(-2); };
      return ['#' + hx(n[0]) + hx(n[1]) + hx(n[2]), n.length > 3 ? n[3] : 1];
    }
    function gradOf(ge, ang0) { // a gradient element → { k, s, a } (its angle in the shape's own box; a radial one from the middle)
      var stops = [], el = ge, guard = 0;
      while (el && !stops.length && guard++ < 5) {
        [].forEach.call(el.getElementsByTagName('stop'), function (sp) {
          var sd = decl(sp.getAttribute('style')), off = String(sp.getAttribute('offset') || sd.offset || '0'), t = parseFloat(off); if (/%$/.test(off)) t /= 100;
          var cc = colour(sd['stop-color'] || sp.getAttribute('stop-color') || '#000000', {}), so = parseFloat(sd['stop-opacity'] != null ? sd['stop-opacity'] : sp.getAttribute('stop-opacity'));
          if (!cc || cc.g) cc = ['#000000', 1]; var a = (isFinite(so) ? so : 1) * cc[1];
          stops.push(a < 1 ? [Math.round(Math.max(0, Math.min(1, t || 0)) * 1000) / 1000, cc[0], Math.round(a * 100) / 100] : [Math.round(Math.max(0, Math.min(1, t || 0)) * 1000) / 1000, cc[0]]);
        });
        if (!stops.length) { var hr = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href'); el = hr && hr[0] === '#' ? ids[hr.slice(1)] : null; }
      }
      if (stops.length < 2) return stops.length ? { solid: stops[0][1] } : null;
      if (stops.length > 8) stops = stops.slice(0, 8);
      if (/radial/i.test(ge.nodeName)) return { k: 'r', s: stops };
      var num = function (n, dv) { var v = ge.getAttribute(n); if (v == null) return dv; var f = parseFloat(v); return /%$/.test(v) ? f / 100 : f; };
      var x1 = num('x1', 0), y1 = num('y1', 0), x2 = num('x2', 1), y2 = num('y2', 0), a = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI + (ang0 || 0);
      return { k: 'l', s: stops, a: Math.round(((a % 360) + 360) % 360) };
    }
    var MUL = function (m, n) { return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]; };
    function xform(v) {
      var m = [1, 0, 0, 1, 0, 0];
      String(v || '').replace(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g, function (all2, f, args) {
        var a = args.split(/[\s,]+/).filter(function (x) { return x !== ''; }).map(Number), n;
        if (f === 'matrix' && a.length >= 6) n = a.slice(0, 6);
        else if (f === 'translate') n = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
        else if (f === 'scale') n = [a[0] == null ? 1 : a[0], 0, 0, a[1] == null ? (a[0] == null ? 1 : a[0]) : a[1], 0, 0];
        else if (f === 'rotate') { var r = (a[0] || 0) * Math.PI / 180, c = Math.cos(r), s2 = Math.sin(r), cx = a[1] || 0, cy = a[2] || 0; n = MUL(MUL([1, 0, 0, 1, cx, cy], [c, s2, -s2, c, 0, 0]), [1, 0, 0, 1, -cx, -cy]); }
        else if (f === 'skewX') n = [1, 0, Math.tan((a[0] || 0) * Math.PI / 180), 1, 0, 0];
        else if (f === 'skewY') n = [1, Math.tan((a[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
        if (n && n.every(isFinite)) m = MUL(m, n); return '';
      });
      return m;
    }
    function viewBoxM(el, w, h) { // a viewBox → user units of the parent (preserveAspectRatio xMidYMid meet)
      var vb = String(el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      if (vb.length !== 4 || !vb.every(isFinite) || vb[2] <= 0 || vb[3] <= 0) return [1, 0, 0, 1, 0, 0];
      if (!(w > 0) || !(h > 0)) { w = vb[2]; h = vb[3]; }
      var k = Math.min(w / vb[2], h / vb[3]);
      return [k, 0, 0, k, (w - vb[2] * k) / 2 - vb[0] * k, (h - vb[3] * k) / 2 - vb[1] * k];
    }
    function len(el, n, dv) { var v = parseFloat(el.getAttribute(n)); return isFinite(v) ? v : dv; }
    // Path data → subpaths [{ s: start, g: [[c1, c2, end], …], z }]; every kind of segment becomes cubic
    function pathData(d) {
      var tk = String(d || '').match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [], k = 0, cmd = '', cur = [0, 0], st = [0, 0], out = [], sp = null, lastC = null, lastQ = null;
      var num = function () { return parseFloat(tk[k++]); }, isN = function () { return k < tk.length && !/^[A-Za-z]$/.test(tk[k]); };
      var line = function (p) { sp.g.push([cur.slice(), p.slice(), p.slice()]); cur = p; };
      var ensure = function () { if (!sp) { sp = { s: cur.slice(), g: [], z: false }; out.push(sp); } };
      var guard = 0;
      while (k < tk.length && guard++ < 200000) {
        if (/^[A-Za-z]$/.test(tk[k])) cmd = tk[k++]; else if (!cmd) { k++; continue; }
        var rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), o = rel ? cur : [0, 0];
        if (C === 'Z') { if (sp) { sp.z = true; cur = st.slice(); sp = null; } lastC = lastQ = null; continue; }
        if (!isN()) { cmd = ''; continue; }
        if (C === 'M') { cur = [o[0] + num(), o[1] + num()]; st = cur.slice(); sp = { s: cur.slice(), g: [], z: false }; out.push(sp); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
        ensure();
        if (C === 'L') { line([o[0] + num(), o[1] + num()]); lastC = lastQ = null; }
        else if (C === 'H') { line([(rel ? cur[0] : 0) + num(), cur[1]]); lastC = lastQ = null; }
        else if (C === 'V') { line([cur[0], (rel ? cur[1] : 0) + num()]); lastC = lastQ = null; }
        else if (C === 'C') { var c1 = [o[0] + num(), o[1] + num()], c2 = [o[0] + num(), o[1] + num()], e = [o[0] + num(), o[1] + num()]; sp.g.push([c1, c2, e]); cur = e; lastC = c2; lastQ = null; }
        else if (C === 'S') { var r1c = lastC ? [2 * cur[0] - lastC[0], 2 * cur[1] - lastC[1]] : cur.slice(), c2s = [o[0] + num(), o[1] + num()], es = [o[0] + num(), o[1] + num()]; sp.g.push([r1c, c2s, es]); cur = es; lastC = c2s; lastQ = null; }
        else if (C === 'Q' || C === 'T') {
          var q = C === 'Q' ? [o[0] + num(), o[1] + num()] : (lastQ ? [2 * cur[0] - lastQ[0], 2 * cur[1] - lastQ[1]] : cur.slice()), eq = [o[0] + num(), o[1] + num()];
          sp.g.push([[cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1])], [eq[0] + 2 / 3 * (q[0] - eq[0]), eq[1] + 2 / 3 * (q[1] - eq[1])], eq]); cur = eq; lastQ = q; lastC = null;
        }
        else if (C === 'A') {
          var rx = Math.abs(num()), ry = Math.abs(num()), rot = num() * Math.PI / 180, fa = !!num(), fs2 = !!num(), ea = [o[0] + num(), o[1] + num()];
          arcTo(sp.g, cur, ea, rx, ry, rot, fa, fs2); cur = ea; lastC = lastQ = null;
        }
        else k++;
      }
      return out.filter(function (q) { return q.g.length; });
    }
    function arcTo(g, p0, p1, rx, ry, phi, fa, fs2) { // the standard endpoint → centre conversion, then quarter-or-less cubic pieces
      if (!rx || !ry || (p0[0] === p1[0] && p0[1] === p1[1])) { if (p0[0] !== p1[0] || p0[1] !== p1[1]) g.push([p0.slice(), p1.slice(), p1.slice()]); return; }
      var c = Math.cos(phi), s2 = Math.sin(phi), dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2, x1 = c * dx + s2 * dy, y1 = -s2 * dx + c * dy;
      var lam = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry); if (lam > 1) { var sq = Math.sqrt(lam); rx *= sq; ry *= sq; }
      var num2 = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1, den = rx * rx * y1 * y1 + ry * ry * x1 * x1, co = Math.sqrt(Math.max(0, num2 / den)) * (fa === fs2 ? -1 : 1);
      var cx1 = co * rx * y1 / ry, cy1 = -co * ry * x1 / rx, cx = c * cx1 - s2 * cy1 + (p0[0] + p1[0]) / 2, cy = s2 * cx1 + c * cy1 + (p0[1] + p1[1]) / 2;
      var ang = function (ux, uy, vx, vy) { var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
      var t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry), dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
      if (!fs2 && dt > 0) dt -= 2 * Math.PI; else if (fs2 && dt < 0) dt += 2 * Math.PI;
      var n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2))), h = dt / n, kk = 4 / 3 * Math.tan(h / 4);
      var pt = function (t) { var x = rx * Math.cos(t), y = ry * Math.sin(t); return [c * x - s2 * y + cx, s2 * x + c * y + cy]; };
      var dv = function (t) { var x = -rx * Math.sin(t), y = ry * Math.cos(t); return [c * x - s2 * y, s2 * x + c * y]; };
      for (var i2 = 0; i2 < n; i2++) {
        var a0 = t1 + i2 * h, a1 = a0 + h, P0 = pt(a0), P1 = i2 === n - 1 ? p1.slice() : pt(a1), d0 = dv(a0), d1 = dv(a1);
        g.push([[P0[0] + kk * d0[0], P0[1] + kk * d0[1]], [P1[0] - kk * d1[0], P1[1] - kk * d1[1]], P1]);
      }
    }
    function shapeD(el, tag) { // a basic shape as path data
      var f = function (v) { return +(+v).toFixed(4); };
      if (tag === 'rect') {
        var x = len(el, 'x', 0), y = len(el, 'y', 0), w = len(el, 'width', 0), h = len(el, 'height', 0); if (!(w > 0 && h > 0)) return '';
        var rx = len(el, 'rx', NaN), ry = len(el, 'ry', NaN); if (!isFinite(rx)) rx = isFinite(ry) ? ry : 0; if (!isFinite(ry)) ry = rx; rx = Math.min(Math.max(0, rx), w / 2); ry = Math.min(Math.max(0, ry), h / 2);
        if (!rx || !ry) return 'M' + f(x) + ' ' + f(y) + 'H' + f(x + w) + 'V' + f(y + h) + 'H' + f(x) + 'Z';
        return 'M' + f(x + rx) + ' ' + f(y) + 'H' + f(x + w - rx) + 'A' + rx + ' ' + ry + ' 0 0 1 ' + f(x + w) + ' ' + f(y + ry) + 'V' + f(y + h - ry) + 'A' + rx + ' ' + ry + ' 0 0 1 ' + f(x + w - rx) + ' ' + f(y + h) +
          'H' + f(x + rx) + 'A' + rx + ' ' + ry + ' 0 0 1 ' + f(x) + ' ' + f(y + h - ry) + 'V' + f(y + ry) + 'A' + rx + ' ' + ry + ' 0 0 1 ' + f(x + rx) + ' ' + f(y) + 'Z';
      }
      if (tag === 'circle' || tag === 'ellipse') {
        var cx = len(el, 'cx', 0), cy = len(el, 'cy', 0), erx = tag === 'circle' ? len(el, 'r', 0) : len(el, 'rx', 0), ery = tag === 'circle' ? erx : len(el, 'ry', 0); if (!(erx > 0 && ery > 0)) return '';
        var k2 = 0.5522847498;
        return 'M' + f(cx + erx) + ' ' + f(cy) + 'C' + [cx + erx, cy + ery * k2, cx + erx * k2, cy + ery, cx, cy + ery].map(f).join(' ') + 'C' + [cx - erx * k2, cy + ery, cx - erx, cy + ery * k2, cx - erx, cy].map(f).join(' ') +
          'C' + [cx - erx, cy - ery * k2, cx - erx * k2, cy - ery, cx, cy - ery].map(f).join(' ') + 'C' + [cx + erx * k2, cy - ery, cx + erx, cy - ery * k2, cx + erx, cy].map(f).join(' ') + 'Z';
      }
      if (tag === 'line') return 'M' + len(el, 'x1', 0) + ' ' + len(el, 'y1', 0) + 'L' + len(el, 'x2', 0) + ' ' + len(el, 'y2', 0);
      if (tag === 'polyline' || tag === 'polygon') { var pts = String(el.getAttribute('points') || '').trim(); return pts ? 'M' + pts + (tag === 'polygon' ? 'Z' : '') : ''; }
      return '';
    }
    var out = [], skipped = 0, drawn = { path: 1, rect: 1, circle: 1, ellipse: 1, line: 1, polyline: 1, polygon: 1 };
    var SKIP = { defs: 1, clippath: 1, mask: 1, symbol: 1, marker: 1, pattern: 1, title: 1, desc: 1, metadata: 1, style: 1, script: 1, lineargradient: 1, radialgradient: 1, filter: 1 };
    function walk(el, m, up, depth) {
      if (depth > 40 || out.length > 5000) return;
      var tag = el.nodeName.toLowerCase().replace(/^svg:/, '');
      if (SKIP[tag]) return;
      var st = styleOf(el, up);
      if (st.display === 'none') return;
      var m2 = el.hasAttribute('transform') ? MUL(m, xform(el.getAttribute('transform'))) : m;
      if (tag === 'svg' || tag === 'g' || tag === 'a' || tag === 'switch') {
        if (tag === 'svg' && el !== root) m2 = MUL(MUL(m2, [1, 0, 0, 1, len(el, 'x', 0), len(el, 'y', 0)]), viewBoxM(el, len(el, 'width', 0), len(el, 'height', 0)));
        [].forEach.call(el.children || [], function (ch) { walk(ch, m2, st, depth + 1); }); return;
      }
      if (tag === 'use') {
        var hr = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href'), tgt = hr && hr[0] === '#' ? ids[hr.slice(1)] : null;
        if (tgt && tgt !== el) {
          var mu = MUL(m2, [1, 0, 0, 1, len(el, 'x', 0), len(el, 'y', 0)]);
          if (tgt.nodeName.toLowerCase() === 'symbol') { mu = MUL(mu, viewBoxM(tgt, len(el, 'width', 0), len(el, 'height', 0))); [].forEach.call(tgt.children || [], function (ch) { walk(ch, mu, st, depth + 1); }); }
          else walk(tgt, mu, st, depth + 1);
        }
        return;
      }
      if (tag === 'text') { // Text art: its words, from where its first line starts (each line's own place is not kept)
        var words = [].map.call(el.childNodes, function (n) { return n.textContent || ''; }).join('').replace(/\s+/g, ' ').trim();
        var tfs = parseFloat(st['font-size'] || el.getAttribute('font-size')); if (!isFinite(tfs) || tfs <= 0) tfs = 16;
        if (!words) return;
        var tx0 = parseFloat(String(el.getAttribute('x') || '0').split(/[\s,]+/)[0]) || 0, ty0 = parseFloat(String(el.getAttribute('y') || '0').split(/[\s,]+/)[0]) || 0;
        var tsp = el.querySelector && el.querySelector('tspan[x], tspan[y]'); if (tsp && !el.hasAttribute('x')) { tx0 = parseFloat(String(tsp.getAttribute('x') || '0').split(/[\s,]+/)[0]) || 0; ty0 = parseFloat(String(tsp.getAttribute('y') || '0').split(/[\s,]+/)[0]) || 0; }
        var tsc = Math.sqrt(Math.abs(m2[0] * m2[3] - m2[1] * m2[2])) || 1, tr = Math.atan2(m2[1], m2[0]), fsz = tfs * tsc;
        var base = [m2[0] * tx0 + m2[2] * ty0 + m2[4], m2[1] * tx0 + m2[3] * ty0 + m2[5]], tcol = colour(st.fill == null ? '#000000' : st.fill, st);
        var fam = String(st['font-family'] || el.getAttribute('font-family') || 'sans-serif').replace(/["']/g, '').split(',')[0].trim() || 'sans-serif';
        var xt = { id: uid('x'), t: 'x', c: tcol && !tcol.g ? tcol[0] : tcol && tcol.g ? (gradOf(tcol.g) || {}).solid || '#000000' : '#000000', txt: words, x: base[0] + Math.sin(tr) * fsz * 0.93, y: base[1] - Math.cos(tr) * fsz * 0.93, fs: Math.round(fsz * 10) / 10, font: fam };
        if (tr) xt.r = Math.round(tr * 1000) / 1000; if (st.op < 1) xt.o = Math.round(st.op * 100) / 100;
        out.push(xt); return;
      }
      if (!drawn[tag]) { if (tag === 'image' || tag === 'foreignobject') skipped++; return; }
      if (st.visibility === 'hidden') return;
      var subs = pathData(tag === 'path' ? el.getAttribute('d') : shapeD(el, tag)); if (!subs.length) return;
      var P = function (q) { return [m2[0] * q[0] + m2[2] * q[1] + m2[4], m2[1] * q[0] + m2[3] * q[1] + m2[5]]; };
      var sc = Math.sqrt(Math.abs(m2[0] * m2[3] - m2[1] * m2[2])) || 1, flip = m2[0] * m2[3] - m2[1] * m2[2] < 0;
      var fc = colour(st.fill == null ? '#000000' : st.fill, st), sk = colour(st.stroke, st);
      if (tag === 'line' || tag === 'polyline') fc = null; // a line has no inside
      var vs = {}, look = { c: '#000000', o: 1, w: 1 };
      var tilt = Math.atan2(m2[1], m2[0]) * 180 / Math.PI;
      var paint = function (cc, isFill) {
        if (!cc) return null;
        if (cc.g) { var g = gradOf(cc.g, tilt); if (!g) return null; if (g.solid) return [g.solid, 1]; if (flip && g.k === 'l') g.a = (360 - g.a) % 360; return { g: g, c: g.s[0][1] }; }
        return cc;
      };
      fc = paint(fc, true); sk = paint(sk, false);
      var fo = (st['fill-opacity'] != null ? parseFloat(st['fill-opacity']) : 1), so = (st['stroke-opacity'] != null ? parseFloat(st['stroke-opacity']) : 1);
      if (!isFinite(fo)) fo = 1; if (!isFinite(so)) so = 1;
      if (fc) { vs.fc = fc.g ? fc.c : fc[0]; if (fc.g) vs.fg = fc.g; var fa = fo * st.op * (fc.g ? 1 : fc[1]); if (fa < 1) vs.fo = Math.round(Math.max(0, fa) * 100) / 100; }
      var sw = parseFloat(st['stroke-width']); if (!isFinite(sw)) sw = 1; sw = Math.max(0.05, sw * sc);
      if (sk && sw > 0) { look.c = sk.g ? sk.c : sk[0]; if (sk.g) vs.sg = sk.g; look.o = Math.max(0.05, Math.min(1, so * st.op * (sk.g ? 1 : sk[1]))); look.w = sw;
        var cap = st['stroke-linecap'], jn = st['stroke-linejoin']; vs.cp = cap === 'round' ? 'r' : cap === 'square' ? 's' : 'b'; vs.j = jn === 'round' ? 'r' : jn === 'bevel' ? 'b' : 'm';
        var da = String(st['stroke-dasharray'] || 'none').split(/[\s,]+/).map(parseFloat).filter(function (x) { return isFinite(x) && x >= 0; });
        if (da.length && da.some(function (x) { return x > 0; })) { if (da.length % 2) da = da.concat(da); vs.da = da.slice(0, 8).map(function (x) { return Math.round(x * sc / sw * 100) / 100; }); } }
      else { vs.n = 1; if (fc) look.c = vs.fc; }
      if (!fc && vs.n) return; // nothing to see
      var toNodes = function (sp2) {
        var N = [{ a: P(sp2.s), i: P(sp2.s), o: P(sp2.s) }];
        sp2.g.forEach(function (sg) { N[N.length - 1].o = P(sg[0]); N.push({ a: P(sg[2]), i: P(sg[1]), o: P(sg[2]) }); });
        var cl = !!sp2.z || (!!fc && !sk); // a filled outline with no stroke closes itself, as SVG fills it
        if (cl && N.length > 2) { var A = N[0], Z = N[N.length - 1]; if (Math.hypot(A.a[0] - Z.a[0], A.a[1] - Z.a[1]) < 1e-6) { A.i = Z.i; N.pop(); } }
        if (N.length < 2) return null;
        var Pt = CV() && CV().path; if (!Pt) return null;
        N.forEach(function (nd) { nd.t = Pt.inferType(nd); });
        return Pt.cv(N, cl && N.length > 2);
      };
      var cvs2 = subs.map(toNodes).filter(Boolean); if (!cvs2.length) return;
      var mk = function (cv, holes) {
        var it = { id: uid('s'), t: 's', b: 'pen', c: look.c, s: Math.round(look.w / (BRUSH.pen.size || 1) * 1000) / 1000, f: 1, th: 0, st: 0, cv: cv, p: [], vs: JSON.parse(JSON.stringify(vs)) };
        if (look.o < 1) it.o = Math.round(look.o * 100) / 100;
        if (holes && holes.length) { var spv = spMake(cv, holes); if (spv) it.sp = spv; }
        cvApply(it); return it;
      };
      if (fc && cvs2.length > 1) { // a filled shape with more outlines: one compound path (the biggest outline first)
        var area = function (cv) { var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; cv.c.forEach(function (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }); return (x1 - x0) * (y1 - y0); };
        cvs2.sort(function (a, b) { return area(b) - area(a); });
        out.push(mk(cvs2[0], cvs2.slice(1).map(function (cv) { return cv.c; })));
      } else cvs2.forEach(function (cv) { out.push(mk(cv)); });
    }
    var m0 = ctm0 || [1, 0, 0, 1, 0, 0];
    m0 = MUL(m0, viewBoxM(root, 0, 0)); // the root in its own units (the import is sized to the view after)
    walk(root, m0, { fill: '#000000', op: 1 }, 0);
    // A fill and then a stroke of the very same outline (how many apps, and this one's SVG out, write a filled and outlined
    // shape): one path again.
    for (i = out.length - 1; i > 0; i--) {
      var A2 = out[i - 1], B2 = out[i];
      if (A2.t !== 's' || B2.t !== 's' || !A2.vs.n || !A2.vs.fc || A2.sp || B2.vs.n || B2.vs.fc || B2.sp || JSON.stringify(A2.cv.c) !== JSON.stringify(B2.cv.c)) continue;
      ['fc', 'fo', 'fg'].forEach(function (q) { if (A2.vs[q] != null) B2.vs[q] = A2.vs[q]; });
      if (A2.cv.cl && !B2.cv.cl) { B2.cv.cl = 1; cvApply(B2); }
      out.splice(i - 1, 1); i--;
    }
    return { items: out, skipped: skipped };
  }

  // ---- (3.69) Text on a path: Text art with tp = { k: the path (a line or vector path, any curve kind, kept whole so Release
  // gives it back), o: where the text starts along it (0–1), sd: 1 the other side (the path read the other way), sh: 1 the
  // path drawn too, lf: lift off the path (page units, up from the baseline) }. Each letter sits on the path, turned with it.
  var tpC = new WeakMap();
  function tpOk(it) { var k = it && it.tp && it.tp.k; return !!k && typeof k === 'object' && k.t === 's' && Array.isArray(k.p) && k.p.length > 1; }
  function tpPts(tp) {
    var k = tp.k, P = null;
    if (k.cv && CV()) { try { P = CV().sample(k.cv); } catch (e) { P = null; } }
    if (!P || P.length < 2) P = k.p;
    P = P.map(function (q) { return [q[0], q[1]]; });
    if (k.cv && k.cv.cl && P.length > 2) { var a = P[0], b = P[P.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01) P.push([a[0], a[1]]); }
    return tp.sd ? P.reverse() : P;
  }
  function tpLayout(it) {
    var got = tpC.get(it); if (got && got.tp === it.tp && got.txt === it.txt && got.fs === it.fs && got.font === it.font) return got;
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = it.fs + 'px ' + (it.font || 'sans-serif');
    var P = tpPts(it.tp), L = [0], i;
    for (i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    var tot = L[L.length - 1] || 1, cl = !!(it.tp.k.cv && it.tp.k.cv.cl), chars = Array.from(String(it.txt || '').replace(/\s*\n\s*/g, ' '));
    var at = function (s0) { // the point and direction s0 along
      var lo = 0, hi = L.length - 1; while (hi - lo > 1) { var m = (lo + hi) >> 1; if (L[m] <= s0) lo = m; else hi = m; }
      var a = P[lo], b = P[hi], seg = L[hi] - L[lo] || 1, t = Math.max(0, Math.min(1, (s0 - L[lo]) / seg));
      var dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1;
      return [a[0] + dx * t, a[1] + dy * t, dx / dl, dy / dl];
    };
    var start = Math.max(0, Math.min(1, +it.tp.o || 0)) * tot, lift = +it.tp.lf || 0, pre = 0, out = [], bx = [Infinity, Infinity, -Infinity, -Infinity], txt = '';
    for (i = 0; i < chars.length; i++) {
      var w = mctx.measureText(txt + chars[i]).width - pre; txt += chars[i];
      var mid = start + pre + w / 2; pre += w;
      if (cl) mid = ((mid % tot) + tot) % tot; else if (mid < 0 || mid > tot) continue; // past the end of an open path: not drawn
      var q = at(mid), nx = q[3], ny = -q[2]; // up from the path: the left of its direction
      var ox = q[0] - q[2] * w / 2 + nx * lift, oy = q[1] - q[3] * w / 2 + ny * lift;
      out.push({ c: chars[i], x: ox, y: oy, a: Math.atan2(q[3], q[2]) * 180 / Math.PI });
      [[0, 0.25], [0, -1], [1, 0.25], [1, -1]].forEach(function (u) { // the letter's box: along its width, from a quarter below the path to a size above
        var px = ox + q[2] * w * u[0] - nx * it.fs * u[1], py = oy + q[3] * w * u[0] - ny * it.fs * u[1];
        if (px < bx[0]) bx[0] = px; if (py < bx[1]) bx[1] = py; if (px > bx[2]) bx[2] = px; if (py > bx[3]) bx[3] = py; });
    }
    if (!out.length) { var p0 = at(start); bx = [p0[0] - 2, p0[1] - it.fs, p0[0] + 2, p0[1] + 2]; }
    got = { tp: it.tp, txt: it.txt, fs: it.fs, font: it.font, ch: out, box: bx }; tpC.set(it, got); return got;
  }
  function tpSvg(it, o) { // the letters along the path (and the path itself when sh)
    var lay = tpLayout(it), ch = lay.ch, f = function (v) { return v.toFixed(1); };
    var t = '<text style="font-family:' + xmlEsc(it.font || 'sans-serif') + ';font-size:' + it.fs + 'px;white-space:pre" fill="' + colorOf(it.c) + '"' + (o !== 1 ? ' fill-opacity="' + o + '"' : '') +
      ' x="' + ch.map(function (q) { return f(q.x); }).join(' ') + '" y="' + ch.map(function (q) { return f(q.y); }).join(' ') + '" rotate="' + ch.map(function (q) { return q.a.toFixed(1); }).join(' ') + '">' +
      xmlEsc(ch.map(function (q) { return q.c; }).join('')) + '</text>';
    var pth = it.tp.sh ? itemSvg1(it.tp.k).replace(/ data-i="[^"]*"/, '') : '';
    return '<g data-i="' + it.id + '">' + pth + t + '</g>';
  }
  function textSvg(it, plain) {
    var o = (it.o == null ? 1 : it.o) * (it.co || 1), deg = (it.r || 0) * 180 / Math.PI;
    if (tpOk(it)) return tpSvg(it, o);
    var lines = String(it.txt || '').split('\n');
    return '<text data-i="' + it.id + '" transform="translate(' + it.x.toFixed(1) + ' ' + it.y.toFixed(1) + ')' + (deg ? ' rotate(' + deg.toFixed(2) + ')' : '') + '"' +
      ' style="font-family:' + xmlEsc(it.font || 'sans-serif') + ';font-size:' + it.fs + 'px;white-space:pre" fill="' + colorOf(it.c) + '"' + (o !== 1 ? ' fill-opacity="' + o + '"' : '') + '>' +
      lines.map(function (l, i) { return '<tspan x="0" y="' + (it.fs * (0.93 + 1.25 * i)).toFixed(1) + '">' + (xmlEsc(l) || ' ') + '</tspan>'; }).join('') + '</text>';
  }
  function itemD(it) {
    if (boxy(it) || it.t === 'b') return '';
    var d = cache.get(it);
    if (d != null) return d;
    var sh = abSrc.get(it);
    if (sh) { var d0 = itemD(sh[0]); d = d0 ? shiftD(d0, sh[1], sh[2]) : d0; if (d != null) { cache.set(it, d); return d; } }
    if (it.t === 'f') {
      d = it.d.map(function (ring) {
        return 'M' + ring.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'Z';
      }).join('');
    } else {
      var out = outline(it, it.p, true);
      if (!out.length) d = '';
      else {
        d = 'M' + out[0][0].toFixed(1) + ' ' + out[0][1].toFixed(1);
        for (var i = 1; i < out.length; i++) d += 'L' + out[i][0].toFixed(1) + ' ' + out[i][1].toFixed(1);
        d += 'Z';
      }
    }
    cache.set(it, d);
    return d;
  }
  // (3.38) Whether this browser draws canvases on the graphics chip: the moving picture only helps there (drawn in
  // software it costs more than it saves). Settings › Smoothness can turn it on or off by hand (QNInk.picture).
  var PIC_HW = null;
  function pictureAuto() {
    if (window.QNInkPicture === 'on') return true;
    if (window.QNInkPicture === 'off') return false;
    if (PIC_HW == null) {
      try {
        var gl = document.createElement('canvas').getContext('webgl'), dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
        var r = gl ? String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : '';
        PIC_HW = !!gl && !/swiftshader|llvmpipe|software|softpipe|basic render/i.test(r);
        var lose = gl && gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      } catch (e) { PIC_HW = false; }
    }
    return PIC_HW;
  }
  function hasFade(it) { return it.t !== 'f' && it.p && it.p.some(function (q) { return q[3] != null && q[3] < 0.99; }); }
  // A stroke whose ink gets lighter and stronger along the way (pressure or tilt on opacity): the whole line, seen
  // through a mask made of short pieces, each as strong as the ink there. The pieces overlap; "lighten" keeps the
  // overlaps from showing as darker seams.
  function fadeMask(it) {
    var pts = it.p, n = pts.length, step = Math.max(2, Math.round(n / 90)), parts = '';
    for (var i = 0; i < n - 1; i += step) {
      var seg = pts.slice(i, Math.min(n, i + step + 2)), a = 0;
      seg.forEach(function (q) { a += q[3] == null ? 1 : q[3]; }); a /= seg.length;
      var out = outline(it, seg, true); if (!out.length) continue;
      var v = Math.round(255 * Math.max(0, Math.min(1, a)));
      parts += '<path d="M' + out.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'Z" fill="rgb(' + v + ',' + v + ',' + v + ')"/>';
    }
    return '<mask id="pm-' + it.id + '" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><g style="mix-blend-mode:lighten;isolation:isolate">' + parts + '</g></mask>';
  }
  // ---- Images: their files are fetched (from Drive) by the app; until then a dashed frame stands in ----
  var IMG = { url: {}, asked: {}, resolve: null, ready: null };
  function imageUrl(src) {
    if (/^(https?:|data:|blob:)/i.test(src)) return src;
    if (IMG.url[src]) return IMG.url[src];
    if (IMG.resolve && !IMG.asked[src]) {
      IMG.asked[src] = 1;
      Promise.resolve(IMG.resolve(src)).then(function (u) { if (u) { IMG.url[src] = u; if (IMG.ready) IMG.ready(); } }).catch(function () { delete IMG.asked[src]; });
    }
    return null;
  }
  function imageSvg(it) {
    var o = (it.o == null ? 1 : it.o) * (it.co || 1), deg = (it.r || 0) * 180 / Math.PI, u = imageUrl(it.src);
    var tr = 'translate(' + it.x.toFixed(1) + ' ' + it.y.toFixed(1) + ')' + (deg ? ' rotate(' + deg.toFixed(2) + ')' : '');
    if (!u) return '<rect data-i="' + it.id + '" transform="' + tr + '" width="' + it.w.toFixed(1) + '" height="' + it.h.toFixed(1) + '" rx="6" fill="var(--field, #8882)" stroke="var(--rule, #8886)" stroke-dasharray="6 5"/>';
    if (it.cp) { // (3.39, #108) cropped: the whole picture inside a window the size of the part kept
      var c = it.cp, kw = 1 - c[0] - c[2], kh = 1 - c[1] - c[3], W0 = it.w / kw, H0 = it.h / kh;
      return '<g data-i="' + it.id + '" transform="' + tr + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '><svg width="' + it.w.toFixed(1) + '" height="' + it.h.toFixed(1) + '" viewBox="' + (c[0] * W0).toFixed(1) + ' ' + (c[1] * H0).toFixed(1) + ' ' + it.w.toFixed(1) + ' ' + it.h.toFixed(1) + '" preserveAspectRatio="none" overflow="hidden"><image width="' + W0.toFixed(1) + '" height="' + H0.toFixed(1) + '" preserveAspectRatio="none" href="' + xmlEsc(u) + '"/></svg></g>';
    }
    return '<image data-i="' + it.id + '" transform="' + tr + '" width="' + it.w.toFixed(1) + '" height="' + it.h.toFixed(1) + '" preserveAspectRatio="none" href="' + xmlEsc(u) + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '/>';
  }
  // ---- Media on the page (3.20): a video, a sound, a link card or a live web page, placed like an image ----
  // mk: 'video' | 'audio' | 'link' | 'web' (a PDF's pages are images with mk 'pdf'). Files are fetched like images.
  function noteEmbed(it) { return window.QNInk && window.QNInk.noteView ? window.QNInk.noteView(it.src, it) : ''; }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } }
  // ---- A drawing shown live in a second place (3.101, #362) ----
  // A picture-like thing (mk 'note') whose link points at this note: qn://note/<id>#x,y,w,h&d=<mark>. The lines with that mark in `ld`
  // are the original; here they are drawn again, as they are now. x,y,w,h is where the original was last (3.100 and older show that part
  // of the page). LIVEL: the layers being drawn (another note's, in the list), else those of the open page.
  var LIVEL = null, LIVEE = null, liveDeep = 0;
  function liveFam(it) { var m = it && it.t === 'i' && it.mk === 'note' && /[#&]d=([\w-]+)/.exec(it.src || ''); return m ? m[1] : null; }
  function ldHas(it, f) { return !!(it.ld && it.t !== 'i' && (' ' + it.ld + ' ').indexOf(' ' + f + ' ') > -1); }
  function liveItems(f, ls) { var out = []; (ls || LIVEL || LIVEE || []).forEach(function (l) { (l && l.items || []).forEach(function (it) { if (it.ld && ldHas(it, f)) out.push(it); }); }); return out; }
  function liveSvg(it, plain) { // null: the original isn't on this page
    var f = liveFam(it), L = f && liveDeep < 3 ? liveItems(f) : [], b = L.length && unionBox(L); if (!b) return null;
    liveDeep++; var h; try { h = L.map(function (q) { return itemSvg(q, plain); }).join(''); } finally { liveDeep--; }
    return '<svg width="' + it.w.toFixed(1) + '" height="' + it.h.toFixed(1) + '" viewBox="' + [b.x, b.y, Math.max(1, b.w), Math.max(1, b.h)].map(function (v) { return v.toFixed(1); }).join(' ') + '" preserveAspectRatio="none" overflow="visible">' + h.replace(/ data-i="/g, ' data-o="') + '</svg><rect width="' + it.w.toFixed(1) + '" height="' + it.h.toFixed(1) + '" fill="transparent"/>';
  }
  function embedSvg(it, plain) {
    var o = (it.o == null ? 1 : it.o) * (it.co || 1), deg = (it.r || 0) * 180 / Math.PI, w = it.w.toFixed(1), h = it.h.toFixed(1);
    var tr = 'translate(' + it.x.toFixed(1) + ' ' + it.y.toFixed(1) + ')' + (deg ? ' rotate(' + deg.toFixed(2) + ')' : '');
    var lv = liveFam(it) && liveSvg(it, plain); if (lv) return '<g data-i="' + it.id + '" transform="' + tr + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '>' + lv + '</g>';
    var web = it.mk === 'link' || it.mk === 'web' || it.mk === 'thumb' || it.mk === 'note' || it.mk === 'notecard', url = web ? it.src : imageUrl(it.src), ttl = xmlEsc(it.ttl || (web ? hostOf(it.src) : it.mk === 'audio' ? 'Sound' : 'Video'));
    var head = '<g data-i="' + it.id + '" transform="' + tr + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '>';
    if (plain || (!web && !url)) { // a little picture (or the file not here yet): a card with its name
      return head + '<rect width="' + w + '" height="' + h + '" rx="10" fill="var(--surface, #fff)" stroke="var(--rule, #8886)"' + (url || web ? '' : ' stroke-dasharray="6 5"') + '/>' +
        '<text x="14" y="' + Math.min(30, it.h / 2 + 6) + '" font-size="16" fill="var(--ink, #222)" font-family="sans-serif">' + (it.mk === 'audio' ? '♪ ' : it.mk === 'video' ? '▶ ' : '↗ ') + ttl + '</text></g>';
    }
    var X = '<foreignObject width="' + w + '" height="' + h + '"><div xmlns="http://www.w3.org/1999/xhtml" class="emb emb-' + it.mk + '">', Y = '</div></foreignObject></g>';
    var u = xmlEsc(url), dom = xmlEsc(hostOf(it.src));
    if (it.mk === 'video') return head + X + '<video class="emb-live" src="' + u + '" controls="" playsinline="" preload="metadata"></video>' + Y;
    if (it.mk === 'audio') return head + X + '<div class="emb-title">♪ ' + ttl + '</div><audio class="emb-live" src="' + u + '" controls="" preload="metadata"></audio>' + Y;
    if (it.mk === 'file') return head + X + '<a class="emb-live emb-card" href="' + u + '" download="' + ttl + '" target="_blank" rel="noopener"><span class="emb-ico">⎙</span><span><b>' + ttl + '</b><small>File · tap to open</small></span></a>' + Y;
    if (it.mk === 'note') return head + X + noteEmbed(it) + Y;
    if (it.mk === 'notecard') return head + X + '<a class="emb-live emb-card emb-open" data-qn="' + xmlEsc(it.src) + '"><span class="emb-ico">✎</span><span><b>' + ttl + '</b><small>' + (/#/.test(it.src) ? 'Part of a note' : 'Note') + ' · Open ↗</small></span></a>' + Y;
    if (it.mk === 'thumb') return head + X + '<a class="emb-live emb-thumb" href="' + u + '" target="_blank" rel="noopener" style="display:block;width:100%;height:100%;position:relative;overflow:hidden;border-radius:10px;border:1px solid var(--rule,#8886);background:var(--surface,#fff)">' +
      '<img alt="" style="width:100%;height:100%;object-fit:cover;object-position:top;display:block" src="https://s.wordpress.com/mshots/v1/' + encodeURIComponent(it.src) + '?w=' + Math.round(Math.min(1200, Math.max(320, it.w * 2))) + '"/>' +
      '<span style="position:absolute;left:0;right:0;bottom:0;padding:5px 10px;font:12px sans-serif;background:rgba(0,0,0,.55);color:#fff">' + dom + ' · Open ↗</span></a>' + Y;
    if (it.mk === 'web') return head + X + '<div class="emb-bar"><span>' + dom + '</span><a class="emb-live" href="' + u + '" target="_blank" rel="noopener">Open ↗</a></div>' +
      '<iframe class="emb-live" src="' + u + '" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"></iframe>' + Y;
    return head + X + '<a class="emb-live emb-card" href="' + u + '" target="_blank" rel="noopener"><img alt="" src="https://www.google.com/s2/favicons?sz=64&amp;domain=' + encodeURIComponent(hostOf(it.src)) + '"/>' +
      '<span><b>' + ttl + '</b><small>' + dom + '</small></span></a>' + Y;
  }
  // ---- Pencil grain: a tile of speckled holes, as a pattern in the pencil's colour ----
  // (Before 3.18 an SVG filter made the grain. A filter is redrawn over the whole stroke at every zoom and move, so long
  // or scribbled pencil lines lagged, and very big ones vanished when the filter got too big to draw.)
  var GRAIN_U = 64, grainImg = null, grainIds = {}, grainHost = null;
  function grainTile() { // white speckles, about one page unit each, with see-through holes
    if (grainImg) return grainImg;
    var N = 128, cv = document.createElement('canvas'); cv.width = cv.height = N;
    var g = cv.getContext('2d'), im = g.createImageData(N, N), seed = 7;
    var rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (var i = 0; i < N * N; i++) {
      var a = Math.max(0, Math.min(1, 1.35 - 1.6 * rnd()));
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 255; im.data[i * 4 + 3] = Math.round(a * 255);
    }
    g.putImageData(im, 0, 0);
    grainImg = { canvas: cv, url: cv.toDataURL('image/png') };
    return grainImg;
  }
  function grainFill(col) { // the id of a pattern of grain in this colour (made once, kept in one hidden SVG for the page)
    var c = colorOf(col), id = grainIds[c];
    if (id) return 'url(#' + id + ')';
    if (!grainHost) {
      grainHost = document.createElementNS(NS, 'svg'); grainHost.setAttribute('width', '0'); grainHost.setAttribute('height', '0');
      grainHost.setAttribute('aria-hidden', 'true'); grainHost.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      grainHost.innerHTML = '<defs><mask id="qn-gm" maskUnits="userSpaceOnUse" x="0" y="0" width="' + GRAIN_U + '" height="' + GRAIN_U + '"><image href="' + grainTile().url + '" width="' + GRAIN_U + '" height="' + GRAIN_U + '"/></mask></defs>';
      document.body.appendChild(grainHost);
    }
    id = grainIds[c] = 'qn-g' + Object.keys(grainIds).length;
    grainHost.firstChild.insertAdjacentHTML('beforeend', '<pattern id="' + id + '" patternUnits="userSpaceOnUse" width="' + GRAIN_U + '" height="' + GRAIN_U + '"><rect width="' + GRAIN_U + '" height="' + GRAIN_U + '" fill="' + xmlEsc(c) + '" mask="url(#qn-gm)"/></pattern>');
    return 'url(#' + id + ')';
  }
  // ---- Home-made pen tips, line styles and fill patterns ----
  function defItems(d, col) { // the def's own strokes, in the colour given (or their own)
    return d.items.map(function (p) { return bare(itemSvg1(col ? Object.assign({}, p, { c: col }) : p, true)); }).join('');
  }
  // (3.70, #91) A line drawn with a home-made tip whose spacing follows the tilt keeps the pen's tilt at each point (tl: 0 upright,
  // 1 flat), one number per point. A line whose points no longer match it (a slice, a clean shape) is spaced as before.
  function tlOk(it) { return !!it && Array.isArray(it.tl) && Array.isArray(it.p) && it.tl.length === it.p.length && !it.cv; }
  function along(pts, ex) { // a stroke's line, measured, to find points and directions by distance along it (ex: a number per point, given as a 6th value)
    var L = [0];
    for (var i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    var j = 1;
    return { len: L[L.length - 1], at: function (s) {
      if (pts.length === 1) return [pts[0][0], pts[0][1], 1, 0, pts[0][2], ex ? ex[0] : null];
      if (s < L[j - 1]) j = 1;
      while (j < pts.length - 1 && L[j] < s) j++;
      var a = pts[j - 1], b = pts[j], seg = L[j] - L[j - 1] || 1, t = Math.max(0, Math.min(1, (s - L[j - 1]) / seg));
      var dx = (b[0] - a[0]) / seg, dy = (b[1] - a[1]) / seg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, dx || 1, dy, (a[2] == null ? 0.5 : a[2]) * (1 - t) + (b[2] == null ? 0.5 : b[2]) * t, ex ? ex[j - 1] * (1 - t) + ex[j] * t : null];
    } };
  }
  function tiltGap(t) { t = Math.max(0, Math.min(1, t || 0)); return 0.5 + 1.5 * t; } // upright: half the spacing; flat: twice it
  // Pressure can change how big each stamp is (pm 'size'), how much of the tip shows, from its middle out ('reveal'), or both.
  function tipSvg(it, d) { // the tip, stamped along the line, turned with the line if asked
    var tla = d.spt && it.f && tlOk(it) ? it.tl : null;
    var w = widthOf(it), sp = Math.max(0.05, d.sp || 0.25) * w, A = along(it.p, tla), o = (it.o == null ? 1 : it.o) * (it.co || 1);
    var pm = d.pm || 'size', tid = 'tp-' + it.id, uses = '', clips = {}, LV = 10;
    for (var s = 0, step = sp; s <= A.len + 0.01; s += step) {
      var q = A.at(s), pr = it.f ? q[4] : 0.5, ang = d.rot ? Math.atan2(q[3], q[2]) * 180 / Math.PI : 0;
      step = d.spp && it.f ? sp * (1.9 - 1.6 * Math.max(0, Math.min(1, pr))) : sp; // (3.37, #91) lighter: further apart
      if (tla) step *= tiltGap(q[5]); // (3.70, #91) tilted: further apart
      var k = w * (pm !== 'reveal' && it.f ? 0.45 + 1.1 * pr : 1), clip = '';
      if (pm !== 'size') { var lv = Math.max(1, Math.min(LV, Math.round((0.15 + 0.85 * (it.f ? pr : 1)) * LV))); clips[lv] = 1; clip = ' clip-path="url(#' + tid + '-c' + lv + ')"'; }
      uses += '<use href="#' + tid + '"' + clip + ' transform="translate(' + q[0].toFixed(1) + ' ' + q[1].toFixed(1) + ')' + (ang ? ' rotate(' + ang.toFixed(1) + ')' : '') + ' scale(' + (k / 100).toFixed(4) + ')"/>';
      if (A.len === 0) break;
    }
    var cdefs = Object.keys(clips).map(function (lv) { return '<clipPath id="' + tid + '-c' + lv + '"><circle r="' + (50 * lv / LV).toFixed(1) + '"/></clipPath>'; }).join('');
    return '<g data-i="' + it.id + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '><defs><g id="' + tid + '">' + defItems(d, colorOf(it.c)) + '</g>' + cdefs + '</defs>' + uses + '</g>';
  }
  function lineSvg(it, d) { // one repeat of the style, bent along the line, again and again
    var w = widthOf(it), rep = 4 * w, A = along(it.p), o = (it.o == null ? 1 : it.o) * (it.co || 1), col = colorOf(it.c), out = '';
    d.items.forEach(function (p) {
      var dd = '', pw = Math.max(0.4, widthOf(p) / 100 * w * 0.8);
      for (var k = 0; k * rep < A.len; k++) {
        var started = false;
        p.p.forEach(function (q) {
          var s = k * rep + q[0] / 100 * w; if (s > A.len) { started = false; return; }
          var m = A.at(s), x = m[0] - m[3] * q[1] / 100 * w, y = m[1] + m[2] * q[1] / 100 * w;
          dd += (started ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1); started = true;
        });
      }
      if (dd) out += '<path d="' + dd + '" fill="none" stroke="' + col + '" stroke-width="' + pw.toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round"' + (p.o != null && p.o !== 1 ? ' stroke-opacity="' + p.o + '"' : '') + '/>';
    });
    return '<g data-i="' + it.id + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '>' + out + '</g>';
  }
  // ps: how big the pattern is drawn (1: the tile's own size); pd: spacing, the room between repeats (1: none).
  function patternDef(d, pid, ps, pd, pc, pr) { // a tile, with its edges wrapped round so the pattern runs on without seams (pc: one colour for the whole tile)
    var sz = (d.sz || 48) * (ps || 1), per = sz * Math.max(1, pd || 1);
    // (3.37) The tile is one picture, made once and reused: the browser paints a bitmap instead of re-drawing nine
    // copies of every stroke in the tile for every shape (fills, erasing and picking were slow on the Tab S6 Lite).
    var url = tileUrl(d, pc), body;
    if (url) body = '<image href="' + url + '" width="100" height="100" preserveAspectRatio="none"/>';
    else { // a tile using the page's own patterns (pencil grain) stays drawn as before
      var inner = defItems(d, pc ? colorOf(pc) : null), nine = '';
      [-1, 0, 1].forEach(function (a) { [-1, 0, 1].forEach(function (b) { nine += '<g transform="translate(' + a * 100 + ' ' + b * 100 + ')">' + inner + '</g>'; }); });
      body = per > sz ? '<clipPath id="' + pid + '-c"><rect width="100" height="100"/></clipPath><g clip-path="url(#' + pid + '-c)">' + nine + '</g>' : nine;
    }
    return '<pattern id="' + pid + '" patternUnits="userSpaceOnUse"' + (pr ? ' patternTransform="rotate(' + (+pr).toFixed(1) + ')"' : '') + ' width="' + per.toFixed(2) + '" height="' + per.toFixed(2) + '"><g transform="scale(' + (sz / 100) + ')">' + body + '</g></pattern>';
  }
  var TILES = {};
  function inkColour() { try { return getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#222'; } catch (e) { return '#222'; } }
  function tileUrl(d, pc) {
    var ink = inkColour(), key = d.id + '|' + (pc || '') + '|' + ink + '|' + (d.v || JSON.stringify(d.items).length);
    if (TILES[key] !== undefined) return TILES[key];
    var inner = defItems(d, pc ? colorOf(pc) : null), nine = '';
    if (/url\(#(?!pm-)/.test(inner)) return (TILES[key] = null);
    [-1, 0, 1].forEach(function (a) { [-1, 0, 1].forEach(function (b) { nine += '<g transform="translate(' + a * 100 + ' ' + b * 100 + ')">' + inner + '</g>'; }); });
    nine = nine.replace(/var\(--ink\)/g, ink);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 100 100">' + nine + '</svg>';
    var url = TILES[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    // A pattern's picture that arrives after the page was drawn is not shown by the browser until the page is drawn
    // again (seen 24 Nov: patterned fills blank until a pan): draw again once it is ready.
    var im = new Image(); im.onload = function () { if (IMG.ready) IMG.ready(); }; im.src = url;
    return url;
  }
  // ---- (3.87) Soft edge and shadow: a thing's own effects, it.fx = { e: soft edge (how far it is blurred, page units),
  // s: { x, y: where the shadow falls, b: how soft, c: its colour, o: its strength } }. Older versions keep fx untouched and
  // draw the thing without it. ----
  // Lines, shapes and plain fills get theirs as a small picture, made on a canvas and kept: a blur has no fine detail, so the
  // picture is a fraction of the size of what it covers, and moving the thing or the page only moves it (a filter would be
  // worked out again at each redraw, too slow on an older tablet). Everything else (pictures, Text art, combined shapes, home-made
  // tips, patterns) uses an SVG filter.
  function effOf(it) {
    var f = it && it.fx; if (!f || typeof f !== 'object' || (it.t === 'i' && it.mk && it.mk !== 'pdf')) return null;
    var e = +f.e > 0 ? Math.min(100, +f.e) : 0, s = f.s && typeof f.s === 'object' ? { x: +f.s.x || 0, y: +f.s.y || 0, b: Math.max(0, Math.min(200, +f.s.b || 0)), c: typeof f.s.c === 'string' && /^#[0-9a-f]{3,8}$/i.test(f.s.c) ? f.s.c : '#000000', o: f.s.o == null || !isFinite(+f.s.o) ? 0.35 : Math.max(0, Math.min(1, +f.s.o)) } : null;
    return e || s ? { e: e, s: s } : null;
  }
  function effPic(it, E) { return ((it.t === 's' && !(it.cs && DEFS[it.cs])) || (it.t === 'f' && !(it.pt && DEFS[it.pt] && E.e))) && !it.dk && typeof document !== 'undefined'; }
  function effBox(it) { // what it covers with its effects
    var b = itemBox(it), E = b && effOf(it); if (!E) return b;
    var p = E.e * 2.6, x0 = b.x - p, y0 = b.y - p, x1 = b.x + b.w + p, y1 = b.y + b.h + p;
    if (E.s) { var q = Math.hypot(E.s.b, E.e) * 2.6; x0 = Math.min(x0, b.x + E.s.x - q); y0 = Math.min(y0, b.y + E.s.y - q); x1 = Math.max(x1, b.x + b.w + E.s.x + q); y1 = Math.max(y1, b.y + b.h + E.s.y + q); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  var EFFC = new Map(), EFFV = false, EFFLOW = {}; EFFK = new WeakMap(); // the pictures made (the last 160 used), by what they show; a thing not being changed keeps its key
  function effHash(it, b) { // what it looks like, wherever it is
    var h = 2166136261, n = 0, mix = function (v) { h = Math.imul(h ^ (Math.round(v * 8) | 0), 16777619); n++; };
    var ring = function (P) { for (var i = 0; i < P.length; i++) { mix(P[i][0] - b.x); mix(P[i][1] - b.y); if (P[i][2] != null) mix(P[i][2] * 40); } mix(-7); };
    if (it.t === 'f') it.d.forEach(ring); else { ring(it.p); (it.sp && spOf(it) || []).forEach(function (q) { ring(q.p); }); }
    return (h >>> 0).toString(36) + '.' + n + '|' + [it.t, it.b, it.s, it.o, it.co, it.f, it.st, it.th, it.cv && it.cv.cl, it.vs ? JSON.stringify(it.vs) : ''].join();
  }
  function effDraw(c, it, solid) {
    if (vsOf(it)) { vecCanvas(c, it, solid(it.c), solid(it.vs.fc), it.co || 1, solid); return; }
    var d = itemD(it); if (!d) return;
    c.globalAlpha = (it.o == null ? 1 : it.o) * (it.co || 1); c.fillStyle = solid(it.c); c.fill(new Path2D(d), it.t === 'f' ? 'evenodd' : 'nonzero');
  }
  function effMake(it, sg, col, live) { // sg: how soft; col: a shadow of this colour (null: the thing itself, blurred). { cv, x, y, w, h: its place, from the thing's own corner }
    var b = itemBox(it), base = live ? effHash(it, b) : EFFK.get(it); if (!base) EFFK.set(it, base = effHash(it, b));
    var ink = col ? '' : inkOwn(it) ? INKD : inkColour(), key = base + '|' + sg.toFixed(2) + '|' + (col || ink + it.c), got = EFFC.get(key) || (live && EFFC.get(key + '~'));
    if (got) { if (got.low) { key += '~'; EFFLOW[it.id] = 1; } EFFC.delete(key); EFFC.set(key, got); return got; }
    var pad = Math.ceil(sg * 2.6) + 1, W = b.w + 2 * pad, H = b.h + 2 * pad, q = Math.min(2, Math.max(0.05, 3 / Math.max(0.5, sg)), (live ? 420 : 1100) / Math.max(W, H));
    var w = Math.max(2, Math.ceil(W * q)), h = Math.max(2, Math.ceil(H * q)), mk = function (x, y) { var a = document.createElement('canvas'); a.width = x; a.height = y; return a; };
    var A = mk(w, h), a = A.getContext('2d'); a.setTransform(q, 0, 0, q, (pad - b.x) * q, (pad - b.y) * q);
    var solid = function (v) { return v && v !== 'ink' ? v : col ? '#000' : ink; }; effDraw(a, it, solid);
    var B = mk(w, h), g = B.getContext('2d');
    if (col) { // the shadow alone: the thing is drawn beside the picture, only its shadow falls in it
      g.shadowColor = col; g.shadowBlur = 2 * sg * q; g.shadowOffsetX = w * 2; g.drawImage(A, -w * 2, 0);
    } else if ('filter' in g) { g.filter = 'blur(' + (sg * q).toFixed(2) + 'px)'; g.drawImage(A, 0, 0); }
    else { var k = Math.max(1, sg * q * 1.6), T = mk(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))), t = T.getContext('2d'); t.drawImage(A, 0, 0, T.width, T.height); g.imageSmoothingQuality = 'high'; g.drawImage(T, 0, 0, w, h); } // (a browser without canvas filters)
    var r = { cv: B, x: -pad, y: -pad, w: w / q, h: h / q, url: '', low: live && Math.max(W, H) * Math.min(2, 3 / Math.max(0.5, sg)) > 440 };
    if (r.low) { key += '~'; EFFLOW[it.id] = 1; } // (while it is being changed: a rougher picture, made again when that is done)
    EFFC.set(key, r); if (EFFC.size > 160) EFFC.delete(EFFC.keys().next().value);
    return r;
  }
  function effParts(it, E, live) { // { sh: its shadow's picture, me: the thing itself with a soft edge }
    return { sh: E.s && E.s.o > 0 ? effMake(it, Math.max(0.4, Math.hypot(E.s.b, E.e)), E.s.c, live) : null, me: E.e ? effMake(it, E.e, null, live) : null };
  }
  function effFilter(it, E, id) { // the same as an SVG filter
    var b = effBox(it), f = function (v) { return (+v).toFixed(2); }, h = '<filter id="' + id + '" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="' + f(b.x - 2) + '" y="' + f(b.y - 2) + '" width="' + f(b.w + 4) + '" height="' + f(b.h + 4) + '">';
    if (E.e) h += '<feGaussianBlur in="SourceGraphic" stdDeviation="' + f(E.e) + '" result="me"/>';
    if (E.s) h += '<feGaussianBlur in="' + (E.e ? 'me' : 'SourceGraphic') + '" stdDeviation="' + f(E.s.b) + '"/><feOffset dx="' + f(E.s.x) + '" dy="' + f(E.s.y) + '" result="off"/><feFlood flood-color="' + E.s.c + '" flood-opacity="' + E.s.o + '"/><feComposite in2="off" operator="in"/><feMerge><feMergeNode/><feMergeNode in="' + (E.e ? 'me' : 'SourceGraphic') + '"/></feMerge>';
    return h + '</filter>';
  }
  function effWrap(it, s, vector) { // the markup of a thing (s) with its effects; vector: always the filter (an SVG to use elsewhere)
    var E = effOf(it); if (!E) return s;
    if (vector || EFFV || !effPic(it, E)) return '<g data-i="' + it.id + '" filter="url(#fx-' + it.id + ')"><defs>' + effFilter(it, E, 'fx-' + it.id) + '</defs>' + bare(s) + '</g>';
    var b = itemBox(it), live = false; for (var i = 0; i < inkLive.length; i++) if (inkLive[i](it)) live = true;
    var P; try { P = effParts(it, E, live); } catch (e) { return s; }
    var img = function (p, dx, dy, o) { if (!p.url) p.url = p.cv.toDataURL(); return '<image href="' + p.url + '" x="' + (b.x + p.x + dx).toFixed(2) + '" y="' + (b.y + p.y + dy).toFixed(2) + '" width="' + p.w.toFixed(2) + '" height="' + p.h.toFixed(2) + '" preserveAspectRatio="none"' + (o < 1 ? ' opacity="' + o + '"' : '') + '/>'; };
    return '<g data-i="' + it.id + '">' + (P.sh ? img(P.sh, E.s.x, E.s.y, E.s.o) : '') + (P.me ? img(P.me, 0, 0, 1) : bare(s)) + '</g>';
  }
  function effCanvas(c, it, al) { // on a canvas (c already in page units): draws the shadow, and the thing itself when its edge is soft (then true: nothing more to draw)
    var E = effOf(it); if (!E || !effPic(it, E)) return false;
    var b = itemBox(it), P = effParts(it, E, false);
    if (P.sh) { c.globalAlpha = al * E.s.o; c.drawImage(P.sh.cv, b.x + P.sh.x + E.s.x, b.y + P.sh.y + E.s.y, P.sh.w, P.sh.h); }
    if (P.me) { c.globalAlpha = al; c.drawImage(P.me.cv, b.x + P.me.x, b.y + P.me.y, P.me.w, P.me.h); }
    return !!P.me;
  }
  function effScale(fx, k) { var n = JSON.parse(JSON.stringify(fx)), r = function (v) { return Math.round(v * k * 100) / 100; }; if (n.e) n.e = r(n.e); if (n.s) ['x', 'y', 'b'].forEach(function (q) { if (n.s[q]) n.s[q] = r(n.s[q]); }); return n; }

  // (3.65, #147/#148) Masks and clipping artboards: an item inside a mask, or on an artboard that clips, is drawn inside a group
  // with an SVG clip path named after the shape (qmk-<shape id>) or the artboard (qab-<artboard id>). The clip paths are
  // written in one place (clipDefs: the engine's own small svg, or the defs of a copy made with markup), so moving or
  // reshaping a shape, or an artboard, changes only them, never the things inside. A shape that is gone clips nothing.
  var CLIPAB = {}, CLIPSH = {}; // artboards whose things are clipped (with the clip's rectangle); shapes that clip something
  function canMask(it) { return !!it && ((it.t === 'f' && it.d && it.d.length) || (it.t === 's' && it.p && it.p.length > 2)); }
  function maskGeo(it) { // the area a shape clips to: a fill's own outline, or a line's path closed back to its start
    if (it.t === 'f') return itemD(it);
    if (it.sp && spOf(it)) return vecD(it); // (3.68) a compound path: all its outlines (even-odd)
    return 'M' + it.p.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'Z';
  }
  function itemSvg(it, plain) {
    if (it.mh && CLIPSH[it.id]) return '<g data-i="' + it.id + '"></g>'; // only clips: not drawn
    var s = itemSvg1(it, plain), ab = it.ab && CLIPAB[it.ab]; if (it.fx) s = effWrap(it, s);
    if (it.ab && INKAB[it.ab]) s = '<g data-i="' + it.id + '" style="--ink:' + INKD + '">' + bare(s) + '</g>'; // (3.87)
    if (!ab && !(it.mi && CLIPSH[it.mi])) return s;
    var inner = bare(s);
    if (ab && it.mi && CLIPSH[it.mi]) inner = '<g clip-path="url(#qmk-' + it.mi + ')">' + inner + '</g>';
    return '<g data-i="' + it.id + '" clip-path="url(#' + (ab ? 'qab-' + it.ab : 'qmk-' + it.mi) + ')">' + inner + '</g>';
  }
  // The clip paths for these layers: { svg, ab: artboard id → rectangle, sh: shape id → 1 }. rectOf gives an artboard's place
  // (paper grows with its text). An artboard inside a clipping one is clipped by it too; a mask inside a mask by both.
  function clipDefs(layers, rectOf) {
    var byId = {}, want = null, abs = [], h = '', sh = {}, ab = {};
    layers.forEach(function (l) { if (!l) return; abFrom(l._ab, abs); (l.items || []).forEach(function (it) { if (it && it.mi) (want || (want = {}))[it.mi] = 1; }); });
    if (want) layers.forEach(function (l) { if (l) (l.items || []).forEach(function (it) { if (it && want[it.id]) byId[it.id] = it; }); }); // (only the shapes are looked up)
    want = want || {};
    Object.keys(want).forEach(function (id) { if (canMask(byId[id])) sh[id] = 1; });
    Object.keys(sh).forEach(function (id) {
      var s = byId[id], up = s.mi && sh[s.mi] ? s.mi : null, seen = {}, c = up; seen[id] = 1;
      while (c && !seen[c]) { seen[c] = 1; c = byId[c].mi && sh[byId[c].mi] ? byId[c].mi : null; }
      if (c) up = null; // (a loop of masks: none of them clips the other)
      h += '<clipPath id="qmk-' + id + '" clipPathUnits="userSpaceOnUse"' + (up ? ' clip-path="url(#qmk-' + up + ')"' : '') + '><path d="' + maskGeo(s) + '" clip-rule="' + (s.t === 'f' || s.sp ? 'evenodd' : 'nonzero') + '"/></clipPath>';
    });
    var abm = {}; abs.forEach(function (a) { abm[a.id] = a; });
    abs.forEach(function (a) {
      var r = null, seen = {}, x = a;
      while (x && !seen[x.id]) {
        seen[x.id] = 1;
        if (x.cl) { var R = rectOf ? rectOf(x) : x, x0 = R.x, y0 = R.y, x1 = R.x + R.w, y1 = R.y + Math.max(R.h, x.tb && !rectOf ? x.mh || 0 : 0); r = r ? { x0: Math.max(r.x0, x0), y0: Math.max(r.y0, y0), x1: Math.min(r.x1, x1), y1: Math.min(r.y1, y1) } : { x0: x0, y0: y0, x1: x1, y1: y1 }; }
        x = x.p ? abm[x.p] : null;
      }
      if (!r) return;
      r = { x: r.x0, y: r.y0, w: Math.max(0, r.x1 - r.x0), h: Math.max(0, r.y1 - r.y0) }; ab[a.id] = r;
      h += '<clipPath id="qab-' + a.id + '" clipPathUnits="userSpaceOnUse"><rect x="' + r.x.toFixed(1) + '" y="' + r.y.toFixed(1) + '" width="' + r.w.toFixed(1) + '" height="' + r.h.toFixed(1) + '"/></clipPath>';
    });
    return { svg: h, ab: ab, sh: sh };
  }
  function itemSvg1(it, plain) {
    if (plain || it.t === 'x' || it.t === 'i' || it.t === 'b') return itemSvg0(it, plain);
    for (var i = 0; i < inkLive.length; i++) if (inkLive[i](it)) return itemSvg0(it);
    var s = svgC.get(it); if (s === undefined) { s = itemSvg0(it); svgC.set(it, s); }
    return s;
  }
  function itemSvg0(it, plain) {
    if (it.t === 'x') return textSvg(it, plain);
    if (it.t === 'i') return it.mk && it.mk !== 'pdf' ? embedSvg(it, plain) : imageSvg(it);
    if (it.t === 'b') return boolSvg(it);
    if (vsOf(it)) return vecSvg(it); // (3.66) an exact stroke and a fill
    if (it.cs && DEFS[it.cs] && it.p && it.p.length) return DEFS[it.cs].k === 'line' ? lineSvg(it, DEFS[it.cs]) : tipSvg(it, DEFS[it.cs]);
    if (it.pt && DEFS[it.pt] && it.t === 'f') {
      var pid = 'pt-' + it.id, po = (it.o == null ? 1 : it.o) * (it.co || 1);
      return '<g data-i="' + it.id + '"><defs>' + patternDef(DEFS[it.pt], pid, it.ps, it.pd, it.pc, it.pr) + '</defs><path d="' + itemD(it) + '" fill="url(#' + pid + ')" fill-rule="evenodd"' + (po !== 1 ? ' fill-opacity="' + po + '"' : '') + '/></g>';
    }
    var B = plain ? {} : BRUSH[it.b] || {};
    var o = (it.o == null ? 1 : it.o) * (it.co || 1), fade = !plain && hasFade(it);
    if (!plain && it.dk && it.t === 's' && it.p && it.p.length) { // (3.49, #176) Pressure › Darkness
      var dd = itemD(it), cid = 'dk-' + it.id, W = (widthOf(it) * 2.2).toFixed(1), paint = function (c) { return B.grain ? grainFill(c) : c; };
      var all = dkRuns(it), bt = dkBase(all);
      var runs = all.filter(function (r) { return r.t !== bt; }).map(function (r) {
        return '<path d="M' + r.pts.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + '" fill="none" stroke="' + paint(dkColor(it.c, r.t)) + '" stroke-width="' + W + '" stroke-linecap="round" stroke-linejoin="round"/>';
      }).join('');
      return '<g data-i="' + it.id + '"><defs><clipPath id="' + cid + '"><path d="' + dd + '"/></clipPath>' + (fade ? fadeMask(it) : '') + '</defs>' +
        '<g clip-path="url(#' + cid + ')"' + (o !== 1 ? ' opacity="' + o + '"' : '') + (fade ? ' mask="url(#pm-' + it.id + ')"' : '') + (B.blend ? ' style="mix-blend-mode:' + B.blend + '"' : '') + '>' +
        '<path d="' + dd + '" fill="' + paint(dkColor(it.c, bt)) + '"/>' + runs + '</g></g>';
    }
    var path = '<path' + (fade ? '' : ' data-i="' + it.id + '"') + ' d="' + itemD(it) + '" fill="' + (B.grain ? grainFill(it.c) : colorOf(it.c)) + '"' +
      (it.t === 'f' ? ' fill-rule="evenodd"' : '') + (o !== 1 ? ' fill-opacity="' + o + '"' : '') + (fade ? ' mask="url(#pm-' + it.id + ')"' : '') +
      (B.blend ? ' style="mix-blend-mode:' + B.blend + '"' : '') + '/>';
    return fade ? '<g data-i="' + it.id + '">' + fadeMask(it) + path + '</g>' : path;
  }
  // ---- (3.66) Vector paths V2: stroke and fill kept apart, and live shapes ----
  // A vector path (a stroke whose cv has pa) may have vs, its exact look: drawn as a true path (no pen brush), its stroke
  // widthOf(it) wide (s and b as for every line) in colour c at opacity o, and a fill. vs = {
  //   n: 1 no stroke · cp: 'b' butt | 's' square ends (none: round) · j: 'm' mitre | 'b' bevel corners (none: round)
  //   da: dashes [dash, gap, …] in stroke widths · pp: [start, middle, end] widths along the path, 0–1 (a pressure profile)
  //   fc: fill colour (none: no fill) · fo: fill opacity (none: 1) }
  // A path without vs keeps the pen brush look of 3.64. Older versions (3.46 on) keep vs untouched and draw the pen line.
  // A live shape also has sh = { k: 'rect' | 'ell' | 'poly' | 'star', x, y: its own top-left corner on the page, w, h,
  //   r: its turn (radians), f: 1 mirrored, rc: corner size (rect: one number or four, top-left first, clockwise),
  //   ck: 's' straight | 'c' concave corners (none: round), n: sides or points, ir: a star's inner size (0–1),
  //   a0, a1: an ellipse's start and end (degrees, 0 = right, clockwise), ek: 'pie' | 'chord' | 'arc' }.
  // Its nodes are made from sh. When something (an older version, Nodes, a distortion) leaves nodes that sh doesn't make,
  // tried again with the frame moved, turned or mirrored to match, it is an ordinary path and sh is no longer written.
  // (3.67) Every curve kind may have vs (the Vector tool makes them all): a Bézier curve or path is drawn from its own
  // nodes; the other kinds (Line, Catmull-Rom, B-spline, NURBS, T-spline) from their sampled points, so each stays
  // editable as its kind. 3.66 keeps vs on those untouched and draws them with the pen brush.
  function vsOf(it) { return it && it.t === 's' && it.vs && typeof it.vs === 'object' && !Array.isArray(it.vs) && it.cv && it.cv.c && it.cv.c.length > 1 ? it.vs : null; }
  function vecD(it) {
    var cv = it.cv, hs = spOf(it);
    if (hs) return (cv.k === 'bezier' ? bezD(cv.c, true) : vecD1(it)) + hs.map(function (h) { return bezD(h.c, true); }).join(''); // (3.68) a compound path
    return vecD1(it);
  }
  function vecD1(it) {
    var cv = it.cv; if (cv.k === 'bezier') return bezD(cv.c, !!cv.cl);
    var p = it.p || []; if (!p.length) return '';
    var f = function (q) { return q[0].toFixed(2) + ' ' + q[1].toFixed(2); }, d = 'M' + f(p[0]);
    for (var i = 1; i < p.length; i++) d += 'L' + f(p[i]);
    return cv.cl && p.length > 2 ? d + 'Z' : d;
  }
  function bezD(c, cl) {
    var f = function (q) { return q[0].toFixed(2) + ' ' + q[1].toFixed(2); };
    if (!c || !c.length) return '';
    var d = 'M' + f(c[0]);
    for (var i = 1; i + 2 < c.length; i += 3) d += 'C' + f(c[i]) + ' ' + f(c[i + 1]) + ' ' + f(c[i + 2]);
    return cl && c.length > 3 ? d + 'Z' : d;
  }
  var VCAP = { r: 'round', b: 'butt', s: 'square' }, VJOIN = { r: 'round', m: 'miter', b: 'bevel' };
  function vDash(vs, w) { // the dashes in page units, or null for a solid line
    if (!Array.isArray(vs.da) || !vs.da.length) return null;
    var a = vs.da.map(function (v) { return Math.max(0, +v || 0) * w; }), sum = a.reduce(function (s, v) { return s + v; }, 0);
    if (sum < 0.05) return null;
    return a.length % 2 ? a.concat(a) : a;
  }
  function ppAt(pp, t) { // the width (0–1) at t along the path, smoothly through start, middle and end
    // (3.76, #279) any number of values, evenly spaced along the path (Nudge › Width rubs in more than three); three are
    // start, middle and end, exactly as before
    var n = pp.length, u = Math.max(0, Math.min(1, +t || 0)) * (n - 1), i = Math.max(0, Math.min(n - 2, Math.floor(u)));
    u -= i; var a = +pp[i], b = +pp[i + 1];
    a = isFinite(a) ? a : 1; b = isFinite(b) ? b : 1;
    return Math.max(0, a + (b - a) * (1 - Math.cos(Math.PI * u)) / 2);
  }
  // A stroke with a pressure profile: its outline as rings (quads along it, wedges at its bends, caps), all turning the same
  // way, so filled as one shape (nonzero) they make the stroke with no seams.
  var vecC = new WeakMap();
  function vecRings(it) {
    var got = vecC.get(it); if (got) return got;
    var rings = strokeRings(it.p || [], !!(it.cv && it.cv.cl), widthOf(it), it.vs);
    var dd = rings.map(function (g) { return 'M' + g.map(function (q) { return q[0].toFixed(2) + ' ' + q[1].toFixed(2); }).join('L') + 'Z'; }).join('');
    vecC.set(it, dd); return dd;
  }
  // (3.69) The rings of a stroke w wide along the points P (closed: P ends where it starts), with vs's ends, corners, dashes
  // and width along (none: even): what vecRings fills, Outline the stroke unites and Offset path cuts or adds.
  function strokeRings(P, cl, w, vs) {
    vs = vs || {};
    var cap = vs.cp || 'r', jn = vs.j || 'r', n = P.length, L = [0], i, pp = Array.isArray(vs.pp) ? vs.pp : null;
    for (i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    var tot = n ? L[n - 1] : 0, rings = [];
    var half = function (s) { return pp ? w * ppAt(pp, tot ? s / tot : 0) / 2 : w / 2; };
    var arc = function (c, r, a0, sw) { // (3.69) a pie slice whose round side is exact at both ends (no notch where it meets the sides)
      if (r < 0.01) return; var m = Math.max(2, Math.ceil(Math.abs(sw) / (2 * Math.acos(Math.max(0, 1 - 0.04 / r)) || 0.3))); m = Math.min(m, 90);
      var g = [[c[0], c[1]]]; for (var k = 0; k <= m; k++) { var t = a0 + sw * k / m; g.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]); } rings.push(g);
    };
    var circle = function (c, r) { if (r < 0.01) return; var m = Math.max(10, Math.min(40, Math.ceil(r * 1.2))), g = []; for (var k = 0; k < m; k++) g.push([c[0] + r * Math.cos(2 * Math.PI * k / m), c[1] + r * Math.sin(2 * Math.PI * k / m)]); rings.push(g); };
    var at = function (s) { // the point at distance s along the line
      var j = 1; while (j < n - 1 && L[j] < s) j++;
      var a = P[j - 1], b = P[j], seg = L[j] - L[j - 1], t = seg > 0 ? Math.max(0, Math.min(1, (s - L[j - 1]) / seg)) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, s];
    };
    var dash = vDash(vs, w), runs = [];
    if (!dash || tot < 0.01) runs.push([0, tot]);
    else if (tot / dash.reduce(function (s, v) { return s + v; }, 0) > 4000) runs.push([0, tot]); // too fine to show: solid
    else for (var s0 = 0, di = 0; s0 < tot; di++) { var ln = dash[di % dash.length]; if (di % 2 === 0) runs.push([s0, Math.min(tot, s0 + ln)]); s0 += ln; }
    var whole = runs.length === 1 && runs[0][0] <= 0 && runs[0][1] >= tot;
    var capAt = function (q, d, r) { // d: the outward direction at this end
      if (cap === 'r') { if (r >= 0.01) arc(q, r, Math.atan2(d[0], -d[1]), -Math.PI); }
      else if (cap === 's' && r > 0.01) { var nx = -d[1], ny = d[0]; rings.push([[q[0] + nx * r, q[1] + ny * r], [q[0] + nx * r + d[0] * r, q[1] + ny * r + d[1] * r], [q[0] - nx * r + d[0] * r, q[1] - ny * r + d[1] * r], [q[0] - nx * r, q[1] - ny * r]]); }
    };
    var join = function (V, d1, d2, r) { // between a segment going d1 and the next going d2, at V
      var cr = d1[0] * d2[1] - d1[1] * d2[0], dt = d1[0] * d2[0] + d1[1] * d2[1];
      if (r < 0.01 || (Math.abs(cr) < 1e-5 && dt > 0)) return;
      var sd = cr > 0 ? -1 : 1, a = [V[0] - d1[1] * r * sd, V[1] + d1[0] * r * sd], b = [V[0] - d2[1] * r * sd, V[1] + d2[0] * r * sd]; // the outer side
      var big = dt < Math.cos(15 * Math.PI / 180);
      if (big && jn === 'r') { var t0 = Math.atan2(a[1] - V[1], a[0] - V[0]), t1 = Math.atan2(b[1] - V[1], b[0] - V[0]), sw = t1 - t0; while (sw > Math.PI) sw -= 2 * Math.PI; while (sw < -Math.PI) sw += 2 * Math.PI; arc(V, r, t0, sw); return; }
      if (big && jn === 'm') { var hx = a[0] - V[0] + b[0] - V[0], hy = a[1] - V[1] + b[1] - V[1], hl = Math.hypot(hx, hy), cosh = Math.sqrt(Math.max(0, (1 + dt) / 2));
        if (hl > 1e-9 && cosh > 1e-6 && 1 / cosh <= 4) { var ml = r / cosh; rings.push([[V[0], V[1]], a, [V[0] + hx / hl * ml, V[1] + hy / hl * ml], b]); return; } }
      rings.push([[V[0], V[1]], a, b]);
    };
    runs.forEach(function (run) {
      var pts = [at(run[0])];
      for (var k = 0; k < n; k++) if (L[k] > run[0] + 1e-6 && L[k] < run[1] - 1e-6) pts.push([P[k][0], P[k][1], L[k]]);
      if (run[1] - run[0] > 1e-6) pts.push(at(run[1]));
      var segs = [];
      for (var m = 1; m < pts.length; m++) {
        var a = pts[m - 1], b = pts[m], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); if (d < 1e-6) continue;
        var ux = dx / d, uy = dy / d, ra = half(a[2]), rb = half(b[2]);
        rings.push([[a[0] - uy * ra, a[1] + ux * ra], [b[0] - uy * rb, b[1] + ux * rb], [b[0] + uy * rb, b[1] - ux * rb], [a[0] + uy * ra, a[1] - ux * ra]]);
        segs.push({ a: a, b: b, d: [ux, uy] });
      }
      for (var q = 1; q < segs.length; q++) join(segs[q].a, segs[q - 1].d, segs[q].d, half(segs[q].a[2]));
      if (!segs.length) { if (cap !== 'b') capAt(pts[0], [1, 0], half(pts[0][2])); return; } // a dot
      if (whole && cl) { join(segs[0].a, segs[segs.length - 1].d, segs[0].d, half(0)); return; }
      var f0 = segs[0], f1 = segs[segs.length - 1];
      capAt(f0.a, [-f0.d[0], -f0.d[1]], half(f0.a[2])); capAt(f1.b, f1.d, half(f1.b[2]));
    });
    return rings.map(function (g) { var ar = 0; for (var k = 0; k < g.length; k++) { var u = g[k], v = g[(k + 1) % g.length]; ar += u[0] * v[1] - v[0] * u[1]; } return ar < 0 ? g.reverse() : g; });
  }
  function vecSvg(it) {
    var vs = it.vs, d = vecD(it), w = widthOf(it), o = it.o == null ? 1 : it.o, co = it.co || 1, h = '';
    var fo = vs.fo == null ? 1 : +vs.fo;
    var fg = grOk(vs.fg) && vs.fc ? 'vgf-' + it.id : '', sg = grOk(vs.sg) && !vs.n ? 'vgs-' + it.id : ''; // (3.69) gradients
    if (fg || sg) h += '<defs>' + (fg ? grSvg(fg, it, vs.fg) : '') + (sg ? grSvg(sg, it, vs.sg) : '') + '</defs>';
    var fpaint = fg ? 'url(#' + fg + ')' : colorOf(vs.fc), spaint = sg ? 'url(#' + sg + ')' : colorOf(it.c);
    if (vs.fc) h += '<path d="' + d + '" fill="' + fpaint + '"' + (fo !== 1 ? ' fill-opacity="' + fo + '"' : '') + (it.sp ? ' fill-rule="evenodd"' : '') + '/>';
    if (!vs.n && d) {
      if (Array.isArray(vs.pp)) h += '<path d="' + vecRings(it) + '" fill="' + spaint + '"' + (o !== 1 ? ' fill-opacity="' + o + '"' : '') + '/>';
      else { var da = vDash(vs, w);
        h += '<path d="' + d + '" fill="none" stroke="' + spaint + '" stroke-width="' + w.toFixed(2) + '" stroke-linecap="' + (VCAP[vs.cp] || 'round') + '" stroke-linejoin="' + (VJOIN[vs.j] || 'round') + '"' +
          (da ? ' stroke-dasharray="' + da.map(function (v) { return v.toFixed(2); }).join(' ') + '"' : '') + (o !== 1 ? ' stroke-opacity="' + o + '"' : '') + '/>'; }
    }
    return '<g data-i="' + it.id + '"' + (co !== 1 ? ' opacity="' + co + '"' : '') + '>' + h + '</g>';
  }
  function vecCanvas(ctx, it, col, fcol, alpha, res) { // the same on a canvas (the page picture, the fill tool's walls); res: a colour as the canvas paints it (gradients)
    var vs = it.vs, P = new Path2D(vecD(it));
    if (res && grOk(vs.fg)) fcol = grCanvas(ctx, it, vs.fg, res) || fcol; // (3.69)
    if (res && grOk(vs.sg)) col = grCanvas(ctx, it, vs.sg, res) || col;
    if (vs.fc) { ctx.globalAlpha = alpha * (vs.fo == null ? 1 : +vs.fo); ctx.fillStyle = fcol; ctx.fill(P, it.sp ? 'evenodd' : 'nonzero'); }
    if (vs.n) return;
    ctx.globalAlpha = alpha * (it.o == null ? 1 : it.o);
    if (Array.isArray(vs.pp)) { ctx.fillStyle = col; ctx.fill(new Path2D(vecRings(it)), 'nonzero'); return; }
    var w = widthOf(it), da = vDash(vs, w);
    ctx.lineWidth = w; ctx.lineCap = VCAP[vs.cp] || 'round'; ctx.lineJoin = VJOIN[vs.j] || 'round'; ctx.miterLimit = 4; ctx.strokeStyle = col;
    if (ctx.setLineDash) ctx.setLineDash(da || []);
    ctx.stroke(P); if (ctx.setLineDash) ctx.setLineDash([]);
  }

  // ---- (3.69) Gradients: a vector path's fill (vs.fg) and stroke (vs.sg) ----
  // { k: 'l' linear | 'r' radial, s: [[at (0–1), colour, opacity (none: 1)], …] (two or three stops), a: a linear one's angle in
  // degrees (0 = left to right, clockwise) }. Spread over the outline's own box (lines without their width; a compound path with
  // all its outlines), so moving or resizing takes it along; turning or mirroring changes a (applyTransform). The plain colour
  // stays too (vs.fc for the fill, c for the stroke: the first stop's), which is what 3.66–3.68 draw (they keep fg/sg untouched).
  function grOk(g) { return !!g && typeof g === 'object' && (g.k === 'l' || g.k === 'r') && Array.isArray(g.s) && g.s.filter(function (q) { return Array.isArray(q) && typeof q[1] === 'string'; }).length >= 2; }
  function grStops(g) {
    return g.s.filter(function (q) { return Array.isArray(q) && typeof q[1] === 'string'; }).map(function (q) { var t = +q[0]; return { t: isFinite(t) ? Math.max(0, Math.min(1, t)) : 0, c: q[1], o: q[2] == null || !isFinite(+q[2]) ? 1 : Math.max(0, Math.min(1, +q[2])) }; })
      .sort(function (a, b) { return a.t - b.t; });
  }
  function grBox(it) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, add = function (q) { if (q[0] < x0) x0 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[0] > x1) x1 = q[0]; if (q[1] > y1) y1 = q[1]; };
    (it.p || []).forEach(add); (spOf(it) || []).forEach(function (h) { h.p.forEach(add); });
    if (x0 === Infinity && it.cv && it.cv.c) it.cv.c.forEach(add);
    return x0 === Infinity ? { x: 0, y: 0, w: 1, h: 1 } : { x: x0, y: y0, w: Math.max(0.01, x1 - x0), h: Math.max(0.01, y1 - y0) };
  }
  function grGeo(it, g) { // linear: [x1, y1, x2, y2] across the box at the angle; radial: [cx, cy, r]
    var b = grBox(it), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (g.k === 'r') { // (3.83.1) the last colour is reached at the farthest point of the shape itself: in a circle that is its rim (not the corner of its box, which left the rim at 70%); in a rectangle still the corner
      var far = 0, fa = function (q) { var d = Math.hypot(q[0] - cx, q[1] - cy); if (d > far) far = d; };
      (it.p || []).forEach(fa); (spOf(it) || []).forEach(function (h) { h.p.forEach(fa); }); if (!far && it.cv && it.cv.c) it.cv.c.forEach(fa);
      return [cx, cy, Math.max(0.5, far || Math.hypot(b.w, b.h) / 2)];
    }
    var a = (+g.a || 0) * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), L = Math.max(0.5, (Math.abs(ux) * b.w + Math.abs(uy) * b.h) / 2);
    return [cx - ux * L, cy - uy * L, cx + ux * L, cy + uy * L];
  }
  function grSvg(id, it, g) {
    var G = grGeo(it, g), f = function (v) { return v.toFixed(2); };
    var st = grStops(g).map(function (q) { return '<stop offset="' + q.t.toFixed(3) + '" style="stop-color:' + colorOf(q.c) + (q.o !== 1 ? ';stop-opacity:' + q.o : '') + '"/>'; }).join('');
    return g.k === 'r' ? '<radialGradient id="' + id + '" gradientUnits="userSpaceOnUse" cx="' + f(G[0]) + '" cy="' + f(G[1]) + '" r="' + f(G[2]) + '">' + st + '</radialGradient>'
      : '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="' + f(G[0]) + '" y1="' + f(G[1]) + '" x2="' + f(G[2]) + '" y2="' + f(G[3]) + '">' + st + '</linearGradient>';
  }
  function grCss(g) { // (3.87) the same gradient as a CSS background
    var st = grStops(g).map(function (q) { return grRgba(colorOf(q.c), q.o) + ' ' + Math.round(q.t * 1000) / 10 + '%'; }).join(','); return g.k === 'r' ? 'radial-gradient(circle farthest-corner,' + st + ')' : 'linear-gradient(' + ((+g.a || 0) + 90) + 'deg,' + st + ')';
  }
  function grRgba(c, o) { // a colour the canvas can take, with its opacity
    if (o >= 1) return c;
    var m = /^#([0-9a-f]{6})$/i.exec(c); if (m) { var n = parseInt(m[1], 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + o + ')'; }
    return c;
  }
  function grCanvas(ctx, it, g, res) {
    try {
      var G = grGeo(it, g), cg = g.k === 'r' ? ctx.createRadialGradient(G[0], G[1], 0, G[0], G[1], G[2]) : ctx.createLinearGradient(G[0], G[1], G[2], G[3]);
      grStops(g).forEach(function (q) { cg.addColorStop(q.t, grRgba(res(q.c), q.o)); });
      return cg;
    } catch (e) { return null; }
  }
  function grFollow(it, src, map) { // after a move, turn, mirror or stretch: a linear gradient's angle follows the map
    var vs = src.vs; if (!vs || (!grOk(vs.fg) && !grOk(vs.sg))) return;
    var nv = {}; Object.keys(vs).forEach(function (k) { nv[k] = vs[k]; });
    ['fg', 'sg'].forEach(function (k) {
      var g = vs[k]; if (!grOk(g) || g.k !== 'l') return;
      var b = grBox(src), c = [b.x + b.w / 2, b.y + b.h / 2], a = (+g.a || 0) * Math.PI / 180, L = Math.max(b.w, b.h, 1);
      var p0 = map(c), p1 = map([c[0] + Math.cos(a) * L, c[1] + Math.sin(a) * L]), na = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI;
      var ng = JSON.parse(JSON.stringify(g)); ng.a = Math.round(((na % 360) + 360) % 360 * 100) / 100; if (ng.a >= 360) ng.a = 0; nv[k] = ng;
    });
    it.vs = nv;
  }

  // ---- (3.68) Compound paths: a vector path with more outlines (holes, or pieces apart from it), the result of a boolean ----
  // Saved on the path as sp = { h: [outline, …], r: [three node numbers of its own cv], q: [where those three nodes were],
  // n: its cv's length then }. Each outline is a closed Bézier form (anchor, handle, handle, anchor, …, the first anchor
  // again). The outlines follow the three nodes: whatever moves, turns, scales or mirrors the path (here, or an older
  // version that keeps sp untouched and draws only the main outline) moves them the same way. Filled even-odd.
  function spRefs(c) { // three anchors far apart: their triangle fixes a move, turn, scale or mirror
    var A = []; for (var i = 0; i < c.length; i += 3) A.push(i);
    if (!A.length) return null;
    var i0 = A[0], i1 = i0, best = -1;
    A.forEach(function (j) { var d = Math.hypot(c[j][0] - c[i0][0], c[j][1] - c[i0][1]); if (d > best) { best = d; i1 = j; } });
    var i2 = i0; best = -1;
    A.forEach(function (j) { var ar = Math.abs((c[i1][0] - c[i0][0]) * (c[j][1] - c[i0][1]) - (c[i1][1] - c[i0][1]) * (c[j][0] - c[i0][0])); if (ar > best) { best = ar; i2 = j; } });
    return [i0, i1, i2];
  }
  function spMake(cv, holes) { // holes: closed Bézier forms, as they are now
    if (!holes || !holes.length || !cv || !cv.c || cv.c.length < 4) return null;
    var r = spRefs(cv.c); if (!r) return null;
    var R2 = function (q) { return [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]; };
    return { h: holes.map(function (c) { return c.map(R2); }), r: r, q: r.map(function (i) { return R2(cv.c[i]); }), n: cv.c.length };
  }
  var spCache = new WeakMap();
  function spOk(sp) { return !!sp && typeof sp === 'object' && Array.isArray(sp.h) && sp.h.length > 0 && Array.isArray(sp.r) && sp.r.length === 3 && Array.isArray(sp.q) && sp.q.length === 3; }
  function spOf(it) { // the other outlines where they are now: [{ c, p: sampled points }], or null
    var sp = it && it.sp, cv = it && it.cv;
    if (!spOk(sp) || !cv || !cv.c || !CV()) return null;
    var c = cv.c, sig = c.length + ':' + sp.r.map(function (i) { var q = c[i]; return q ? q[0] + ',' + q[1] : '-'; }).join(';');
    var hit = spCache.get(sp); if (hit && hit.k === sig) return hit.v;
    var map = null;
    if (c.length === sp.n && sp.r.every(function (i) { return c[i]; })) {
      var P = sp.q, Q = sp.r.map(function (i) { return c[i]; });
      var moved = P.some(function (q, k) { return Math.abs(q[0] - Q[k][0]) > 0.005 || Math.abs(q[1] - Q[k][1]) > 0.005; });
      if (moved) {
        var det = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
        if (Math.abs(det) > 1e-3) { // the affine map that takes the three old places to the new ones
          var sol = function (k) {
            var a = ((Q[1][k] - Q[0][k]) * (P[2][1] - P[0][1]) - (Q[2][k] - Q[0][k]) * (P[1][1] - P[0][1])) / det;
            var b = ((P[1][0] - P[0][0]) * (Q[2][k] - Q[0][k]) - (P[2][0] - P[0][0]) * (Q[1][k] - Q[0][k])) / det;
            return [a, b, Q[0][k] - a * P[0][0] - b * P[0][1]];
          };
          var X = sol(0), Y = sol(1);
          map = function (q) { return [X[0] * q[0] + X[1] * q[1] + X[2], Y[0] * q[0] + Y[1] * q[1] + Y[2]]; };
        } else { var ddx = Q[0][0] - P[0][0], ddy = Q[0][1] - P[0][1]; map = function (q) { return [q[0] + ddx, q[1] + ddy]; }; }
      }
    }
    var v = sp.h.filter(function (h) { return Array.isArray(h) && h.length >= 4; }).map(function (h) {
      var hc = map ? h.map(map) : h.map(function (q) { return [q[0], q[1]]; });
      return { c: hc, p: CV().sample({ k: 'bezier', c: hc, cl: 1 }) };
    });
    if (!v.length) v = null;
    spCache.set(sp, { k: sig, v: v });
    return v;
  }
  function spSave(it) { // as written: the outlines where they are now, with the three nodes they follow now
    if (!it || !it.sp) return null;
    var hs = spOf(it); if (!hs) return typeof it.sp === 'object' && !spOk(it.sp) ? it.sp : null;
    var R1 = function (q) { return [r1(q[0]), r1(q[1])]; }, r = spRefs(it.cv.c); if (!r) return null;
    return { h: hs.map(function (h) { return h.c.map(R1); }), r: r, q: r.map(function (i) { return R1(it.cv.c[i]); }), n: it.cv.c.length };
  }
  // ---- (3.68) True booleans on outlines: Join, Cut out, Overlap, Exclude give vector paths (polygon-clipping, in vendor.js) ----
  // What counts as a thing's outline: a fill's own rings (even-odd), a curve or vector path's area (an open one closed back to
  // its start, as a mask uses it; a compound path with all its outlines), a pen line's path closed back to its start, a live
  // shape's own result. Pictures and Text art have none here (they still combine as a live shape).
  function PCL() { return window.polygonClipping || null; }
  function ringPts(pts) {
    var out = [];
    (pts || []).forEach(function (q) { var x = +q[0], y = +q[1]; if (!isFinite(x) || !isFinite(y)) return; if (!out.length || Math.abs(out[out.length - 1][0] - x) > 1e-7 || Math.abs(out[out.length - 1][1] - y) > 1e-7) out.push([x, y]); });
    if (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-7 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-7) out.pop();
    return out.length >= 3 ? out : null;
  }
  function evenOdd(rings) { // rings filled even-odd → one clean multipolygon
    var P = PCL(), rs = rings.map(ringPts).filter(Boolean);
    if (!rs.length) return [];
    if (rs.length === 1) return P.union([[rs[0]]]);
    return P.xor.apply(P, rs.map(function (r) { return [[r]]; }));
  }
  var BOOL_FN = { union: 'union', subtract: 'difference', intersect: 'intersection', exclude: 'xor' };
  function outlineGeo(it, reg) { // reg (3.83.3, A12): a list that is told which curves were sampled, for laying the result back on them
    if (!it || !PCL()) return null;
    if (it.t === 'f') return it.d && it.d.length ? evenOdd(it.d) : null;
    if (it.t === 'b') { var gs = (it.k || []).map(function (p) { return outlineGeo(p, reg); }); if (gs.length < 2 || gs.some(function (g) { return !g; })) return null; return boolGeo(it.op, gs); }
    if (it.t !== 's' || !it.p || it.p.length < 3) return null;
    var cv = it.cv, outer;
    if (reg && cv && CV() && CV().path.rebuilder && (cv.pa || cv.k === 'bezier' || cv.k === 'line' || cv.k === 'catmull')) { // exact as a Bézier form
      var B = cv.pa || cv.k === 'bezier' ? cv : CV().path.toPath(cv), S = CV().sampleT(B);
      outer = S.map(function (q) { return q.q; }); reg.push({ c: B.c, cl: !!B.cl, S: S });
    } else outer = cv && CV() ? CV().sample(cv) : it.p;
    var rings = [outer];
    (spOf(it) || []).forEach(function (h) { rings.push(h.p); if (reg && CV().path.rebuilder) reg.push({ c: h.c, cl: true, S: CV().sampleT({ k: 'bezier', c: h.c, cl: 1 }) }); });
    return evenOdd(rings);
  }
  function boolGeo(op, gs) { var P = PCL(); return P[BOOL_FN[op] || 'union'].apply(P, gs); }
  function hull(P) { // convex hull (monotone chain)
    var p = P.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }), cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], up = [], i;
    for (i = 0; i < p.length; i++) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p[i]) <= 0) lo.pop(); lo.push(p[i]); }
    for (i = p.length - 1; i >= 0; i--) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p[i]) <= 0) up.pop(); up.push(p[i]); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function polyArea(r) { var a = 0; for (var i = 0; i < r.length; i++) { var u = r[i], w = r[(i + 1) % r.length]; a += u[0] * w[1] - w[0] * u[1]; } return a / 2; }
  // A result (multipolygon) → { cv, holes }: the biggest outline is the path's own; every other outline (its holes, and
  // pieces apart from it, with their holes) is one of its other outlines. Slivers (under half a square unit) are dropped.
  function geoCurves(geo, tol, rb) { // rb (3.83.3, A12): lays each ring back on the curves it came from; where it can't, fitted as before
    var rings = [];
    (geo || []).forEach(function (poly) { poly.forEach(function (r, k) { var a = Math.abs(polyArea(r)); if (a > 0.5) rings.push({ r: r, a: a, outer: k === 0 ? 1 : 0 }); }); });
    if (!rings.length || !CV()) return null;
    rings.sort(function (x, y) { return (y.outer - x.outer) || (y.a - x.a); });
    var Pt = CV().path, made = [];
    rings.forEach(function (g) { var N = null; if (rb) try { N = rb(g.r, tol || 0.4); } catch (e) { N = null; } if (!N) N = Pt.fitRing(g.r, tol || 0.4); if (N && N.length >= 2) made.push(Pt.cv(N, true)); });
    if (!made.length) return null;
    return { cv: made[0], holes: made.slice(1).map(function (cv) { return cv.c; }), parts: made };
  }
  function cleanFill(rings0, at, r) { // (3.68, #150) a fill as it was, minus the eraser at each spot: one clean outline, no pieces
    if (!rings0 || !rings0.length || !PCL()) return null;
    var g;
    try {
      g = evenOdd(rings0);
      if (at && at.length) { // the slicer's own polygon at each spot; spots along a nearly straight stretch go as one (their hull): far fewer
        var N = 16, ring = function (q) { var C = []; for (var i = 0; i < N; i++) C.push([q[0] + r * Math.cos(i * 2 * Math.PI / N), q[1] + r * Math.sin(i * 2 * Math.PI / N)]); return C; };
        var off = function (q, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); return L < 1e-9 ? Math.hypot(q[0] - a[0], q[1] - a[1]) : Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / L; };
        var polys = [], i0 = 0;
        while (i0 < at.length) {
          var j = i0 + 1;
          while (j < at.length && j - i0 < 60) { var ok = true; for (var m = i0 + 1; m < j && ok; m++) if (off(at[m], at[i0], at[j]) > r * 0.12) ok = false; if (!ok) break; j++; }
          var pts = []; for (var n = i0; n < j; n++) pts = pts.concat(ring(at[n]));
          polys.push([[hull(pts)]]);
          if (j >= at.length) break; i0 = j - 1;
        }
        for (var k = 0; k < polys.length; k += 100) g = PCL().difference.apply(PCL(), [g].concat(polys.slice(k, k + 100)));
      }
    } catch (e) { return null; }
    var rings = [];
    g.forEach(function (poly) { poly.forEach(function (r) { if (Math.abs(polyArea(r)) > 0.3) rings.push(r.slice(0, r.length - 1).map(function (q) { return [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]; })); }); });
    return rings.length ? rings : null;
  }

  // ---- (3.69) Outline the stroke, Offset path ----
  // Rings from many pieces united can carry spikes (out to a shared point and straight back) and points on a straight run:
  // taken out, so the fitted path has only the corners it should. Rings are closed (the first point again at the end).
  function ringClean(r, eps) {
    eps = eps || 0.02;
    var q = r.slice(0, r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.length - 1 : r.length), ch = true, guard = 0;
    while (ch && q.length > 3 && guard++ < 50) {
      ch = false;
      for (var i = 0; i < q.length && q.length > 3; i++) {
        var a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
        var ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < eps || lv < eps) { q.splice(i, 1); i--; ch = true; continue; }
        var off = Math.abs(ux * vy - uy * vx) / (lu + lv); // how far b stands off the line a–c, roughly
        if (off < eps) { q.splice(i, 1); i--; ch = true; } // straight on, or straight back (a spike)
      }
    }
    if (q.length < 3) return null;
    q.push([q[0][0], q[0][1]]); return q;
  }
  function geoClean(geo) {
    var out = [];
    (geo || []).forEach(function (poly) { var rs = poly.map(function (r) { return ringClean(r); }); if (!rs[0]) return; out.push(rs.filter(Boolean)); });
    return out;
  }
  // A line's stroke as an area: a vector path (any curve kind, a compound path with all its outlines) from its exact look
  // (width, ends, corners, dashes, width along); a pen line or a curve with the pen brush look from its brush outline.
  function strokeGeo(it) {
    if (!it || it.t !== 's' || !PCL() || !it.p || !it.p.length) return null;
    var P = PCL(), vs = vsOf(it), polys = [];
    if (vs) {
      if (vs.n) return null;
      var w = widthOf(it), add = function (pts, cl) { strokeRings(pts, cl, w, vs).forEach(function (r) { var g = ringPts(r); if (g) polys.push([[g]]); }); };
      add(it.p, !!(it.cv && it.cv.cl));
      (spOf(it) || []).forEach(function (h) { add(h.p, true); });
    } else {
      var out = ringPts(outline(it, it.p, true)); if (out) polys.push([[out]]);
    }
    if (!polys.length) return null;
    var g0 = polys[0];
    for (var k = 1; k < polys.length; k += 200) g0 = P.union.apply(P, [g0].concat(polys.slice(k, k + 200)));
    return geoClean(polys.length === 1 ? P.union(g0) : g0);
  }
  // The area a thing encloses (null: an open line with no fill, which has none).
  function areaGeo(it) {
    if (!it) return null;
    if (it.t === 'f' || it.t === 'b') return outlineGeo(it);
    if (it.t !== 's') return null;
    var vs = vsOf(it), closed = !!(it.cv && it.cv.cl) || !!it.sp || !!(vs && vs.fc);
    return closed ? outlineGeo(it) : null;
  }
  // Offset by d (page units; below 0: inward) with round, mitre or bevel corners. An area grows or shrinks; an open line
  // (no fill) gets the outline round it, d away on each side.
  function offsetGeo(it, d, jn) {
    var P = PCL(); if (!P || !(Math.abs(d) > 0.01)) return null;
    var r = Math.abs(d), vs = { j: jn === 'm' || jn === 'b' ? jn : 'r', cp: jn === 'r' ? 'r' : jn === 'm' ? 's' : 'b' }, geo = areaGeo(it);
    if (!geo) { // an open line: the band round it
      if (it.t !== 's' || !it.p || it.p.length < 2) return null;
      var pl = []; strokeRings(it.p, false, 2 * r, vs).forEach(function (g) { g = ringPts(g); if (g) pl.push([[g]]); });
      if (!pl.length) return null;
      var u = pl[0]; for (var k = 1; k < pl.length; k += 200) u = P.union.apply(P, [u].concat(pl.slice(k, k + 200)));
      return geoClean(pl.length === 1 ? P.union(u) : u);
    }
    if (!geo.length) return null;
    var band = [];
    geo = geoClean(geo);
    geo.forEach(function (poly) { poly.forEach(function (ring) { strokeRings(ring, true, 2 * r, vs).forEach(function (g) { g = ringPts(g); if (g) band.push([[g]]); }); }); });
    var res = geo;
    for (var j = 0; j < band.length; j += 200) res = (d > 0 ? P.union : P.difference).apply(P, [res].concat(band.slice(j, j + 200)));
    return geoClean(res);
  }

  // Live shapes: their nodes, worked out from sh.
  var SH_K = { rect: 1, ell: 1, poly: 1, star: 1 };
  function shOk(sh) { return !!sh && typeof sh === 'object' && SH_K[sh.k] === 1 && [sh.x, sh.y, sh.w, sh.h].every(function (v) { return typeof v === 'number' && isFinite(v); }) && sh.w > 0.01 && sh.h > 0.01; }
  function arcSegs(cx, cy, rx, ry, a0, sw) { // cubic pieces of an elliptic arc from angle a0 sweeping sw (radians; + = clockwise on the page), none over 90°
    var m = Math.max(1, Math.ceil(Math.abs(sw) / (Math.PI / 2) - 1e-9)), d = sw / m, k = 4 / 3 * Math.tan(d / 4), out = [];
    for (var i = 0; i < m; i++) {
      var t0 = a0 + d * i, t1 = t0 + d, c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
      out.push([[cx + rx * c0, cy + ry * s0], [cx + rx * (c0 - k * s0), cy + ry * (s0 + k * c0)], [cx + rx * (c1 + k * s1), cy + ry * (s1 - k * c1)], [cx + rx * c1, cy + ry * s1]]);
    }
    return out;
  }
  function angN(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function cornerRun(P, V, N, r, kind) { // a corner of a polygon: one point, two (straight), or an arc (round, concave)
    var l1 = Math.hypot(P[0] - V[0], P[1] - V[1]), l2 = Math.hypot(N[0] - V[0], N[1] - V[1]);
    if (!(r > 0.01) || l1 < 1e-6 || l2 < 1e-6) return [{ pt: V }];
    var d1 = [(P[0] - V[0]) / l1, (P[1] - V[1]) / l1], d2 = [(N[0] - V[0]) / l2, (N[1] - V[1]) / l2];
    var th = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
    if (th < 0.01 || th > Math.PI - 0.01) return [{ pt: V }];
    var t = r / Math.tan(th / 2), lim = Math.min(l1, l2) / 2;
    if (t > lim) { t = lim; r = t * Math.tan(th / 2); }
    var A = [V[0] + d1[0] * t, V[1] + d1[1] * t], B = [V[0] + d2[0] * t, V[1] + d2[1] * t];
    if (kind === 's') return [{ pt: A }, { pt: B }];
    if (kind === 'c') { var c0 = Math.atan2(d1[1], d1[0]); return [{ segs: arcSegs(V[0], V[1], t, t, c0, angN(Math.atan2(d2[1], d2[0]) - c0)) }]; }
    var bx = d1[0] + d2[0], by = d1[1] + d2[1], bl = Math.hypot(bx, by), cd = r / Math.sin(th / 2), C = [V[0] + bx / bl * cd, V[1] + by / bl * cd];
    var b0 = Math.atan2(A[1] - C[1], A[0] - C[0]);
    return [{ segs: arcSegs(C[0], C[1], r, r, b0, angN(Math.atan2(B[1] - C[1], B[0] - C[0]) - b0)) }];
  }
  function runsToNodes(runs, cl) { // points and arcs, in order → path nodes (the same point twice becomes one node)
    var N = [], same = function (a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01; };
    var put = function (a, i, o, t) { var last = N[N.length - 1]; if (last && same(last.a, a)) { last.o = o; last.t = 's'; return; } N.push({ a: a, i: i, o: o, t: t }); };
    runs.forEach(function (r) {
      if (r.pt) { put(r.pt.slice(), r.pt.slice(), r.pt.slice(), 'c'); return; }
      r.segs.forEach(function (s, j) {
        if (j === 0) put(s[0].slice(), s[0].slice(), s[1].slice(), 'c'); else N[N.length - 1].o = s[1].slice();
        N.push({ a: s[3].slice(), i: s[2].slice(), o: s[3].slice(), t: 'c' });
      });
    });
    if (cl && N.length > 1 && same(N[0].a, N[N.length - 1].a)) { var z = N.pop(); N[0].i = z.i; }
    N.forEach(function (nd) { nd.t = CV().path.inferType(nd); });
    return N;
  }
  function shLocal(sh) { // { n: nodes in the shape's own box (0…w, 0…h), cl }
    var w = sh.w, h = sh.h, ck = sh.ck === 's' || sh.ck === 'c' ? sh.ck : 'r', V = [], R = [], i, n;
    if (sh.k === 'ell') {
      var full = sh.a0 == null && sh.a1 == null, a0 = (+sh.a0 || 0) * Math.PI / 180, a1 = (sh.a1 == null ? 360 : +sh.a1) * Math.PI / 180, sw = a1 - a0;
      while (sw <= 1e-6) sw += 2 * Math.PI; while (sw > 2 * Math.PI + 1e-6) sw -= 2 * Math.PI;
      if (full || Math.abs(sw - 2 * Math.PI) < 1e-4) return { n: runsToNodes([{ segs: arcSegs(w / 2, h / 2, w / 2, h / 2, a0, 2 * Math.PI) }], true), cl: true };
      var ek = sh.ek === 'chord' || sh.ek === 'arc' ? sh.ek : 'pie', runs = [{ segs: arcSegs(w / 2, h / 2, w / 2, h / 2, a0, sw) }];
      if (ek === 'pie') runs.push({ pt: [w / 2, h / 2] });
      return { n: runsToNodes(runs, ek !== 'arc'), cl: ek !== 'arc' };
    }
    if (sh.k === 'rect') { V = [[0, 0], [w, 0], [w, h], [0, h]]; R = Array.isArray(sh.rc) ? sh.rc.slice(0, 4).map(function (v) { return +v || 0; }) : [0, 0, 0, 0].map(function () { return +sh.rc || 0; }); while (R.length < 4) R.push(0); }
    else {
      n = Math.max(3, Math.min(64, Math.round(+sh.n || (sh.k === 'star' ? 5 : 6))));
      var star = sh.k === 'star', ir = Math.max(0.02, Math.min(0.98, sh.ir == null ? 0.5 : +sh.ir)), m = star ? 2 * n : n;
      for (i = 0; i < m; i++) { var an = -Math.PI / 2 + 2 * Math.PI * i / m, k = star && i % 2 ? ir : 1; V.push([w / 2 + w / 2 * k * Math.cos(an), h / 2 + h / 2 * k * Math.sin(an)]); R.push(+sh.rc || 0); }
    }
    var out = [];
    V.forEach(function (v, j) { out = out.concat(cornerRun(V[(j + V.length - 1) % V.length], v, V[(j + 1) % V.length], R[j], ck)); });
    return { n: runsToNodes(out, true), cl: true };
  }
  function shMap(sh) { // the shape's own box → the page
    var c = Math.cos(+sh.r || 0), s = Math.sin(+sh.r || 0), f = sh.f ? -1 : 1;
    return function (q) { var x = q[0], y = q[1] * f; return [sh.x + x * c - y * s, sh.y + x * s + y * c]; };
  }
  function shCv(sh, from) { // the saved curve of a shape
    var L = shLocal(sh), m = shMap(sh);
    var N = L.n.map(function (nd) { return { a: m(nd.a), i: m(nd.i), o: m(nd.o), t: nd.t }; });
    return CV().path.cv(N, L.cl, from);
  }
  function sameC(a, b) { if (!a || !b || a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (Math.abs(a[i][0] - b[i][0]) > 0.12 || Math.abs(a[i][1] - b[i][1]) > 0.12) return false; return true; }
  function shAfter(sh, map) { // the shape's frame after a map that moves, turns, mirrors or stretches it along its own sides; null if it skews it
    var m = shMap(sh), O = map(m([0, 0])), U = map(m([sh.w, 0])), Vv = map(m([0, sh.h]));
    var ux = U[0] - O[0], uy = U[1] - O[1], vx = Vv[0] - O[0], vy = Vv[1] - O[1], lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 0.01 || lv < 0.01 || Math.abs(ux * vx + uy * vy) > 1e-3 * lu * lv) return null;
    var out = {}; Object.keys(sh).forEach(function (k) { out[k] = sh[k]; });
    out.x = O[0]; out.y = O[1]; out.w = lu; out.h = lv; out.r = Math.atan2(uy, ux);
    if (ux * vy - uy * vx < 0) out.f = 1; else delete out.f;
    if (!out.r) delete out.r;
    return shRound(out);
  }
  function shRound(sh) { ['x', 'y', 'w', 'h'].forEach(function (k) { sh[k] = Math.round(sh[k] * 100) / 100; }); if (sh.r != null) { sh.r = Math.round(sh.r * 1e5) / 1e5; if (!sh.r) delete sh.r; } return sh; }
  var shC = new WeakMap(); // cv → { sh: the item's sh, v: the live frame or null }
  function shOf(it) {
    if (!it || it.t !== 's' || !it.sh || !it.cv || !it.cv.pa || !CV()) return null;
    var got = shC.get(it.cv); if (got && got.sh === it.sh) return got.v;
    var v = null, sh = it.sh;
    if (shOk(sh)) {
      var g = shCv(sh);
      if (sameC(g.c, it.cv.c) && !!g.cl === !!it.cv.cl) v = sh;
      else if (g.c.length === it.cv.c.length && !!g.cl === !!it.cv.cl) { // moved, turned or mirrored by something that doesn't know shapes
        var c0 = g.c, c1 = it.cv.c, far = 0, fd = 0;
        for (var i = 3; i < c0.length; i += 3) { var dd = Math.hypot(c0[i][0] - c0[0][0], c0[i][1] - c0[0][1]); if (dd > fd) { fd = dd; far = i; } }
        if (fd > 1 && Math.abs(Math.hypot(c1[far][0] - c1[0][0], c1[far][1] - c1[0][1]) - fd) < 0.3) {
          [1, -1].some(function (fl) {
            var a0 = Math.atan2((c0[far][1] - c0[0][1]) * fl, c0[far][0] - c0[0][0]), a1 = Math.atan2(c1[far][1] - c1[0][1], c1[far][0] - c1[0][0]), rot = a1 - a0, cs = Math.cos(rot), sn = Math.sin(rot);
            var T = function (q) { var x = q[0] - c0[0][0], y = (q[1] - c0[0][1]) * fl; return [c1[0][0] + x * cs - y * sn, c1[0][1] + x * sn + y * cs]; };
            var s2 = shAfter(sh, T); if (!s2) return false;
            var g2 = shCv(s2); if (sameC(g2.c, c1)) { v = s2; return true; } return false;
          });
        }
      }
    }
    shC.set(it.cv, { sh: it.sh, v: v });
    return v;
  }
  function shSave(sh) { var x = {}; Object.keys(sh).forEach(function (k) { var v = sh[k]; x[k] = typeof v === 'number' ? Math.round(v * (k === 'r' ? 1e5 : 100)) / (k === 'r' ? 1e5 : 100) : Array.isArray(v) ? v.map(function (n) { return typeof n === 'number' ? Math.round(n * 100) / 100 : n; }) : v; }); return x; }

  // ---- Shapes (booleans), drawn live with masks, so the parts stay as they are ----
  var HUGE =' maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"';
  function bare(s) { return s.replace(/ data-i="[^"]*"/g, ''); }
  function boolSvg(it) {
    var k = it.k, base = k[0], others = k.slice(1), id = 'bm-' + it.id, defs = '', body;
    var shape = function (p, black) { return '<g style="filter:brightness(0)' + (black ? '' : ' invert(1)') + '">' + bare(itemSvg1(p, true)) + '</g>'; };
    if (it.op === 'subtract') { // the bottom part, with the others cut out of it
      defs = '<mask id="' + id + '"' + HUGE + '><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/>' + others.map(function (p) { return shape(p, true); }).join('') + '</mask>';
      body = '<g mask="url(#' + id + ')">' + bare(itemSvg1(base)) + '</g>';
    } else if (it.op === 'intersect') { // only where every part is
      body = bare(itemSvg1(base));
      others.forEach(function (p, i) { defs += '<mask id="' + id + '-' + i + '"' + HUGE + '>' + shape(p) + '</mask>'; body = '<g mask="url(#' + id + '-' + i + ')">' + body + '</g>'; });
    } else { // union, or exclude (where an odd number of parts overlap): one shape, in the bottom part's colour
      var lead = k.filter(function (p) { return p.t !== 'i' && p.t !== 'b'; })[0];
      if (lead && vsOf(lead)) return boolVecSvg(it, k, lead); // (3.83.3, A13)
      if (!lead && it.op === 'union') return '<g data-i="' + it.id + '">' + k.map(function (p) { return bare(itemSvg1(p)); }).join('') + '</g>';
      var bb = unionBox(k), col = it.c && it.c !== 'ink' ? it.c : lead ? lead.c : it.c;
      var xo = it.op === 'exclude';
      defs = '<mask id="' + id + '"' + HUGE + '>' + (xo ? '<g style="isolation:isolate">' : '') +
        k.map(function (p) { var s = shape(p); return xo ? s.replace('<g style="', '<g style="mix-blend-mode:difference;') : s; }).join('') + (xo ? '</g>' : '') + '</mask>';
      var lo = lead && lead.o != null ? lead.o : 1, fillv = colorOf(col);
      var lp = it.pt ? it : lead; // a pattern on the shape, or on its bottom part, carries over
      if (lp && lp.pt && DEFS[lp.pt]) { var ppid = 'pt-' + it.id; defs += patternDef(DEFS[lp.pt], ppid, lp.ps, lp.pd, lp.pc, lp.pr); fillv = 'url(#' + ppid + ')'; }
      body = '<rect x="' + bb.x.toFixed(1) + '" y="' + bb.y.toFixed(1) + '" width="' + bb.w.toFixed(1) + '" height="' + bb.h.toFixed(1) + '" fill="' + fillv + '"' + (lo !== 1 ? ' fill-opacity="' + lo + '"' : '') + ' mask="url(#' + id + ')"/>';
    }
    var o = (it.o == null ? 1 : it.o) * (it.co || 1);
    return '<g data-i="' + it.id + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '>' + defs + body + '</g>';
  }
  // (3.83.3, A13) Join or Exclude (Keep parts) whose bottom part is a vector path or shape: its fill over the joined area and
  // its outline round it, as Join › As a path gives (it was painted in the outline's colour, black by default, with no outline).
  // The outline is each vector part's own edge in the bottom part's stroke look; for Join, where it runs inside another part it
  // is hidden. Pen lines, fills and pictures in it count for the area only.
  function boolVecSvg(it, k, lead) {
    var id = 'bm-' + it.id, xo = it.op === 'exclude', bb = unionBox(k), vs = lead.vs, defs = '', body = '';
    var areaOf = function (p) { // where p counts: a vector path's own area (a closed one, or one with a fill), else what it shows
      if (vsOf(p) && (p.vs.fc || p.cv.cl)) return '<path d="' + vecD(p) + '" fill="#fff"' + (p.sp ? ' fill-rule="evenodd"' : '') + '/>';
      return '<g style="filter:brightness(0) invert(1)">' + bare(itemSvg1(p, true)) + '</g>';
    };
    if (vs.fc) {
      defs += '<mask id="' + id + '"' + HUGE + '>' + (xo ? '<g style="isolation:isolate">' : '') +
        k.map(function (p) { var s = areaOf(p); return xo ? '<g style="mix-blend-mode:difference">' + s + '</g>' : s; }).join('') + (xo ? '</g>' : '') + '</mask>';
      var fo = vs.fo == null ? 1 : +vs.fo, fpaint = colorOf(vs.fc);
      if (grOk(vs.fg)) { defs += grSvg('bvf-' + it.id, lead, vs.fg); fpaint = 'url(#bvf-' + it.id + ')'; }
      body += '<rect x="' + bb.x.toFixed(1) + '" y="' + bb.y.toFixed(1) + '" width="' + bb.w.toFixed(1) + '" height="' + bb.h.toFixed(1) + '" fill="' + fpaint + '"' + (fo !== 1 ? ' fill-opacity="' + fo + '"' : '') + ' mask="url(#' + id + ')"/>';
    }
    if (!vs.n) {
      var sv = {}; Object.keys(vs).forEach(function (q) { if (q !== 'fc' && q !== 'fo' && q !== 'fg') sv[q] = vs[q]; });
      k.forEach(function (p, i) {
        if (!vsOf(p)) return;
        var c = {}; Object.keys(p).forEach(function (q) { c[q] = p[q]; });
        c.c = lead.c; c.s = lead.s; c.b = lead.b; c.o = lead.o; c.co = 1; c.vs = sv;
        var line = bare(vecSvg(c)), others = xo ? [] : k.filter(function (q, j) { return j !== i; });
        if (others.length) {
          var mid = id + '-s' + i;
          defs += '<mask id="' + mid + '"' + HUGE + '><rect x="-100000" y="-100000" width="200000" height="200000" fill="#fff"/>' +
            others.map(function (q) { // hidden inside the other parts, but not within half a line of their edge: the corners where outlines cross stay whole
              return areaOf(q).replace('fill="#fff"', 'fill="#000"').replace('invert(1)', 'invert(0)') + (vsOf(q) && (q.vs.fc || q.cv.cl) ? '<path d="' + vecD(q) + '" fill="none" stroke="#fff" stroke-width="' + widthOf(c).toFixed(2) + '"/>' : '');
            }).join('') + '</mask>';
          line = '<g mask="url(#' + mid + ')">' + line + '</g>';
        }
        body += line;
      });
    }
    var o = (it.o == null ? 1 : it.o) * (it.co || 1);
    return '<g data-i="' + it.id + '"' + (o !== 1 ? ' opacity="' + o + '"' : '') + '>' + (defs ? '<defs>' + defs + '</defs>' : '') + body + '</g>';
  }
  function layerSvg(l, below, prefix, plain) {
    var st = 'opacity:' + l.op + ';' + (l.blend && l.blend !== 'normal' ? 'mix-blend-mode:' + l.blend + ';' : '') + 'isolation:isolate';
    var mask = l.clip && below ? ' mask="url(#' + prefix + 'm-' + l.id + ')"' : '';
    return '<g id="' + prefix + 'L-' + l.id + '" data-l="' + l.id + '" style="' + st + '"' + mask + (l.vis ? '' : ' display="none"') + '>' +
      l.items.map(function (it) { return itemSvg(it, plain); }).join('') + '</g>';
  }
  function defsSvg(layers, prefix) {
    var masks = '';
    layers.forEach(function (l, i) {
      var below = layers[i - 1];
      if (l.clip && below) masks += '<mask id="' + prefix + 'm-' + l.id + '" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><use href="#' + prefix + 'L-' + below.id + '"/></mask>';
    });
    return '<defs>' + masks + '</defs>';
  }
  // On an artboard with a background of its own, ink is dark in the grey look too (its colour doesn't change with the look, as
  // paper's doesn't): INKAB, those artboards and the ones inside them; empty in the light look.
  var INKAB = {}, INKD = '#1b1b1f';
  function inkAbs(layers) {
    var L = abBgList(layers), m = {}, all = [], more = true; if (!L.length) return m;
    var c = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(inkColour()); if (!c || parseInt(c[1], 16) + parseInt(c[2], 16) + parseInt(c[3], 16) < 400) return m;
    layers.forEach(function (l) { if (l && l._ab) abFrom(l._ab, all); }); L.forEach(function (a) { m[a.id] = 1; });
    while (more) { more = false; all.forEach(function (a) { if (!m[a.id] && a.p && m[a.p]) { m[a.id] = 1; more = true; } }); } return m;
  }
  function inkOwn(it) { return !!it.ab && !!INKAB[it.ab]; }
  function bgOk(b) { return grOk(b) || (typeof b === 'string' && /^(ink|#[0-9a-f]{3,8})$/i.test(b)); } // (3.87) an artboard's background
  function bgCss(b) { return grOk(b) ? grCss(b) : colorOf(b); }
  function abBgList(layers) { var L = []; layers.forEach(function (l) { if (l && l._ab) abFrom(l._ab, L); }); return L.filter(function (a) { return !a.tb && bgOk(a.bg); }).sort(function (a, b) { return b.w * b.h - a.w * a.h; }); }
  function bgSvg(layers) {
    return abBgList(layers).map(function (a) {
      var r = '<rect x="' + r1(a.x) + '" y="' + r1(a.y) + '" width="' + r1(a.w) + '" height="' + r1(a.h) + '" fill="', g = grOk(a.bg), id = 'abg-' + a.id;
      return (g ? '<defs>' + grSvg(id, bgBox(a), a.bg) + '</defs>' : '') + r + (g ? 'url(#' + id + ')' : colorOf(a.bg)) + '"/>';
    }).join('');
  }
  function bgBox(a) { return { p: [[a.x, a.y], [a.x + a.w, a.y], [a.x + a.w, a.y + a.h], [a.x, a.y + a.h]] }; } // its corners, as an outline a gradient can lie in
  function markup(layers, prefix, dx, dy, plain) {
    // (3.65) masks and clipping artboards in the copy: its own clip paths, inside the moved group (they are in page units)
    var cd = clipDefs(layers), keepA = CLIPAB, keepS = CLIPSH, keepI = INKAB; CLIPAB = cd.ab; CLIPSH = cd.sh; INKAB = inkAbs(layers);
    var out, keepL = LIVEL; LIVEL = layers; // (3.101) drawings shown live
    try {
      out = defsSvg(layers, prefix) + '<g transform="translate(' + dx + ' ' + dy + ')">' + (cd.svg ? '<defs>' + cd.svg + '</defs>' : '') + bgSvg(layers) +
        layers.map(function (l, i) { return layerSvg(l, layers[i - 1], prefix, plain); }).join('') + '</g>';
    } finally { CLIPAB = keepA; CLIPSH = keepS; INKAB = keepI; LIVEL = keepL; }
    // (3.38) Every pattern, tip, fade and shape inside gets this copy's own name. They had the same names as on the
    // page itself, so a note's patterned fills could point at the copy in its (hidden) card in the list and show
    // nothing: fills "gone" after leaving a note and opening it again (#95, 24 Nov).
    if (prefix) out = out.replace(/\bid="(?!qn-g)([^"]+)"/g, 'id="' + prefix + '$1"').replace(/url\(#(?!qn-g)([^)]+)\)/g, 'url(#' + prefix + '$1)').replace(/href="#(?!qn-g)([^"]+)"/g, 'href="#' + prefix + '$1"');
    return out;
  }

  // ---------- Geometry ----------
  function itemBox(it) {
    var cached = boxCache.get(it);
    if (cached) return cached;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, pad = it.t === 'f' || boxy(it) || it.t === 'b' ? 0 : widthOf(it) / 2;
    if (it.t === 'b') { var ub = unionBox(it.k); boxCache.set(it, ub); return ub; }
    var each = function (q) { if (q[0] < x0) x0 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[0] > x1) x1 = q[0]; if (q[1] > y1) y1 = q[1]; };
    if (it.t === 'f') it.d.forEach(function (ring) { ring.forEach(each); }); else if (boxy(it)) textCorners(it).forEach(each); else { it.p.forEach(each); if (it.sp) (spOf(it) || []).forEach(function (hh) { hh.p.forEach(each); }); }
    var r = x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
    boxCache.set(it, r);
    return r;
  }
  function unionBox(list) {
    var b = null;
    list.forEach(function (it) {
      var r = itemBox(it);
      if (!b) b = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
      else { b.x0 = Math.min(b.x0, r.x); b.y0 = Math.min(b.y0, r.y); b.x1 = Math.max(b.x1, r.x + r.w); b.y1 = Math.max(b.y1, r.y + r.h); }
    });
    return b ? { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 } : null;
  }
  function segDist(px, py, ax, ay, bx, by) {
    var L = (bx - ax) * (bx - ax) + (by - ay) * (by - ay), t = L ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L)) : 0;
    var dx = ax + t * (bx - ax) - px, dy = ay + t * (by - ay) - py;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function inPoly(x, y, ring) {
    var c = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  function hits(it, x, y, r) {
    var bb = itemBox(it);
    if (x < bb.x - r || y < bb.y - r || x > bb.x + bb.w + r || y > bb.y + bb.h + r) return false;
    if (it.t === 'f') return it.d.some(function (ring) { return inPoly(x, y, ring); });
    if (it.t === 'b') return it.k.some(function (p) { return hits(p, x, y, r); });
    if (boxy(it)) return inPoly(x, y, textCorners(it)) || textCorners(it).some(function (q, i, a) { var n = a[(i + 1) % 4]; return segDist(x, y, q[0], q[1], n[0], n[1]) <= r; });
    var w = widthOf(it) / 2 + r, p = it.p, vs = vsOf(it);
    var hs = vs && spOf(it); // (3.68) a compound path: inside counts by even-odd over all its outlines, and every outline has an edge
    if (hs) {
      var inn = inPoly(x, y, p); hs.forEach(function (hh) { if (inPoly(x, y, hh.p)) inn = !inn; });
      if (vs.fc && inn) return true;
      var wh = vs.n && vs.fc ? r : w;
      if (hs.some(function (hh) { var q = hh.p; for (var j = 1; j < q.length; j++) if (segDist(x, y, q[j - 1][0], q[j - 1][1], q[j][0], q[j][1]) <= wh) return true; return false; })) return true;
    }
    if (vs) { if (vs.fc && !hs && p.length > 2 && inPoly(x, y, p)) return true; if (vs.n && vs.fc) w = r; } // (3.66) inside its fill; no stroke: only its edge
    if (p.length === 1) return Math.hypot(p[0][0] - x, p[0][1] - y) <= w;
    for (var i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= w) return true;
    return false;
  }
  // The slicer: removes the part of a stroke under the eraser, leaving the rest as separate strokes.
  function slice(it, x, y, r) {
    // The line keeps its own points; only where it crosses the edge of the eraser's circle is a point added. (Before 3.18
    // many points were added all round the cut, and the smoothing then followed them differently, so the rest of the
    // line changed shape too.)
    var R = r + widthOf(it) * 0.25, P = it.p, pieces = [], cur = [], cut = false;
    var inside = function (q) { return Math.hypot(q[0] - x, q[1] - y) <= R; };
    var lerp = function (a, b, t) { var o2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (a[2] == null ? 0.5 : a[2]) + ((b[2] == null ? 0.5 : b[2]) - (a[2] == null ? 0.5 : a[2])) * t]; if (a[3] != null) o2.push(a[3] + ((b[3] == null ? a[3] : b[3]) - a[3]) * t); return o2; };
    var cross = function (a, b) { // where the segment a→b meets the circle, as fractions along it
      var dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - x, fy = a[1] - y, A2 = dx * dx + dy * dy;
      if (!A2) return [];
      var B2 = 2 * (fx * dx + fy * dy), C2 = fx * fx + fy * fy - R * R, D = B2 * B2 - 4 * A2 * C2;
      if (D < 0) return [];
      var sq = Math.sqrt(D);
      return [(-B2 - sq) / (2 * A2), (-B2 + sq) / (2 * A2)].filter(function (t) { return t > 0 && t < 1; });
    };
    if (inside(P[0])) cut = true; else cur.push(P[0]);
    for (var i = 1; i < P.length; i++) {
      var a = P[i - 1], b = P[i], ts = cross(a, b), wasIn = inside(a);
      ts.forEach(function (t) {
        var m = lerp(a, b, t);
        if (wasIn) cur = [m]; else { cur.push(m); pieces.push(cur); cur = []; cut = true; }
        wasIn = !wasIn;
      });
      if (inside(b)) { cut = true; if (cur.length && !wasIn) { pieces.push(cur); } cur = []; }
      else cur.push(b);
    }
    if (cur.length) pieces.push(cur);
    if (!cut) return null;
    var rest = it.sp ? spSplit(it).slice(1) : []; // (3.68) a compound path: its other outlines become paths of their own
    rest.forEach(function (q) { PIECE.add(q); });
    return pieces.filter(function (pp) { return pp.length > 1; }).map(function (pp) {
      var c = JSON.parse(JSON.stringify(it)); c.id = uid('s'); c.p = pp; PIECE.add(c); delete c.sh; delete c.sp; // (3.66) a piece of a shape is a path
      if (it.cv && CV()) { // (3.42) a curve sliced leaves curves of the same kind, each with its own points
        var nc = CV().fit(pp, it.cv.k, Math.max(0.6, widthOf(it) * 0.15), false); ['pr', 'q3'].forEach(function (f) { if (it.cv[f] != null) nc[f] = it.cv[f]; });
        if (it.cv.pa) nc = CV().path.toPath(nc); // (3.64) a vector path sliced leaves paths
        c.cv = nc; cvApply(c);
      }
      return c;
    }).concat(rest);
  }
  function spSplit(it) { // (3.68) a compound path → its main outline and one path for each other outline, all with its look
    var hs = spOf(it), main = JSON.parse(JSON.stringify(it)); delete main.sp; delete main.cva;
    var out = [main];
    (hs || []).forEach(function (h) {
      var c = JSON.parse(JSON.stringify(main)); c.id = uid('s');
      var nd = CV().path.nodesOf({ k: 'bezier', c: h.c, cl: 1 }); c.cv = CV().path.cv(nd.n, true, it.cv); cvApply(c); out.push(c);
    });
    return out;
  }

  // (3.41.3, #131) The slicer for colour fills: cuts the part under the eraser out of every ring of the fill and keeps the
  // rest, instead of taking the whole fill away. The eraser is a small convex polygon, so "ring minus eraser" is the
  // pieces of the ring lying outside each of its sides in turn (each also inside the sides before it).
  function sliceFill(it, x, y, r) {
    var N = 16, C = [], i, j;
    for (i = 0; i < N; i++) C.push([x + r * Math.cos(i * 2 * Math.PI / N), y + r * Math.sin(i * 2 * Math.PI / N)]);
    var val = function (q, k, inside) { var a = C[k], b = C[(k + 1) % N], v = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]); return inside ? v : -v; };
    var clip = function (poly, k, inside) {
      var out = [];
      for (var m = 0; m < poly.length; m++) {
        var cu = poly[m], pr = poly[(m + poly.length - 1) % poly.length], vc = val(cu, k, inside), vp = val(pr, k, inside);
        if (vc >= 0) { if (vp < 0) { var t = vp / (vp - vc); out.push([pr[0] + (cu[0] - pr[0]) * t, pr[1] + (cu[1] - pr[1]) * t]); } out.push(cu); }
        else if (vp >= 0) { var t2 = vp / (vp - vc); out.push([pr[0] + (cu[0] - pr[0]) * t2, pr[1] + (cu[1] - pr[1]) * t2]); }
      }
      return out;
    };
    var area = function (poly) { var a = 0; for (var m = 0; m < poly.length; m++) { var u = poly[m], w = poly[(m + 1) % poly.length]; a += u[0] * w[1] - w[0] * u[1]; } return Math.abs(a) / 2; };
    var rings = [], changed = false;
    it.d.forEach(function (ring) {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      ring.forEach(function (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); });
      if (x1 < x - r || x0 > x + r || y1 < y - r || y0 > y + r) { rings.push(ring); return; } // the eraser isn't near this ring
      var pts = ring.map(function (q) { return [q[0], q[1]]; }), pieces = [], pa = 0;
      for (i = 0; i < N; i++) {
        var poly = pts;
        for (j = 0; j < i && poly.length; j++) poly = clip(poly, j, true);
        if (poly.length) poly = clip(poly, i, false);
        if (poly.length >= 3) { var ar = area(poly); pa += ar; if (ar > 0.5) pieces.push(poly); }
      }
      if (area(pts) - pa < 1e-3) rings.push(ring); // the eraser never overlapped it: the ring stays as it was (not cut into pieces)
      else { changed = true; pieces.forEach(function (pc) { rings.push(pc); }); }
    });
    if (!changed) return null;
    var c = JSON.parse(JSON.stringify(it)); c.id = uid('f'); PIECE.add(c); c.d = rings.map(function (rg) { return rg.map(function (q) { return [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]; }); });
    return rings.length ? c : [];
  }
  // (For text, its corners: looking at them is fine, but moving text is done with x and y.)
  function eachPoint(it, fn) { if (it.t === 'b') it.k.forEach(function (p) { eachPoint(p, fn); }); else if (it.t === 'f') it.d.forEach(function (ring) { ring.forEach(fn); }); else if (boxy(it)) textCorners(it).forEach(fn); else it.p.forEach(fn); }
  function shiftItem(it, dx, dy) { if (it.t === 'b') { it.k.forEach(function (p) { shiftItem(p, dx, dy); invalidate(p); }); return; } if (boxy(it)) { it.x += dx; it.y += dy; if (it.tp && it.tp.k) { shiftItem(it.tp.k, dx, dy); it.tp = Object.assign({}, it.tp); } } else { eachPoint(it, function (q) { q[0] += dx; q[1] += dy; }); if (it.cv) { it.cv.c = it.cv.c.map(function (q) { return [q[0] + dx, q[1] + dy]; }); delete it.cva; } } }
  // ---- (3.77, #250/#251) Nudge: grab and pull. What is under the circle when the pen touches down is held and follows the
  // pen's whole move; the pull fades along the line from the spot that was grabbed (never straight across to another part of
  // the same line lying close by). Every move is worked out from the line as it was when grabbed, so nothing slips behind the
  // pen and pulling back gives the line back exactly.
  function pullW(t, k) { return t < 1 ? Math.pow(0.5 + 0.5 * Math.cos(Math.PI * t), 0.8 / Math.max(0.05, k)) : 0; } // round on top and as soft at the edge; Strength: how broad the top is
  // One line (shut: 0 open, 1 a ring of a fill, 2 a pen line drawn back to its start): its points, with more added near the
  // spot, and for each point that moves [its number, x, y, how far along the line it is from the spot]. null: not under the circle.
  function pullLine(P, tl, shut, x, y, R) {
    var n = P.length, m = shut === 1 ? n : n - 1, step = Math.max(R / 12, 0.2), best = Infinity, g = 0, L = [0], out = [], ot = tl ? [] : null, mv = [], i, j;
    if (n === 1) best = Math.hypot(P[0][0] - x, P[0][1] - y);
    for (i = 0; i < m; i++) {
      var a = P[i], b = P[(i + 1) % n], vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy, l = Math.sqrt(l2);
      var t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / l2)) : 0, d = Math.hypot(a[0] + vx * t - x, a[1] + vy * t - y);
      if (d < best) { best = d; g = L[i] + l * t; }
      L.push(L[i] + l);
    }
    if (best >= R) return null;
    var T = L[L.length - 1] + (shut === 2 ? Math.hypot(P[0][0] - P[n - 1][0], P[0][1] - P[n - 1][1]) : 0);
    var add = function (q, tv, at) { var s = Math.abs(at - g); if (shut) s = Math.min(s, T - s); if (s < R) mv.push([out.length, q[0], q[1], s]); out.push(q); if (ot) ot.push(tv); };
    for (i = 0; i < n; i++) {
      var u = P[i]; add(u.slice(), tl && tl[i], L[i]); if (i >= m) continue;
      var v = P[(i + 1) % n], len = L[i + 1] - L[i]; if (len <= step) continue;
      var lo = L[i], hi = L[i + 1], near = function (c) { return lo < c + R && hi > c - R; };
      if (!near(g) && !(shut && (near(g - T) || near(g + T)))) continue;
      var N = Math.min(600, Math.ceil(len / step));
      for (j = 1; j < N; j++) {
        var f = j / N, at = lo + len * f, ds = Math.abs(at - g); if (shut) ds = Math.min(ds, T - ds); if (ds > R + step) continue;
        var q = [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f];
        if (u.length > 2) q.push(wNum(u) + (wNum(v) - wNum(u)) * f);
        if (u[3] != null) q.push(u[3] + ((v[3] == null ? u[3] : v[3]) - u[3]) * f);
        add(q, tl && tl[i] + (tl[(i + 1) % n] - tl[i]) * f, at);
      }
    }
    return { P: out, tl: ot, d: best, mv: mv };
  }
  function pullHold(it, x, y, R) { // what of this pen line or fill is held at (x, y) (d: how near it lies), or null
    if (it.t === 'f') {
      var d = Infinity, rings = it.d.map(function (ring) { var h = ring.length ? pullLine(ring, null, 1, x, y, R) : null; if (h && h.d < d) d = h.d; return h; });
      return d < R ? { rings: rings, d: d } : null;
    }
    var P = it.p, n = P ? P.length : 0; if (!n) return null;
    var tl = Array.isArray(it.tl) && it.tl.length === n ? it.tl : null, gap = Math.hypot(P[0][0] - P[n - 1][0], P[0][1] - P[n - 1][1]);
    var h1 = pullLine(P, tl, n > 3 && gap <= Math.max(3, widthOf(it)) && wAlong(P)[n - 1] > gap * 4 ? 2 : 0, x, y, R); // a loop drawn back to its start stays shut
    return h1 && { line: h1, d: h1.d };
  }
  function pullSolid(it, H, x, y, R) { // a fill held with no line: its area moves as one piece, both edges of a narrow part together
    H.solid = true; if (hits(it, x, y, 0)) H.d = 0;
    H.rings = it.d.map(function (ring) {
      var out = [], mv = [], n = ring.length, step = Math.max(R / 12, 0.2), add = function (q) { var s = Math.hypot(q[0] - x, q[1] - y); if (s < R) mv.push([out.length, q[0], q[1], s]); out.push(q); };
      for (var i = 0; i < n; i++) {
        var u = ring[i], v = ring[(i + 1) % n], len = Math.hypot(v[0] - u[0], v[1] - u[1]); add(u.slice());
        if (len <= step || segDist(x, y, u[0], u[1], v[0], v[1]) >= R) continue;
        for (var j = 1, N = Math.min(600, Math.ceil(len / step)); j < N; j++) { var q = [u[0] + (v[0] - u[0]) * j / N, u[1] + (v[1] - u[1]) * j / N]; if (Math.hypot(q[0] - x, q[1] - y) < R + step) add(q); }
      }
      return mv.length ? { P: out, mv: mv } : null;
    });
  }
  function pullTo(it, H, dx, dy, R, k, top) { // the held item with the pen (dx, dy) away from where it took hold; top: pullW of the nearest thing held, which follows fully
    var run = function (h) {
      var a = (H.solid ? 1 : pullW(h.d / R, k)) / top;
      h.mv.forEach(function (m) { var w = Math.min(1, a * pullW(m[3] / R, k)), q = h.P[m[0]]; q[0] = m[1] + dx * w; q[1] = m[2] + dy * w; });
      return h.P;
    };
    if (H.rings) it.d = it.d.map(function (ring, i) { return H.rings[i] ? run(H.rings[i]) : ring; });
    else { it.p = run(H.line); if (H.line.tl) it.tl = H.line.tl; }
    invalidate(it);
  }
  function smooth(it, x, y, R, k) {
    if (it.cv) return false; // (3.42) a curve's shape is its points: Smooth leaves it alone
    var moved = false;
    var run = function (ring, closed) {
      var n = ring.length, copy = ring.map(function (q) { return [q[0], q[1]]; });
      for (var i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1)) continue;
        var q = ring[i], d = Math.hypot(q[0] - x, q[1] - y);
        if (d >= R) continue;
        var a = copy[(i - 1 + n) % n], b = copy[(i + 1) % n], w = Math.pow(1 - d / R, 2) * k * 0.6;
        q[0] += ((a[0] + b[0]) / 2 - q[0]) * w; q[1] += ((a[1] + b[1]) / 2 - q[1]) * w; moved = true;
      }
    };
    if (it.t === 'f') it.d.forEach(function (ring) { run(ring, true); }); else run(it.p, false);
    if (moved) invalidate(it);
    return moved;
  }
  // ---- (3.76, #279) Nudge › Width: rub a line thicker or thinner where the circle goes, or give it a shape along its length ----
  // Pen lines: every point already keeps a width number (its pressure). Width keeps the line in exact widths, as 3.47's pen
  // taper does (f = 1, th = WTH: each number then says its width), after working out each point's width as the line shows
  // it now, so taking it over changes nothing by itself. A line that needs more than the widest number gets a bigger size
  // (s) and every number made smaller to match. A line with a stamped tip keeps its own rule (stamp size 0.45 + 1.1 × number).
  // Vector paths: vs.pp (Width along) with as many values as needed, evenly spaced along the path. Nothing new is saved.
  var WTH = 0.95; // the pen's FX_TH: half-width = size × (0.025 + 0.95 × number)
  var WPROF = { taper: [0.15, 1, 0.15], end: [1, 1, 0.1], start: [0.1, 1, 1], swell: [0.45, 1, 0.45], pinch: [1, 0.35, 1] }; // as the Vector card's
  function wTip(it) { return !!(it.cs && DEFS[it.cs] && DEFS[it.cs].k === 'tip'); }
  function wNum(q) { return typeof q[2] === 'number' && q[2] >= 0 ? q[2] : 0.5; }
  function wO3(e, t, n) { var r = Math.min(1, t / n); return Math.min(1, e + (Math.min(1, 1 - r) - e) * (r * 0.275)); } // perfect-freehand's made-up pressure
  function wRel(it) { // each point's half-width as a share of the size, as the line is drawn now (perfect-freehand's own steps)
    var B = BRUSH[it.b] || BRUSH.pen, P = it.p, n = P.length, i;
    if (it.f) { var th = it.th != null ? it.th : Math.min(0.7, B.thin + 0.1); return P.map(function (q) { return 0.5 - th * (0.5 - wNum(q)); }); }
    var th2 = B.thin; if (!(th2 > 0) || n < 3) return P.map(function () { return 0.5; });
    var size = widthOf(it), st = it.st != null ? it.st : B.stream, u = 0.15 + (1 - st) * 0.85, last = n - 1;
    var pts = [{ d: 0, r: 0, i: 0 }], c = [P[0][0], P[0][1]], run = 0, started = false;
    for (i = 1; i < n; i++) { // streamlined; the first points within one size of the start are left out
      var q = i === last ? [P[i][0], P[i][1]] : [c[0] + (P[i][0] - c[0]) * u, c[1] + (P[i][1] - c[1]) * u];
      if (q[0] === c[0] && q[1] === c[1]) continue;
      var h = Math.hypot(q[0] - c[0], q[1] - c[1]); run += h;
      if (i < last && !started) { if (run < size) continue; started = true; }
      c = q; pts.push({ d: h, r: run, i: i });
    }
    var x = wNum(P[0]), rel = new Array(n);
    pts.slice(0, 10).forEach(function (s) { x = (x + wO3(x, s.d, size)) / 2; });
    pts.forEach(function (s, j) { if (j < pts.length - 1 && run - s.r < 3) return; x = wO3(x, s.d, size); rel[s.i] = 0.5 - th2 * (0.5 - x); });
    var lastR = null; for (i = 0; i < n; i++) { if (rel[i] == null) rel[i] = lastR; else lastR = rel[i]; }
    var nextR = 0.5; for (i = n - 1; i >= 0; i--) { if (rel[i] == null) rel[i] = nextR; else nextR = rel[i]; }
    return rel;
  }
  function wTake(it) { // the line in exact widths (a pen line already there is left as it is)
    if (wTip(it)) { if (!it.f) { it.f = 1; it.p.forEach(function (q) { q[2] = 0.5; }); } return; }
    if (it.f && it.th === WTH) return;
    wSet(it, wRel(it));
  }
  function wSet(it, rel) { // rel: each point's half-width as a share of the size
    if (wTip(it)) { it.p.forEach(function (q, i) { q[2] = Math.max(0, Math.min(1, (rel[i] - 0.45) / 1.1)); }); return; }
    var top = 0.025 + WTH, mx = 0, k = 1;
    rel.forEach(function (r) { if (r > mx) mx = r; });
    if (mx > top) { var ns = Math.min(400, Math.ceil(it.s * mx / top * 10) / 10); k = it.s / ns; it.s = ns; }
    it.f = 1; it.th = WTH;
    it.p.forEach(function (q, i) { q[2] = Math.max(0.01, Math.min(1, (rel[i] * k - 0.025) / WTH)); });
  }
  function wGet(it) { return wTip(it) ? it.p.map(function (q) { return 0.45 + 1.1 * wNum(q); }) : it.p.map(function (q) { return 0.025 + WTH * wNum(q); }); }
  function wDense(it, x, y, R, step) { // points added where the circle is, so the width changes smoothly (tilt kept with them)
    var p = it.p, tl = Array.isArray(it.tl) && it.tl.length === p.length ? it.tl : null, out = [p[0]], ot = tl ? [tl[0]] : null;
    for (var i = 1; i < p.length; i++) {
      var a = p[i - 1], b = p[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > step && segDist(x, y, a[0], a[1], b[0], b[1]) <= R) {
        var m = Math.min(40, Math.ceil(len / step));
        for (var j = 1; j < m; j++) { var t = j / m, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, wNum(a) + (wNum(b) - wNum(a)) * t];
          if (a[3] != null) q.push(a[3] + ((b[3] == null ? a[3] : b[3]) - a[3]) * t); out.push(q); if (ot) ot.push(tl[i - 1] + (tl[i] - tl[i - 1]) * t); }
      }
      out.push(b); if (ot) ot.push(tl[i]);
    }
    it.p = out; if (ot) it.tl = ot;
  }
  function wAlong(P) { var L = [0]; for (var i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return L; }
  // Rubs: sgn +1 thicker, -1 thinner; mv how far the circle moved (a rub, not a hold, changes it). false: nothing under it.
  function widthRub(it, x, y, R, k, sgn, mv) {
    mv = Math.min(mv, R * 0.5); // a jump of the pen counts as a short rub
    var f = function (d) { return d < R ? Math.exp(sgn * 0.8 * k * Math.pow(1 - d / R, 2) * mv / R) : 1; };
    if (vsOf(it)) {
      var P = it.p || [], L = wAlong(P), tot = L[L.length - 1] || 0; if (tot <= 0) return false;
      var pp = Array.isArray(it.vs.pp) && it.vs.pp.length >= 3 ? it.vs.pp : [1, 1, 1];
      var N = Math.max(pp.length, Math.min(64, Math.max(3, Math.round(tot / (R / 3)) + 1))), np = [], any = false, j = 1;
      for (var s = 0; s < N; s++) {
        var v = N === pp.length ? +pp[s] : ppAt(pp, s / (N - 1)), at = tot * s / (N - 1);
        if (!isFinite(v)) v = 1;
        while (j < P.length - 1 && L[j] < at) j++;
        var a = P[j - 1] || P[0], b = P[j] || P[0], sg = L[j] - L[j - 1], tt = sg > 0 ? Math.max(0, Math.min(1, (at - L[j - 1]) / sg)) : 0;
        var g = f(Math.hypot(a[0] + (b[0] - a[0]) * tt - x, a[1] + (b[1] - a[1]) * tt - y));
        if (g !== 1) { any = true; v = Math.max(0.02, Math.min(4, v * g)); }
        np.push(v);
      }
      if (!any) return false;
      it.vs = Object.assign({}, it.vs, { pp: np }); invalidate(it); return true;
    }
    if (it.t !== 's' || !it.p || !it.p.length || it.cv) return false;
    if (!it.p.some(function (q) { return Math.hypot(q[0] - x, q[1] - y) < R; }) && !hits(it, x, y, R * 0.5)) return false;
    wTake(it); wDense(it, x, y, R, Math.max(1, R / 8));
    var rel = wGet(it), hit = false;
    it.p.forEach(function (q, i) { var g = f(Math.hypot(q[0] - x, q[1] - y)); if (g !== 1) { hit = true; rel[i] = Math.max(wTip(it) ? 0.45 : 0.03, rel[i] * g); } });
    if (hit) wSet(it, rel);
    invalidate(it); return true;
  }
  // Gives a whole line a shape (even, taper, start, end, swell, pinch) at the width it has now (the middle of its widths).
  function widthShape(it, kind) {
    if (vsOf(it)) {
      var vs = Object.assign({}, it.vs);
      if (WPROF[kind]) { if (Array.isArray(vs.pp) && vs.pp.join() === WPROF[kind].join()) return false; vs.pp = WPROF[kind].slice(); }
      else { if (!vs.pp) return false; delete vs.pp; }
      it.vs = vs; invalidate(it); return true;
    }
    if (it.t !== 's' || !it.p || !it.p.length || it.cv) return false;
    wTake(it);
    var rel = wGet(it), srt = rel.slice().sort(function (a, b) { return a - b; }), med = srt[srt.length >> 1], L = wAlong(it.p), tot = L[L.length - 1] || 1;
    wSet(it, rel.map(function (r, i) { return WPROF[kind] ? med * ppAt(WPROF[kind], L[i] / tot) : med; }));
    invalidate(it); return true;
  }
  function simplify(pts, eps) { // Ramer–Douglas–Peucker
    if (pts.length < 3) return pts;
    var keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var s = stack.pop(), a = s[0], b = s[1], best = -1, bi = -1;
      for (var i = a + 1; i < b; i++) { var d = segDist(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]); if (d > best) { best = d; bi = i; } }
      if (best > eps) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
    }
    return pts.filter(function (q, i) { return keep[i]; });
  }

  // ---------- Filling a closed area (tap inside lines) ----------
  // Draws the visible strokes into a hidden picture of the area on screen, floods out from the tap, and turns the
  // flooded shape into a vector outline. Returns null when the area isn't closed (the flood reaches the screen's edge).
  function floodOutline(layers, view, x, y) {
    var scale = Math.min(1, 1800 / Math.max(view.w, view.h));
    var W = Math.max(8, Math.round(view.w * scale)), H = Math.max(8, Math.round(view.h * scale));
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2 / scale; ctx.lineJoin = 'round';
    layers.forEach(function (l) {
      if (!l.vis) return;
      l.items.forEach(function (it) { if (vsOf(it)) { vecCanvas(ctx, it, '#000', '#000', 1); ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2 / scale; ctx.lineJoin = 'round'; return; } if (it.t !== 'f' && it.t !== 'b' && !boxy(it)) { var path = new Path2D(itemD(it)); ctx.fill(path); ctx.stroke(path); } });
    });
    var data = ctx.getImageData(0, 0, W, H).data;
    var sx = Math.round((x - view.x) * scale), sy = Math.round((y - view.y) * scale);
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
    var wall = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) wall[i] = data[i * 4 + 3] > 40 ? 1 : 0;
    if (wall[sy * W + sx]) return null; // tapped on a line
    var mask = new Uint8Array(W * H), stack = [sy * W + sx], edge = false;
    mask[sy * W + sx] = 1;
    while (stack.length) {
      var k = stack.pop(), px = k % W, py = (k - px) / W;
      if (px === 0 || py === 0 || px === W - 1 || py === H - 1) { edge = true; break; }
      var nb = [k - 1, k + 1, k - W, k + W];
      for (var j = 0; j < 4; j++) { var q = nb[j]; if (!mask[q] && !wall[q]) { mask[q] = 1; stack.push(q); } }
    }
    if (edge) return null;
    // Grow by a couple of pixels so the colour tucks under the lines around it.
    for (var pass = 0; pass < 2; pass++) {
      var grown = mask.slice();
      for (var yy = 1; yy < H - 1; yy++) for (var xx = 1; xx < W - 1; xx++) {
        var o = yy * W + xx;
        if (!mask[o] && (mask[o - 1] || mask[o + 1] || mask[o - W] || mask[o + W])) grown[o] = 1;
      }
      mask = grown;
    }
    var ring = trace(mask, W, H);
    if (!ring || ring.length < 3) return null;
    ring = simplify(ring.map(function (q) { return [q[0] / scale + view.x, q[1] / scale + view.y]; }), 0.6 / scale);
    return [ring];
  }
  // Moore-neighbour tracing of the outer edge of the shape in the mask.
  function trace(mask, W, H) {
    var start = -1;
    for (var i = 0; i < W * H; i++) if (mask[i]) { start = i; break; }
    if (start < 0) return null;
    var D = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
    var at = function (x, y) { return x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x]; };
    var sx = start % W, sy = (start - sx) / W, cx = sx, cy = sy, back = 0, out = [[sx, sy]], second = null;
    for (var guard = 0; guard < W * H * 4; guard++) {
      var found = false;
      for (var s = 1; s <= 8; s++) {
        var d = (back + s) % 8, nx = cx + D[d][0], ny = cy + D[d][1];
        if (at(nx, ny)) {
          var bx = cx + D[(d + 7) % 8][0], by = cy + D[(d + 7) % 8][1];
          cx = nx; cy = ny;
          for (var t = 0; t < 8; t++) if (cx + D[t][0] === bx && cy + D[t][1] === by) { back = t; break; }
          found = true; break;
        }
      }
      if (!found) break; // a single pixel
      if (cx === sx && cy === sy) break;
      if (!second) second = [cx, cy];
      out.push([cx, cy]);
    }
    return out;
  }

  // ---------- Hold the pen still at the end of a stroke: it becomes a clean shape (like QuickShape) ----------
  function dense(poly, step) {
    var out = [];
    for (var i = 0; i < poly.length - 1; i++) {
      var a = poly[i], b = poly[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (var j = 0; j < n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
    }
    out.push(poly[poly.length - 1].slice(0, 2));
    return out;
  }
  function fitCircle(pts) { // the circle closest to the points (least squares)
    var n = pts.length, mx = 0, my = 0; pts.forEach(function (q) { mx += q[0]; my += q[1]; }); mx /= n; my /= n;
    var suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    pts.forEach(function (q) { var u = q[0] - mx, v = q[1] - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; });
    var det = suu * svv - suv * suv; if (Math.abs(det) < 1e-9) return null;
    var b1 = (suuu + suvv) / 2, b2 = (svvv + svuu) / 2, uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
    return { x: mx + uc, y: my + vc, r: Math.sqrt(uc * uc + vc * vc + (suu + svv) / n) };
  }
  function smoothCurve(pts, step) { // even spacing, then gently averaged; the ends stay where they were
    var A = along(pts.map(function (q) { return [q[0], q[1], 0.5]; })), n = Math.max(8, Math.round(A.len / Math.max(step, A.len / 120))), out = [];
    for (var i = 0; i <= n; i++) { var q = A.at(A.len * i / n); out.push([q[0], q[1]]); }
    for (var pass = 0; pass < 6; pass++) {
      var nx = out.map(function (q, j) { if (!j || j === out.length - 1) return q; return [(out[j - 1][0] + 2 * q[0] + out[j + 1][0]) / 4, (out[j - 1][1] + 2 * q[1] + out[j + 1][1]) / 4]; });
      out = nx;
    }
    return out;
  }
  function recognize(raw) {
    var pts = raw.map(function (q) { return [q[0], q[1]]; }).filter(function (q, i, a) { return !i || Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 0.5; }); // (3.41.3, #132) the pause at the end of a hold repeats the last point many times: those weigh the fit and the corners towards one spot
    if (pts.length < 4) return null;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, L = 0;
    pts.forEach(function (q, i) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); if (i) L += Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]); });
    var D = Math.hypot(x1 - x0, y1 - y0); if (D < 8) return null;
    var A = pts[0], Bp = pts[pts.length - 1], ab = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]), step = Math.max(1, D / 80);
    // A line: nothing strays far from the straight line between the ends.
    if (ab > 0.75 * L) {
      var far = 0; pts.forEach(function (q) { far = Math.max(far, segDist(q[0], q[1], A[0], A[1], Bp[0], Bp[1])); });
      if (far < Math.max(3, 0.06 * ab)) return { name: 'line', pts: dense([A, Bp], step), closed: false };
    }
    var closed = ab < Math.max(0.22 * D, 0.12 * L);
    var c = [0, 0]; pts.forEach(function (q) { c[0] += q[0]; c[1] += q[1]; }); c[0] /= pts.length; c[1] /= pts.length;
    if (!closed) { // (3.40, #112) gone all the way round and a bit past where it began: closed too
      var sw = 0, pa = Math.atan2(pts[0][1] - c[1], pts[0][0] - c[0]);
      pts.forEach(function (q) { var t2 = Math.atan2(q[1] - c[1], q[0] - c[0]), dt = t2 - pa; while (dt > Math.PI) dt -= 2 * Math.PI; while (dt < -Math.PI) dt += 2 * Math.PI; sw += dt; pa = t2; });
      if (Math.abs(sw) > 1.85 * Math.PI && Math.abs(sw) < 2.6 * Math.PI) closed = true;
    }
    if (closed) {
      // An ellipse (or circle): from the spread of the points, then checked against them.
      var sxx = 0, syy = 0, sxy = 0;
      pts.forEach(function (q) { var dx = q[0] - c[0], dy = q[1] - c[1]; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
      sxx /= pts.length; syy /= pts.length; sxy /= pts.length;
      var th = 0.5 * Math.atan2(2 * sxy, sxx - syy), qt = Math.round(th / (Math.PI / 2)) * Math.PI / 2;
      if (Math.abs(th - qt) < 0.12) th = qt;
      var ct = Math.cos(th), st2 = Math.sin(th);
      // (3.40, #112) The radii from the spread of all the points (before: the farthest point, so one stray bit or an
      // overlapping tail made the fit look poor and a hand-drawn circle turned into a polygon).
      var ra = 0, rb = 0;
      pts.forEach(function (q) { var dx = q[0] - c[0], dy = q[1] - c[1], u = dx * ct + dy * st2, v = -dx * st2 + dy * ct; ra += u * u; rb += v * v; });
      ra = Math.sqrt(2 * ra / pts.length); rb = Math.sqrt(2 * rb / pts.length);
      var err = 0;
      pts.forEach(function (q) { var dx = q[0] - c[0], dy = q[1] - c[1], u = (dx * ct + dy * st2) / ra, v = (-dx * st2 + dy * ct) / rb; err += Math.abs(Math.sqrt(u * u + v * v) - 1); });
      err /= pts.length;
      var corners = simplify(pts.concat([pts[0]]), 0.09 * D); corners.pop();
      var k = corners.length;
      // Round or with corners: a polygon's sides run straight between its corners; a circle's bulge out between them.
      var ci = corners.map(function (q) { return pts.indexOf(q); }), bulge = 0;
      for (var si = 0; si < k; si++) {
        var i0 = ci[si], i1 = si + 1 < k ? ci[si + 1] : pts.length - 1, qa = pts[i0], qb = si + 1 < k ? pts[i1] : corners[0], mxd = 0;
        for (var sj = i0 + 1; sj < i1; sj++) mxd = Math.max(mxd, segDist(pts[sj][0], pts[sj][1], qa[0], qa[1], qb[0], qb[1]));
        bulge += mxd / Math.max(1, Math.hypot(qb[0] - qa[0], qb[1] - qa[1])); // how far each side bows, for its length
      }
      bulge = k ? bulge / k : 0;
      var round = bulge > 0.05;
      if (round && k >= 4 && err < 0.22) {
        if (Math.min(ra, rb) / Math.max(ra, rb) > 0.86) { var rr = (ra + rb) / 2; ra = rb = rr; }
        var n = Math.max(24, Math.round(Math.PI * (ra + rb) / step)), ell = [];
        for (var i = 0; i <= n; i++) { var t = i / n * Math.PI * 2, ex = ra * Math.cos(t), ey = rb * Math.sin(t); ell.push([c[0] + ex * ct - ey * st2, c[1] + ex * st2 + ey * ct]); }
        return { name: ra === rb ? 'circle' : 'ellipse', pts: ell, closed: true, c: c };
      }
      if (k === 3) return { name: 'triangle', pts: dense(corners.concat([corners[0]]), step), closed: true, c: c };
      if (k === 4) { // a rectangle (a square if nearly so), turned like the first side drawn
        var a = Math.atan2(corners[1][1] - corners[0][1], corners[1][0] - corners[0][0]);
        var qa = Math.round(a / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(a - qa) < 0.12) a = qa; // nearly level: level
        var ca = Math.cos(-a), sa = Math.sin(-a);
        var rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity;
        pts.forEach(function (q) { var dx = q[0] - c[0], dy = q[1] - c[1], u = dx * ca - dy * sa, v = dx * sa + dy * ca; rx0 = Math.min(rx0, u); rx1 = Math.max(rx1, u); ry0 = Math.min(ry0, v); ry1 = Math.max(ry1, v); });
        var w = rx1 - rx0, h = ry1 - ry0;
        if (Math.min(w, h) / Math.max(w, h) > 0.88) { var m = (w + h) / 2, mx = (rx0 + rx1) / 2, my = (ry0 + ry1) / 2; rx0 = mx - m / 2; rx1 = mx + m / 2; ry0 = my - m / 2; ry1 = my + m / 2; }
        var back = function (u, v) { var cb = Math.cos(a), sb = Math.sin(a); return [c[0] + u * cb - v * sb, c[1] + u * sb + v * cb]; };
        var rect = [back(rx0, ry0), back(rx1, ry0), back(rx1, ry1), back(rx0, ry1), back(rx0, ry0)];
        return { name: 'rectangle', pts: dense(rect, step), closed: true, c: c };
      }
      // A star (points going out and in by turns), or a polygon with sides about the same: made regular.
      var radii = corners.map(function (q) { return Math.hypot(q[0] - c[0], q[1] - c[1]); });
      if (k >= 8 && k % 2 === 0) {
        var odd = radii.filter(function (_, i) { return i % 2; }), even = radii.filter(function (_, i) { return !(i % 2); });
        var mo = odd.reduce(function (s, x) { return s + x; }, 0) / odd.length, me = even.reduce(function (s, x) { return s + x; }, 0) / even.length;
        if (Math.max(mo, me) / Math.min(mo, me) > 1.4) {
          var outerFirst = me > mo, R1 = Math.max(mo, me), R0 = Math.min(mo, me), q0 = corners[outerFirst ? 0 : 1];
          var a0 = Math.atan2(q0[1] - c[1], q0[0] - c[0]), star = [];
          for (var j = 0; j <= k; j++) { var aj = a0 + j * Math.PI * 2 / k, rj = j % 2 ? R0 : R1; star.push([c[0] + rj * Math.cos(aj), c[1] + rj * Math.sin(aj)]); }
          return { name: 'star', pts: dense(star, step), closed: true, c: c };
        }
      }
      if (k >= 5 && k <= 8) {
        var mr = radii.reduce(function (s, x) { return s + x; }, 0) / k, dev = 0; radii.forEach(function (x) { dev = Math.max(dev, Math.abs(x - mr) / mr); });
        var poly = corners;
        if (dev < 0.2) { var b0 = Math.atan2(corners[0][1] - c[1], corners[0][0] - c[0]); poly = []; for (var m2 = 0; m2 < k; m2++) poly.push([c[0] + mr * Math.cos(b0 + m2 * Math.PI * 2 / k), c[1] + mr * Math.sin(b0 + m2 * Math.PI * 2 / k)]); }
        return { name: 'polygon', pts: dense(poly.concat([poly[0]]), step), closed: true, c: c };
      }
      return null;
    }
    // Open. An arc (part of a circle): a clean arc, as it was drawn (before 3.19 it became straight pieces).
    var arc = fitCircle(pts);
    if (arc && arc.r < 4 * D) {
      var ae = 0, am = 0; pts.forEach(function (q) { var e = Math.abs(Math.hypot(q[0] - arc.x, q[1] - arc.y) - arc.r) / arc.r; ae += e; am = Math.max(am, e); });
      ae /= pts.length;
      if (ae < 0.045 && am < 0.14) {
        var tA = Math.atan2(A[1] - arc.y, A[0] - arc.x), sweep = 0, prev = tA;
        pts.forEach(function (q) { var t2 = Math.atan2(q[1] - arc.y, q[0] - arc.x), dt = t2 - prev; while (dt > Math.PI) dt -= 2 * Math.PI; while (dt < -Math.PI) dt += 2 * Math.PI; sweep += dt; prev = t2; });
        if (Math.abs(sweep) > 0.5) {
          var na = Math.max(12, Math.round(Math.abs(sweep) * arc.r / step)), ap = [];
          for (var ai = 0; ai <= na; ai++) { var ta = tA + sweep * ai / na; ap.push([arc.x + arc.r * Math.cos(ta), arc.y + arc.r * Math.sin(ta)]); }
          return { name: 'arc', pts: ap, closed: false, c: [arc.x, arc.y] };
        }
      }
    }
    // A few straight sides (a corner, a zigzag) become exact straight lines, but only when the sides really are straight.
    var bends = simplify(pts, 0.07 * D);
    if (bends.length >= 3 && bends.length <= 6) {
      // Real corners: nearly all of the turning happens right at the bends, the rest of the line runs straight.
      var EV = along(smoothCurve(pts, step).map(function (q) { return [q[0], q[1], 0.5]; })), ns = 60, dirs = [], near = 0, tot = 0, win = EV.len * 0.06;
      for (var si = 0; si <= ns; si++) { var g = EV.at(EV.len * si / ns); dirs.push([g[0], g[1], Math.atan2(g[3], g[2])]); }
      for (var di = 1; di < dirs.length; di++) {
        var dt2 = dirs[di][2] - dirs[di - 1][2]; while (dt2 > Math.PI) dt2 -= 2 * Math.PI; while (dt2 < -Math.PI) dt2 += 2 * Math.PI; dt2 = Math.abs(dt2);
        tot += dt2;
        if (bends.slice(1, -1).some(function (bq) { return Math.hypot(bq[0] - dirs[di][0], bq[1] - dirs[di][1]) < win; })) near += dt2;
      }
      if (tot > 0 && near / tot > 0.65) return { name: 'lines', pts: dense(bends, step), closed: false, c: c };
    }
    // Any other curve (a wave, an S): the same curve, made smooth and even.
    return { name: 'curve', pts: smoothCurve(pts, step), closed: false, c: c };
  }

  // ---------- Distort: the map that takes one four-cornered shape onto another (perspective, skew, shear) ----------
  function homography(src, dst) {
    var A = [], B = [];
    for (var i = 0; i < 4; i++) {
      var x = src[i][0], y = src[i][1], u = dst[i][0], v = dst[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); B.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); B.push(v);
    }
    for (var c = 0; c < 8; c++) { // Gaussian elimination
      var piv = c; for (var r2 = c + 1; r2 < 8; r2++) if (Math.abs(A[r2][c]) > Math.abs(A[piv][c])) piv = r2;
      var t = A[c]; A[c] = A[piv]; A[piv] = t; var tb = B[c]; B[c] = B[piv]; B[piv] = tb;
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (var r3 = 0; r3 < 8; r3++) if (r3 !== c) { var f = A[r3][c] / A[c][c]; for (var k = c; k < 8; k++) A[r3][k] -= f * A[c][k]; B[r3] -= f * B[c]; }
    }
    var h = B.map(function (b, i) { return b / A[i][i]; });
    return function (q) { var w = h[6] * q[0] + h[7] * q[1] + 1; return [(h[0] * q[0] + h[1] * q[1] + h[2]) / w, (h[3] * q[0] + h[4] * q[1] + h[5]) / w]; };
  }

  // ---------- (3.72) Outlines back to text ----------
  // To outlines keeps the Text art on its first outline line, as xo: { k: key, a: the Text art (no id), ids: the outline lines,
  // q: three of that line's points then, n: its point count, b: the outlines' box then }. Back to text puts the text where the
  // outlines are now: by those three points when the line still has its points (moved, scaled, turned: the text follows; a
  // mirror is left out, letters keep reading forwards), else by the box of the outline lines still there.
  function xoOk(it) { var x = it && it.xo; return !!x && typeof x === 'object' && !!x.a && typeof x.a.txt === 'string' && Array.isArray(x.ids); }
  function xoPick(p) { // three points far apart on a line (the corners of the biggest triangle found quickly)
    var n = p.length, d2 = function (a, b) { var dx = a[0] - b[0], dy = a[1] - b[1]; return dx * dx + dy * dy; }, i1 = 0, i2 = 0, best = -1, k;
    for (k = 0; k < n; k++) if (d2(p[0], p[k]) > best) { best = d2(p[0], p[k]); i1 = k; }
    best = -1; var ax = p[i1][0] - p[0][0], ay = p[i1][1] - p[0][1];
    for (k = 0; k < n; k++) { var ar = Math.abs(ax * (p[k][1] - p[0][1]) - ay * (p[k][0] - p[0][0])); if (ar > best) { best = ar; i2 = k; } }
    return { i: [0, i1, i2], area: best / 2 };
  }
  function xoMake(art, lines) {
    var p0 = lines[0].p, n = p0.length, I = xoPick(p0).i;
    var a = JSON.parse(JSON.stringify(art)); delete a.id; delete a.g; delete a.ab; delete a.mi; delete a.lk;
    var bb = unionBox(lines), r = function (v) { return Math.round(v * 10) / 10; };
    return { k: 'xo' + Math.random().toString(36).slice(2, 9), a: a, ids: lines.map(function (l) { return l.id; }), q: I.map(function (i) { return [r(p0[i][0]), r(p0[i][1])]; }), i: I, n: n, b: [r(bb.x), r(bb.y), r(bb.w), r(bb.h)] };
  }
  function aff3(P, Q) { // the affine map taking three points P onto Q, or null
    var x1 = P[0][0], y1 = P[0][1], x2 = P[1][0], y2 = P[1][1], x3 = P[2][0], y3 = P[2][1];
    var D = x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2); if (Math.abs(D) < 1e-6) return null;
    var sol = function (u1, u2, u3) { return [(u1 * (y2 - y3) + u2 * (y3 - y1) + u3 * (y1 - y2)) / D, (u1 * (x3 - x2) + u2 * (x1 - x3) + u3 * (x2 - x1)) / D, (u1 * (x2 * y3 - x3 * y2) + u2 * (x3 * y1 - x1 * y3) + u3 * (x1 * y2 - x2 * y1)) / D]; };
    var X = sol(Q[0][0], Q[1][0], Q[2][0]), Y = sol(Q[0][1], Q[1][1], Q[2][1]);
    return { a: X[0], c: X[1], e: X[2], b: Y[0], d: Y[1], f: Y[2] };
  }
  function xoText(line, rest) { // the Text art again, placed where line (the one keeping xo) and rest (the other outline lines still there) are now
    var xo = line.xo, t = JSON.parse(JSON.stringify(xo.a)), c0 = textCorners(t), mid = function (cs) { return [(cs[0][0] + cs[2][0]) / 2, (cs[0][1] + cs[2][1]) / 2]; };
    var m0 = mid(c0), to = null, sc = 1, ang = 0;
    var A = null, p = line.p, n = xo.n;
    var I = xo.i;
    if (Array.isArray(p) && p.length === n && Array.isArray(xo.q) && xo.q.length === 3 && Array.isArray(I) && I.length === 3 && I.every(function (i) { return p[i]; })) {
      var qa = Math.abs((xo.q[1][0] - xo.q[0][0]) * (xo.q[2][1] - xo.q[0][1]) - (xo.q[1][1] - xo.q[0][1]) * (xo.q[2][0] - xo.q[0][0])) / 2;
      if (qa > 20) A = aff3(xo.q, I.map(function (i) { return p[i]; })); // points too close together would give a shaky map: the box is used then
    }
    if (A) { to = [A.a * m0[0] + A.c * m0[1] + A.e, A.b * m0[0] + A.d * m0[1] + A.f]; sc = Math.sqrt(Math.abs(A.a * A.d - A.b * A.c)); ang = Math.atan2(A.b, A.a); if (A.a * A.d - A.b * A.c < 0) ang = 0; } // mirrored: the text keeps its own angle
    else if (Array.isArray(xo.b) && xo.b[2] > 0 && xo.b[3] > 0) { var bb = unionBox([line].concat(rest)), s0 = Math.sqrt((bb.w * bb.h) / (xo.b[2] * xo.b[3])); sc = isFinite(s0) && s0 > 0 ? s0 : 1; to = [bb.x + (m0[0] - xo.b[0]) / xo.b[2] * bb.w, bb.y + (m0[1] - xo.b[1]) / xo.b[3] * bb.h]; }
    if (!isFinite(sc) || sc <= 0) sc = 1;
    t.fs = Math.max(4, Math.round(t.fs * sc * 10) / 10);
    var rr = (t.r || 0) + ang; rr = Math.atan2(Math.sin(rr), Math.cos(rr)); if (Math.abs(rr) < 1e-3) delete t.r; else t.r = Math.round(rr * 1000) / 1000;
    if (to) { var m1 = mid(textCorners(t)); t.x = Math.round((t.x + to[0] - m1[0]) * 10) / 10; t.y = Math.round((t.y + to[1] - m1[1]) * 10) / 10; }
    if (line.c) t.c = line.c; if (line.o != null && line.o !== 1) t.o = line.o; else delete t.o; // the colour the outlines have now
    return t;
  }

  // ---------- Text art → the outline of each letter, as pen lines (traced from the letters drawn big) ----------
  function textOutlines(it) {
    var S = Math.max(1, 160 / it.fs), pad = 6, sz = textSize(it);
    var W = Math.ceil(sz.w * S + pad * 2 + it.fs * S * 0.3), H = Math.ceil(sz.h * S + pad * 2);
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    ctx.font = (it.fs * S) + 'px ' + (it.font || 'sans-serif'); ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
    String(it.txt).split('\n').forEach(function (l, i) { ctx.fillText(l, pad, pad + it.fs * S * (0.93 + 1.25 * i)); });
    var px = ctx.getImageData(0, 0, W, H).data, N = W * H, ink = new Uint8Array(N), lab = new Int32Array(N), rings = [];
    for (var i = 0; i < N; i++) ink[i] = px[i * 4 + 3] > 110 ? 1 : 0;
    // Each separate patch of ink (a letter, or the dot of an i), and each closed gap inside one (the hole of an o).
    var comp = 0, stack = new Int32Array(N);
    function region(seed, want) {
      comp++; var n = 0, top = 0, edge = false; stack[top++] = seed; lab[seed] = comp;
      while (top) {
        var c = stack[--top], x = c % W, y = (c - x) / W; n++;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
        var nb = [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, y > 0 ? c - W : -1, y < H - 1 ? c + W : -1];
        for (var k = 0; k < 4; k++) { var q = nb[k]; if (q >= 0 && !lab[q] && ink[q] === want) { lab[q] = comp; stack[top++] = q; } }
      }
      return { id: comp, n: n, edge: edge };
    }
    var regs = [];
    for (var j = 0; j < N; j++) if (!lab[j]) { var g = region(j, ink[j]); g.ink = ink[j]; g.seed = j; regs.push(g); }
    regs.forEach(function (g) {
      if (g.n < 5 || (!g.ink && g.edge)) return; // specks, and the space around the letters
      var m = new Uint8Array(N);
      for (var i2 = g.seed; i2 < N; i2++) if (lab[i2] === g.id) m[i2] = 1;
      var ring = trace(m, W, H);
      if (!ring || ring.length < 3) return;
      ring = simplify(ring, 0.45);
      var c = Math.cos(it.r || 0), sn = Math.sin(it.r || 0);
      rings.push(ring.map(function (q) {
        var lx = (q[0] + 0.5 - pad) / S, ly = (q[1] + 0.5 - pad) / S;
        return [it.x + lx * c - ly * sn, it.y + lx * sn + ly * c];
      }));
    });
    return rings;
  }

  // ---------- Preview pictures (notes grid, version history) ----------
  var thumbN = 0;
  function thumb(raw, maxW, maxH) {
    var layers = normalize(raw);
    var all = []; layers.forEach(function (l) { if (l.vis) all = all.concat(l.items); });
    var b = unionBox(all);
    if (!b) return '';
    var w = Math.max(1, b.w), h = Math.max(1, b.h), sc = Math.min(1, maxW / w, maxH / h);
    return '<svg class="ink-thumb" width="' + Math.round(w * sc) + '" height="' + Math.round(h * sc) + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      markup(layers, 't' + (++thumbN) + '-', -b.x, -b.y, true) + '</svg>';
  }

  // ---------- The engine: tools working on one note's layers ----------
  function Engine(o) {
    var self = this;
    var layers = o.layers;           // the note's own array (kept, changed in place)
    var svg = o.svg, stage = o.stage, M = o.margin;
    if (o.imageUrl) IMG.resolve = o.imageUrl;
    LIVEE = layers; // (3.101) the open page, for drawings shown live
    // An image file has arrived: draw it. (3.43, #159) The redraw reuses what is already on the page for items that
    // didn't change, so pictures still showing their empty frame are marked to be made afresh.
    IMG.ready = function () {
      (function mark(list) { (list || []).forEach(function (it) { if (!it) return; if (it.t === 'i') staleItems.add(it); if (it.items) mark(it.items); }); })(layers.reduce(function (a, L) { return a.concat(L && L.items || []); }, []));
      soon();
    };
    var ui = document.createElementNS(NS, 'svg'); ui.setAttribute('class', 'ink-ui'); stage.appendChild(ui);
    // (3.70, #59/#60) The Fill tool's shape being drawn has its own layer, made once per shape: only its outline changes
    // while the pen moves. Before, the overlay was written afresh on every move with the pattern and its tile picture in
    // it, and on the Tab S6 Lite the new picture was never ready before the next move, so the shape showed only at pen-up.
    var fillUi = document.createElementNS(NS, 'svg'); fillUi.setAttribute('class', 'ink-ui'); stage.insertBefore(fillUi, ui);
    var fillKey = null, fillA = null, fillB = null;
    function fillPreview(lp) {
      if (!lp) { if (fillKey !== null) { fillUi.innerHTML = ''; fillKey = null; fillA = fillB = null; } return; }
      var fpt = opt.fill.pt && DEFS[opt.fill.pt], fcol = opt.fill.c === 'ink' ? 'var(--ink)' : opt.fill.c, fo = opt.fill.o == null ? 1 : opt.fill.o;
      var key = [fpt ? opt.fill.pt : '', opt.fill.ps, opt.fill.pd, fcol, fo, M].join('|');
      if (key !== fillKey) {
        var h = '';
        if (fpt) h += '<defs>' + patternDef(fpt, 'ui-fpt', opt.fill.ps, opt.fill.pd).replace('<pattern ', '<pattern patternTransform="translate(' + M + ' ' + M + ')" ') + '</defs>';
        // With a pattern: the shape shows in its colour, faintly, with the pattern over it and a fine edge, so it is
        // always visible while drawing (3.21: in 3.18–3.20 a sparse pattern could leave it looking blank).
        if (fpt) h += '<path fill="' + fcol + '" fill-rule="evenodd" fill-opacity="' + (0.25 * fo) + '" stroke="' + fcol + '" stroke-opacity=".7"/>';
        h += '<path fill="' + (fpt ? 'url(#ui-fpt)' : fcol) + '" fill-rule="evenodd" fill-opacity="' + fo + '" stroke="none"/>';
        fillUi.innerHTML = h; fillKey = key;
        var ps = fillUi.querySelectorAll('path'); fillA = fpt ? ps[0] : null; fillB = ps[ps.length - 1];
      }
      if (fillA) { fillA.setAttribute('d', lp); fillA.setAttribute('stroke-width', 1.5 / Z()); fillA.setAttribute('stroke-dasharray', (6 / Z()) + ' ' + (4 / Z())); }
      fillB.setAttribute('d', lp);
    }
    // (3.65, #147/#148) The clip paths of masks and clipping artboards, for every slice of the page (see clipDefs)
    var clipEl = document.createElementNS(NS, 'svg'); clipEl.setAttribute('class', 'ink-clips'); clipEl.setAttribute('width', '0'); clipEl.setAttribute('height', '0');
    clipEl.setAttribute('aria-hidden', 'true'); clipEl.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
    stage.insertBefore(clipEl, stage.firstChild);
    var bar = document.createElement('div'); bar.className = 'inkbar hidden'; (o.uiHost || stage).appendChild(bar);
    // Handles, tool circles and tap distances stay the same size on screen at any zoom.
    var uiZ = 0; // (3.97.6) while the marks on the page are drawn: the zoom they are sized for
    function Z() { return uiZ || (o.zoom ? o.zoom() : 1); }
    var tool = 'pen', opt = { pen: { b: 'pen', c: 'ink', s: 3, o: 1 }, erase: { m: 'stroke', s: 14 }, nudge: { m: 'nudge', r: 48, k: 0.8 }, fill: { m: 'tap', c: '#f2c94c', o: 1 },
      lasso: { m: 'most', how: 'loop', sc: 'all' }, guide: { snap: true }, curve: { k: 'bspline', how: 'points' }, vector: { m: 'pen' }, artboard: { m: 'mid' }, snap: { on: false },
      text: { font: '"Google Sans", Roboto, system-ui, sans-serif', fs: 32, c: 'ink', o: 1 } };
    var activeId = layers[layers.length - 1].id;
    var drag = null, sel = null, raf = 0;
    var G = window.QNGuides ? window.QNGuides.create() : null; // ruler, set squares, protractor (3.24)

    function active() { return layers.filter(function (l) { return l.id === activeId; })[0] || layers[layers.length - 1]; }
    function editable(l) { return l.vis && !l.lock; }
    // ---- What is in front: drawings and text boxes in one order, back to front ----
    // A text box sits just above one drawing item (b.z: its id; '' = at the bottom of the text's own layer), so text
    // and drawings stack by what was put in front, not text always on top (3.18.2). The drawing is drawn as one or
    // more SVG slices, with text boxes between them.
    var slices = [svg], plan = null;
    // ---- Lock signs: a small sign at the corner of each locked thing; tapping it unlocks (3.21) ----
    var lockHost = document.createElement('div'); lockHost.className = 'ink-locks'; stage.appendChild(lockHost);
    var LOCKI = { e: '<path d="M8 17l-4-4 8-8 6 6-6 6z"/><path d="M4 21h16"/>', s: '<path d="M6 3l12 8-6 1-2 6z"/>' };
    function drawLocks() {
      var h = '', k = 1 / Math.max(0.05, Z());
      // (3.43, #169) A locked group shows one badge on the group's whole box, not one on every item in it.
      var gb = {}, gDone = {};
      layers.forEach(function (l) { if (!l.vis) return; l.items.forEach(function (it) {
        if (!it.lk || !it.g) return;
        var b = itemBox(it), q = gb[it.g];
        if (!q) gb[it.g] = { x0: b.x, y0: b.y, x1: b.x + b.w, lk: it.lk, id: it.id };
        else { q.x0 = Math.min(q.x0, b.x); q.y0 = Math.min(q.y0, b.y); q.x1 = Math.max(q.x1, b.x + b.w); q.lk = q.lk.split('').filter(function (c) { return it.lk.indexOf(c) >= 0; }).join(''); }
      }); });
      layers.forEach(function (l) {
        if (!l.vis) return;
        l.items.forEach(function (it) {
          if (!it.lk) return;
          var b = itemBox(it), x = b.x + b.w + M, lkc = it.lk, tid = it.id;
          if (it.g) { var q = gb[it.g]; if (gDone[it.g] || !q) return; gDone[it.g] = 1; b = { x: q.x0, y: q.y0, w: q.x1 - q.x0 }; x = q.x1 + M; lkc = q.lk; tid = q.id; }
          lkc.split('').forEach(function (c, j) {
            h += '<button type="button" class="lk-sign" data-lki="' + tid + '" data-lkc="' + c + '" title="' + (c === 'e' ? 'Can\'t be erased' : 'Can\'t be selected') + ': tap to unlock" ' +
              'style="left:' + (x - (j + 1) * 24 * k).toFixed(1) + 'px;top:' + (b.y + M - 10 * k).toFixed(1) + 'px;transform:scale(' + k.toFixed(3) + ')">' +
              '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">' + LOCKI[c] + '</svg></button>';
          });
        });
      });
      // (3.90, #299) locked text, paper and artboards: a padlock at the top right corner
      var LK = []; abList().forEach(function (a) { if (a.lk && !a.tb) { var r = abR(a); LK.push({ id: 'a:' + a.id, x: r.x, y: r.y, w: r.w }); } }); if (BX && BX.lockList) BX.lockList().forEach(function (q) { LK.push({ id: 'b:' + q.id, x: q.x, y: q.y, w: q.w }); });
      LK.forEach(function (q) {
        h += '<button type="button" class="lk-sign" data-lkb="' + q.id + '" title="Locked: tap to unlock" aria-label="Locked: tap to unlock" style="left:' + (q.x + q.w + M - 24 * k).toFixed(1) + 'px;top:' + (q.y + M - 10 * k).toFixed(1) + 'px;transform:scale(' + k.toFixed(3) + ')">' +
          '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></button>';
      });
      lockHost.innerHTML = h;
    }
    lockHost.addEventListener('pointerdown', function (e) { if (e.target.closest('.lk-sign')) e.stopPropagation(); });
    lockHost.addEventListener('click', function (e) {
      var b = e.target.closest('.lk-sign'); if (!b) return;
      if (b.dataset.lkb) { var lq = b.dataset.lkb; if (lq.charAt(0) === 'a') self.linLock(lq.slice(2), false); else BX.setLock([lq.slice(2)], false); render(); commit(); o.notice('Unlocked.'); return; } // (3.90)
      var g0 = null; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.id === b.dataset.lki) g0 = it.g || null; }); });
      layers.forEach(function (l) { l.items.forEach(function (it, i) {
        if (it.id !== b.dataset.lki && !(g0 && it.g === g0)) return; // (3.43, #169) a group unlocks as a whole
        var t = JSON.parse(JSON.stringify(it)); t.lk = (t.lk || '').replace(b.dataset.lkc, ''); if (!t.lk) delete t.lk; l.items[i] = t;
      }); });
      render(); commit(); o.notice(b.dataset.lkc === 'e' ? 'It can be erased again.' : 'It can be selected again.');
    });
    function seqAll() { var q = []; layers.forEach(function (l) { l.items.forEach(function (it) { q.push({ it: it, l: l }); }); }); return q; }
    function topAnchor() { for (var i = layers.length - 1; i >= 0; i--) { var its = layers[i].items; if (its.length) return its[its.length - 1].id; } return ''; }
    function boxLayer(b) { return layers.filter(function (l) { return l.id === b.l; })[0] || layers[0]; }
    // Each text box's place in the whole order: the number of drawing items behind it. A box whose item has gone
    // (erased, sliced, joined into a shape) keeps its depth (zp) and takes the item now there.
    function resolveAnchors() {
      if (!BX || !BX.list) return [];
      var q = seqAll(), at = {}, firstOf = {}, list = BX.list();
      q.forEach(function (e, i) { at[e.it.id] = i; if (firstOf[e.l.id] == null) firstOf[e.l.id] = i; });
      list.forEach(function (b) {
        var L = boxLayer(b), pos;
        if (b.z === '') { pos = firstOf[L.id]; if (pos == null) { pos = 0; for (var li = 0; li < layers.length && layers[li] !== L; li++) pos += layers[li].items.length; } }
        else if (b.z != null && at[b.z] != null) pos = at[b.z] + 1;
        else if (b.zp != null) { pos = Math.max(0, Math.min(q.length, b.zp)); BX.setAnchor(b.id, pos ? q[pos - 1].it.id : ''); }
        else { pos = q.length; BX.setAnchor(b.id, topAnchor()); } // older notes: text on top, as it was
        b.pos = pos; BX.setPos(b.id, pos);
      });
      return list;
    }
    // (3.98.1, #365) What lies on paper is in front of that paper, whichever was made first: a box that would come before the
    // paper it is in follows right after it. Only how it is drawn; nothing in the note changes. Layers keep their own order.
    function nestOf(list) { // text box id -> the text box of the nearest paper it is in, on the same layer
      var mp = abMap(), tbs = abTbs(), lay = {}, up = {};
      list.forEach(function (b) { lay[b.id] = boxLayer(b).id; });
      list.forEach(function (b) { for (var x = tbs[b.id] ? tbs[b.id].p : b.ab, n = 0; x && mp[x] && n++ < 60; x = mp[x].p) { var t = mp[x].tb; if (t && t !== b.id && has(lay, t) && lay[t] === lay[b.id]) { up[b.id] = t; break; } } });
      return up;
    }
    function nestSig(up) { return Object.keys(up).map(function (k) { return k + '>' + up[k]; }).join(); }
    function makePlan() {
      var list = resolveAnchors(), byPos = {}, up = nestOf(list), wait = {}, done = {};
      var put = function (b, pos) {
        if (done[b.id]) return; done[b.id] = 1; if (pos != null) b.pos = pos; (byPos[b.pos] = byPos[b.pos] || []).push(b.id);
        (wait[b.id] || []).forEach(function (c) { put(c, b.pos); });
      };
      list.map(function (b, i) { b.ix = i; return b; }).sort(function (a, b) { return a.pos - b.pos || (a.zt || 0) - (b.zt || 0) || a.ix - b.ix; }).forEach(function (b) { var u = up[b.id]; if (u && !done[u]) (wait[u] = wait[u] || []).push(b); else put(b); });
      list.forEach(function (b) { put(b); }); // (never needed, unless paper were in itself)
      var out = [], cur = { parts: [] }, n = 0, zi = 1, boxZ = {}, endBox = {}, lastPart = {};
      out.push(cur);
      var flush = function (pos) {
        var ids = byPos[pos]; if (!ids) return;
        delete byPos[pos];
        cur.z = zi++; ids.forEach(function (id) { boxZ[id] = zi++; });
        cur = { parts: [] }; out.push(cur);
      };
      layers.forEach(function (l) {
        var part = { l: l, items: [] }; cur.parts.push(part); lastPart[l.id] = out.length - 1;
        l.items.forEach(function (it) {
          flush(n);
          if (cur.parts.indexOf(part) < 0) { part = { l: l, items: [] }; cur.parts.push(part); lastPart[l.id] = out.length - 1; }
          part.items.push(it); n++;
        });
      });
      // boxes after everything
      Object.keys(byPos).map(Number).sort(function (a, b) { return a - b; }).forEach(function (pos) { (byPos[pos] || []).forEach(function (id) { if (!cur.z) cur.z = zi++; boxZ[id] = zi++; }); });
      if (!cur.z) cur.z = zi++;
      // A box right at the end of a layer: a new stroke on that layer needs a slice of its own above the box.
      var taken = {}, cnt = 0; list.forEach(function (b) { taken[b.pos] = 1; });
      layers.forEach(function (l) { cnt += l.items.length; endBox[l.id] = !!taken[cnt]; });
      return { slices: out, boxZ: boxZ, endBox: endBox, nest: nestSig(up) };
    }
    // (3.44.5) a layer's look (opacity, blend, shown/hidden) is not part of the page's shape: changing it (a slider, the eye)
    // only touches that layer's group, instead of building every line again.
    function groupStyle(l) { return 'opacity:' + l.op + ';' + (l.blend && l.blend !== 'normal' ? 'mix-blend-mode:' + l.blend + ';' : '') + 'isolation:isolate'; }
    function groupLook(g, l) {
      var st = groupStyle(l); if (g.getAttribute('style') !== st) g.setAttribute('style', st);
      if (l.vis) { if (g.hasAttribute('display')) g.removeAttribute('display'); } else if (g.getAttribute('display') !== 'none') g.setAttribute('display', 'none');
    }
    function sliceMarkup(sl, k, reuse, lim) {
      var pre = 'c' + k + '-', masks = '';
      sl.parts.forEach(function (pt) {
        var li = layers.indexOf(pt.l), below = layers[li - 1];
        if (!pt.l.clip || !below) return;
        for (var j = k; j >= 0; j--) if (plan.slices[j].parts.some(function (x) { return x.l === below; })) {
          masks += '<mask id="' + pre + 'm-' + pt.l.id + '" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000"><use href="#c' + j + '-L-' + below.id + '"/></mask>';
          pt.mask = true; break;
        }
      });
      return '<defs>' + masks + '</defs><g transform="translate(' + M + ' ' + M + ')">' + sl.parts.map(function (pt) {
        var l = pt.l, st = groupStyle(l);
        return '<g id="' + pre + 'L-' + l.id + '" data-l="' + l.id + '" style="' + st + '"' + (pt.mask ? ' mask="url(#' + pre + 'm-' + l.id + ')"' : '') + (l.vis ? '' : ' display="none"') + '>' +
          pt.items.map(function (it) {
            var n = reuse && reuse[it.id]; if (n && nodeItem.get(n) === it) { building.delete(it); return '<g data-qnr="' + it.id + '"></g>'; }
            if (lim) { if (lim.n <= 0) { lim.rest.push([k, sl.parts.indexOf(pt), it]); building.add(it); return ''; } lim.n--; }
            building.delete(it);
            return itemSvg(it);
          }).join('') + '</g>';
      }).join('') + '</g>';
    }
    var sizeWH = null;
    // (3.38) A redraw changes only what changed: things are matched by id, kept when they are the same object, made
    // afresh when changed or new, and taken out when gone. The whole page was built again before (about a second on a
    // busy page on a slower tablet, for every fill, undo or delete). Anything unusual falls back to the full redraw.
    var lastSig = null, nodeItem = new WeakMap();
    function planSig(pl) {
      return pl.slices.map(function (sl) { return sl.z + '[' + sl.parts.map(function (pt) { var l = pt.l; return l.id + '/' + !!l.clip; }).join(',') + ']'; }).join(';') + '#' + slices.length;
    }
    function sliceGroups(k) { var root = slices[k] && slices[k].lastElementChild; return root ? root.children : null; }
    function renderDiff(pl, sig) {
      if (sig !== lastSig || window.QNInkFullRedraw) return false;
      var have = {}, k, j, i, n;
      for (k = 0; k < pl.slices.length; k++) {
        var gs = sliceGroups(k); if (!gs || gs.length !== pl.slices[k].parts.length) return false;
        for (j = 0; j < gs.length; j++) for (n = gs[j].firstElementChild; n; n = n.nextElementSibling) { var id = n.getAttribute('data-i'); if (!id || have[id]) return false; have[id] = n; }
      }
      var want = [], used = {}, tmp = document.createElementNS(NS, 'svg'), rest = [];
      for (k = 0; k < pl.slices.length; k++) {
        var parts = pl.slices[k].parts, row = [];
        for (j = 0; j < parts.length; j++) {
          var list = [], its = parts[j].items, end = its.length;
          // (3.48.0) lines still waiting to be put on the page (see buildRest) stay waiting, if they are the last of their group
          while (end > 0 && !have[its[end - 1].id] && building.has(its[end - 1]) && !staleItems.has(its[end - 1])) end--;
          for (i = end; i < its.length; i++) rest.push([k, j, its[i]]);
          for (i = 0; i < end; i++) {
            var it = its[i], node = have[it.id];
            building.delete(it);
            if (!node || used[it.id] || nodeItem.get(node) !== it || staleItems.has(it)) {
              staleItems.delete(it);
              tmp.innerHTML = itemSvg(it);
              if (tmp.childNodes.length !== 1 || tmp.firstChild.nodeType !== 1) return false;
              node = tmp.firstChild; tmp.removeChild(node); nodeItem.set(node, it);
            }
            used[it.id] = node; list.push(node);
          }
          row.push(list);
        }
        want.push(row);
      }
      Object.keys(have).forEach(function (id) { if (used[id] !== have[id]) have[id].remove(); });
      for (k = 0; k < want.length; k++) {
        var gk = sliceGroups(k);
        for (j = 0; j < want[k].length; j++) {
          var g = gk[j], cur = g.firstElementChild;
          want[k][j].forEach(function (node) { if (cur === node) cur = cur.nextElementSibling; else g.insertBefore(node, cur); });
          while (cur) { var nx = cur.nextElementSibling; cur.remove(); cur = nx; }
          groupLook(g, pl.slices[k].parts[j].l);
        }
      }
      if (rest.length) buildRest(rest);
      return true;
    }
    // ---- Masks and clipping artboards (3.65, #147/#148) ----
    // The clip paths are written again when the page is drawn and when a line is changed in place (moved, reshaped), only
    // if something on the page clips: a page without masks costs one look at each item per redraw.
    var clipLast = '', clipAny = false, clipAbKey = '';
    function updateClips() {
      var c = clipDefs(layers, abR), key = Object.keys(c.ab).sort().join(',') + '|' + Object.keys(c.sh).sort().join(',');
      if (key !== clipAbKey) { // an artboard starts or stops clipping, a shape gets or loses what it clips: those things are wrapped afresh
        var was = {}; clipAbKey.split('|').forEach(function (part) { part.split(',').forEach(function (x) { if (x) was[x] = 1; }); });
        var now = {}; Object.keys(c.ab).concat(Object.keys(c.sh)).forEach(function (x) { now[x] = 1; });
        layers.forEach(function (l) { l.items.forEach(function (it) {
          var a = it.ab, m = it.mi;
          if ((a && !was[a] !== !now[a]) || (m && !was[m] !== !now[m]) || (it.mh && !was[it.id] !== !now[it.id])) staleItems.add(it);
        }); });
        clipAbKey = key;
      }
      CLIPAB = c.ab; CLIPSH = c.sh; clipAny = !!c.svg; inkSet();
      var h = c.svg ? '<defs>' + c.svg + '</defs>' : '';
      if (h !== clipLast) { clipEl.innerHTML = h; clipLast = h; }
    }
    function inkSet() { // (3.87) which artboards keep their ink dark now: what is on one that starts or stops is drawn afresh; gives back whether any did
      var n = inkAbs(layers), was = INKAB, k = Object.keys(n).sort().join(), ch = k !== inkSetK; inkSetK = k; INKAB = n; if (!ch) return false;
      layers.forEach(function (l) { l.items.forEach(function (it) { if (it.ab && !was[it.ab] !== !n[it.ab]) staleItems.add(it); }); });
      return true;
    }
    var inkSetK = '', inkBx = '';
    function itemById(id) { for (var i = 0; i < layers.length; i++) { var its = layers[i].items; for (var j = 0; j < its.length; j++) if (its[j].id === id) return its[j]; } return null; }
    var maskP2 = new WeakMap();
    function maskHas(s, x, y) { // is this point inside the area the shape clips to?
      var d = maskGeo(s), c = maskP2.get(s);
      if (!c || c.d !== d) { c = { d: d, P: new Path2D(d) }; maskP2.set(s, c); }
      if (!mctx) mctx = document.createElement('canvas').getContext('2d');
      return mctx.isPointInPath(c.P, x, y, s.t === 'f' || s.sp ? 'evenodd' : 'nonzero');
    }
    // Is this thing seen at this point (a tap, the eraser)? Not where a mask or a clipping artboard cuts it off, nor a shape
    // that only clips.
    function seenAt(it, x, y) {
      if (it.mh && CLIPSH[it.id]) return false;
      var c = it, n = 0;
      while (c && c.mi && CLIPSH[c.mi] && n++ < 30) { var s = itemById(c.mi); if (!canMask(s)) break; if (!maskHas(s, x, y)) return false; c = s; }
      var r = it.ab && CLIPAB[it.ab];
      return !r || (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    }
    function maskKids() { // shape id → the things it clips (bottom first, across layers)
      var m = {}; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.mi && it.mi !== it.id) (m[it.mi] || (m[it.mi] = [])).push(it); }); }); return m;
    }
    // (3.44.1) the speed log: how long a redraw of the page takes (those over 2 ms), and how much was on the page then
    function render() {
      if (!LDS) ldLive(); // (3.101)
      var t0 = performance.now(); renderPage();
      var P = window.QNPerf; if (P) { var dt = performance.now() - t0; P.count('redrawAll'); if (dt >= 2) { var n = 0; for (var q = 0; q < layers.length; q++) n += layers[q].items.length; P.rec(2, dt); P.rec(3, n); } }
    }
    // (3.48.0, #175) A busy page drawn from nothing (opening a note) is put on the page in parts: the first lines at once, the
    // rest a few dozen at a time between frames, bottom first, so the app answers while it fills in (opening the 1,320-line
    // note was one 1.1 s freeze at CPU 4x). Anything that redraws the page meanwhile finishes the rest straight away.
    var buildGen = 0, BUILD_FIRST = 200, BUILD_MIN = 400, building = new WeakSet();
    function buildRest(q) {
      var gen = buildGen;
      (function step() {
        if (gen !== buildGen) return;
        var t0 = performance.now();
        while (q.length && performance.now() - t0 < 12) {
          var k = q[0][0], j = q[0][1], gs = sliceGroups(k), g = gs && gs[j];
          if (!g) { q = []; soon(); return; }
          var batch = [];
          while (q.length && batch.length < 40 && q[0][0] === k && q[0][1] === j) batch.push(q.shift()[2]);
          var last = g.lastElementChild;
          g.insertAdjacentHTML('beforeend', batch.map(function (it) { return itemSvg(it); }).join(''));
          var n = last ? last.nextElementSibling : g.firstElementChild;
          batch.forEach(function (it) { building.delete(it); if (n) { nodeItem.set(n, it); n = n.nextElementSibling; } });
        }
        if (q.length) setTimeout(step, 0); else drawLocks();
      })();
    }
    function renderPage() {
      buildGen++; inkBx = '~'; // (3.87) text boxes may have been made afresh
      picEnd(); PIC.no = false;
      cancelAnimationFrame(raf); raf = 0; pending = [];
      updateClips();
      plan = makePlan();
      var sig = planSig(plan);
      if (renderDiff(plan, sig)) {
        if (BX && BX.setZ) Object.keys(plan.boxZ).forEach(function (id) { BX.setZ(id, plan.boxZ[id]); });
        drawLocks(); drawUi(); return;
      }
      // (3.48.0, #175) The page's layout changed (a layer added, deleted, moved or masked, text moved in front): the slices and
      // layer groups are made again, but every line that is still the same keeps its element and is moved into place.
      // Before, every line was turned into text and back again (adding a layer on a 1,320-line page: about 0.6 s, CPU 4x).
      var reuse = null;
      if (lastSig !== null && !window.QNInkFullRedraw) {
        reuse = {};
        slices.forEach(function (e) {
          var root = e.lastElementChild; if (!root) return;
          for (var g = root.firstElementChild; g; g = g.nextElementSibling) for (var n = g.firstElementChild; n; n = n.nextElementSibling) {
            var id = n.getAttribute('data-i'), it = id && nodeItem.get(n);
            if (it && it.id === id && !staleItems.has(it) && !reuse[id]) reuse[id] = n;
          }
        });
      }
      while (slices.length < plan.slices.length) {
        var e = document.createElementNS(NS, 'svg'); e.setAttribute('class', 'ink-layer');
        if (sizeWH) { e.setAttribute('width', sizeWH[0]); e.setAttribute('height', sizeWH[1]); }
        stage.insertBefore(e, ui); slices.push(e);
      }
      var lim = null;
      if (!reuse || !Object.keys(reuse).length) { var cnt = 0; plan.slices.forEach(function (sl) { sl.parts.forEach(function (pt) { cnt += pt.items.length; }); }); if (cnt > BUILD_MIN && !window.QNInkFullRedraw) lim = { n: BUILD_FIRST, rest: [] }; }
      slices.forEach(function (e, k) {
        var sl = plan.slices[k];
        if (!sl) { e.innerHTML = ''; e.style.display = 'none'; return; }
        e.style.display = ''; e.style.zIndex = sl.z; e.innerHTML = sliceMarkup(sl, k, reuse, lim);
        if (reuse) Array.prototype.forEach.call(e.querySelectorAll('g[data-qnr]'), function (ph) { ph.parentNode.replaceChild(reuse[ph.getAttribute('data-qnr')], ph); });
        var gs = sliceGroups(k);
        if (gs) sl.parts.forEach(function (pt, j) { var g = gs[j]; if (!g) return; var n = g.firstElementChild; pt.items.forEach(function (it) { staleItems.delete(it); if (n && !building.has(it)) { nodeItem.set(n, it); n = n.nextElementSibling; } }); });
      });
      lastSig = planSig(plan);
      if (BX && BX.setZ) Object.keys(plan.boxZ).forEach(function (id) { BX.setZ(id, plan.boxZ[id]); });
      drawLocks(); drawUi();
      if (lim && lim.rest.length) buildRest(lim.rest);
    }
    function soon() { if (!raf) raf = requestAnimationFrame(render); }
    // (3.38) Redraw only the given things, in place, once per frame: a slider used to rebuild the whole page on every
    // tiny move (the cause of slow sliders on busy pages). Falls back to a full redraw when an item can't be found.
    var patchSet = [], patchRaf = 0;
    function patchSoon(list) {
      if (partEd) list = list.map(function (it) { var P = !layerOf(it) ? partTouch(it) : null; return P ? P[0] : it; }); // (3.72) a part: its shape
      list.forEach(function (it) { if (patchSet.indexOf(it) < 0) patchSet.push(it); });
      if (!patchRaf) patchRaf = requestAnimationFrame(function () { patchRaf = 0; var l = patchSet; patchSet = []; if (!patchNow(l)) render(); else { drawLocks(); drawUi(); } });
    }
    function patchNow(list) {
      if (raf) return false; // a full redraw is coming anyway
      for (var i = 0; i < list.length; i++) {
        var it = list[i], el = null;
        for (var k = 0; k < slices.length && !el; k++) el = slices[k].querySelector('[data-i="' + it.id + '"]');
        if (!el) return false;
        while (el.parentNode && !(el.parentNode.getAttribute && el.parentNode.getAttribute('data-l'))) el = el.parentNode;
        if (!el.parentNode) return false;
        var tmp = document.createElementNS(NS, 'svg'); tmp.innerHTML = itemSvg(it);
        if (tmp.childNodes.length !== 1) return false; // drawn as several parts: redraw everything instead
        el.parentNode.replaceChild(tmp.firstChild, el);
      }
      if (clipAny) updateClips(); // (3.65)
      return true;
    }
    // Undo keeps earlier versions of the drawing by reference (no copies), so an item is never changed in place once
    // it has been saved in a version: the first change in a gesture swaps in a copy (own), and every change that is
    // recorded (commit) starts afresh.
    var owned = new WeakSet();
    var ownedNow = function (it) { return owned.has(it); }; inkLive.push(ownedNow); // (3.44.4) never kept as saved text while being changed
    function own(it) {
      if (owned.has(it)) { staleItems.add(it); inkJSON.delete(it); thumbOk.delete(it); svgC.delete(it); if (partEd && !layerOf(it)) partTouch(it); return it; } // about to change in place: drawn (and saved) afresh next time
      var l = layerOf(it);
      if (!l) { // (3.72) a part of a live shape: its shape is copied (and the shapes it sits in), the copy's part is changed
        var P = partPath(it); if (!P) return it;
        partEd = true;
        var par = P[P.length - 1], pj = par.k.indexOf(it), pc = own(par), pt = pc.k[pj];
        owned.add(pt); P.forEach(invalidate);
        if (sel) { var pk = sel.items.indexOf(it); if (pk > -1) sel.items[pk] = pt; }
        return pt;
      }
      var c = JSON.parse(JSON.stringify(it));
      l.items[l.items.indexOf(it)] = c; owned.add(c);
      if (sel) { var k = sel.items.indexOf(it); if (k > -1) sel.items[k] = c; }
      return c;
    }
    function commit(kind) { picEnd(); ldLive(); resolveAnchors(); o.changed(kind || 'ink'); owned = new WeakSet(); for (var lo in EFFLOW) { effFine(); break; } }
    function effFine() { // (3.87) things changed just now whose soft edge or shadow was drawn roughly meanwhile
      var L = []; Object.keys(EFFLOW).forEach(function (id) { var it = itemById(id); if (it) { EFFK.delete(it); L.push(it); } }); EFFLOW = {}; if (L.length) patchSoon(L);
    }
    function done(kind) { render(); commit(kind); }
    function layerOf(it) { for (var i = 0; i < layers.length; i++) if (layers[i].items.indexOf(it) > -1) return layers[i]; return null; }
    // (3.72) A part of a live shape (Combine shapes › Keep parts) is edited where it is, without releasing the shape: own() copies
    // the shape (undo keeps the old one) and gives the copy's part; the shape is drawn again with it. partPath: [the shape on the
    // layer, …, the shape the part is in] (shapes can hold shapes), or null for anything that is not a part.
    function partPath(it) {
      var find = function (sh, acc) { for (var i = 0; i < sh.k.length; i++) { var p = sh.k[i]; if (p === it) return acc; if (p.t === 'b' && p.k) { var r = find(p, acc.concat([p])); if (r) return r; } } return null; };
      for (var i = 0; i < layers.length; i++) { var its = layers[i].items; for (var j = 0; j < its.length; j++) if (its[j].t === 'b' && its[j].k) { var r = find(its[j], [its[j]]); if (r) return r; } }
      return null;
    }
    var partEd = false; // (3.72) set once a part has been edited: patch() and byId() look inside shapes from then on
    function partTouch(it) { var P = partPath(it); if (P) P.forEach(invalidate); return P; }

    // ---- Changing only what changed, instead of redrawing the whole drawing ----
    function elOf(it) { return stage.querySelector('svg.ink-layer [data-i="' + it.id + '"]'); }
    function groupOf(l) { var all = stage.querySelectorAll('svg.ink-layer [data-l="' + l.id + '"]'); return all[all.length - 1] || null; } // its frontmost slice
    var pending = [], patchRaf = 0;
    var relooked = new WeakSet(); // (#280) a new look (fill, line type, colour): the element is made again, not just its outline
    function patch(items) {
      if (partEd) items = items.map(function (it) { var P = !layerOf(it) ? partTouch(it) : null; return P ? P[0] : it; }); // (3.72) a part: its shape is drawn again
      items.forEach(function (it) { if (pending.indexOf(it) < 0) pending.push(it); }); if (!patchRaf) patchRaf = requestAnimationFrame(flushPatch); }
    function flushPatch() {
      cancelAnimationFrame(patchRaf); patchRaf = 0;
      var list = pending; pending = [];
      list.forEach(function (it) {
        var e = elOf(it); if (!e) return;
        var tg = e.tagName.toLowerCase();
        if (tg === 'g' || tg === 'text' || tg === 'image' || tg === 'rect' || relooked.has(it) || (tg === 'path' && vsOf(it))) { e.insertAdjacentHTML('afterend', itemSvg(it)); e.remove(); } // a fading stroke (its mask moves too) or text; (3.83.1) a curve that was one node (drawn as a dot) and now has an exact look with a fill
        else { e.setAttribute('d', itemD(it)); if (e.hasAttribute('data-abt')) { e.removeAttribute('transform'); e.removeAttribute('data-abt'); } } // (3.52) the shift from an artboard move is in the new outline
      });
      if (clipAny) updateClips(); // (3.65) a mask's shape moved or reshaped
      drawUi();
    }
    function addEl(l, it) { var g = !plan || plan.endBox[l.id] ? null : groupOf(l); if (g) g.insertAdjacentHTML('beforeend', itemSvg(it)); else soon(); }

    // ---- The stroke being drawn: painted on a low-latency canvas over the page, one frame at a time ----
    var host = o.uiHost || stage;
    var live = document.createElement('canvas'); live.className = 'ink-live'; host.appendChild(live);
    // A plain canvas: a "desynchronized" (low-latency) one shows as solid black over the page on some Android
    // tablets (3.4.0 on a Galaxy Tab S6 Lite). It is only shown while a stroke is being drawn.
    var lctx = live.getContext('2d'), liveRaf = 0;
    function liveCtx() { return lctx; }
    live.style.display = 'none';
    function inkColor(c) {
      if (c && c !== 'ink') return c;
      return getComputedStyle(svg).getPropertyValue('--ink').trim() || '#202124';
    }
    function startLive(d) {
      var dpr = Math.min(3, window.devicePixelRatio || 1), W = host.clientWidth, H = host.clientHeight;
      if (live.width !== Math.round(W * dpr) || live.height !== Math.round(H * dpr)) {
        live.width = Math.round(W * dpr); live.height = Math.round(H * dpr);
        live.style.width = W + 'px'; live.style.height = H + 'px';
      }
      // The view as a matrix (page → screen), so the stroke is drawn at the right place, size and turn.
      var a = o.toScreen(0, 0), bx = o.toScreen(1, 0), by = o.toScreen(0, 1);
      d.m = [dpr * (bx[0] - a[0]), dpr * (bx[1] - a[1]), dpr * (by[0] - a[0]), dpr * (by[1] - a[1]), dpr * a[0], dpr * a[1]];
      var B = BRUSH[d.stroke.b] || {};
      d.color = inkColor(d.stroke.c);
      d.alpha = (d.stroke.o == null ? 1 : d.stroke.o) * (d.layer.op == null ? 1 : d.layer.op);
      live.style.mixBlendMode = B.blend || d.layer.blend !== 'normal' && d.layer.blend || '';
      live.style.opacity = '';
      // Pencil grain: the same speckled tile as the saved line, as a canvas pattern in the pencil's colour.
      d.grain = B.grain ? grainPattern(d.color) : null;
      // A home-made tip: stamped onto the canvas as the pen moves, only the new stamps each frame (3.17 rebuilt the
      // whole line as SVG every frame, which lagged more the longer the line got).
      var def = d.stroke.cs && DEFS[d.stroke.cs];
      d.tip = def && def.k !== 'line' ? tipStamp(def, d.color) : null;
      if (d.tip) { d.tipAt = 0; d.tipN = 0; live.style.opacity = d.alpha; }
      // A line style, or ink that fades with pressure/tilt: drawn as it will look, straight into its layer.
      d.svgLive = !!(def && def.k === 'line') || !!(opt.pen.po || opt.pen.to);
      clearLive();
    }
    function grainPattern(color) {
      var t = grainTile(), N = t.canvas.width, cv = document.createElement('canvas'); cv.width = cv.height = N;
      var g = cv.getContext('2d'); g.drawImage(t.canvas, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, N, N);
      var pat = lctx.createPattern(cv, 'repeat');
      if (pat.setTransform && window.DOMMatrix) pat.setTransform(new DOMMatrix().scale(GRAIN_U / N));
      return pat;
    }
    var stampCache = {};
    function tipStamp(def, color) { // the tip drawn once into a small picture, in the pen's colour
      var key = def.id + '|' + (def.u || '') + '|' + color;
      if (stampCache[key]) return stampCache[key];
      var N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N;
      var g = cv.getContext('2d'); g.setTransform(N / 100, 0, 0, N / 100, N / 2, N / 2); g.fillStyle = color;
      def.items.forEach(function (p) { var dd = itemD(p); if (!dd) return; g.globalAlpha = p.o == null ? 1 : p.o; g.fill(new Path2D(dd), p.t === 'f' ? 'evenodd' : 'nonzero'); });
      return (stampCache[key] = { cv: cv, def: def });
    }
    function stampTips(d, from, cx) { // stamps along the line from distance `from`, as tipSvg places them
      var lctx = cx || liveCtx();
      var it = d.stroke, def = d.tip.def, tla = def.spt && it.f && tlOk(it) ? it.tl : null, w = widthOf(it), sp = Math.max(0.05, def.sp || 0.25) * w, A = along(it.p, tla), pm = def.pm || 'size', LV = 10;
      lctx.setTransform(d.m[0], d.m[1], d.m[2], d.m[3], d.m[4], d.m[5]);
      var s = from, step = sp;
      for (; s <= A.len + 0.01; s += step) {
        var q = A.at(s), pr = it.f ? q[4] : 0.5, ang = def.rot ? Math.atan2(q[3], q[2]) : 0;
        step = def.spp && it.f ? sp * (1.9 - 1.6 * Math.max(0, Math.min(1, pr))) : sp;
        if (tla) step *= tiltGap(q[5]);
        var k = w * (pm !== 'reveal' && it.f ? 0.45 + 1.1 * pr : 1);
        lctx.save(); lctx.translate(q[0], q[1]); if (ang) lctx.rotate(ang); lctx.scale(k / 100, k / 100);
        if (pm !== 'size') { var lv = Math.max(1, Math.min(LV, Math.round((0.15 + 0.85 * (it.f ? pr : 1)) * LV))); lctx.beginPath(); lctx.arc(0, 0, 50 * lv / LV, 0, Math.PI * 2); lctx.clip(); }
        lctx.drawImage(d.tip.cv, -50, -50, 100, 100); lctx.restore();
        if (A.len === 0) { s += step; break; }
      }
      return s;
    }
    function dropLiveSvg(d) { if (d && d.liveEl) { d.liveEl.remove(); d.liveEl = null; } }
    function clearLive() { lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, live.width, live.height); live.style.display = 'none'; }
    function drawLive() {
      liveRaf = 0;
      var d = drag; if (!d || !d.stroke) return;
      var it = d.stroke, pts = d.pred && d.pred.length ? it.p.concat(d.pred) : it.p;
      var mm = G ? G.mirrorMaps() : []; // (3.85) the mirror line: the copies are drawn along
      if (d.svgLive) {
        var g = groupOf(d.layer); if (!g) return;
        if (!d.liveEl) { d.liveEl = document.createElementNS('http://www.w3.org/2000/svg', 'g'); d.liveEl.setAttribute('class', 'ink-livesvg'); g.appendChild(d.liveEl); }
        d.liveEl.innerHTML = itemSvg1(Object.assign({}, it, { id: 'live' + it.id, p: pts.length > 1 ? pts : pts.concat([[pts[0][0] + 0.4, pts[0][1] + 0.4].concat(pts[0].slice(2))]) }));
        if (mm.length) { var one = d.liveEl.innerHTML; mm.forEach(function (m) { d.liveEl.insertAdjacentHTML('beforeend', '<g transform="matrix(' + m.join(' ') + ')">' + one + '</g>'); }); }
        return;
      }
      if (d.tip) {
        if (d.snap || it.p.length < d.tipN) { lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, live.width, live.height); d.tipAt = 0; } // a clean shape: stamp it afresh
        d.tipN = it.p.length;
        var tip0 = d.tipAt; d.tipAt = stampTips(d, tip0);
        mm.forEach(function (m) { stampTips({ stroke: it, tip: d.tip, m: matMul(d.m, m) }, tip0); });
        live.style.display = '';
        return;
      }
      var out = outline(it, pts, false);
      clearLive();
      if (!out.length) return;
      lctx.setTransform(d.m[0], d.m[1], d.m[2], d.m[3], d.m[4], d.m[5]);
      lctx.beginPath(); lctx.moveTo(out[0][0], out[0][1]);
      for (var i = 1; i < out.length; i++) lctx.lineTo(out[i][0], out[i][1]);
      lctx.closePath();
      lctx.globalAlpha = d.alpha; lctx.fillStyle = d.grain || d.color; lctx.fill();
      if (it.dk) dkPaint(lctx, { dk: it.dk, b: it.b, s: it.s, p: pts }, null, d.color); // (3.49, #176) the shades, as the line is drawn
      mm.forEach(function (m) { // (3.85)
        var q = matMul(d.m, m); lctx.setTransform(q[0], q[1], q[2], q[3], q[4], q[5]);
        lctx.beginPath(); lctx.moveTo(out[0][0], out[0][1]); for (var j = 1; j < out.length; j++) lctx.lineTo(out[j][0], out[j][1]);
        lctx.closePath(); lctx.globalAlpha = d.alpha; lctx.fillStyle = d.grain || d.color; lctx.fill();
        if (it.dk) dkPaint(lctx, { dk: it.dk, b: it.b, s: it.s, p: pts }, null, d.color);
      });
      live.style.display = '';
    }
    function matMul(a, b) { return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]; }
    function liveSoon() { if (!liveRaf) liveRaf = requestAnimationFrame(drawLive); }

    // ---- (3.38) The page as a picture while it is moved, zoomed or turned ----
    // Painting thousands of lines again for every frame of a pan was the main cost on slower tablets. When the view
    // starts to change on a busy page, what is on screen (and a screen's worth around it) is drawn once into a canvas
    // that sits where the drawing is and moves with the page; the drawing itself is hidden until the view has been
    // still for a moment. Things a canvas can't show the same (text art, shapes, live windows, clipping layers) keep
    // the page as it is. Zooming may look a little soft until the page is drawn sharp again.
    var PIC = { el: null, ctx: null, R: null, k: 0, t: 0, at: 0, off: !pictureAuto() };
    var PIC_MIN = 250; // things on the page before the picture is used
    var picImgs = {}, picPats = {};
    function picCount() { var n = 0; for (var i = 0; i < layers.length; i++) if (layers[i].vis) n += layers[i].items.length; return n; }
    function picImage(url) { // a loaded picture for a canvas, or null (asked for, ready next time)
      var im = picImgs[url];
      if (!im) { im = picImgs[url] = new Image(); im.decoding = 'async'; im.src = url; }
      return im.complete && im.naturalWidth ? im : null;
    }
    function picPattern(ctx, it) {
      var d = DEFS[it.pt], url = d && tileUrl(d, it.pc); if (!url) return null;
      var im = picImage(url); if (!im) return null;
      var sz = (d.sz || 48) * (it.ps || 1), per = sz * Math.max(1, it.pd || 1), key = url + '|' + per.toFixed(1) + '|' + sz.toFixed(1);
      var T = picPats[key];
      if (!T) { // one repeat, the tile at its size with the gap around it, 128 px for `per` page units
        var N = 128, cv = document.createElement('canvas'); cv.width = cv.height = N;
        cv.getContext('2d').drawImage(im, 0, 0, N * sz / per, N * sz / per);
        T = picPats[key] = { cv: cv, per: per, N: N };
      }
      var pat = ctx.createPattern(T.cv, 'repeat');
      if (pat.setTransform && window.DOMMatrix) pat.setTransform(new DOMMatrix().rotate(it.pr || 0).scale(T.per / T.N));
      return pat;
    }
    function picPaths(it) {
      var sh = !cache.has(it) && abSrc.get(it), P0 = sh && !picPathC.has(it) && picPaths(sh[0]); // (3.52) moved with an artboard: the old path, shifted
      if (P0 && window.DOMMatrix && P0.addPath) { var Ps = new Path2D(); Ps.addPath(P0, new DOMMatrix().translate(sh[1], sh[2])); picPathC.set(it, Ps); return Ps; }
      var d = itemD(it); if (!d) return null; var P = picPathC.get(it); if (!P) { P = new Path2D(d); picPathC.set(it, P); } return P; }
    var picPathC = new WeakMap();
    function picDraw(ctx, m, R) { // false: something here can't be shown as a picture
      var x0 = R.x, y0 = R.y, x1 = R.x + R.w, y1 = R.y + R.h, inkC = inkColor('ink'), ink0 = inkC;
      for (var li = 0; li < layers.length; li++) {
        var l = layers[li]; if (!l.vis || !l.items.length) continue;
        if (l.clip && li > 0) return false;
        var lop = l.op == null ? 1 : l.op, lb = l.blend && l.blend !== 'normal' ? l.blend : '';
        for (var i = 0; i < l.items.length; i++) {
          var it = l.items[i], bx = it.fx ? effBox(it) : itemBox(it);
          if (!bx || bx.x > x1 || bx.y > y1 || bx.x + bx.w < x0 || bx.y + bx.h < y0) continue;
          if (it.t === 'x' || it.t === 'b' || (it.t === 'i' && it.mk && it.mk !== 'pdf')) return false;
          if ((it.mi && CLIPSH[it.mi]) || (it.mh && CLIPSH[it.id]) || (it.ab && CLIPAB[it.ab])) return false; // (3.65) masks and clipping artboards: drawn as the page
          inkC = inkOwn(it) ? INKD : ink0; ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
          ctx.globalAlpha = (it.o == null ? 1 : it.o) * (it.co || 1) * lop;
          var B = BRUSH[it.b] || {};
          ctx.globalCompositeOperation = B.blend || lb || 'source-over';
          if (it.fx && effOf(it)) { if (!effPic(it, effOf(it))) return false; if (effCanvas(ctx, it, lop)) continue; ctx.globalAlpha = (it.o == null ? 1 : it.o) * (it.co || 1) * lop; } // (3.87)
          if (it.t === 'i') {
            var u = imageUrl(it.src), im = u && picImage(u); if (!im) continue;
            ctx.translate(it.x, it.y); if (it.r) ctx.rotate(it.r); ctx.drawImage(im, 0, 0, it.w, it.h); continue;
          }
          var col = it.c && it.c !== 'ink' ? it.c : inkC, def = it.cs && DEFS[it.cs];
          if (vsOf(it)) { var fcv = it.vs.fc; vecCanvas(ctx, it, col, fcv && fcv !== 'ink' ? fcv : inkC, (it.co || 1) * lop, function (c) { return c && c !== 'ink' ? c : inkC; }); continue; } // (3.66; 3.69 gradients)
          if (def && def.k !== 'line' && it.p && it.p.length) { stampTips({ stroke: it, tip: tipStamp(def, col), m: m }, 0, ctx); continue; }
          var P = picPaths(it); if (!P) continue;
          if (it.t === 'f' && it.pt && DEFS[it.pt]) { var pat = picPattern(ctx, it); ctx.fillStyle = pat || col; if (!pat) ctx.globalAlpha *= 0.3; }
          else if (B.grain) ctx.fillStyle = picGrain(ctx, col);
          else ctx.fillStyle = col;
          if (hasFade(it)) ctx.globalAlpha *= 0.75;
          ctx.fill(P, it.t === 'f' ? 'evenodd' : 'nonzero');
          if (it.dk && it.t === 's' && it.p) dkPaint(ctx, it, P, col); // (3.49, #176)
        }
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      return true;
    }
    var picGrains = {};
    function picGrain(ctx, col) {
      if (picGrains[col]) return picGrains[col];
      var t = grainTile(), N = t.canvas.width, cv = document.createElement('canvas'); cv.width = cv.height = N;
      var g = cv.getContext('2d'); g.drawImage(t.canvas, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, N, N);
      var pat = ctx.createPattern(cv, 'repeat');
      if (pat.setTransform && window.DOMMatrix) pat.setTransform(new DOMMatrix().scale(GRAIN_U / N));
      return (picGrains[col] = pat);
    }
    // (3.48.0, #175) Hidden with opacity, not visibility: visibility passes down to every line, so the browser worked out the
    // style of all of them (about 80 ms on a 1,320-line page, CPU 4x) each time the picture came and went during a pan.
    // The slices take no pointer events either way.
    function picShow(on) { slices.forEach(function (e) { e.style.opacity = on ? '0' : ''; }); }
    function picMake() { // draws the picture for the view now; false if the page can't be a picture
      var V = o.view && o.view(); if (!V) return false;
      var R = picRect(V), dpr = Math.min(1.5, window.devicePixelRatio || 1), k = picK(R, dpr);
      var W = Math.max(1, Math.round(R.w * k)), H = Math.max(1, Math.round(R.h * k));
      if (!PIC.el) { PIC.el = document.createElement('canvas'); PIC.el.className = 'ink-pic'; PIC.ctx = PIC.el.getContext('2d'); }
      var cv = PIC.el, ctx = PIC.ctx;
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; } else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); }
      if (!picDraw(ctx, [k, 0, 0, k, -R.x * k, -R.y * k], R)) return false;
      cv.style.left = (R.x + M) + 'px'; cv.style.top = (R.y + M) + 'px'; cv.style.width = R.w + 'px'; cv.style.height = R.h + 'px';
      if (cv.parentNode !== stage) stage.insertBefore(cv, slices[0]);
      PIC.R = R; PIC.k = k / dpr; PIC.at = performance.now();
      return true;
    }
    function picRect(V) { return { x: V.x - V.w * 0.4, y: V.y - V.h * 0.4, w: V.w * 1.8, h: V.h * 1.8 }; }
    function picK(R, dpr) { // the picture's pixels per page unit: the zoom, kept within what a tablet's graphics chip handles well
      var MAXP = 3e6, MAXS = 4096;
      return Math.min(Z() * dpr, MAXS / R.w, MAXS / R.h, Math.sqrt(MAXP / (R.w * R.h)));
    }
    function picEnd() {
      clearTimeout(PIC.t); PIC.t = 0;
      if (!PIC.R) return;
      PIC.R = null; picShow(false);
      if (PIC.el && PIC.el.parentNode) PIC.el.remove();
    }
    // (3.44.4, #175) A busy page that can't be a picture (picture off, or text art, shapes, live windows, clipping layers
    // on it) is its own layer for the graphics chip while the view moves: the chip only moves, turns and scales what it
    // already has, instead of every line being drawn again on every frame. A moment after the view stops, the page is
    // drawn sharp at its new zoom, as before. (Not used with the picture: there it measured no better.) Small pages: as before.
    var movT = 0;
    function moving() {
      if (picCount() < PIC_MIN) return;
      clearTimeout(movT); movT = setTimeout(function () { PIC.no = false; }, 300); // (3.97.6) the layer itself: liftView in canvas.js, for every page
    }
    function picView() {
      if (drag || editing) { picEnd(); return; }
      if (PIC.off) { picEnd(); moving(); return; }
      if (!PIC.R) {
        if (picCount() < PIC_MIN) return;
        // (3.44.4) a page that can't be a picture is tried once per move, not on every frame (each try drew lines up to the one it can't show)
        if (PIC.no || !picMake()) { PIC.no = true; picEnd(); moving(); return; }
        picShow(true);
      } else {
        var V = o.view && o.view(), R = PIC.R, z = Z();
        var out = V && (V.x < R.x || V.y < R.y || V.x + V.w > R.x + R.w || V.y + V.h > R.y + R.h);
        // (3.44.4, #175) "Too soft for this zoom" only counts if a new picture could be sharper: with a big view (zoomed out,
        // or turned) the size limit keeps it soft, and it was made again every quarter second all through a pan, each
        // time drawing every line on the page (on a 1,300-line page at 38%, turned).
        var dpr = Math.min(1.5, window.devicePixelRatio || 1), soft = z > PIC.k * 1.8 && V && picK(picRect(V), dpr) / dpr > PIC.k * 1.25;
        if ((out || soft || z < PIC.k / 2.2) && performance.now() - PIC.at > 250) { if (!picMake()) { picEnd(); return; } }
      }
      clearTimeout(PIC.t); PIC.t = setTimeout(picEnd, 240);
    }
    self.pictureOn = function () { return !PIC.off; };
    self.picture = function (on) { PIC.off = !on; PIC.no = false; if (!on) picEnd(); };

    // ---- Overlay: lasso line, tool circle, selection frame and handles ----
    var cursor = null, uiRaf = 0, uiLast = null;
    function uiSoon() { if (!uiRaf) uiRaf = requestAnimationFrame(function () { uiRaf = 0; drawUi(); }); }
    self.drawUi = function () { drawUi(); };
    function drawUi() {
      uiZ = o.zoomUi ? o.zoomUi() : 0; try { drawPage(); } finally { uiZ = 0; } // (3.97.6, #341) kept while the page moves
      mvNums(); placeBar(); abPlaceBar(); placeNodeBar(); mirPlace(); glPlace();
    }
    function drawPage() {
      var h = '', k = 1 / Z(), fillLp = null;
      if (drag && drag.lasso && drag.lasso.length > 1) {
        var lp = 'M' + drag.lasso.map(function (q) { return (q[0] + M) + ' ' + (q[1] + M); }).join('L');
        // Drawing a filled shape (like Concepts): the colour fills in as the outline is drawn.
        // With a pattern, the pattern shows as the shape is drawn (before 3.18 only once the pen was lifted).
        if (drag.fillShape) { fillLp = lp + 'Z'; if (G) G.mirrorMaps().forEach(function (m) { fillLp += 'M' + drag.lasso.map(function (q) { var w = matPt(m, q); return (w[0] + M) + ' ' + (w[1] + M); }).join('L') + 'Z'; }); } // (3.70, #59/#60) drawn in its own layer (fillPreview); (3.85) with its mirror copies
        else h += '<path d="' + lp + '" fill="none" stroke="var(--accent)" stroke-width="' + 1.5 * k + '" stroke-dasharray="' + 5 * k + ' ' + 4 * k + '"/>';
      }
      if (cursor) h += '<circle cx="' + (cursor[0] + M) + '" cy="' + (cursor[1] + M) + '" r="' + cursor[2] + '" fill="none" stroke="var(--muted)" stroke-width="' + k + '" stroke-dasharray="' + 3 * k + ' ' + 3 * k + '"/>';
      if (sel && sel.warp && sel.quad) { // Distort: four corners (perspective) and four sides (skew / shear)
        var Q = sel.quad.map(function (q) { return [q[0] + M, q[1] + M]; });
        h += '<path d="M' + Q.map(function (q) { return q[0] + ' ' + q[1]; }).join('L') + 'Z" fill="none" stroke="var(--accent)" stroke-width="' + 1.5 * k + '" stroke-dasharray="' + 6 * k + ' ' + 4 * k + '"/>';
        Q.forEach(function (q) { h += '<rect x="' + (q[0] - 8 * k) + '" y="' + (q[1] - 8 * k) + '" width="' + 16 * k + '" height="' + 16 * k + '" rx="' + 3 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>'; });
        Q.forEach(function (q, i) { var n = Q[(i + 1) % 4], mx = (q[0] + n[0]) / 2, my = (q[1] + n[1]) / 2; h += '<circle cx="' + mx + '" cy="' + my + '" r="' + 6 * k + '" fill="var(--accent)"/>'; });
      } else if (sel && sel.crop && sel.items[0]) {
        h += cropSvg();
      } else if (sel && sel.box) {
        var tb = sel.tb, b = tb || sel.box, pd = 6 * k, x = b.x + M - pd, y = b.y + M - pd, w = b.w + 2 * pd, hh = b.h + 2 * pd, bare = !!drag && drag.live && drag.kind === 'move' && drag.far; // (3.94) turned with the thing; while it moves the handles step aside
        if (tb) h += '<g transform="translate(' + M + ' ' + M + ') rotate(' + tb.a * 180 / Math.PI + ') translate(' + -M + ' ' + -M + ')">';
        h += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + hh + '" fill="none" stroke="var(--accent)" stroke-width="' + 1.5 * k + '" stroke-dasharray="' + 6 * k + ' ' + 4 * k + '" rx="' + 6 * k + '"/>' + (bare ? '' :
          '<line x1="' + (x + w / 2) + '" y1="' + y + '" x2="' + (x + w / 2) + '" y2="' + (y - 22 * k) + '" stroke="var(--accent)" stroke-width="' + 1.5 * k + '"/>' +
          '<circle cx="' + (x + w / 2) + '" cy="' + (y - 28 * k) + '" r="' + 8 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>' +
          '<rect x="' + (x + w - 9 * k) + '" y="' + (y + hh - 9 * k) + '" width="' + 18 * k + '" height="' + 18 * k + '" rx="' + 4 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>' +
          (fourCorners(b) ? [[x, y], [x + w, y], [x, y + hh]].map(function (q) { return '<rect x="' + (q[0] - 7 * k) + '" y="' + (q[1] - 7 * k) + '" width="' + 14 * k + '" height="' + 14 * k + '" rx="' + 4 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>'; }).join('') : ''));
        // Side handles: stretch or squash in one direction (the corner keeps the proportions).
        if (!bare) [[x, y + hh / 2, 1], [x + w, y + hh / 2, 1], [x + w / 2, y, 0], [x + w / 2, y + hh, 0]].forEach(function (q) {
          var a = q[2] ? 6 * k : 14 * k, bb = q[2] ? 14 * k : 6 * k;
          h += '<rect x="' + (q[0] - a / 2) + '" y="' + (q[1] - bb / 2) + '" width="' + a + '" height="' + bb + '" rx="' + 3 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 1.6 * k + '"/>';
        });
        if (tb) h += '</g>';
      }
      if (sel && sel.box && !sel.crop && !sel.warp && clipAny) { // (3.65, #148) something picked inside a mask: the mask's edge shows faintly
        var mkSeen = {};
        sel.items.forEach(function (it) {
          if (!it.mi || !CLIPSH[it.mi] || mkSeen[it.mi]) return; mkSeen[it.mi] = 1;
          if (sel.items.some(function (x) { return x.id === it.mi; })) return;
          var ms = itemById(it.mi); if (!canMask(ms)) return;
          h += '<path d="' + maskGeo(ms) + '" transform="translate(' + M + ' ' + M + ')" fill="none" stroke="var(--accent)" stroke-opacity=".75" stroke-width="' + 1.2 * k + '" stroke-dasharray="' + 2 * k + ' ' + 3 * k + '"/>';
        });
      }
      if (sel && sel.box && !bare) h += rcSvg() + effSvg(); // (3.85) corner dots, (3.87) the shadow's handles
      h = glSvg() + h; // (3.87) guide lines, under the rest
      if (G && G.mirror()) h += mirGhost(); // (3.85)
      if (tool === 'curve') h += curveUi();
      if (tool === 'vector') h += vectorUi(); // (3.64)
      h += snapSvg() + mvSvg(); // (3.68), (3.94) distances and degrees
      if (offPrev && sel && sel.bm === 'offset') h += '<path transform="translate(' + M + ' ' + M + ')" d="' + offPrev + '" fill="var(--accent)" fill-opacity=".12" fill-rule="evenodd" stroke="var(--accent)" stroke-width="' + 1.5 * k + '" stroke-dasharray="' + 5 * k + ' ' + 4 * k + '"/>'; // (3.69) Offset path, before it is made
      if (G) h += G.svg(Z(), M);
      h = abSvg() + h; // (3.52, #145) artboard edges under the rest of the overlay
      fillPreview(fillLp);
      if (h !== uiLast) { ui.innerHTML = h; uiLast = h; } // (3.44.4, #175) unchanged: not written again (this runs on every frame the view moves)
      abLabels(); abBgs();
    }
    // (3.48.0, #175) Only when the size really changes: setting the same width again still made the browser lay out every
    // line of the page at the next measurement (after each layer tap, stroke or undo on a busy page).
    function setWH(e, W, H) { if (e.getAttribute('width') !== String(W)) e.setAttribute('width', W); if (e.getAttribute('height') !== String(H)) e.setAttribute('height', H); }
    self.size = function (W, H) { sizeWH = [W, H]; setWH(ui, W, H); slices.forEach(function (e) { setWH(e, W, H); }); };
    self.topAnchor = topAnchor;

    // ---- Artboards (3.52, #145; 3.63, #238) ----
    // Frames on the page with a name. An artboard holds lines, fills, pictures, Text art, text boxes, paper and smaller
    // artboards (to any depth). (3.63) What belongs is recorded: each thing keeps the artboard it is in (items and text boxes
    // `ab`, artboards `p`). It changes only when an artboard is made or resized over things (framing takes in what lies inside,
    // from the same level, and lets go of what is left outside), when things are drawn, typed, pasted or dropped on it, or
    // dragged in or out. An artboard or paper put down or moved under things already there doesn't take them in. A thing
    // dragged onto it or put down joins the smallest artboard holding it: its middle inside (opt.artboard.m 'mid') or all of it
    // ('full'). A collective goes as one. Artboards from before 3.63 (no `v`) take what lies in them once, on opening.
    // (3.63, #238) Paper (sticky, card, sheet, cardboard) is an artboard with a paper look: its entry keeps the kind and colour
    // (st, sc), its own text box (tb) and that box's height (mh); the text box is the paper as drawn and grows with its text.
    // The edge is only drawn (nothing is cut off while drawing, which would cost speed); exporting crops to it.
    // Its outline (Artboard and Select tools) or its name label (any tool: hold, then drag) moves it with everything in it.
    var abSel = null, abMv = null, abLab = null;
    var abHostEl = document.createElement('div'); abHostEl.className = 'ab-labels'; stage.appendChild(abHostEl);
    var abBar = document.createElement('div'); abBar.className = 'abbar hidden'; (o.uiHost || stage).appendChild(abBar);
    var PAPER_NM = { sticky: 'Sticky', card: 'Card', sheet: 'Sheet', kraft: 'Cardboard' };
    var abSeenI = new Set(), abSeenB = new Set(); // (3.63) ids already on the page: anything else is new (drawn, typed, pasted)
    function abHost() { for (var i = 0; i < layers.length; i++) if (layers[i]._ab) return layers[i]; return layers[0]; }
    function abList() { var h = abHost(); return (h && h._ab) || []; }
    function abPut(list) { var h = abHost(); if (list.length) h._ab = list; else delete h._ab; }
    function abGet(id) { var l = abList(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
    // (3.90, #299) Locked: an artboard keeps `lk` in its own entry, paper on its text box (as plain text does). It can't be moved,
    // sized, changed or deleted by itself; what lies on an artboard is free, and it goes along when what it lies on moves.
    function abLk(a) { return !!a && !!(a.lk || a.tb && BX && BX.locked && BX.locked(a.tb)); }
    function abLkSay(a) { o.notice('\u201c' + abNm(a) + '\u201d is locked: tap its lock to open it.'); }
    function abWith(a, ch) { var c = {}, k; for (k in a) if (has(a, k)) c[k] = a[k]; for (k in ch) { if (ch[k] == null) delete c[k]; else c[k] = ch[k]; } return c; }
    // (3.88, #300) How deep each artboard lies: 1 at the top of the page. Any nesting on the page at all: its levels are told apart.
    var abLvOf = null, abLvs = {}, abNest = false;
    function abLevels() {
      var L = abList(); if (L === abLvOf) return abLvs; abLvOf = L; var m = abMap(), o = {}; abNest = false;
      function lv(a, n) { if (o[a.id]) return o[a.id]; var p = a.p && m[a.p]; if (p) abNest = true; return (o[a.id] = p && n < 60 ? lv(p, n + 1) + 1 : 1); }
      L.forEach(function (a) { lv(a, 0); }); return (abLvs = o);
    }
    function abHasIn() { abLevels(); if (abNest) return true; var m = null; return !!(BX && BX.list) && abList().length > 0 && BX.list().some(function (b) { return b.ab && (m = m || abMap())[b.ab]; }); }
    function abShades() { // the artboards that get their level's shade: not paper, none with a background, none on one
      if (!abHasIn()) return []; var m = abMap(), lv = abLevels(); return abList().filter(function (a) { for (var x = a, n = 0; x && n++ < 60; x = x.p && m[x.p]) if (bgOk(x.bg)) return false; return !a.tb; }).sort(function (a, b) { return lv[a.id] - lv[b.id]; });
    }
    function abTool() { return tool === 'artboard' || tool === 'lasso'; } // (3.63) an artboard picked in Select shows its handles and bar too
    function abNm(a) { return a.n || (a.st ? PAPER_NM[a.st] || 'Paper' : 'Artboard'); }
    function abMap() { var m = {}; abList().forEach(function (a) { m[a.id] = a; }); return m; }
    function abTbs() { var m = {}; abList().forEach(function (a) { if (a.tb) m[a.tb] = a; }); return m; }
    // Where an artboard is: paper is where its card is drawn (it grows with the text on it).
    function abR(a) {
      if (a.tb && BX && BX.rect) { var r = BX.rect(a.tb); if (r) return { id: a.id, tb: a.tb, x: r.x, y: r.y, w: Math.max(r.w, a.w || 0), h: Math.max(r.h, a.mh || a.h || 0) }; } // (at least its paper size: a card just added isn't drawn at its size yet)
      return a;
    }
    function abHolds(a, r, full) {
      if (full) return r.x >= a.x - 0.01 && r.y >= a.y - 0.01 && r.x + r.w <= a.x + a.w + 0.01 && r.y + r.h <= a.y + a.h + 0.01;
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h;
    }
    // The smallest artboard holding a box (page coordinates), leaving out those in skip; with area, only bigger ones (an
    // artboard is held only by a bigger one, so artboards never hold each other). Equal sizes: the later one (on top).
    function abFit(r, skip, area) {
      var full = opt.artboard.m === 'full', best = null, ba = 0;
      abList().forEach(function (a) {
        if (skip && skip[a.id]) return;
        var R = abR(a), ar = R.w * R.h;
        if (area != null && ar <= area * 1.03) return; // (about the same size: neither holds the other, e.g. a duplicate laid over its original)
        if (!abHolds(R, r, full)) return;
        if (!best || ar <= ba) { best = a; ba = ar; }
      });
      return best;
    }
    // Where a text box counts as being: where its text starts (a box is often much wider than its text; Select reads it the
    // same way), or all of it when things belong only when all of them is inside.
    function abBoxR(id) { var r = BX.rect(id); if (!r) return null; return opt.artboard.m === 'full' ? r : { x: r.x + 12, y: r.y + Math.min(r.h / 2, 20), w: 0, h: 0 }; }
    function abSub(id) { // an artboard and every artboard inside it, to any depth
      var list = abList(), sub = {}, grew = true; sub[id] = 1;
      while (grew) { grew = false; list.forEach(function (a) { if (!sub[a.id] && a.p && sub[a.p]) { sub[a.id] = 1; grew = true; } }); }
      return sub;
    }
    function abParent(a) { var R = abR(a), w = abFit(R, abSub(a.id), R.w * R.h); return w ? w.id : null; }
    function abMembers(id) { // what moves (or goes) with this artboard: { items, boxes, abs (ids, itself first) }
      var list = abList(); if (!abGet(id)) return null;
      var sub = abSub(id), gIn = {}, tbs = {}, own = {};
      list.forEach(function (a) { if (a.tb) { tbs[a.tb] = 1; if (sub[a.id]) own[a.tb] = 1; } });
      var bl = BX && BX.list ? BX.list() : [];
      layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g && it.ab && sub[it.ab]) gIn[it.g] = 1; }); });
      bl.forEach(function (b) { if (b.g && b.ab && sub[b.ab] && !tbs[b.id]) gIn[b.g] = 1; });
      var items = [];
      layers.forEach(function (l) { l.items.forEach(function (it) { if ((it.ab && sub[it.ab]) || (it.g && gIn[it.g])) items.push(it); }); }); // (Founder, 5 Dec) locked and hidden layers too
      var boxes = bl.filter(function (b) { return own[b.id] || (!tbs[b.id] && ((b.ab && sub[b.ab]) || (b.g && gIn[b.g]))); }).map(function (b) { return b.id; });
      return { items: items, boxes: boxes, abs: [id].concat(list.filter(function (a) { return sub[a.id] && a.id !== id; }).map(function (a) { return a.id; })) };
    }
    // A new artboard for some items: each changed item is swapped for a copy (items are never changed in place: undo keeps the
    // old ones); the copy takes over the line already on the page, so nothing is drawn again.
    function abRetag(ch) {
      if (!ch.size) return 0;
      var map = null, n = 0;
      layers.forEach(function (l) {
        for (var i = 0; i < l.items.length; i++) {
          var it = l.items[i]; if (!ch.has(it)) continue;
          var v = ch.get(it) || null; if ((it.ab || null) === v) continue;
          n++;
          if (owned.has(it)) { if (v) it.ab = v; else delete it.ab; inkJSON.delete(it); continue; }
          var c = {}, k; for (k in it) if (has(it, k)) c[k] = it[k]; if (v) c.ab = v; else delete c.ab;
          l.items[i] = c;
          if (!map) { map = {}; Array.prototype.forEach.call(stage.querySelectorAll('svg.ink-layer g[data-l] > [data-i]'), function (nd) { map[nd.getAttribute('data-i')] = nd; }); }
          var nd = map[it.id]; if (nd && nodeItem.get(nd) === it && !CLIPAB[it.ab] === !CLIPAB[v] && !INKAB[it.ab] === !INKAB[v]) nodeItem.set(nd, c); // (3.65) onto or off a clipping artboard: drawn afresh
          var q = cache.get(it); if (q) cache.set(c, q); q = boxCache.get(it); if (q) boxCache.set(c, q); q = svgC.get(it); if (q) svgC.set(c, q); q = abSrc.get(it); if (q) abSrc.set(c, q);
          if (thumbOk.has(it)) thumbOk.add(c);
          if (sel) { var si = sel.items.indexOf(it); if (si > -1) sel.items[si] = c; }
        }
      });
      return n;
    }
    function abGroupBoxes(gs) { // the outline of each collective named in gs (its items and text boxes)
      var gb = {}, grow = function (g, r) { var q = gb[g]; if (!q) gb[g] = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }; else { q.x0 = Math.min(q.x0, r.x); q.y0 = Math.min(q.y0, r.y); q.x1 = Math.max(q.x1, r.x + r.w); q.y1 = Math.max(q.y1, r.y + r.h); } };
      layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g && gs[it.g]) grow(it.g, itemBox(it)); }); });
      if (BX && BX.list) BX.list().forEach(function (b) { if (b.g && gs[b.g]) { var r = BX.rect(b.id); if (r) grow(b.g, r); } });
      var out = {}; Object.keys(gb).forEach(function (g) { var q = gb[g]; out[g] = { x: q.x0, y: q.y0, w: q.x1 - q.x0, h: q.y1 - q.y0 }; });
      return out;
    }
    // Things put down (drawn, typed, pasted, dropped, dragged): each joins the smallest artboard it is in now.
    function abPlace(items, bids) {
      var ch = new Map(), gs = {}, tbs = abTbs(), any = abList().length > 0;
      var fit = function (r) { var w = any && r ? abFit(r) : null; return w ? w.id : null; };
      (items || []).forEach(function (it) { if (it.g) gs[it.g] = 1; else ch.set(it, fit(itemBox(it))); });
      (bids || []).forEach(function (id) { if (tbs[id] || !BX) return; var g = BX.groupOf(id); if (g) gs[g] = 1; else BX.setAb(id, fit(abBoxR(id))); });
      if (Object.keys(gs).length) {
        var gr = abGroupBoxes(gs), gw = {}; Object.keys(gs).forEach(function (g) { gw[g] = fit(gr[g]); });
        layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g && gs[it.g]) ch.set(it, gw[it.g]); }); });
        if (BX && BX.list) BX.list().forEach(function (b) { if (b.g && gs[b.g] && !tbs[b.id]) BX.setAb(b.id, gw[b.g]); });
      }
      abRetag(ch);
    }
    // Framing: an artboard made or resized over things takes in what lies inside it from its own level (its parent's things,
    // or things in no artboard) and lets go of what is left outside (back to its parent). Deeper things stay where they are.
    function abReframe(id) {
      var a = abGet(id); if (!a) return;
      var np = abParent(a); if ((a.p || null) !== np) { abPut(abList().map(function (b) { return b.id === id ? abWith(b, { p: np }) : b; })); a = abGet(id); }
      var R = abR(a), full = opt.artboard.m === 'full', area = R.w * R.h, M = abMap(), tbs = abTbs();
      var lvl = np, at = function (cur) { cur = cur && M[cur] ? cur : null; return cur === id || cur === lvl; };
      var pch = {};
      abList().forEach(function (b) {
        if (b.id === id || !at(b.p)) return;
        var RB = abR(b), want = RB.w * RB.h < area && abHolds(R, RB, full) ? id : lvl;
        if ((b.p && M[b.p] ? b.p : null) !== want) pch[b.id] = want;
      });
      if (Object.keys(pch).length) abPut(abList().map(function (b) { return has(pch, b.id) ? abWith(b, { p: pch[b.id] }) : b; }));
      var ch = new Map(), gs = {}, want = function (r) { return abHolds(R, r, full) ? id : lvl; };
      layers.forEach(function (l) { l.items.forEach(function (it) { if (!at(it.ab)) return; if (it.g) gs[it.g] = 1; else ch.set(it, want(itemBox(it))); }); });
      var bl = BX && BX.list ? BX.list() : [];
      bl.forEach(function (b) { if (tbs[b.id] || !at(b.ab)) return; if (b.g) gs[b.g] = 1; else { var r = abBoxR(b.id); if (r) BX.setAb(b.id, want(r)); } });
      if (Object.keys(gs).length) {
        var gr = abGroupBoxes(gs);
        layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g && gs[it.g] && at(it.ab)) ch.set(it, want(gr[it.g])); }); });
        bl.forEach(function (b) { if (b.g && gs[b.g] && !tbs[b.id] && at(b.ab)) BX.setAb(b.id, want(gr[b.g])); });
      }
      abRetag(ch);
    }
    // Artboards gone (lift: id → where its things go now): what was in them goes to the artboard around them.
    function abLift(lift) {
      var up = function (id) { var seen = 0; while (id && has(lift, id) && seen++ < 50) id = lift[id]; return id || null; };
      abPut(abList().filter(function (a) { return !has(lift, a.id); }).map(function (a) { return a.p && has(lift, a.p) ? abWith(a, { p: up(a.p) }) : a; }));
      var ch = new Map(); layers.forEach(function (l) { l.items.forEach(function (it) { if (it.ab && has(lift, it.ab)) ch.set(it, up(it.ab)); }); }); abRetag(ch);
      if (BX && BX.list) BX.list().forEach(function (b) { if (b.ab && has(lift, b.ab)) BX.setAb(b.id, up(b.ab)); });
    }
    // Paper on the page and its entries kept in step (the text box is the paper as drawn: moved, resized, recoloured or made
    // plain there, and new paper made by typing, the Paper tool, Duplicate or voice cards). Returns whether anything changed.
    function abPaperSync() {
      if (!BX || !BX.papers) return false;
      var list = abList(), byTb = abTbs(), have = {}, made = [], moved = [], sized = [], upd = {}, lift = {}, any = false;
      BX.papers().forEach(function (b) {
        have[b.id] = 1;
        var a = byTb[b.id];
        if (!a) {
          var nid = 'p' + b.id; while (abGet(nid) || made.some(function (m) { return m.id === nid; })) nid = uid('p');
          var na = { id: nid, x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h), tb: b.id, st: b.st, mh: Math.round(b.h), v: 2 }; if (b.sc) na.sc = b.sc;
          if (b.hs) na.hs = 1; made.push(na); return;
        }
        var ch = {}, n = 0;
        if (a.st !== b.st) { ch.st = b.st; n++; if (a.hs) ch.hs = null; }
        if ((a.sc || '') !== (b.sc || '')) { ch.sc = b.sc || null; n++; }
        if (Math.abs(a.x - b.x) > 0.05 || Math.abs(a.y - b.y) > 0.05) { ch.x = r1(b.x); ch.y = r1(b.y); n++; moved.push(a.id); }
        if (Math.abs(a.w - b.w) > 0.05 || Math.abs(a.h - b.h) > 0.05 || a.mh !== Math.round(b.h)) { ch.w = r1(b.w); ch.h = r1(b.h); ch.mh = Math.round(b.h); n++; sized.push(a.id); }
        if (!a.v) { ch.v = 2; }
        if (n) upd[a.id] = ch;
      });
      list.forEach(function (a) { if (a.tb && !have[a.tb]) lift[a.id] = a.p || null; }); // its text box is gone, or plain text again: the paper goes, what was on it stays
      if (Object.keys(upd).length) { abPut(abList().map(function (a) { return upd[a.id] ? abWith(a, upd[a.id]) : a; })); any = true; }
      if (Object.keys(lift).length) { abLift(lift); any = true; }
      if (made.length) {
        abPut(abList().concat(made)); any = true;
        var pm = {}; made.forEach(function (m) { pm[m.id] = abParent(m); }); // put down: it joins what it lies on, takes nothing in
        abPut(abList().map(function (a) { return has(pm, a.id) && pm[a.id] ? abWith(a, { p: pm[a.id] }) : a; }));
      }
      moved.forEach(function (id) { if (sized.indexOf(id) > -1) return; var a = abGet(id); if (!a) return; var np = abParent(a); if ((a.p || null) !== np) abPut(abList().map(function (b) { return b.id === id ? abWith(b, { p: np }) : b; })); });
      sized.forEach(function (id) { abReframe(id); });
      return any || moved.length > 0 || sized.length > 0;
    }
    // A moved copy of an item. Its drawn outline is the old one shifted, when asked for (abSrc; working it out again from the
    // points took seconds for a full artboard on a slower tablet); the rest is shared with the old item, which never changes (undo keeps it).
    function abShifted(it, dx, dy) {
      var c = {}, k; for (k in it) if (has(it, k)) c[k] = it[k];
      var mv = function (q) { var n = q.slice(); n[0] += dx; n[1] += dy; return n; };
      if (it.t === 'b') c.k = it.k.map(function (p) { return abShifted(p, dx, dy); });
      else if (boxy(it)) { c.x = it.x + dx; c.y = it.y + dy; }
      else if (it.t === 'f') c.d = it.d.map(function (ring) { return ring.map(mv); });
      else { if (it.p) c.p = it.p.map(mv); if (it.cv) { var cv = {}; for (k in it.cv) if (has(it.cv, k)) cv[k] = it.cv[k]; cv.c = it.cv.c.map(mv); c.cv = cv; } delete c.cva; }
      abSrc.set(c, [it, dx, dy]);
      var bb = boxCache.get(it); if (bb) boxCache.set(c, { x: bb.x + dx, y: bb.y + dy, w: bb.w, h: bb.h });
      return c;
    }
    // Moving: while the pen or finger moves, the lines only get a shift on screen (one attribute each) and text boxes follow;
    // the real positions are written once, when it lets go: one undo step.
    function abMoveStart(id, p) {
      var m = abMembers(id); if (!m) return null; if (abLk(abGet(id))) { abSel = id; drawUi(); abLkSay(abGet(id)); return null; }
      setSel(null); picEnd(); finishText();
      var map = {}, els = [];
      if (m.items.length) {
        Array.prototype.forEach.call(stage.querySelectorAll('svg.ink-layer g[data-l] > [data-i]'), function (n) { map[n.getAttribute('data-i')] = n; });
        m.items.forEach(function (it) { var n = map[it.id]; if (n) els.push([n, n.getAttribute('transform'), it]); });
      }
      abSel = id;
      var R0 = abR(abGet(id)), sk = {}; m.items.forEach(function (it) { sk[it.id] = 1; }); m.boxes.forEach(function (x) { sk['box:' + x] = 1; }); m.abs.forEach(function (x) { sk['ab:' + x] = 1; }); sk['ab:' + id] = 1; // (3.94) it catches and shows its distances too
      return (abMv = { b: R0, snapB: R0, skip: sk, abMove: id, start: p, m: m, els: els, br: m.boxes.map(function (bid) { return BX.rect(bid); }), dx: 0, dy: 0, far: false });
    }
    function abMoveTo(d, p) {
      var dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      if (!d.far && Math.hypot(dx, dy) < 3 / Z()) return;
      d.far = true; d.dx = dx; d.dy = dy; d.mv = [dx, dy];
      var tf = 'translate(' + dx.toFixed(2) + ' ' + dy.toFixed(2) + ')';
      for (var i = 0; i < d.els.length; i++) d.els[i][0].setAttribute('transform', d.els[i][1] ? tf + ' ' + d.els[i][1] : tf);
      d.m.boxes.forEach(function (bid, j) { var r = d.br[j]; if (r) BX.place(bid, r.x + dx, r.y + dy); });
      if (BX.follow) d.m.abs.forEach(function (x) { BX.follow(x); });
      drawUi();
    }
    function abUnshift(d) { d.els.forEach(function (e) { if (e[1]) e[0].setAttribute('transform', e[1]); else e[0].removeAttribute('transform'); }); }
    // On letting go, the lines already on the page stay there with their shift (marked data-abt) and now stand for the moved
    // items, so nothing is drawn again; a line drawn afresh later (changed, or the whole page redrawn) has no shift.
    function abMoveEnd(d) {
      abMv = null; snapHit = null; uiSoon();
      if (!d.far) { abUnshift(d); return false; }
      var pa0 = abGet(d.abMove); // (3.77) paper lands on whole pixels, what is on it with it: its text box is saved in whole pixels, so it could come back one pixel over
      if (pa0 && pa0.tb) abMoveTo(d, [d.start[0] + Math.round(pa0.x + d.dx) - pa0.x, d.start[1] + Math.round(pa0.y + d.dy) - pa0.y]);
      var dx = d.dx, dy = d.dy, moved = new Map(), ids = {}, tf = 'translate(' + dx.toFixed(2) + ' ' + dy.toFixed(2) + ')';
      d.m.items.forEach(function (it) { moved.set(it, null); });
      layers.forEach(function (l) { for (var i = 0; i < l.items.length; i++) { var it = l.items[i]; if (moved.has(it)) { var c = abShifted(it, dx, dy); moved.set(it, c); l.items[i] = c; } } });
      d.els.forEach(function (e) {
        var n = e[0], c = moved.get(e[2]);
        if (c && nodeItem.get(n) === e[2] && (e[1] == null || n.hasAttribute('data-abt')) && !n.hasAttribute('clip-path')) { /* (3.65) clipped things are drawn afresh (their clip moved with the shift) */ n.setAttribute('transform', e[1] ? tf + ' ' + e[1] : tf); n.setAttribute('data-abt', ''); nodeItem.set(n, c); }
        else { if (e[1]) n.setAttribute('transform', e[1]); else n.removeAttribute('transform'); if (c) staleItems.add(c); } // (its own turn or a picture: drawn afresh)
      });
      d.m.abs.forEach(function (x) { ids[x] = 1; });
      abPut(abList().map(function (a) { return ids[a.id] ? abWith(a, { x: a.x + dx, y: a.y + dy }) : a; }));
      var mv = abGet(d.abMove); if (mv) { var np = abParent(mv); if ((mv.p || null) !== np) abPut(abList().map(function (a) { return a.id === mv.id ? abWith(a, { p: np }) : a; })); } // (3.63) dragged in or out of another artboard; it takes nothing new in
      byHand([], [], d.abMove); render(); commit();
      return true;
    }
    function abMoveCancel(d) { abUnshift(d); d.m.boxes.forEach(function (bid, j) { var r = d.br[j]; if (r) BX.place(bid, r.x, r.y); }); abMv = null; snapHit = null; uiSoon(); }
    function abSized(d) {
      var a = d.a0, dx = d.cur[0] - d.start[0], dy = d.cur[1] - d.start[1], x0 = a.x, y0 = a.y, x1 = a.x + a.w, y1 = a.y + a.h, mn = 16 / Z();
      if (/w/.test(d.h)) x0 = Math.min(x1 - mn, x0 + dx); if (/e/.test(d.h)) x1 = Math.max(x0 + mn, x1 + dx);
      if (/n/.test(d.h)) y0 = Math.min(y1 - mn, y0 + dy); if (/s/.test(d.h)) y1 = Math.max(y0 + mn, y1 + dy);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    function abLive(a, sized) { // where an artboard is drawn now (while being moved or sized); sized: paper at its drawn size (read from the page, so only for one picked)
      var d = abMv; if (sized) a = abR(a);
      if (!d && a.tb && drag && drag.borig && sel && sel.boxes.indexOf(a.tb) > -1) return abR(a); // (3.92.1, #320) paper moved or sized with Select: its name goes along
      if (d && d.far && d.m.abs.indexOf(a.id) > -1) return sized && a.tb ? a : { x: a.x + d.dx, y: a.y + d.dy, w: a.w, h: a.h }; // (paper read from the page has moved already)
      if (drag && drag.abSize === a.id && drag.cur) return abSized(drag);
      return a;
    }
    function abHandles(a) { var x0 = a.x, y0 = a.y, x1 = a.x + a.w, y1 = a.y + a.h, mx = (x0 + x1) / 2, my = (y0 + y1) / 2; return [['nw', x0, y0], ['ne', x1, y0], ['se', x1, y1], ['sw', x0, y1], ['n', mx, y0], ['e', x1, my], ['s', mx, y1], ['w', x0, my]]; }
    function abHandleAt(p) {
      var a = abSel && abGet(abSel); if (!a || abLk(a)) return null;
      var hs = abHandles(abR(a)), R = 18 / Z();
      for (var i = 0; i < hs.length; i++) if (Math.hypot(p[0] - hs[i][1], p[1] - hs[i][2]) < R) return hs[i][0];
      return null;
    }
    function abEdgeAt(p) { // an artboard whose outline is under the pen (the smallest when several)
      var tol = 10 / Z(), best = null;
      abList().forEach(function (a) {
        a = abR(a);
        var inX = p[0] >= a.x - tol && p[0] <= a.x + a.w + tol, inY = p[1] >= a.y - tol && p[1] <= a.y + a.h + tol;
        var on = (inY && (Math.abs(p[0] - a.x) < tol || Math.abs(p[0] - a.x - a.w) < tol)) || (inX && (Math.abs(p[1] - a.y) < tol || Math.abs(p[1] - a.y - a.h) < tol));
        if (on && (!best || a.w * a.h < best.w * best.h)) best = a;
      });
      return best && abGet(best.id);
    }
    function abInside(p) { var best = null; abList().forEach(function (a0) { var a = abR(a0); if (p[0] >= a.x && p[0] <= a.x + a.w && p[1] >= a.y && p[1] <= a.y + a.h && (!best || a.w * a.h <= best.w * best.h)) best = a; }); return best && abGet(best.id); }
    function abName() { var used = {}; abList().forEach(function (a) { used[a.n] = 1; }); for (var n = abList().filter(function (a) { return !a.tb; }).length + 1; ; n++) if (!used['Artboard ' + n]) return 'Artboard ' + n; }
    function abSvg() {
      if (!abHostEl) return '';
      var list = abList(), k = 1 / Z(), h = '';
      list.forEach(function (a) {
        var on = a.id === abSel && abTool();
        if (a.tb && !on) return; // (3.63) paper is its own edge
        var r = abLive(a, a.tb);
        h += '<rect class="ab-edge" x="' + (r.x + M) + '" y="' + (r.y + M) + '" width="' + r.w + '" height="' + r.h + '" fill="none" stroke="' + (on ? 'var(--accent)' : 'var(--muted, #888)') + '" stroke-width="' + ((on ? 1.8 : 1.2) * k) + '"/>';
        if (on && !abMv && !abLk(a)) abHandles(r).forEach(function (q) {
          var s = q[0].length === 2 ? 12 * k : 9 * k;
          h += '<rect x="' + (q[1] + M - s / 2) + '" y="' + (q[2] + M - s / 2) + '" width="' + s + '" height="' + s + '" rx="' + 2 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 1.6 * k + '"/>';
        });
      });
      if (drag && drag.abNew && drag.far) {
        var x0 = Math.min(drag.abNew[0], drag.cur[0]), y0 = Math.min(drag.abNew[1], drag.cur[1]);
        h += '<rect x="' + (x0 + M) + '" y="' + (y0 + M) + '" width="' + Math.abs(drag.cur[0] - drag.abNew[0]) + '" height="' + Math.abs(drag.cur[1] - drag.abNew[1]) + '" fill="var(--accent)" fill-opacity=".05" stroke="var(--accent)" stroke-width="' + 1.5 * k + '" stroke-dasharray="' + 6 * k + ' ' + 4 * k + '"/>';
      }
      return h;
    }
    // (3.98, #342) Which names show (all, mine: only names he gave, pick: only of what is picked, never), and zoomed out: aside (as before),
    // short (first letters where the name has no room), page (as large as at 100%, smaller and larger with the page).
    var abNmP = { show: 'all', far: 'aside' };
    self.abNames = function (v) { abNmP = { show: v && v.show || 'all', far: v && v.far || 'aside' }; drawUi(); };
    function abMine(a) { return !!a.n && !(!a.tb && /^Artboard( \d+)?$/.test(a.n)); }
    function abPicked(a) { return a.id === abSel && abTool() && !(sel && tool === 'lasso') || !!a.tb && (!!sel && sel.boxes.indexOf(a.tb) > -1 || !!BX && !!BX.picked && BX.picked(a.tb)); }
    var abSeg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
    function abFirst(w, n) { return (abSeg ? Array.from(abSeg.segment(w), function (q) { return q.segment; }) : Array.from(w)).slice(0, n).join(''); }
    function abShort(nm) { // Autumn and winter: AW; one word: its first three letters
      var w = nm.split(/[\s\/,;:&+\-\u2013]+/).filter(Boolean), m = w.filter(function (x) { return !/^(and|or|of|the|a|an|to|in|on|for)$/i.test(x); }); if (m.length) w = m;
      return w.length > 1 ? w.slice(0, 3).map(function (x) { return abFirst(x, 1).toUpperCase(); }).join('') : abFirst(w[0] || nm, 3);
    }
    function abLabels() { // the name labels, the same size on screen at any zoom (but for \u201cpage\u201d); kept and changed in place (one being dragged keeps the pointer)
      if (!abHostEl) return;
      var z = abNmP.far === 'page' ? 1 : Math.max(0.02, Z()), shrt = abNmP.far === 'short', k = 1 / z, have = {}, kids = abHostEl.children, i, labs = [], lvs = abLevels(), nest = abHasIn();
      for (i = 0; i < kids.length; i++) have[kids[i].dataset.ab] = kids[i];
      abList().forEach(function (a) {
        var r = abLive(a), e = have[a.id], full = abNm(a), nm = full, on = a.id === abSel && abTool(); if (a.rb && !a.tb && o.ribAt) o.ribAt(a.id, r); // (3.110) its ribbon goes along while it is moved or sized
        if (abNmP.show !== 'all' && !(abLab && abLab.id === a.id) && (abNmP.show === 'never' || !(abNmP.show === 'mine' && abMine(a)) && !abPicked(a))) return; // (not shown: taken away below)
        delete have[a.id];
        var cut = shrt && !on && nm.length * (nest && !a.tb && lvs[a.id] === 1 ? 8.2 : 6.8) + 15 > r.w * z; if (cut) nm = abShort(nm); // no room for the whole name over its artboard
        if (!e) { e = document.createElement('button'); e.type = 'button'; e.className = 'ab-label'; e.dataset.ab = a.id; abHostEl.appendChild(e); }
        if (e._nm !== nm) { if (!e.firstChild) e.appendChild(document.createElement('span')); e.firstChild.textContent = nm; e.title = full + ': hold and drag to move it with everything on it'; e._nm = nm; e._w = 0; }
        if (e.classList.contains('on') !== on) e.classList.toggle('on', on);
        // (3.88, #300) in a page with levels: a bigger name for the top ones, a smaller one for each level below, none wider than
        // its artboard; far out, the names that say nothing (Sticky, Card) and those with no room step aside
        var lv = nest && !a.tb ? Math.min(3, lvs[a.id]) : 0, mw = nest && !(lv === 1) ? Math.max(24, r.w * z) : lv === 1 ? Math.max(110, r.w * z) : 0, off = nest && !on && (a.tb && !a.n && z < 0.5 || lv > 1 && r.w * z < (cut ? 20 : 34));
        if (e._lv !== lv) { e.classList.remove('l1', 'l2', 'l3'); if (lv) e.classList.add('l' + lv); e._lv = lv; e._w = 0; }
        if (!e._w && e._st) { e.removeAttribute('style'); e._st = ''; }
        labs.push({ e: e, x: r.x + M, y: r.y + M - (a.rb && o.ribUp ? o.ribUp(a) : 0), area: r.w * r.h, mw: mw, off: off, end: lv > 1 && !on ? r.x + M + r.w : 0, need: cut ? 16 : 24 });
      });
      // (#265) a name that would cover another moves along to its right; the bigger artboard's stays put
      labs.forEach(function (l) { if (!l.e._w) l.e._w = l.e.offsetWidth; l.w = l.mw ? Math.min(l.e._w, l.mw) : l.e._w; }); // measured once per name, before any is moved
      labs.sort(function (a, b) { return b.area - a.area; });
      labs.forEach(function (l, n) {
        for (var moved = true, t = 0; moved && t < 20; t++) {
          moved = false;
          for (var j = 0; j < n; j++) {
            var q = labs[j]; if (q.off || l.off) continue;
            if (Math.abs(q.y - l.y) < (l.end ? 20 : 22) * k && l.x < q.x + q.w * k && l.x + l.w * k > q.x) { l.x = q.x + (q.w + 4) * k; moved = true; }
          }
        }
        if (l.end && l.x + l.need * k > l.end) l.off = true; // no room left over its own artboard
        var st = 'left:' + l.x.toFixed(1) + 'px;top:' + l.y.toFixed(1) + 'px;transform:scale(' + k.toFixed(4) + ') translateY(-100%)' + (l.w < l.e._w ? ';max-width:' + l.w.toFixed(0) + 'px' : '') + (l.off ? ';visibility:hidden' : '');
        if (l.e._st !== st) { l.e.setAttribute('style', st); l.e._st = st; }
      });
      Object.keys(have).forEach(function (id) { if (!(abLab && abLab.el === have[id])) have[id].remove(); });
    }
    // ---- (3.87) An artboard's own background (`bg`: a colour, or a gradient as on a path), its exact size ----
    // Backgrounds lie under everything on the page, bigger artboards first. Older versions keep `bg` and don't show it.
    var abBgEl = document.createElement('div'); abBgEl.className = 'ab-bgs'; stage.insertBefore(abBgEl, stage.firstChild);
    var abBgLast = '';
    function abBgs() {
      var L = abBgList(layers).map(function (a) { var r = abLive(a); return { r: r, bg: a.bg, id: a.id }; }); // (moved or sized just now: where it is drawn)
      var h = L.map(function (q) { return '<div data-a="' + q.id + '" style="left:' + (q.r.x + M).toFixed(1) + 'px;top:' + (q.r.y + M).toFixed(1) + 'px;width:' + q.r.w.toFixed(1) + 'px;height:' + q.r.h.toFixed(1) + 'px;background:' + bgCss(q.bg) + '"></div>'; }).join('') +
        abShades().map(function (a) { var r = abLive(a); return '<div class="sh" data-a="' + a.id + '" style="left:' + (r.x + M).toFixed(1) + 'px;top:' + (r.y + M).toFixed(1) + 'px;width:' + r.w.toFixed(1) + 'px;height:' + r.h.toFixed(1) + 'px"></div>'; }).join(''); // (3.88) one shade over the other: each level a little darker
      if (h !== abBgLast) { abBgEl.innerHTML = h; abBgLast = h; }
      var on = Object.keys(INKAB).length; if ((on || inkBx) && BX && BX.dark) { var bk = BX.list().filter(function (b) { return b.ab && INKAB[b.ab]; }).map(function (b) { return b.id; }); if (bk.join() !== inkBx) { inkBx = bk.join(); BX.dark(bk); } } // text boxes on one
    }
    self.abPicked = function () { var a = abSel && abTool() ? abGet(abSel) : null; if (!a || abLk(a)) return null; var r = abR(a); return { id: a.id, n: abNm(a), x: r.x, y: r.y, w: r.w, h: r.h, paper: a.st || '', bg: a.bg || null }; };
    self.abSetBg = function (id, bg, live) { // live: a colour being dragged, not an undo step yet
      if (!abGet(id)) return; abPut(abList().map(function (a) { return a.id === id ? abWith(a, { bg: bgOk(bg) ? bg : null }) : a; })); if (inkSet()) render(); else drawUi(); if (!live) commit();
    };
    self.abSetSize = function (id, w, h, grow, quiet) { // its top left corner stays; grow: what is on it grows or shrinks along (in proportion, as far as both sides allow)
      var a = abGet(id); if (!a || a.tb || !(w > 0) || !(h > 0)) return false;
      w = Math.max(10, Math.min(20000, r1(w))); h = Math.max(10, Math.min(20000, r1(h))); if (w === a.w && h === a.h) return false;
      var k = Math.min(w / a.w, h / a.h);
      if (grow && Math.abs(k - 1) > 1e-6) {
        var m = abMembers(id), keep = sel, kd = drag, inn = {}; m.abs.forEach(function (x) { if (x !== id) inn[x] = 1; });
        if (m.items.length || m.boxes.length) {
          sel = { items: m.items.slice(), boxes: m.boxes.slice(), box: { x: a.x, y: a.y, w: a.w, h: a.h } };
          try { startTransform('scale', [a.x + a.w, a.y + a.h]); drag.tl = [a.x, a.y]; applyTransform([a.x + a.w * k, a.y + a.h * k]); } finally { drag = kd; sel = keep; }
          flushPatch(); // (after the pick is back as it was: the overlay is drawn with it)
        }
        abPut(abList().map(function (b) { return inn[b.id] && !b.tb ? abWith(b, { x: r1(a.x + (b.x - a.x) * k), y: r1(a.y + (b.y - a.y) * k), w: Math.max(1, r1(b.w * k)), h: Math.max(1, r1(b.h * k)) }) : b; })); abPaperSync();
      }
      abPut(abList().map(function (b) { return b.id === id ? abWith(b, { w: w, h: h, hs: 1 }) : b; }));
      if (quiet) return true; // (3.90) from Nest: what is on it stays its own, linDone draws and saves
      if (!grow) abReframe(id); // over things it takes them in, as when its corner is dragged
      if (sel) setSel(null); abSel = id; render(); commit(); return true;
    };
    var abNext = null; // a ready size chosen with no artboard picked: the next tap puts one there
    self.abArm = function (s) { abNext = s || null; }; self.abArmed = function () { return abNext; };
    var abSelWas = null, abRail = null, abRailAt = 0;
    function abSides(W) { // (3.87) how far the bar may go left and right: clear of the tool rail
      var now = performance.now(); if (abRail && now - abRailAt < 400) return abRail; abRailAt = now;
      // (3.106.4, #384) every bar that stands upright on the screen, not only the first tool rail (in a workspace that one is hidden)
      var hr = (o.uiHost || stage).getBoundingClientRect(); abRail = [8, W - 8];
      var clear = function (sel, i, j, narrow) {
        [].forEach.call(document.querySelectorAll(sel), function (e) {
          var r = e.getBoundingClientRect(); if (!r.width || !r.height || r.height <= r.width || (narrow && r.width >= W / 3) || getComputedStyle(e).visibility === 'hidden') return;
          if (r.left - hr.left > W / 2) abRail[j] = Math.min(abRail[j], r.left - hr.left - 6); else abRail[i] = Math.max(abRail[i], r.right - hr.left + 6);
        });
      };
      clear('#tools:not(.hidden) .tool-row, .tl-wscol', 0, 1, true);
      abRail[2] = abRail[0]; abRail[3] = abRail[1]; clear('#tools.opts #penOpts .shelf[data-sh="0"]', 2, 3, true); // [2], [3]: clear of the tool's first shelf too
      return abRail;
    }
    function abPlaceBar() {
      if (!abBar) return;
      if (abSel !== abSelWas && !drag) { abSelWas = abSel; if (tool === 'artboard' && o.artboard) setTimeout(function () { if (tool === 'artboard') o.artboard('pick', { id: abSel }); }, 0); }
      var a = abSel && abTool() && !drag && !abMv ? abGet(abSel) : null;
      if (!a) { if (!abBar.classList.contains('hidden')) abBar.classList.add('hidden'); return; }
      if (!abBar.firstChild) abBar.innerHTML = '<button type="button" data-ab="name">Name</button><button type="button" data-ab="size">Size</button><button type="button" data-ab="bg"><i></i>Background</button><button type="button" data-ab="clip" aria-pressed="false" title="Show only what is inside its edge (the rest stays, hidden)">Clip contents</button><button type="button" data-ab="dup" title="A copy with everything on it: plain, or linked">Duplicate</button><button type="button" data-ab="lk" title="Locked: it can\'t be moved, sized, changed or deleted">Lock</button><button type="button" data-ab="rib" title="What this artboard is for, readable far out">Ribbon</button><button type="button" data-ab="bring" title="Cards of other notes that fit, or a new one">Bring in</button><button type="button" data-ab="present" title="Show the note as slides, from this one">Present</button><button type="button" data-ab="notes" title="What you want to say at this slide, only for you">Slide notes</button><button type="button" data-ab="export">Export</button><button type="button" data-ab="del">Delete artboard</button><button type="button" data-ab="delall">Delete with contents</button>';
      abBar.classList.remove('hidden');
      var cb = abBar.querySelector('[data-ab=clip]'), cp = String(!!a.cl); if (cb && cb.getAttribute('aria-pressed') !== cp) cb.setAttribute('aria-pressed', cp); // (3.65, #147)
      var dl = abBar.querySelector('[data-ab=del]'), dt = a.tb ? 'Delete ' + (PAPER_NM[a.st] || 'paper').toLowerCase() : 'Delete artboard'; if (dl.textContent !== dt) dl.textContent = dt; // (3.63) paper: its own text goes with it, what is on it stays
      var lb = abBar.querySelector('[data-ab=lk]'), lt = abLk(a) ? 'Unlock' : 'Lock'; if (lb.textContent !== lt) lb.textContent = lt; abBar.classList.toggle('lkd', lt === 'Unlock'); // (3.90)
      abBar.classList.toggle('paper', !!a.tb); var bi = abBar.querySelector('[data-ab=bg] i'), bs = 'background:' + (bgOk(a.bg) ? bgCss(a.bg) : 'none'); if (bi._s !== bs) { bi.setAttribute('style', bs); bi._s = bs; } // (3.87)
      a = abR(a);
      var hst = o.uiHost || stage, W = hst.clientWidth, H = hst.clientHeight;
      var cs = [o.toScreen(a.x, a.y), o.toScreen(a.x + a.w, a.y), o.toScreen(a.x + a.w, a.y + a.h), o.toScreen(a.x, a.y + a.h)];
      var xs = cs.map(function (q) { return q[0]; }), ys = cs.map(function (q) { return q[1]; });
      var sd = abSides(W).slice(2), mw = Math.min(520, sd[1] - sd[0]) + 'px'; if (abBar.style.maxWidth !== mw) abBar.style.maxWidth = mw;
      var bw = abBar.offsetWidth, bh = abBar.offsetHeight, x = (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2 - bw / 2, y = Math.max.apply(null, ys) + 14;
      if (y + bh > H - 8) y = Math.min.apply(null, ys) - bh - 40;
      if (y < 58) y = H - bh - 84; // (3.87) taller than the screen: at the bottom, not under the buttons at the top
      abBar.style.left = Math.max(sd[0], Math.min(sd[1] - bw, x)) + 'px'; abBar.style.top = Math.max(8, Math.min(H - bh - 8, y)) + 'px';
    }
    abBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    abBar.addEventListener('click', function (e) {
      var b = e.target.closest('button'), a = abSel && abGet(abSel); if (!b || !a) return;
      var k = b.dataset.ab;
      if (k === 'lk') { var was = abLk(a); self.linLock(a.id, !was); render(); commit(); o.notice(was ? 'Unlocked.' : 'Locked. Tap its lock to open it.'); return; } // (3.90)
      if (k === 'del' || k === 'delall') { self.abDelete(a.id, k === 'delall'); return; }
      if (k === 'clip') { abPut(abList().map(function (x) { return x.id === a.id ? abWith(x, { cl: a.cl ? null : 1 }) : x; })); render(); commit(); o.notice(a.cl ? 'Everything on it shows whole again.' : 'Clipped: only what is inside its edge shows. Drag things back in to see them.'); return; } // (3.65, #147)
      if (o.artboard) { var ar = abR(a); o.artboard(k, { id: a.id, n: abNm(a), x: ar.x, y: ar.y, w: ar.w, h: ar.h }, b); }
    });
    // The name label: with the Artboard, Paper and Select tools, a drag moves it at once (3.77, #264); with any other tool, hold it still a moment, then drag.
    // A tap picks it (and switches to the Artboard tool, for its handles and bar).
    abHostEl.addEventListener('pointerdown', function (e) {
      var b = e.target.closest('.ab-label'); if (!b || !o.toPage) return;
      if (o.labelDown && o.labelDown(e, abGet(b.dataset.ab))) { e.stopPropagation(); return; } // (3.63) Connect: a line starts here
      e.stopPropagation(); e.preventDefault();
      try { b.setPointerCapture(e.pointerId); } catch (x) {}
      var L = abLab = { id: b.dataset.ab, pid: e.pointerId, p0: o.toPage(e.clientX, e.clientY), sx: e.clientX, sy: e.clientY, held: tool === 'artboard' || tool === 'lasso' || !!(o.labelNow && o.labelNow()), slack: tool !== 'artboard' && e.pointerType === 'touch' ? 8 : 4, el: b, d: null, no: false };
      if (!L.held) L.timer = setTimeout(function () { if (abLab === L && !L.no) { L.held = true; b.classList.add('held'); if (navigator.vibrate) navigator.vibrate(15); } }, 350);
    });
    abHostEl.addEventListener('pointermove', function (e) {
      var L = abLab; if (!L || e.pointerId !== L.pid || L.no) return;
      if (!L.held) { if (Math.hypot(e.clientX - L.sx, e.clientY - L.sy) > 8) { L.no = true; clearTimeout(L.timer); } return; }
      var p = o.toPage(e.clientX, e.clientY);
      if (!L.d) { if (Math.hypot(e.clientX - L.sx, e.clientY - L.sy) < L.slack) return; L.d = abMoveStart(L.id, L.p0); if (!L.d) { L.no = true; return; } }
      abMoveTo(L.d, snapMove(L.d, p));
    });
    function abLabUp(e) {
      var L = abLab; if (!L || e.pointerId !== L.pid) return;
      abLab = null; clearTimeout(L.timer); L.el.classList.remove('held');
      if (L.d) { if (e.type === 'pointercancel') abMoveCancel(L.d); else abMoveEnd(L.d); drawUi(); return; }
      if (L.no || e.type !== 'pointerup') return;
      abSel = L.id; if (!abTool() && o.toTool) o.toTool('artboard'); if (tool === 'lasso') setSel(null); drawUi();
    }
    abHostEl.addEventListener('pointerup', abLabUp); abHostEl.addEventListener('pointercancel', abLabUp);
    function abDown(p, ev) {
      var hh = abHandleAt(p);
      if (hh) { var a0 = abR(abGet(abSel)); drag = { abSize: abSel, h: hh, a0: { x: a0.x, y: a0.y, w: a0.w, h: a0.h }, start: p, cur: null }; return true; }
      var ed = abEdgeAt(p);
      if (ed) { drag = { abPend: ed.id, start: p }; return true; }
      // A finger that moves the page (a pen is in use) moves it here too, except on an artboard's outline or handles.
      if (ev && ev.pointerType === 'touch' && o.fingerScrolls && o.fingerScrolls() && !abNext) return false; // (3.87: a ready size waits for a tap, a finger's too)
      drag = { abNew: p, cur: p, far: false }; return true;
    }
    function abMove(p) {
      var d = drag;
      if (d.abPend) { if (Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 4 / Z()) { var st = d.start, id = d.abPend, fromSel = d.fromSel; drag = abMoveStart(id, st); if (drag) { drag.fromSel = fromSel; abMoveTo(drag, snapMove(drag, p)); } } return true; }
      if (d.abMove) { abMoveTo(d, snapMove(d, p)); return true; }
      if (d.abSize || d.abNew) p = glPull(p); // (3.87)
      if (d.abSize) { d.cur = p; var sa = abGet(d.abSize); if (sa && sa.tb) { var sr = abSized(d); BX.place(sa.tb, sr.x, sr.y, sr.w, sr.h); } drawUi(); return true; } // (3.63) paper follows as it is sized
      if (d.abNew) { d.cur = p; if (!d.far && Math.hypot(p[0] - d.abNew[0], p[1] - d.abNew[1]) > 6 / Z()) d.far = true; drawUi(); return true; }
      return false;
    }
    function abUp(d) {
      if (d.abPend) { // (3.63, #238) a tap on the outline picks it with everything on it: paper in Select's pick, an artboard with its handles
        var pa = abGet(d.abPend);
        if (d.fromSel && pa && pa.tb) { abSel = null; setSel([], [pa.tb]); }
        else { if (d.fromSel) setSel(null); abSel = d.abPend; }
        drawUi(); return true;
      }
      if (d.abMove) { abMoveEnd(d); drawUi(); return true; }
      if (d.abSize) {
        if (d.cur) {
          var r = abSized(d), za = abGet(d.abSize), zc = { x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h) };
          if (za && za.tb) { BX.place(za.tb, r.x, r.y, r.w, r.h); var zb = BX.rect(za.tb); if (zb) { zc.w = r1(zb.w); zc.mh = Math.round(Math.max(60, r.h)); zc.h = zc.mh; } }
          if (Math.abs(r.h - d.a0.h) > 1 || Math.abs(r.w - d.a0.w) > 1) zc.hs = 1; // (3.97.2 the height of paper; 3.98 width too, and artboards)
          abPut(abList().map(function (a) { return a.id === d.abSize ? abWith(a, zc) : a; }));
          abReframe(d.abSize); commit(); // (3.63, #238) resizing over things takes them in, and lets go of what is left outside
        }
        drawUi(); return true;
      }
      if (d.abNew) {
        if (d.far) {
          var x0 = Math.min(d.abNew[0], d.cur[0]), y0 = Math.min(d.abNew[1], d.cur[1]), w = Math.abs(d.cur[0] - d.abNew[0]), h = Math.abs(d.cur[1] - d.abNew[1]);
          if (w > 12 / Z() && h > 12 / Z()) { var na = { id: uid('a'), n: abName(), x: r1(x0), y: r1(y0), w: Math.max(0.1, r1(w)), h: Math.max(0.1, r1(h)), v: 2 }; abPut(abList().concat([na])); abReframe(na.id); abSel = na.id; commit(); } // (3.63) framing takes in what lies inside
        } else if (abNext) { // (3.87) a ready size: its top left corner where you tap
          var nx = abNext, an = { id: uid('a'), n: abName(), x: r1(d.abNew[0]), y: r1(d.abNew[1]), w: nx[0], h: nx[1], v: 2 }; abNext = null; abPut(abList().concat([an])); abReframe(an.id); abSel = an.id; commit(); if (o.artboard) o.artboard('made', { id: an.id });
        } else { var ins = abInside(d.abNew); abSel = ins ? ins.id : null; }
        drawUi(); return true;
      }
      return false;
    }
    self.artboards = function () { return abList().map(function (a) { var r = abR(a); return { id: a.id, n: abNm(a), x: r.x, y: r.y, w: r.w, h: r.h, paper: a.st || '', named: !!a.n, bg: bgOk(a.bg) ? a.bg : null }; }); };
    self.abShaded = function () { return abShades().map(function (a) { return { x: a.x, y: a.y, w: a.w, h: a.h }; }); };
    self.abSelect = function (id) { abSel = abGet(id) ? id : null; drawUi(); };
    self.abRename = function (id, n) { n = String(n || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!n || !abGet(id)) return; abPut(abList().map(function (a) { return a.id === id ? abWith(a, { n: n }) : a; })); drawUi(); commit(); };
    self.abDelete = function (id, all, quiet, hold) { // hold (3.86): one of several, linDone draws and saves once
      if (!abGet(id)) return;
      var A = abGet(id), lift = {};
      if (all) {
        var m = abMembers(id), out = new Set(m.items);
        layers.forEach(function (l) { if (l.items.some(function (it) { return out.has(it); })) l.items = l.items.filter(function (it) { return !out.has(it); }); });
        if (m.boxes.length && BX.remove) BX.remove(m.boxes);
        m.abs.forEach(function (x) { lift[x] = A.p || null; });
      } else {
        lift[id] = A.p || null; // what was on it goes to the artboard around it (or none)
        if (A.tb && BX.remove) BX.remove([A.tb]); // (3.63) paper: its own text goes with it
      }
      abLift(lift); abSel = null; if (hold) return;
      setSel(null); render(); commit();
      var nm = A.tb ? PAPER_NM[A.st] || 'Paper' : 'Artboard';
      if (!quiet) o.notice(all ? nm + ' deleted with everything on it (Undo brings it back).' : nm + ' deleted; what was on it stays.');
    };
    // For exporting: the ids of the drawing items and text boxes that show (at least partly) inside a box on the page.
    // (3.63, #238) After each change on the page: paper and its entries kept in step, and new things (drawn, typed, pasted,
    // duplicated) join the artboard they were put on. Pieces left by the eraser keep their line's artboard.
    self.abSync = function () {
      if (!BX || !BX.list) return;
      var any = abPaperSync(), PI = [], PB = [];
      layers.forEach(function (l) { l.items.forEach(function (it) { if (abSeenI.has(it.id)) return; abSeenI.add(it.id); if (!PIECE.has(it)) PI.push(it); }); });
      var tbs = abTbs();
      BX.list().forEach(function (b) { if (abSeenB.has(b.id)) return; abSeenB.add(b.id); if (!tbs[b.id]) PB.push(b.id); });
      if (PI.length || PB.length) abPlace(PI, PB);
      if (any || PI.length || PB.length) drawUi();
      if (plan && plan.nest !== nestSig(nestOf(BX.list()))) soon(); // (3.98.1, #365) put on other paper: its depth again
    };
    // (3.63, #238) On opening: what is already on the page is known (not new), paper has its entry, and artboards from before
    // 3.63 take once what lies in them now (the 3.52 rule), so nothing changes for them. Returns whether anything changed.
    self.abInit = function () {
      abSeenI = new Set(); abSeenB = new Set();
      layers.forEach(function (l) { l.items.forEach(function (it) { abSeenI.add(it.id); }); });
      if (BX && BX.list) BX.list().forEach(function (b) { abSeenB.add(b.id); });
      var any = abPaperSync(), old = {}, n = 0;
      abList().forEach(function (a) { if (!a.v) { old[a.id] = 1; n++; } });
      if (!n) { if (any) drawUi(); return any; }
      var pch = {};
      abList().forEach(function (a) { if (!old[a.id]) return; var R = abR(a), sk = {}; sk[a.id] = 1; var w = abFit(R, sk, R.w * R.h); pch[a.id] = w ? w.id : null; });
      abPut(abList().map(function (a) { return old[a.id] ? abWith(a, { v: 2, p: pch[a.id] }) : a; }));
      var M = abMap(), tbs = abTbs(), ch = new Map(), gs = {}, bl = BX && BX.list ? BX.list() : [];
      var fit = function (r) { var w = r && abFit(r); return w && old[w.id] ? w.id : null; };
      layers.forEach(function (l) { l.items.forEach(function (it) { if (it.ab && M[it.ab]) return; if (it.g) gs[it.g] = 1; else { var f = fit(itemBox(it)); if (f) ch.set(it, f); } }); });
      bl.forEach(function (b) { if (tbs[b.id] || (b.ab && M[b.ab])) return; if (b.g) gs[b.g] = 1; else { var f = fit(abBoxR(b.id)); if (f) BX.setAb(b.id, f); } });
      if (Object.keys(gs).length) {
        var gr = abGroupBoxes(gs);
        layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g && gs[it.g] && !(it.ab && M[it.ab])) { var f = fit(gr[it.g]); if (f) ch.set(it, f); } }); });
        bl.forEach(function (b) { if (b.g && gs[b.g] && !tbs[b.id] && !(b.ab && M[b.ab])) { var f = fit(gr[b.g]); if (f) BX.setAb(b.id, f); } });
      }
      abRetag(ch); drawUi();
      return true;
    };
    // (3.63) For the page: paper dragged by its card moves as an artboard; a text box dragged joins what it is dropped on;
    // connectors can start and end on any artboard.
    self.abDragStart = function (id, p) { return abMoveStart(id, p); };
    self.abDragTo = function (d, p) { if (d) abMoveTo(d, snapMove(d, p)); };
    self.abDragEnd = function (d) { var r = d ? abMoveEnd(d) : false; drawUi(); return r; };
    self.abDragCancel = function (d) { if (d) abMoveCancel(d); drawUi(); };
    // ---- (3.84) Lineage: what canvas.js asks of the artboards and drawings. None of these saves a step; linDone does, once.
    self.linAbs = function () { var mp = abMap(); return abList().map(function (a) { var r = abR(a); return { id: a.id, n: a.n || '', nm: abNm(a), p: a.p && mp[a.p] ? a.p : null, tb: a.tb || null, st: a.st || '', lk: abLk(a), hp: !!a.hp, hs: !!a.hs, sp: !!a.sp, sn: typeof a.sn === 'string' ? a.sn : '', rb: a.rb && typeof a.rb === 'object' ? a.rb : null, gp: +a.gp || 0, r: { x: r.x, y: r.y, w: r.w, h: r.h } }; }); };
    self.linItems = function () { // every visible drawing item: the artboard it is in; card: a picture, video, sound or link standing on its own
      var mp = abMap(), out = [];
      layers.forEach(function (l) { if (l.vis === false) return; l.items.forEach(function (it) { out.push({ it: it, id: it.id, ab: it.ab && mp[it.ab] ? it.ab : null, card: it.t === 'i' && !it.g && !it.mi && !it.mh, lock: !!(l.lock || it.lk), r: itemBox(it) }); }); });
      return out;
    };
    self.linAll = function () { // (3.88) for Tidy: every drawing item, hidden and locked ones too
      var mp = abMap(), out = [];
      layers.forEach(function (l) { l.items.forEach(function (it) { out.push({ it: it, id: it.id, ab: it.ab && mp[it.ab] ? it.ab : null, vis: l.vis !== false && !it.mh, lock: !!(l.lock || /s/.test(it.lk || '')), r: itemBox(it) }); }); });
      return out;
    };
    self.linWith = function (id) { return abMembers(id); };
    self.linGroup = function (g) { var out = []; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.g === g) out.push(it); }); }); return out; };
    self.linBounds = function (items) { return unionBox(items); };
    self.linShift = function (items, abs, dx, dy) {
      var mv = new Set(items), ids = {};
      if (mv.size) layers.forEach(function (l) { for (var i = 0; i < l.items.length; i++) if (mv.has(l.items[i])) { var c = abShifted(l.items[i], dx, dy); l.items[i] = c; staleItems.add(c); } });
      (abs || []).forEach(function (x) { ids[x] = 1; });
      if (abs && abs.length) abPut(abList().map(function (a) { return ids[a.id] ? abWith(a, { x: r1(a.x + dx), y: r1(a.y + dy) }) : a; }));
    };
    self.linShiftAll = function (G) { // (3.88) many moves at once: [{ d: [dx, dy], it: items, ab: artboards }]
      var mv = new Map(), ids = {};
      G.forEach(function (g) { g.it.forEach(function (it) { mv.set(it, g.d); }); g.ab.forEach(function (x) { ids[x] = g.d; }); });
      if (mv.size) layers.forEach(function (l) { for (var i = 0; i < l.items.length; i++) { var d = mv.get(l.items[i]); if (d) { var c = abShifted(l.items[i], d[0], d[1]); l.items[i] = c; staleItems.add(c); } } });
      abPut(abList().map(function (a) { var d = ids[a.id]; return d ? abWith(a, { x: r1(a.x + d[0]), y: r1(a.y + d[1]) }) : a; }));
    };
    self.linTag = function (items, ab) { var ch = new Map(); items.forEach(function (it) { ch.set(it, ab || null); }); abRetag(ch); };
    // (3.98, #337, #338, Founder OK 31 Dec) `hp`: placed by hand (an artboard, paper, a text box, a picture), so Tidy leaves it where it is
    // unless he ticks it. Every way of moving things on the page ends here; what only came along with an artboard or paper gets no mark.
    function byHand(items, boxes, ab) {
      var tbs = abTbs(), mp = abMap(), inn = {}, put = {}, n = 0, list = {};
      boxes.forEach(function (id) { if (tbs[id]) inn[tbs[id].id] = 1; }); if (ab) inn[ab] = 1;
      function on(x) { for (var i = 0; x && mp[x] && i++ < 60; x = mp[x].p) if (inn[x]) return true; return false; }
      Object.keys(inn).forEach(function (x) { if (mp[x] && !mp[x].hp && !on(mp[x].p)) { put[x] = 1; n++; } });
      if (n) abPut(abList().map(function (a) { return put[a.id] ? abWith(a, { hp: 1 }) : a; }));
      if (boxes.length && BX && BX.hand) { BX.list().forEach(function (b) { list[b.id] = b.ab; }); boxes.forEach(function (id) { if (!tbs[id] && !on(list[id])) BX.hand(id); }); }
      items.slice().forEach(function (it) { if (it.t === 'i' && !it.hp && !on(it.ab)) own(it).hp = 1; });
    }
    self.handOff = function (abs, items) { // back to automatic: abs [id], items (pictures); text boxes are canvas.js's own
      var ids = {}; abs.forEach(function (x) { ids[x] = 1; });
      if (abs.length) abPut(abList().map(function (a) { return ids[a.id] && (a.hp || a.hs) ? abWith(a, { hp: null, hs: null }) : a; }));
      items.forEach(function (it) { delete own(it).hp; });
    };
    // (3.97.2, Founder OK 31 Dec) `hs` on a paper's entry: its height was set by hand, so Tidy leaves it (3.98: its width too, and an
    // artboard's size). Every version keeps the entry's fields as they are.
    function paperHand(tbId) { abPut(abList().map(function (a) { return a.tb === tbId && !a.hs ? abWith(a, { hs: 1 }) : a; })); }
    self.paperHand = paperHand;
    self.paperHs = function (tbId) { return abList().some(function (a) { return a.tb === tbId && !!a.hs; }); };
    // (3.102, #361, Founder OK 31 Dec) `sp` on an artboard's entry: it is a space, shown in the small window (canvas.js, "The space").
    self.linHand = function (id) { var it = itemById(id); if (it) own(it).hp = 1; };
    self.linCopies = function (items, dx, dy, ab) { // linked duplicates of drawings, on this artboard; their ids
      var C = ldCopy(items.slice(), dx, dy, {}), ids = C.map(function (c) { return c.id; }); self.linTag(ids.map(itemById).filter(Boolean), ab); return ids;
    };
    self.movingSel = function () { return !!(drag && drag.kind === 'move' && drag.far && sel); };
    self.moveBack = function () { // what is being moved goes back to where it was; returns it
      if (!self.movingSel()) return null; var d = drag; d.live = false; applyTransform(d.start); drag = null; cursor = null; snapHit = null; refreshBox(); flushPatch(); commit(); drawUi(); return { items: sel.items.slice(), boxes: sel.boxes.slice() };
    };
    self.linSet = function (id, ch) { abPut(abList().map(function (a) { return a.id === id ? abWith(a, ch) : a; })); };
    self.linGp = function (x, v) { if (typeof x === 'string') self.linSet(x, { gp: v || null }); else if (v) own(x).gp = v; else delete own(x).gp; }; // (3.100, #359) the space above a card in Nest: an entry's id, or a picture
    self.linNew = function (r, p, n) { var id = uid('a'); abPut(abList().concat([abWith({ id: id, n: n || abName(), x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h), v: 2 }, p ? { p: p } : {})])); return id; };
    self.linPaper = function (b, p) { // a text box that is paper now: its entry, in the artboard told (not where it lies)
      var id = 'p' + b.id; while (abGet(id)) id = uid('p');
      abSeenB.add(b.id);
      abPut(abList().concat([abWith({ id: id, x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h), tb: b.id, st: b.st, mh: Math.round(b.h), v: 2 }, { sc: b.sc || null, p: p || null })])); return id;
    };
    self.linSeen = function (bid) { abSeenB.add(bid); };
    self.linLift = function (id) { var a = abGet(id), m = {}; if (!a) return; m[id] = a.p || null; abLift(m); };
    self.linDel = function (items) { var out = new Set(items); layers.forEach(function (l) { if (l.items.some(function (it) { return out.has(it); })) l.items = l.items.filter(function (it) { return !out.has(it); }); }); };
    self.linMedia = function (spec, x, y, w, h, ab) { // (3.86) a note, or a part of one, as a card in this artboard (null: loose)
      var L = active(); if (!editable(L)) { o.notice('This layer is locked or hidden.'); return null; }
      var it = { id: uid('i'), t: 'i', src: spec.src, mk: spec.mk, x: r1(x), y: r1(y), w: r1(w), h: r1(h), r: 0, c: 'ink', o: 1 }; if (spec.ttl) it.ttl = spec.ttl; if (ab) it.ab = ab; if (it.mk === 'note' && window.QNInk.noteLast) { var lw = window.QNInk.noteLast(it.src); if (lw) it.lw = lw; } // (3.105)
      L.items.push(it); abSeenI.add(it.id); return it.id;
    };
    // ---- (3.90, #299) A card's own settings, in Nest: the same changes as the bar of a picked thing makes, without picking it ----
    self.linLock = function (id, on) { var a = abGet(id); if (!a) return; if (a.tb) BX.setLock([a.tb], on); else self.linSet(id, { lk: on ? 1 : null }); };
    self.linAb = function (id) { var a = abGet(id); return a ? { bg: a.bg || null, cl: !!a.cl, w: a.w, h: a.h } : null; };
    function linOne(it, f) { // f works on this one thing as if it was picked; the bar stays away
      var keep = sel; sel = { items: [it], boxes: [], box: itemBox(it) }; try { f(); } finally { sel = keep; if (!sel) { bar.classList.add('hidden'); hideTip(); if (o.shelves) o.shelves.off(); } }
    }
    self.linItem = function (id, k, v, live) { // one picture, link, clip or note. live: a slider being dragged, saved at its end
      var it = itemById(id), t; if (!it) return false;
      if (/^(fxe|sd|sdc|sdo|sdb|sdf|sda)$/.test(k)) { linOne(it, function () { effSet(k, String(v), live); }); return true; }
      if (/^(fliph|flipv|rot90|rot-90)$/.test(k)) { linOne(it, function () { quickXf(k); }); return true; }
      if (k === 'paste') { var ok = false, L = o.look && o.look(); if (!L || L.t !== 'i') return false; linOne(it, function () { ok = lookPaste([it]); }); return ok; }
      if (k === 'copy') { if (o.look) o.look(lookOf(it)); return true; }
      t = own(it);
      if (k === 'o') { t.o = Math.max(0.05, Math.min(1, v)); invalidate(t); relooked.add(t); if (live) { patch([t]); return true; } flushPatch(); }
      else if (k === 'crop') setCrop(t, v.map(function (q) { return q < 1e-4 ? 0 : q; }));
      else if (k === 'lk') { if (v) t.lk = 'es'; else delete t.lk; }
      else if (k === 'size') { t.w = r1(v.w); t.h = r1(v.h); invalidate(t); }
      else return false;
      render(); if (k === 'size') return true; commit(); return true; // (a new size makes room first: linDone saves)
    };
    self.linEff = function (id) { var it = itemById(id), E = it && effOf(it) || { e: 0, s: null }, s = E.s; return it ? { o: it.o == null ? 1 : it.o, e: E.e || 0, s: s ? { c: s.c, o: s.o, b: s.b, f: Math.hypot(s.x, s.y), a: Math.round(((Math.hypot(s.x, s.y) > 0.01 ? Math.atan2(s.y, s.x) : effDir) * 180 / Math.PI + 360) % 360) } : null, plain: !(it.mk && it.mk !== 'pdf') } : null; };
    self.linCrop = function (id) { var it = itemById(id), g = it && cropGeo(it); return it ? { u: imageUrl(it.src), W: g.W0, H: g.H0, c: g.c.slice() } : null; };
    self.linClick = function (items, bids, ds) { // a button of the bar of picked things (order, to a new note, SVG file, how a link shows), for these
      setSel(items, bids); if (!sel) return false; var b = document.createElement('button'); Object.keys(ds).forEach(function (k) { b.dataset[k] = ds[k]; }); bar.appendChild(b); b.click(); b.remove(); if (sel) setSel(null); return true;
    };
    self.linDup = function (q) { // copies of things and artboards with everything on them: { items, abs, box: old text box id -> new, dx, dy }; the ids of the new artboards
      var ab = {}, idm = {}, g = {}, L = [], made = new Set();
      q.abs.forEach(function (id) { ab[id] = uid('a'); });
      abList().forEach(function (a) { if (!ab[a.id]) return; var c = abWith(a, { id: ab[a.id], x: r1(a.x + q.dx), y: r1(a.y + q.dy), lk: null, hp: null }); if (a.p && ab[a.p]) c.p = ab[a.p]; if (a.tb) c.tb = q.box[a.tb]; L.push(c); });
      if (L.length) abPut(abList().concat(L));
      layers.forEach(function (l) { var add = []; l.items.forEach(function (it) {
        if (q.linked || q.items.indexOf(it) < 0) return; var c = JSON.parse(JSON.stringify(it)); delete c.ld; c.id = idm[it.id] = uid(it.t); delete c.lk; delete c.hp; if (c.ab && ab[c.ab]) c.ab = ab[c.ab]; if (c.g) c.g = g[c.g] || (g[c.g] = uid('g')); shiftItem(c, q.dx, q.dy); abSeenI.add(c.id); add.push(c); made.add(c);
      }); if (add.length) l.items = l.items.concat(add); });
      if (q.linked) ldCopy(q.items, q.dx, q.dy, ab, idm); // (3.101)
      made.forEach(function (c) { if (c.mi && idm[c.mi]) c.mi = idm[c.mi]; if (xoOk(c)) { c.xo.ids = c.xo.ids.map(function (id) { return idm[id] || id; }); c.xo.k = 'xo' + Math.random().toString(36).slice(2, 9); } });
      Object.keys(q.box).forEach(function (k) { abSeenB.add(q.box[k]); });
      return { ab: ab, it: idm, g: g };
    };
    self.linPour = function (q) { // (3.104) things of another note, or copies of this one's: { items, abs: their entries, box: old text box id -> new, dx, dy }; loose on the page
      var L = active(); if (!editable(L)) { o.notice('This layer is locked or hidden.'); return null; }
      var ab = {}, idm = {}, g = {}, A = [], made = []; q.abs.forEach(function (a) { ab[a.id] = uid('a'); });
      q.abs.forEach(function (a) { A.push(abWith(JSON.parse(JSON.stringify(a)), { id: ab[a.id], x: r1(a.x + q.dx), y: r1(a.y + q.dy), p: a.p && ab[a.p] || null, tb: a.tb ? q.box[a.tb] : null, lk: null, hp: null, sp: null, v: 2 })); }); if (A.length) abPut(abList().concat(A));
      q.items.forEach(function (it) {
        var c = JSON.parse(JSON.stringify(it)); ['ld', 'lk', 'hp', 'pc', 'cva'].forEach(function (k) { delete c[k]; }); c.id = idm[it.id] = uid(it.t); if (c.ab && ab[c.ab]) c.ab = ab[c.ab]; else delete c.ab; if (c.g) c.g = g[c.g] || (g[c.g] = uid('g'));
        if (c.src) c.src = String(c.src).replace(/&d=[\w-]+/, ''); shiftItem(c, q.dx, q.dy); abSeenI.add(c.id); made.push(c);
      });
      made.forEach(function (c) { if (c.mi) { if (idm[c.mi]) c.mi = idm[c.mi]; else delete c.mi; } if (xoOk(c)) { c.xo.ids = c.xo.ids.map(function (id) { return idm[id] || id; }); c.xo.k = 'xo' + Math.random().toString(36).slice(2, 9); } });
      if (made.length) L.items = L.items.concat(made); Object.keys(q.box).forEach(function (k) { abSeenB.add(q.box[k]); }); return { ab: ab, it: idm };
    };
    // ---- Linked duplicates of what is drawn (3.101, #362) ----
    // Pictures (and videos, sounds, links): each copy is a thing of its own with the same mark (ld); a new picture in one is a new one in
    // all. Lines, shapes, fills and Text art: the copy shows the original live (liveSvg). LDS: each original as last seen, so that its
    // copies are drawn again, keep their scale when it grows, and become the drawing itself when it is deleted.
    var LDS = null, ldGo = '', LDI = '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/><path d="M12 14h4"/><circle cx="11.800" cy="14" r="1.300" fill="currentColor"/><circle cx="16.200" cy="14" r="1.300" fill="currentColor"/>';
    function ldViews() { var out = []; layers.forEach(function (l) { for (var i = 0; i < l.items.length; i++) { var f = liveFam(l.items[i]); if (f) out.push({ it: l.items[i], f: f }); } }); return out; }
    function ldSrc(f, b) { return 'qn://note/' + encodeURIComponent(o.noteId ? o.noteId() : '') + '#' + [b.x, b.y, Math.max(1, b.w), Math.max(1, b.h)].map(function (v) { return Math.round(v); }).join(',') + '&d=' + f; }
    function ldLive() {
      var V = ldViews(); ldPics(); if (!V.length) { LDS = {}; return; }
      var was = LDS, now = {}, redo = [];
      V.forEach(function (v) { if (!now[v.f]) { var L = liveItems(v.f, layers); now[v.f] = { L: L, b: L.length ? unionBox(L) : null }; } });
      LDS = now; if (!was) return;
      Object.keys(now).forEach(function (f) {
        var n = now[f], p = was[f]; if (!p) return;
        if (!n.b) { if (p.b) V.forEach(function (v) { if (v.f === f) ldReal(v.it, p); }); return; }
        if (p.b && p.L.length === n.L.length && n.L.every(function (it, i) { return p.L[i] === it ; })) return;
        V.forEach(function (v) {
          if (v.f !== f) return; var t = own(v.it);
          if (p.b) { t.w = Math.max(1, t.w * n.b.w / Math.max(1, p.b.w)); t.h = Math.max(1, t.h * n.b.h / Math.max(1, p.b.h)); }
          t.src = ldSrc(f, n.b); invalidate(t); redo.push(t);
        });
      });
      if (redo.length) { patchSoon(redo); if (sel && redo.some(function (t) { return sel.items.indexOf(t) > -1; })) refreshBox(); }
    }
    var LDP = {};
    function ldPics() { // a picture replaced in one place is replaced in the others
      var F = null; layers.forEach(function (l) { for (var i = 0; i < l.items.length; i++) { var it = l.items[i]; if (it.t === 'i' && it.ld) ((F = F || {})[it.ld] = F[it.ld] || []).push(it); } });
      if (F) Object.keys(F).forEach(function (k) {
        var L = F[k], ch = LDP[k] && L.filter(function (it) { return it.src !== LDP[k]; })[0]; if (!ch) { LDP[k] = L[0].src; return; }
        LDP[k] = ch.src; L.forEach(function (it) { if (it.src === ch.src) return; var t = own(it); t.src = ch.src; if (ch.ttl) t.ttl = ch.ttl; else delete t.ttl; delete t.cp; invalidate(t); patchSoon([t]); });
      });
    }
    function ldReal(it, p) { // a copy becomes the drawing itself: the original's lines, where the copy is, at its size
      var l = layerOf(it); if (!l) return []; var b = p.b, g = {}, idm = {}, kx = it.w / Math.max(1, b.w), ky = it.h / Math.max(1, b.h);
      var C = p.L.map(function (q) { var c = JSON.parse(JSON.stringify(q)); c.id = idm[q.id] = uid(q.t); ['ld', 'lk', 'hp', 'ab', 'gp'].forEach(function (k) { delete c[k]; }); if (it.ab) c.ab = it.ab; if (c.g) c.g = g[c.g] || (g[c.g] = uid('g')); return c; });
      C.forEach(function (c) { if (c.mi) { if (idm[c.mi]) c.mi = idm[c.mi]; else delete c.mi; } if (it.o != null && it.o !== 1) c.o = (c.o == null ? 1 : c.o) * it.o; abSeenI.add(c.id); });
      l.items = l.items.slice(); Array.prototype.splice.apply(l.items, [l.items.indexOf(it), 1].concat(C));
      var keep = sel, kd = drag, a = it.r || 0;
      sel = { items: C.slice(), boxes: [], box: { x: b.x, y: b.y, w: b.w, h: b.h } };
      try {
        startTransform('move', [b.x, b.y]); applyTransform([it.x, it.y]);
        var S = function (kind, from, to, f) { sel.box = { x: it.x, y: it.y, w: b.w, h: b.h }; startTransform(kind, from); f(drag); applyTransform(to); };
        if (Math.abs(kx - ky) < 0.01) { if (Math.abs(kx - 1) > 0.001) S('scale', [it.x + b.w, it.y + b.h], [it.x + b.w * kx, it.y + b.h * kx], function (d) { d.tl = [it.x, it.y]; }); }
        else { S('sx1', [it.x + b.w, it.y], [it.x + b.w * kx, it.y], function (d) { d.b = { x: it.x, y: it.y, w: b.w, h: b.h }; }); S('sy1', [it.x, it.y + b.h], [it.x, it.y + b.h * ky], function (d) { d.b = { x: it.x, y: it.y, w: b.w, h: b.h }; }); }
        if (Math.abs(a) > 0.001) { startTransform('rotate', [it.x + 100, it.y]); drag.c = [it.x, it.y]; applyTransform([it.x + 100 * Math.cos(a), it.y + 100 * Math.sin(a)]); }
        C = sel.items.slice();
      } finally { drag = kd; sel = keep && keep.items.indexOf(it) < 0 ? keep : null; }
      C.forEach(invalidate); if (!sel) { bar.classList.add('hidden'); if (o.shelves) o.shelves.off(); } soon(); return C;
    }
    // Copies of these things as linked duplicates, dx and dy away; ab: old artboard id -> new. Returns the copies.
    function ldCopy(items, dx, dy, ab, map) {
      var out = [], by = {}; map = map || {};
      items.forEach(function (it) {
        var l = layerOf(it); if (!l) return;
        if (it.t !== 'i') { var k = it.ab && ab && ab[it.ab] ? it.ab : ''; (by[k] = by[k] || []).push(it); return; }
        var t = it; if (!liveFam(it) && !it.ld) { t = own(it); t.ld = uid('p'); }
        var c = JSON.parse(JSON.stringify(t)); c.id = uid('i'); delete c.lk; delete c.hp; delete c.g; delete c.mi; if (ab && ab[c.ab]) c.ab = ab[c.ab]; else if (!ab) delete c.ab; shiftItem(c, dx, dy); l.items = l.items.concat(c); if (ab) abSeenI.add(c.id); map[it.id] = c.id; out.push(c);
      });
      Object.keys(by).forEach(function (k) {
        var L = by[k], l = layerOf(L[L.length - 1]), f = null, b = unionBox(L); if (!b) return;
        String(L[0].ld || '').split(' ').forEach(function (q) { if (q && !f && L.every(function (it) { return ldHas(it, q); }) && liveItems(q, layers).length === L.length) f = q; }); // the same lines again: the same mark
        if (!f) { f = uid('d'); L.forEach(function (it) { var t = own(it); t.ld = (t.ld ? t.ld + ' ' : '') + f; }); }
        var c = { id: uid('i'), t: 'i', src: ldSrc(f, b), mk: 'note', ttl: 'Drawing', x: b.x + dx, y: b.y + dy, w: Math.max(1, b.w), h: Math.max(1, b.h), c: 'ink', o: 1 }; if (k) { c.ab = ab[k]; } if (ab) abSeenI.add(c.id);
        l.items = l.items.concat(c); L.forEach(function (it) { map[it.id] = c.id; }); out.push(c);
      });
      return out;
    }
    self.ldList = function () { // everything drawn that is in several places: { mark: [{ id, kind: 'src' | 'live' | 'pic', items, box, ab }] }
      var F = {}, any = false;
      layers.forEach(function (l) { if (!l.vis) return; for (var i = 0; i < l.items.length; i++) { var it = l.items[i], f = it.t === 'i' ? liveFam(it) : null; if (it.t === 'i' && (f || it.ld)) { any = true; var k = f || it.ld; (F[k] = F[k] || []).push({ id: it.id, kind: f ? 'live' : 'pic', items: [it], ab: it.ab || null, top: it }); } } });
      if (!any) return F;
      Object.keys(F).forEach(function (k) { if (F[k][0].kind === 'live') { var L = liveItems(k, layers); if (L.length) F[k].unshift({ id: L[0].id, kind: 'src', items: L, ab: L.every(function (it) { return it.ab === L[0].ab; }) ? L[0].ab || null : null }); } if (F[k].length < 2) delete F[k]; else F[k].forEach(function (q) { q.box = unionBox(q.items); }); });
      return F;
    };
    self.ldOff = function (k, q) { // this one goes its own way
      if (q.kind === 'pic') delete own(itemById(q.id)).ld;
      else { var L = liveItems(k, layers), p = { L: L, b: unionBox(L) }; ldViews().forEach(function (v) { if (v.f === k && (q.kind === 'src' || v.it.id === q.id)) ldReal(v.it, p); }); }
      if (!ldViews().some(function (v) { return v.f === k; })) liveItems(k, layers).forEach(function (it) { var t = own(it); t.ld = t.ld.split(' ').filter(function (x) { return x !== k; }).join(' '); if (!t.ld) delete t.ld; });
      if (LDS) delete LDS[k]; setSel(null); render(); commit();
    };
    self.ldPick = function (items, bids) { setSel(items.map(function (it) { return itemById(it.id); }).filter(Boolean), bids || []); drawUi(); };
    self.picked = function () { return sel ? { items: sel.items, boxes: sel.boxes, box: sel.box } : null; };
    self.linAbSel = function () { return abSel && abTool() && abGet(abSel) ? abSel : null; }; // (3.108.2) the artboard picked by its name
    self.linLive = function (it) { return liveFam(it); };
    // (3.105) A card of another note: its words (ch: { lw, ow, src }, null takes one away), or all of them drawn afresh as their notes changed.
    self.cardSet = function (id, ch) { var it = itemById(id), t; if (!it) return false; t = own(it); Object.keys(ch).forEach(function (k) { if (ch[k] == null) delete t[k]; else t[k] = ch[k]; }); invalidate(t); relooked.add(t); render(); owned.delete(t); return true; }; // (each change is a version of its own)
    self.cardsFresh = function () { var n = 0; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.t === 'i' && it.mk === 'note' && !liveFam(it)) { invalidate(it); relooked.add(it); n++; } }); }); if (n) render(); return n; };
    self.linDone = function () { setSel(null); abSel = null; render(); drawUi(); commit(); };
    // What is picked becomes a card of its own: an artboard round exactly those things, inside the artboard they were in.
    function makeCard() {
      var its = sel.items.slice(), bids = sel.boxes.slice(), tbs = abTbs(), lv = {}, b = unionBox(its), P = 14;
      bids.forEach(function (id) { var r = BX.rect(id); if (!r) return; b = b ? { x: Math.min(b.x, r.x), y: Math.min(b.y, r.y), x1: Math.max(b.x + b.w, r.x + r.w), y1: Math.max(b.y + b.h, r.y + r.h) } : { x: r.x, y: r.y, x1: r.x + r.w, y1: r.y + r.h }; b.w = b.x1 - b.x; b.h = b.y1 - b.y; });
      if (!b) return null;
      var bl = {}; if (BX && BX.list) BX.list().forEach(function (q) { bl[q.id] = q; });
      its.forEach(function (it) { lv[it.ab && abGet(it.ab) ? it.ab : ''] = 1; });
      bids.forEach(function (id) { var a = tbs[id], c = a ? a.p : bl[id] && bl[id].ab; lv[c && abGet(c) ? c : ''] = 1; });
      var ks = Object.keys(lv), id = self.linNew({ x: b.x - P, y: b.y - P, w: b.w + 2 * P, h: b.h + 2 * P }, null), p = ks.length === 1 ? ks[0] || null : abParent(abGet(id));
      if (p) self.linSet(id, { p: p });
      self.linTag(its, id);
      bids.forEach(function (bid) { if (tbs[bid]) self.linSet(tbs[bid].id, { p: id }); else BX.setAb(bid, id); });
      setSel(null); abSel = id; render(); drawUi(); commit();
      o.notice('Made a card: \u201c' + abNm(abGet(id)) + '\u201d.');
      return id;
    }
    self.linMake = function () { return sel ? makeCard() : null; };
    self.abOfBox = function (bid) { var a = abTbs()[bid]; return a ? a.id : null; };
    self.abEdge = function (p) { var a = abEdgeAt(p); return a ? { id: a.id, tb: a.tb || null } : null; };
    self.abRect = function (id) { var a = abGet(id); return a ? a.tb ? abR(a) : abLive(a) : null; }; // (3.92.1) where it is while being moved, for its connectors
    self.abIds = function () { return abList().map(function (a) { return a.id; }); };
    self.abPlace = function (items, bids) { abPlace(items || [], bids || []); };
    self.abShowing = function (r) {
      var hit = function (b) { return b && b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y; }, its = {}, bx = [];
      layers.forEach(function (l) { l.items.forEach(function (it) { if (hit(itemBox(it))) its[it.id] = 1; }); });
      if (BX && BX.list) BX.list().forEach(function (b) { if (hit(BX.rect(b.id))) bx.push(b.id); });
      return { items: its, boxes: bx };
    };
    // ---- Curves (3.42): the Curve tool places, traces and edits mathematical curves (curves.js) ----
    // cedit: the curve being edited { id, pi: the picked control point (-1: none), building: still placing points,
    // ends: up to two picked end points [{ id, e: 0 first | 1 last }] for Join }.
    var cedit = null;
    function byId(id) {
      for (var i = 0; i < layers.length; i++) { var its = layers[i].items; for (var j = 0; j < its.length; j++) if (its[j].id === id) return { it: its[j], l: layers[i] }; }
      if (partEd) { // (3.72) a part of a live shape being edited (Nodes): no layer of its own
        var f = function (sh) { for (var q = 0; q < sh.k.length; q++) { var pq = sh.k[q]; if (pq.id === id) return pq; if (pq.t === 'b' && pq.k) { var r = f(pq); if (r) return r; } } return null; };
        for (var a = 0; a < layers.length; a++) for (var b = 0; b < layers[a].items.length; b++) { var it = layers[a].items[b]; if (it.t === 'b' && it.k) { var pt = f(it); if (pt) return { it: pt, l: null, part: true }; } }
      }
      return null;
    }
    function dropE(e) { if (e.l) e.l.items.splice(e.l.items.indexOf(e.it), 1); } // (3.72) a part stays in its shape
    function curves() { var out = []; layers.forEach(function (l) { if (editable(l)) l.items.forEach(function (it) { if (it.cv && !it.cv.pa && !lockedS(it)) out.push(it); }); }); return out; } // (3.64) vector paths are edited with the Vector tool
    function cvTol() { return Math.max(0.5, 1.1 / Z()); }
    function lastAnchor(cv) { return cv.c.length - 1; }
    function endOf(cv, i) { return i === 0 ? 0 : i === cv.c.length - 1 ? 1 : -1; }
    function newCurve(cv) {
      var pen = opt.pen, it = { id: uid('s'), t: 's', b: pen.b, c: pen.c, s: pen.s, o: pen.o == null ? 1 : pen.o, f: 1, th: 0, st: 0, cv: cv, p: [] };
      if (pen.cs && DEFS[pen.cs]) it.cs = pen.cs;
      return cvApply(it);
    }
    function cvRedraw(it, keepAlt) { if (!keepAlt) delete it.cva; cvApply(it); invalidate(it); patch([it]); }
    function curveName() { var k = (opt.curve.k || 'bspline'); return (CV().KINDS.filter(function (x) { return x[0] === k; })[0] || [0, 'curve'])[1]; }
    function curveInfo() {
      var e = cedit && byId(cedit.id), cv = e && e.it.cv;
      var st = !cv ? { editing: false } : { editing: true, building: !!cedit.building, kind: cv.k, pi: cedit.pi, n: cv.c.length, closed: !!cv.cl,
        end: cedit.pi >= 0 ? endOf(cv, cedit.pi) : -1, anchor: cedit.pi >= 0 && CV().isAnchor(cv, cedit.pi),
        w: cedit.pi >= 0 && cv.w ? cv.w[cedit.pi] : null, ends: (cedit.ends || []).length,
        canJoin: (cedit.ends || []).length === 2 };
      if (cv) { // (3.67) the Vector tool's Nodes on a curve of any kind but Bézier: its control points
        var pk = cedit.picks || []; st.picks = pk.length; st.other = !!cedit.other;
        var one = pk.length === 1 ? pk[0] : -1, isEnd = function (i) { return !cv.cl && (i === 0 || i === cv.c.length - 1); };
        st.canBreak = one > -1 && (cv.cl || (one > 0 && one < cv.c.length - 1));
        st.canJoinN = !!(cedit.other && one > -1 && isEnd(one)) || (!cv.cl && pk.length === 2 && isEnd(pk[0]) && isEnd(pk[1]));
        if (one > -1 && cv.w) st.w = cv.w[one];
      }
      if (o.curveInfo) o.curveInfo(st);
      return st;
    }
    // ---- Mirror (3.85): with the mirror line on (guides.js), what is drawn gets its copies on the other side (or the other three)
    // in the same undo step. The copies are ordinary lines, shapes and fills. A thing that is its own mirror image gets none.
    // ---- (3.87) Guide lines: upright and level lines across the page to line things up with ----
    // They are kept with the note: `gl` next to the layers in the drawing file, [{ id, a: 'x' upright | 'y' level, p: where, l: 1 locked }]
    // (in memory in _xt, where every version since 3.46 keeps what it does not know, so older ones never lose them). They come from
    // the rulers along the page's edges (dragged out, dragged back to take away) or from Guides (two buttons). They move only with the
    // Guides tool, so they are never in the way of drawing; things snap to them (Lines follow the guides, or Snapping › Guides).
    var glSel = null, glDrag = null, GLK = 'qn-gl';
    function glHost() { for (var i = 0; i < layers.length; i++) if (layers[i]._xt) return layers[i]; return layers[0]; }
    function glList() { var h = glHost(), x = h && h._xt && h._xt.gl; return Array.isArray(x) ? x.filter(function (g) { return g && g.id && (g.a === 'x' || g.a === 'y') && isFinite(+g.p); }) : []; }
    function glPut(list) { var h = glHost(), x = {}, k; if (!h) return; for (k in h._xt || {}) if (has(h._xt, k) && k !== 'gl') setKey(x, k, h._xt[k]); if (list.length) x.gl = list; if (Object.keys(x).length) h._xt = x; else delete h._xt; }
    function glGet(id) { return glList().filter(function (g) { return g.id === id; })[0] || null; }
    function glSet(id, ch) { glPut(glList().map(function (g) { if (g.id !== id) return g; var c = Object.assign({}, g, ch); if (!c.l) delete c.l; return c; })); }
    function glZero() { // where the rulers count from: the artboard picked, else the one in the middle of the screen, else the page's own corner
      var a = abSel && abGet(abSel), c = o.center ? o.center() : [0, 0]; a = a && !a.tb ? a : null;
      if (!a) abList().forEach(function (b) { if (!b.tb && c[0] >= b.x && c[0] <= b.x + b.w && c[1] >= b.y && c[1] <= b.y + b.h && (!a || b.w * b.h > a.w * a.h)) a = b; }); // (the outermost)
      return a ? [a.x, a.y] : [0, 0];
    }
    function glCatch(a, v) { // a line being dragged catches the edges and middles of artboards and things near it, else whole numbers
      var t = 6 / Z(), best = null, z = glDrag ? glDrag.z[a === 'x' ? 0 : 1] : 0, tr = function (q) { var d = Math.abs(q - v); if (d < t && (!best || d < best.d)) best = { d: d, v: q }; };
      var box = function (b) { if (!b) return; var s = a === 'x' ? b.x : b.y, w = a === 'x' ? b.w : b.h; tr(s); tr(s + w / 2); tr(s + w); };
      abList().forEach(function (b) { box(abR(b)); });
      if (!glDrag || !glDrag.near) { var L = []; layers.forEach(function (l) { if (l.vis) l.items.forEach(function (it) { if (L.length < 400 && (it.t === 'i' || it.t === 'f' || it.t === 'b' || it.cv)) L.push(it.t === 's' && it.p && (it.vs && it.vs.n) ? geoBox([it]) : itemBox(it)); }); }); if (glDrag) glDrag.near = L; }
      if (glDrag) glDrag.near.forEach(box);
      return best ? r1(best.v) : r1(z + Math.round(v - z));
    }
    function glOn() { return glList().length > 0 && !(opt.guide && opt.guide.snap === false && !(snapOn() && snapK('gd'))); }
    function glNear(a, v, t) { var b = null; glList().forEach(function (g) { if (g.a !== a) return; var d = Math.abs(g.p - v); if (d < t && (!b || d < b.d)) b = { v: g.p, d: d, id: g.id }; }); return b; }
    var glHit = null; // the lines something snapped to just now: they show in the accent colour
    function glPull(p) { // a point near a guide line lands on it
      glHit = null; if (!glOn()) return p; var t = 9 / Z(), x = glNear('x', p[0], t), y = glNear('y', p[1], t); if (!x && !y) return p;
      glHit = {}; if (x) glHit[x.id] = 1; if (y) glHit[y.id] = 1; var q = p.slice(); if (x) q[0] = x.v; if (y) q[1] = y.v; return q;
    }
    function glAt(p) { var t = 13 / Z(), b = null; glList().forEach(function (g) { var d = Math.abs((g.a === 'x' ? p[0] : p[1]) - g.p); if (d < t && (!b || d < b.d || (d === b.d && g.id === glSel))) b = { d: d, id: g.id }; }); return b && b.id; }
    function glMove(p, cx, cy) { var d = glDrag, g = glGet(d.id); if (!g) return; d.far = true; d.off = glOver(cx, cy); glSet(d.id, { p: glCatch(d.a, d.a === 'x' ? p[0] : p[1]) }); drawUi(); }
    function glEnd() { var d = glDrag; glDrag = null; if (!d) return; if (d.off) { glPut(glList().filter(function (g) { return g.id !== d.id; })); if (glSel === d.id) glSel = null; } if (d.off ? !d.fresh : d.far) commit(); drawUi(); if (o.mirrorInfo) o.mirrorInfo(); }
    function glSvg() {
      var L = glList(); if (!L.length) return ''; var k = 1 / Z(), B = 60000, h = '', c = null;
      L.forEach(function (g) {
        var on = (tool === 'guide' && g.id === glSel) || (glDrag && glDrag.id === g.id) || (drag && glHit && glHit[g.id]), q = (g.p + M).toFixed(2), col = on ? 'var(--accent)' : 'var(--gl, #1a8fb8)', w = ((on ? 2 : 1.1) * k).toFixed(3);
        h += g.a === 'x' ? '<line x1="' + q + '" y1="' + -B + '" x2="' + q + '" y2="' + B + '" stroke="' + col + '" stroke-width="' + w + '"/>' : '<line x1="' + -B + '" y1="' + q + '" x2="' + B + '" y2="' + q + '" stroke="' + col + '" stroke-width="' + w + '"/>';
        if (tool === 'guide' && g.id === glSel && !glDrag) { c = glFoot(g); h += '<g transform="translate(' + (c[0] + M).toFixed(2) + ' ' + (c[1] + M).toFixed(2) + ') scale(' + k + ')' + (g.a === 'x' ? '' : ' rotate(90)') + '"><rect x="-13" y="-19" width="26" height="38" rx="13" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.4"/>' + (g.l ? '<path d="M-5 0h10v7h-10zM-3 0v-3a3 3 0 0 1 6 0v3" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linejoin="round"/>' : '<path d="M-3.500 -4l-4 4 4 4M3.500 -4l4 4-4 4" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>') + '</g>'; }
      });
      if (glDrag) { var G0 = glGet(glDrag.id); if (G0 && glDrag.at) h += tagSvg(glDrag.off ? 'Let go: it goes away' : String(Math.round((G0.p - glDrag.z[G0.a === 'x' ? 0 : 1]) * 10) / 10), glDrag.at, -30); }
      return h;
    }
    function glFoot(g) { var c = o.center ? o.center() : [200, 200]; return g.a === 'x' ? [g.p, c[1]] : [c[0], g.p]; } // its handle: on the line, in the middle of the screen
    // The small bar beside the line picked in Guides: its exact place, lock, remove.
    var glBar = document.createElement('div'); glBar.className = 'abbar glbar hidden'; (o.uiHost || stage).appendChild(glBar);
    glBar.innerHTML = '<label><small></small><input type="number" step="1" inputmode="decimal"></label><button type="button" data-g="l" aria-label="Lock it in place" title="Lock it in place"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></button><button type="button" data-g="x" aria-label="Remove this guide line" title="Remove this guide line"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13"/></svg></button>';
    glBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    glBar.addEventListener('click', function (e) { var b = e.target.closest('button'), g = glSel && glGet(glSel); if (!b || !g) return; if (b.dataset.g === 'l') glSet(g.id, { l: g.l ? 0 : 1 }); else { glPut(glList().filter(function (x) { return x.id !== g.id; })); glSel = null; } commit(); drawUi(); });
    var glIn = glBar.querySelector('input');
    glIn.addEventListener('focus', function () { setTimeout(function () { glIn.select(); }, 0); });
    glIn.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') glIn.blur(); });
    glIn.addEventListener('change', function () { var g = glSel && glGet(glSel), v = parseFloat(glIn.value); if (!g || !isFinite(v) || g.l) return drawUi(); glSet(g.id, { p: r1(v + glZero()[g.a === 'x' ? 0 : 1]) }); commit(); drawUi(); });
    function glPlace() {
      var g = tool === 'guide' && glSel && !glDrag && !drag ? glGet(glSel) : null; if (glBar.classList.contains('hidden') !== !g) glBar.classList.toggle('hidden', !g);
      if (g) {
        var ax = g.a === 'x', nm = ax ? 'From left' : 'From top', v = String(Math.round((g.p - glZero()[ax ? 0 : 1]) * 10) / 10), lk = glBar.querySelector('[data-g=l]'); if (glBar.querySelector('small').textContent !== nm) glBar.querySelector('small').textContent = nm;
        if (document.activeElement !== glIn && glIn.value !== v) glIn.value = v; glIn.disabled = !!g.l; if (lk.getAttribute('aria-pressed') !== String(!!g.l)) lk.setAttribute('aria-pressed', String(!!g.l));
        var f = glFoot(g), s = o.toScreen(f[0], f[1]), hst = o.uiHost || stage, W = hst.clientWidth, H = hst.clientHeight, sd = abSides(W).slice(2), bw = glBar.offsetWidth, bh = glBar.offsetHeight, x = ax ? s[0] + 22 : s[0] - bw / 2, y = ax ? s[1] - bh / 2 : s[1] + 26;
        if (ax && x + bw > sd[1]) x = s[0] - 22 - bw; if (y + bh > H - 90) y = s[1] - 26 - bh;
        glBar.style.left = Math.round(Math.max(sd[0], Math.min(sd[1] - bw, x))) + 'px'; glBar.style.top = Math.round(Math.max(64, y)) + 'px';
      }
      rulDraw();
    }
    // The rulers: two strips along the top and the left edge, drawn again only when the page moved. Put away on a turned page.
    var rulEl = null, rulKey = '', rulTop = 0, rulAt = 0, RW = 22;
    function rulOn() { return !!(opt.guide && opt.guide.rul) && o.toScreen && o.center && Math.abs(Math.sin(o.center()[2] || 0)) < 0.002 && Math.cos(o.center()[2] || 0) > 0; }
    function rulMake() {
      rulEl = [0, 1].map(function (i) {
        var c = document.createElement('canvas'); c.className = 'qn-ruler'; c.setAttribute('aria-label', i ? 'Ruler: drag right for an upright guide line' : 'Ruler: drag down for a level guide line'); (o.uiHost || stage).appendChild(c); var pd = null;
        c.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); if (glDrag || e.button) return; try { c.setPointerCapture(e.pointerId); } catch (x) {} pd = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
        c.addEventListener('pointermove', function (e) {
          if (!pd || e.pointerId !== pd.id) return; e.stopPropagation(); if (!glDrag) { if (Math.hypot(e.clientX - pd.x, e.clientY - pd.y) < 5) return; glNew(i ? 'x' : 'y'); }
          var p = o.toPage(e.clientX, e.clientY); glDrag.at = p; glMove(p, e.clientX, e.clientY);
        });
        ['pointerup', 'pointercancel'].forEach(function (n) { c.addEventListener(n, function (e) { if (!pd || e.pointerId !== pd.id) return; e.stopPropagation(); pd = null; if (glDrag && n === 'pointercancel') glDrag.off = true; glEnd(); }); });
        return c;
      });
    }
    function glNew(a) { var g = { id: uid('g'), a: a, p: 0 }; glPut(glList().concat([g])); glSel = g.id; glDrag = { id: g.id, a: a, z: glZero(), fresh: true, far: false, off: false, at: null }; return g; }
    function glOver(cx, cy) { if (!rulOn() || cx == null) return false; var r = (o.uiHost || stage).getBoundingClientRect(); return cx - r.left < RW || cy - r.top < rulTop + RW; }
    function rulDraw() {
      var on = rulOn(); if (!on) { if (rulEl && rulKey) { rulKey = ''; rulEl.forEach(function (c) { c.style.display = 'none'; }); } return; }
      if (!rulEl) rulMake();
      var hst = o.uiHost || stage, W = hst.clientWidth, H = hst.clientHeight, now = performance.now(), z = Z(), g0 = glZero(), s0 = o.toScreen(g0[0], g0[1]);
      if (!rulKey || now - rulAt > 500) { rulAt = now; var tb = document.querySelector('#topChrome'), tr = tb && tb.getBoundingClientRect(); rulTop = tr && tr.height && tr.bottom > 0 ? Math.max(0, Math.round(tr.bottom - hst.getBoundingClientRect().top)) : 0; }
      var key = [W, H, rulTop, z.toFixed(4), s0[0].toFixed(1), s0[1].toFixed(1), document.documentElement.dataset.shade || ''].join(); if (key === rulKey) return; rulKey = key;
      var dpr = Math.min(2, window.devicePixelRatio || 1), cs = getComputedStyle(stage), v = function (n, d) { return cs.getPropertyValue(n).trim() || d; }, bg = v('--surface', '#fff'), ink = v('--muted', '#777'), rl = v('--rule', '#ccc');
      var step = 1, m = 0; while (step * z < 56) step = [1, 2, 5][++m % 3] * Math.pow(10, Math.floor(m / 3)); var sub = step * z / 10 >= 4 ? 10 : step * z / 5 >= 4 ? 5 : 2; if (m % 3 === 1 && sub === 5) sub = 4;
      rulEl.forEach(function (c, i) {
        var w = i ? RW : W, h = i ? H - rulTop : RW, x = c.getContext('2d'); c.style.display = ''; c.style.left = '0'; c.style.top = rulTop + 'px'; c.style.width = w + 'px'; c.style.height = h + 'px';
        if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
        x.setTransform(dpr, 0, 0, dpr, 0, 0); x.fillStyle = bg; x.fillRect(0, 0, w, h); x.fillStyle = x.strokeStyle = ink; x.lineWidth = 1; x.font = '9px sans-serif'; x.beginPath();
        var off = i ? s0[1] - rulTop : s0[0], n = i ? h : w, a = Math.ceil((RW - off) / z / step * sub), e = Math.floor((n - off) / z / step * sub);
        for (var q = a; q <= e; q++) {
          var at = Math.round(off + q * step / sub * z) + 0.5, big = q % sub === 0, t = big ? 11 : q % (sub / 2) === 0 ? 7 : 4;
          if (i) { x.moveTo(RW, at); x.lineTo(RW - t, at); } else { x.moveTo(at, RW); x.lineTo(at, RW - t); }
          if (big) { var lab = String(Math.round(q / sub * step)); if (i) { x.save(); x.translate(8, at + 3); x.rotate(Math.PI / 2); x.fillText(lab, 0, 0); x.restore(); } else x.fillText(lab, at + 3, 9); }
        }
        x.stroke(); x.strokeStyle = rl; x.beginPath(); if (i) { x.moveTo(RW - 0.5, RW); x.lineTo(RW - 0.5, h); x.clearRect(0, 0, RW, 0); } else { x.moveTo(0, RW - 0.5); x.lineTo(w, RW - 0.5); } x.stroke();
      });
    }
    self.glAdd = function (a) { // Guides: a new line in the middle of the screen (beside one that is there already)
      var c = o.center ? o.center() : [200, 200], v = Math.round(a === 'x' ? c[0] : c[1]), t = 24 / Z(); while (glNear(a, v, 2 / Z())) v += Math.round(t) || 1;
      var g = { id: uid('g'), a: a, p: r1(v) }; glPut(glList().concat([g])); glSel = g.id; commit(); drawUi();
    };
    self.glCount = function () { return glList().length; };

    var MIRT = { pen: 1, curve: 1, vector: 1, fill: 1 }, mirBarOn = false;
    function matPt(m, q) { return [m[0] * q[0] + m[2] * q[1] + m[4], m[1] * q[0] + m[3] * q[1] + m[5]]; }
    function mirItem(src, m) {
      var it = JSON.parse(JSON.stringify(src)), map = function (q) { return matPt(m, q); }, rnd = function (v) { return Math.round(v * 1000) / 1000; };
      it.id = uid(it.t === 'f' ? 'f' : 's'); delete it.cva;
      if (it.t === 'f') { it.d = src.d.map(function (ring) { return ring.map(function (q) { var w = map(q); return [rnd(w[0]), rnd(w[1])]; }); }); return it; }
      if (src.cv) {
        var sh = shOf(src), ns = sh ? shAfter(sh, map) : null;
        if (ns) { it.sh = ns; it.cv = shCv(ns, src.cv); }
        else { delete it.sh; it.cv.c = src.cv.c.map(function (q) { var w = map(q); return [rnd(w[0]), rnd(w[1])]; }); delete it.cv._out; }
        cvApply(it);
      } else it.p = src.p.map(function (q) { var w = map(q); return [rnd(w[0]), rnd(w[1])].concat(q.slice(2)); });
      if (src.vs) grFollow(it, src, map);
      return it;
    }
    function mirPts(it) { return it.t === 'f' ? it.d[0] : it.p; }
    function mirSame(a, b) { // b lies on a (within a page unit): a circle in the middle of the line, a line along it
      var A = mirPts(a), B = mirPts(b); if (!A || !B || !A.length || !B.length) return false;
      var n = Math.min(24, B.length), ok = true;
      for (var i = 0; i < n && ok; i++) {
        var q = B[Math.floor(i * B.length / n)], best = Infinity;
        for (var j = 0; j < A.length; j++) { var u = A[j], v = A[j + 1] || (a.t === 'f' ? A[0] : u), dx = v[0] - u[0], dy = v[1] - u[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((q[0] - u[0]) * dx + (q[1] - u[1]) * dy) / l)) : 0, d = Math.hypot(q[0] - u[0] - t * dx, q[1] - u[1] - t * dy); if (d < best) best = d; }
        ok = best < 1;
      }
      return ok;
    }
    function mirNew(list, quiet) { // the copies of things just drawn; the caller records the undo step (quiet: it draws them too)
      var mm = G ? G.mirrorMaps() : []; if (!mm.length) return;
      list.forEach(function (it) {
        var l = layerOf(it); if (!l) return; var at = l.items.indexOf(it), all = [it];
        mm.forEach(function (m) { var c = mirItem(it, m); if (all.some(function (x) { return mirSame(x, c) && mirSame(c, x); })) return; all.push(c); invalidate(c); });
        if (all.length < 2) return;
        l.items.splice.apply(l.items, [at + 1, 0].concat(all.slice(1)));
        if (!quiet) { if (at + all.length === l.items.length) all.slice(1).forEach(function (c) { addEl(l, c); }); else render(); }
      });
    }
    function mirCurve() { // a curve of points (B-spline and the like) is finished
      if (!cedit || !cedit.fresh) return; cedit.fresh = false; var e = byId(cedit.id); if (e && e.it.cv && e.it.cv.c.length >= 2) { flushPatch(); mirNew([e.it]); }
    }
    function mirGhost() { // the copies of a path or shape still being drawn, faint
      var it = null, e = null;
      if (drag && drag.vec === 'shape' && drag.id) e = byId(drag.id);
      else if (vedit && vedit.build && vedit.fresh) e = vAct(); else if (cedit && cedit.building && cedit.fresh) e = byId(cedit.id);
      if (e) it = e.it; var h = '';
      if (it && it.p && it.p.length > 1) { var g = itemSvg(Object.assign({}, it, { id: 'mir' + it.id })); G.mirrorMaps().forEach(function (m) { h += '<g transform="translate(' + M + ' ' + M + ') matrix(' + m.join(' ') + ')" opacity=".5">' + g + '</g>'; }); }
      if (drag && drag.curve === 'trace' && drag.pts.length > 1) { var k = 1 / Z(); G.mirrorMaps().forEach(function (m) { h += '<path d="M' + drag.pts.map(function (q) { var w = matPt(m, q); return (w[0] + M).toFixed(1) + ' ' + (w[1] + M).toFixed(1); }).join('L') + '" fill="none" stroke="var(--accent)" stroke-opacity=".6" stroke-width="' + 1.5 * k + '"/>'; }); }
      return h;
    }
    // Its small bar: 2 sides, 4 sides, Off. Under the handle that moves the line; gone as soon as something is drawn.
    var mirBar = document.createElement('div'); mirBar.className = 'abbar mirbar hidden'; (o.uiHost || stage).appendChild(mirBar);
    mirBar.innerHTML = '<button type="button" data-mr="2">2 sides</button><button type="button" data-mr="4">4 sides</button><button type="button" data-mr="0">Off</button>';
    mirBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    mirBar.addEventListener('click', function (e) { var b = e.target.closest('[data-mr]'); if (b) self.mirrorSet(+b.dataset.mr); });
    function mirPlace() {
      var m = G && G.mirror(), on = !!m && (tool === 'guide' || (mirBarOn && !!MIRT[tool])) && !(drag && !drag.guide);
      if (mirBar.classList.contains('hidden') !== !on) mirBar.classList.toggle('hidden', !on);
      if (!on) return;
      [].forEach.call(mirBar.children, function (b) { if (b.dataset.mr !== '0') { var v = String(+b.dataset.mr === m.n); if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); } });
      var q = G.mirrorFoot(1 / Z()), s = o.toScreen(q[0], q[1]), hst = o.uiHost || stage, W = hst.clientWidth, H = hst.clientHeight, bw = mirBar.offsetWidth, bh = mirBar.offsetHeight, y = s[1] + 20;
      if (y + bh > H - 70) y = s[1] - 20 - bh;
      mirBar.style.left = Math.round(Math.max(8, Math.min(W - bw - 8, s[0] - bw / 2))) + 'px'; mirBar.style.top = Math.round(Math.max(8, Math.min(H - bh - 8, y))) + 'px';
    }
    self.mirrorSet = function (n) { // 0 off, 2 or 4 sides; no number: on or off
      if (!G) return; if (vedit && vedit.build) vFinish(); if (cedit && cedit.building) cFinishBuild();
      if (n == null) n = G.mirror() ? 0 : 2;
      G.mirrorSet((o.center ? o.center() : [200, 200, 0]).slice(), n); mirBarOn = !!n; drawUi(); if (o.mirrorInfo) o.mirrorInfo();
    };
    self.mirrorState = function () { var m = G && G.mirror(); return m ? m.n : 0; };
    self.mirrorAt = function (p) { return !!(G && MIRT[tool] && G.mirrorHit(p, 1 / Z(), false)); };
    function curveEnd() { // stop editing; a curve still being placed with one point is dropped
      var e = cedit && byId(cedit.id); cedit = null;
      if (e && e.it.cv && e.it.cv.c.length < 2) { dropE(e); render(); commit(); }
      curveInfo(); drawUi();
    }
    function pickEnd(it, i) { // remember picked end points (two, for Join)
      var e = endOf(it.cv, i); if (e < 0 || it.cv.cl) return;
      var L = cedit.ends || (cedit.ends = []);
      if (L.some(function (x) { return x.id === it.id && x.e === e; })) return;
      L.push({ id: it.id, e: e }); if (L.length > 2) L.shift();
    }
    function pointHit(p, R) { // a control point of any curve, the one being edited first
      var list = curves(), best = null;
      if (cedit) list.sort(function (a, b) { return (b.id === cedit.id) - (a.id === cedit.id); });
      list.forEach(function (it) { var i = CV().nearest(it.cv, p[0], p[1], R); if (i >= 0 && (!best || (cedit && it.id === cedit.id && best.it.id !== cedit.id))) best = { it: it, i: i }; });
      return best;
    }
    function curveDown(p, vk) { // vk: called by the Vector tool's Curve (3.67): its kind and way of making, the look for new paths
      if (!CV()) return false;
      var R = 18 / Z(), e = cedit && byId(cedit.id);
      var K = vk ? vKind() : (opt.curve.k || 'bspline'), HOW = vk ? vHow() : opt.curve.how;
      if (cedit && !e) cedit = null;
      if (e && cedit.building) {
        var cv = e.it.cv, i = CV().nearest(cv, p[0], p[1], R), la = lastAnchor(cv);
        if (i === la && cv.c.length > 1) { drag = { curve: 'finish' }; return true; } // the last point again: done
        if (i === 0 && cv.c.length > (cv.k === 'bezier' ? 6 : 2)) { drag = { curve: 'close' }; return true; } // the first one: a loop
        if (i < 0) {
          var t = own(e.it), ni = CV().addPt(t.cv, [p[0], p[1]]); cedit.pi = ni; cvRedraw(t);
          drag = { curve: 'pt', id: t.id, i: ni, start: p, last: p, far: false, adding: true }; curveInfo(); drawUi(); return true;
        }
      }
      var ph = pointHit(p, R);
      if (ph) {
        if (!cedit || cedit.id !== ph.it.id) cedit = { id: ph.it.id, pi: ph.i, ends: cedit ? cedit.ends : [] };
        drag = { curve: 'pt', id: ph.it.id, i: ph.i, start: p, last: p, far: false };
        return true;
      }
      if (e && !cedit.building && hits(e.it, p[0], p[1], 10 / Z())) { drag = { curve: 'ins', id: e.it.id, start: p }; return true; }
      var under = null;
      curves().forEach(function (it) { if (hits(it, p[0], p[1], 10 / Z())) under = it; });
      if (under) { cedit = { id: under.id, pi: -1, ends: cedit ? cedit.ends : [] }; drag = { curve: 'none' }; curveInfo(); drawUi(); return true; }
      if (cedit) { curveEnd(); drag = { curve: 'none' }; return true; } // a tap on empty space lets go
      var L = active();
      if (!editable(L)) { o.notice(L.vis ? 'This layer is locked.' : 'This layer is hidden.'); return false; }
      if (HOW === 'trace') { drag = { curve: 'trace', pts: [p], layer: L, k: K, vk: !!vk }; return true; }
      var k = K, nc = { k: k, c: [[p[0], p[1]]] };
      if (k === 'nurbs' || k === 'tspline') nc.w = [1];
      var it = newCurve(nc); if (vk) vLookNew(it); L.items.push(it); addEl(L, it);
      cedit = { id: it.id, pi: 0, building: true, fresh: true, ends: [], picks: [] };
      drag = { curve: 'pt', id: it.id, i: 0, start: p, last: p, far: false, adding: true };
      curveInfo(); drawUi(); return true;
    }
    function curveMove(p) {
      var d = drag;
      if (d.curve === 'trace') { d.pts.push(p); uiSoon(); return; }
      if (d.curve !== 'pt') return;
      if (!d.far && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 5 / Z()) d.far = true;
      if (!d.far) return;
      var e = byId(d.id); if (!e) return;
      var t = own(e.it), cv = t.cv;
      if (d.adding && cv.k === 'bezier' && d.i % 3 === 0) { // placing a Bézier anchor: the drag pulls out its handles
        var A = cv.c[d.i];
        cv._out = [p[0], p[1]];
        if (d.i > 0) cv.c[d.i - 1] = [2 * A[0] - p[0], 2 * A[1] - p[1]];
      } else CV().movePt(cv, d.i, p[0] - d.last[0], p[1] - d.last[1]);
      d.last = p; cvRedraw(t);
    }
    function replaceItems(oldIt, list) { // swap one curve for others in its place
      var l = layerOf(oldIt); if (!l) return;
      var at = l.items.indexOf(oldIt); l.items.splice.apply(l.items, [at, 1].concat(list));
    }
    function curveUp(d, p) {
      var e = d.id ? byId(d.id) : cedit && byId(cedit.id);
      if (d.curve === 'finish' || d.curve === 'close') {
        if (e && d.curve === 'close') { var cl = CV().close(e.it.cv); if (cl) { var t0 = own(e.it); t0.cv = cl; cvRedraw(t0); } }
        if (cedit) { cedit.building = false; cedit.pi = -1; cedit.ends = []; }
        mirCurve();
        if (e && e.it.cv.c.length < 2) curveEnd(); else { flushPatch(); commit(); }
        if (tool === 'vector') cedit = null; // (3.67) the Vector tool's Curve lets go of a finished curve: the next tap starts another (Nodes edits it)
        curveInfo(); drawUi(); return;
      }
      if (d.curve === 'trace') {
        var pts = d.pts, len = 0;
        for (var i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (len < 12 / Z()) { drawUi(); return; }
        var bx = boundsOfPts(pts), closed = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < Math.max(14 / Z(), 0.08 * Math.hypot(bx.w, bx.h));
        var it = newCurve(CV().fit(pts, d.k || opt.curve.k || 'bspline', Math.max(cvTol(), widthOf({ b: opt.pen.b, s: opt.pen.s }) * 0.12), closed));
        if (d.vk) vLookNew(it); // (3.67) the Vector tool's settings for new ones
        d.layer.items.push(it); addEl(d.layer, it); mirNew([it]); cedit = d.vk ? null : { id: it.id, pi: -1, ends: [], picks: [] };
        commit(); curveInfo(); drawUi(); return;
      }
      if (d.curve === 'ins') {
        if (!e || Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 6 / Z()) return;
        var t1 = own(e.it), ni = CV().insertAt(t1.cv, p[0], p[1]);
        if (ni >= 0) { cedit.pi = ni; cvRedraw(t1); flushPatch(); commit(); }
        curveInfo(); drawUi(); return;
      }
      if (d.curve === 'pt' && e) {
        cedit.pi = d.i;
        if (!d.far) { pickEnd(e.it, d.i); if (d.adding) { flushPatch(); commit(); } curveInfo(); drawUi(); return; }
        // (3.64) An end dropped on another curve's end no longer joins them by itself: Join does that, only when tapped.
        flushPatch(); commit(); curveInfo(); drawUi();
      }
    }
    function joinCurves(a, ea, b, eb) {
      if (!layerOf(a) || !layerOf(b)) { if (cedit) cedit.other = null; o.notice('Parts of a shape can\'t be joined to other curves: Take the part out of its shape first.'); curveInfo(); drawUi(); return; } // (3.72)
      var j = CV().join(a.cv, b.cv, ea, eb), t = own(a); t.cv = j; delete t.cva; cvApply(t); invalidate(t);
      var lb = layerOf(b); if (lb) lb.items.splice(lb.items.indexOf(b), 1);
      cedit = j.pa ? null : { id: t.id, pi: -1, ends: [], picks: [] }; render(); commit(); curveInfo(); drawUi();
      if (j.pa && tool === 'vector') { vStart(t); vInfo(); drawUi(); } // (3.67) two kinds joined: a path, edited by its nodes
      o.notice(j.pa ? 'Joined into one vector path: each part keeps its shape (the Vector tool edits its nodes).' : 'Joined into one curve.'); // (3.64) two kinds: a path
    }
    // The buttons in the Curve tool's card and quick panel.
    self.curveAct = function (a, v) {
      var e = cedit && byId(cedit.id);
      if (a === 'done') { if (cedit && cedit.building && e && e.it.cv.c.length >= 2) { cedit.building = false; cedit.pi = -1; mirCurve(); commit(); curveInfo(); drawUi(); return; } curveEnd(); return; }
      if (!e) return curveInfo();
      var it = e.it, cv = it.cv, t;
      if (a === 'kind') { // the same curve as another kind
        if (!v || v === cv.k) return curveInfo();
        // The curve remembers its earlier forms until it is edited, so flipping back gives exactly what it was.
        t = own(it); var keep = cv.cl, alt = t.cva || {}; alt[cv.k] = CV().clone(cv);
        t.cv = alt[v] ? CV().clone(alt[v]) : CV().convert(cv, v, Math.max(0.4, cvTol() * 0.6)); t.cva = alt;
        if (keep && v === 'tspline' && !alt.tspline) o.notice('A T-spline stays open: its two ends meet.');
        cedit.pi = -1; cedit.ends = []; cvRedraw(t, true); flushPatch(); commit(); curveInfo(); drawUi(); return;
      }
      if (a === 'del') { if (cedit.pi < 0) return o.notice('Tap a point first.'); t = own(it); if (!CV().removePt(t.cv, cedit.pi)) return o.notice(cv.k === 'bezier' ? 'Pick an anchor (a round point); a curve keeps at least two.' : 'A curve keeps at least two points.'); cedit.pi = -1; cvRedraw(t); flushPatch(); commit(); }
      else if (a === 'close') { var cl = CV().close(cv); if (!cl) return o.notice('It needs at least three points to close.'); t = own(it); t.cv = cl; cedit.building = false; cvRedraw(t); flushPatch(); mirCurve(); commit(); }
      else if (a === 'break') {
        if (cedit.pi < 0) return o.notice('Tap the point to break at first.');
        var parts = CV().breakAt(cv, cedit.pi); if (!parts) return o.notice('Pick a point between the ends to break there.');
        var made = parts.map(function (pc, i) { var c = JSON.parse(JSON.stringify(it)); c.id = i ? uid('s') : it.id; c.cv = pc; return cvApply(c); });
        replaceItems(it, made); cedit = { id: made[made.length - 1].id, pi: -1, ends: [] }; render(); commit(); o.notice(made.length > 1 ? 'Broken into two curves.' : 'The loop is open there now.');
      }
      else if (a === 'join') {
        var E = cedit.ends || [];
        if (E.length < 2) return o.notice('Tap an end point of one curve, then an end point of another (or the other end of this one), then Join.');
        var A = byId(E[0].id), B = byId(E[1].id); if (!A || !B) { cedit.ends = []; return curveInfo(); }
        if (A.it === B.it) { var c2 = CV().close(A.it.cv); if (!c2) return o.notice('It needs at least three points to close.'); t = own(A.it); t.cv = c2; cedit = { id: t.id, pi: -1, ends: [] }; cvRedraw(t); flushPatch(); commit(); o.notice('The two ends are joined: a loop.'); }
        else return joinCurves(A.it, E[0].e, B.it, E[1].e);
      }
      else if (a === 'topen') { t = own(it); delete t.cv; invalidate(t); cedit = null; render(); commit(); o.notice('It is a pen line now: Nudge and Smooth bend it freely.'); }
      curveInfo(); drawUi();
    };
    self.curveWeight = function (v, done) { // how hard the picked point pulls (NURBS, T-spline)
      var e = cedit && byId(cedit.id); if (!e || cedit.pi < 0 || !e.it.cv.w) return;
      var t = own(e.it); t.cv.w[cedit.pi] = Math.max(0.05, Math.min(20, v)); cvRedraw(t);
      if (done) { flushPatch(); commit(); }
    };
    self.curveState = curveInfo;
    self.curveStop = function () { if (cedit) curveEnd(); }; // (3.60, #235, #236) leaving the Curve tool for a tool the engine does not know (Hand, Text, Select…): a lone point goes, the end markers go
    self.editCurve = function (id) { var e = byId(id); if (!e || !e.it.cv) return; if (tool === 'vector') { if (isSpline(e.it)) cStart(e.it); else vStart(e.it); vInfo('node'); curveInfo(); drawUi(); return; } cedit = { id: id, pi: -1, ends: [], picks: [] }; curveInfo(); drawUi(); };
    // (#285) All the faint end dots are one path: as a circle each, every zoom step rebuilt and restyled hundreds of elements.
    function endDots(pts, k) {
      if (!pts.length) return '';
      var r = 3.2 * k, a = 'a' + r + ' ' + r + ' 0 1 0 ', R = function (x) { return Math.round(x * 10) / 10; }, d = '', back = a + (2 * r) + ' 0' + a + (-2 * r) + ' 0';
      for (var i = 0; i < pts.length; i++) d += 'M' + R(pts[i][0] + M - r) + ' ' + R(pts[i][1] + M) + back; // (toFixed is several times slower)
      return '<path class="ends" d="' + d + '" fill="var(--surface)" stroke="var(--muted)" stroke-width="' + k + '"/>';
    }
    function curveUi(inVec) {
      var h = '', k = 1 / Z(), P = function (q) { return (q[0] + M).toFixed(1) + ' ' + (q[1] + M).toFixed(1); };
      if (drag && drag.curve === 'trace' && drag.pts.length > 1) h += '<path d="M' + drag.pts.map(P).join('L') + '" fill="none" stroke="var(--accent)" stroke-width="' + 1.6 * k + '" stroke-dasharray="' + 5 * k + ' ' + 4 * k + '"/>';
      var e = cedit && byId(cedit.id);
      // Every other curve shows its two ends faintly, so they can be picked for Join.
      if (!inVec) { var ends = []; curves().forEach(function (it) {
        if ((e && it === e.it) || it.cv.cl) return; var c2 = it.cv.c;
        c2.forEach(function (q, i) { if (i === 0 || i === c2.length - 1) ends.push(q); });
      }); h += endDots(ends, k); }
      if (cedit && cedit.other) { var ob = byId(cedit.other.id); if (ob && ob.it.cv) { var c1 = ob.it.cv.c, oq = cedit.other.e ? c1[c1.length - 1] : c1[0]; h += '<circle cx="' + (oq[0] + M) + '" cy="' + (oq[1] + M) + '" r="' + 11 * k + '" fill="none" stroke="#e67e22" stroke-width="' + 2.2 * k + '"/>'; } } // (3.67) Nodes: the other end for Join
      (cedit && cedit.ends || []).forEach(function (x) { var b = byId(x.id); if (!b || !b.it.cv) return; var c0 = b.it.cv.c, q = x.e ? c0[c0.length - 1] : c0[0]; if (q) h += '<circle cx="' + (q[0] + M) + '" cy="' + (q[1] + M) + '" r="' + 11 * k + '" fill="none" stroke="#e67e22" stroke-width="' + 2.2 * k + '"/>'; });
      if (!e || !e.it.cv) return h;
      var cv = e.it.cv, c = cv.c, dash = ' stroke-dasharray="' + 4 * k + ' ' + 3 * k + '"';
      if (cv.k === 'bezier') {
        for (var i = 0; i < c.length; i++) if (i % 3 === 1 && c[i - 1]) h += '<path d="M' + P(c[i - 1]) + 'L' + P(c[i]) + '" stroke="var(--accent)" stroke-width="' + k + '" fill="none"/>'; else if (i % 3 === 2 && c[i + 1]) h += '<path d="M' + P(c[i]) + 'L' + P(c[i + 1]) + '" stroke="var(--accent)" stroke-width="' + k + '" fill="none"/>';
      } else if (cv.k !== 'line' && cv.k !== 'catmull' && c.length > 1) h += '<path d="M' + c.map(P).join('L') + (cv.cl ? 'Z' : '') + '" fill="none" stroke="var(--accent)" stroke-opacity=".6" stroke-width="' + k + '"' + dash + '/>';
      c.forEach(function (q, i) {
        var on = i === cedit.pi || (cedit.picks && cedit.picks.indexOf(i) > -1), x = q[0] + M, y = q[1] + M, fill = on ? 'var(--accent)' : 'var(--surface)';
        if (!CV().isAnchor(cv, i)) h += '<rect x="' + (x - 4.5 * k) + '" y="' + (y - 4.5 * k) + '" width="' + 9 * k + '" height="' + 9 * k + '" fill="' + fill + '" stroke="var(--accent)" stroke-width="' + 1.6 * k + '"/>';
        else {
          var end = !cv.cl && (i === 0 || i === c.length - 1);
          h += '<circle cx="' + x + '" cy="' + y + '" r="' + (end ? 7.5 : 6) * k + '" fill="' + fill + '" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>';
          if (cv.w && cv.w[i] != null && Math.abs(cv.w[i] - 1) > 0.01) h += '<text x="' + (x + 9 * k) + '" y="' + (y - 9 * k) + '" font-size="' + 11 * k + '" fill="var(--accent)">×' + (Math.round(cv.w[i] * 10) / 10) + '</text>';
        }
      });
      return h;
    }

    // ---- (3.68) Snapping: a switch (opt.snap.on) with five kinds (n nodes, e edges, c centres, g the page's grid, gd the
    // drawing guides), each on unless turned off. What is placed or dragged by the Vector tool (nodes, handles, control
    // points, a shape's corners) lands on a node, a centre or an edge near it, or on a guide's edge; otherwise its x and y
    // each line up with a node or centre (a guide line shows) or a grid line. The selection moved by Select lines its
    // edges and middle up with other things' edges and middles (and the grid). Targets are gathered once per drag, from
    // what is on screen (and a margin); the tolerance is 10 px on screen.
    var snapHit = null;
    function snapOn() { return !!(opt.snap && opt.snap.on && opt.snap.on !== '0'); }
    function snapK(k) { var s = opt.snap || {}; return s[k] !== false && s[k] !== '0' && s[k] !== 0; }
    function snapBegin(skipIds, skipPts) {
      var V = o.view ? o.view() : null, m = V ? Math.max(V.w, V.h) * 0.25 : 0, T = { pts: [], cen: [], items: [], bx: [], n: 0 };
      var inView = function (b) { return !V || !(b.x > V.x + V.w + m || b.x + b.w < V.x - m || b.y > V.y + V.h + m || b.y + b.h < V.y - m); };
      var addBox = function (b) { if (!b || !(b.w >= 0)) return; T.bx.push(b); T.cen.push([b.x + b.w / 2, b.y + b.h / 2]); };
      layers.forEach(function (l) {
        if (!l.vis) return;
        l.items.forEach(function (it) {
          if ((skipIds && skipIds[it.id]) || T.n > 2500) return;
          var b = itemBox(it); if (!b || !inView(b)) return;
          T.n++; T.items.push({ it: it, b: b }); addBox(it.t === 's' || it.t === 'f' ? geoBox([it]) || b : b); // edges and middles of the outline itself (no line width)
          if (it.t === 's' && it.cv && it.cv.c) {
            if (isSpline(it)) it.cv.c.forEach(function (q) { T.pts.push([q[0], q[1]]); });
            else nodesFor(it).n.forEach(function (nd) { T.pts.push(nd.a); });
            (spOf(it) || []).forEach(function (h) { for (var i = 0; i < h.c.length; i += 3) T.pts.push(h.c[i]); });
          } else if (it.t === 's' && it.p && it.p.length) { T.pts.push(it.p[0], it.p[it.p.length - 1]); }
          else if (boxy(it)) textCorners(it).forEach(function (q) { T.pts.push(q); });
          else if (it.t === 'f') it.d.forEach(function (r) { if (r.length <= 48) r.forEach(function (q) { T.pts.push(q); }); });
        });
      });
      if (BX && BX.list) BX.list().forEach(function (bi) { if (skipIds && skipIds['box:' + bi.id]) return; var r = BX.rect(bi.id); if (r && !r.r && inView(r)) { addBox(r); [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].forEach(function (q) { T.pts.push(q); }); } });
      abList().forEach(function (a) { if (!a || a.tb || !(a.w > 0) || (skipIds && skipIds['ab:' + a.id])) return; var r = { x: a.x, y: a.y, w: a.w, h: a.h }; if (inView(r)) { addBox(r); [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].forEach(function (q) { T.pts.push(q); }); } });
      if (skipPts && skipPts.length) T.pts = T.pts.filter(function (q) { return !skipPts.some(function (s) { return Math.abs(s[0] - q[0]) < 1e-6 && Math.abs(s[1] - q[1]) < 1e-6; }); });
      return T;
    }
    function snapEdge(T, p, tol) { // the nearest point on an outline within tol
      var best = null, bd = tol;
      var seg = function (a, b) {
        var dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, t = L > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
        var q = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; }
      };
      var run = function (P, cl) { for (var i = 1; i < P.length; i++) seg(P[i - 1], P[i]); if (cl && P.length > 2) seg(P[P.length - 1], P[0]); };
      T.items.forEach(function (e) {
        var b = e.b; if (p[0] < b.x - tol || p[0] > b.x + b.w + tol || p[1] < b.y - tol || p[1] > b.y + b.h + tol) return;
        var it = e.it;
        if (it.t === 'f') it.d.forEach(function (r) { run(r, true); });
        else if (boxy(it)) run(textCorners(it), true);
        else if (it.t === 's' && it.p) { run(it.p, !!(it.cv && it.cv.cl)); (spOf(it) || []).forEach(function (h) { run(h.p, true); }); }
      });
      T.bx.forEach(function (r) { if (p[0] < r.x - tol || p[0] > r.x + r.w + tol || p[1] < r.y - tol || p[1] > r.y + r.h + tol) return; run([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]], true); });
      return best;
    }
    function snapGrid() { var g = o.grid ? o.grid() : null; return g && g.w > 1 && g.h > 1 ? g : null; }
    function snapPt(d, p) { // p (page units) moved onto something near, for this drag d; snapHit tells the overlay what
      snapHit = null; glHit = null;
      if (!snapOn() || !d) return d ? glPull(p) : p; // (3.87) guide lines catch without Snapping too
      if (!d.snapT) d.snapT = snapBegin(d.snapSkip, d.snapPts);
      var T = d.snapT, tol = 10 / Z(), best = null;
      var cand = function (q, kind, dd) { var dist = dd != null ? dd : Math.hypot(q[0] - p[0], q[1] - p[1]); if (dist < tol && (!best || dist < best.d - 1e-9)) best = { q: [q[0], q[1]], d: dist, k: kind }; };
      if (snapK('n')) T.pts.forEach(function (q) { cand(q, 'n'); });
      if (snapK('c')) T.cen.forEach(function (q) { cand(q, 'c'); });
      if (!best && snapK('e')) { var eq = snapEdge(T, p, tol); if (eq) cand(eq, 'e'); }
      if (!best && snapK('gd') && G && G.count && G.count()) {
        var gs = G.snap(p, tol);
        if (gs && gs.t === 'l') { var dx = gs.b[0] - gs.a[0], dy = gs.b[1] - gs.a[1], L = dx * dx + dy * dy, t = L > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - gs.a[0]) * dx + (p[1] - gs.a[1]) * dy) / L)) : 0; cand([gs.a[0] + dx * t, gs.a[1] + dy * t], 'gd'); }
        else if (gs && gs.t === 'a') { var ux = p[0] - gs.c[0], uy = p[1] - gs.c[1], ul = Math.hypot(ux, uy) || 1; cand([gs.c[0] + ux / ul * gs.r, gs.c[1] + uy / ul * gs.r], 'gd'); }
      }
      if (best) { snapHit = { p: best.q, k: best.k }; return best.q; }
      // Nothing near: x and y each line up on their own (with a node or a centre: a guide line shows; or a grid line).
      var ax = null, ay = null, lines = [];
      var tryA = function (q, kind) {
        var dx2 = Math.abs(q[0] - p[0]), dy2 = Math.abs(q[1] - p[1]);
        if (dx2 < tol && (!ax || dx2 < ax.d)) ax = { v: q[0], d: dx2, q: q, k: kind };
        if (dy2 < tol && (!ay || dy2 < ay.d)) ay = { v: q[1], d: dy2, q: q, k: kind };
      };
      if (snapK('n')) T.pts.forEach(function (q) { tryA(q, 'n'); });
      if (snapK('c')) T.cen.forEach(function (q) { tryA(q, 'c'); });
      var gr = snapK('g') ? snapGrid() : null;
      if (gr) {
        var gx = Math.round(p[0] / gr.w) * gr.w, gy = Math.round(p[1] / gr.h) * gr.h;
        if (Math.abs(gx - p[0]) < tol && (!ax || Math.abs(gx - p[0]) < ax.d)) ax = { v: gx, d: Math.abs(gx - p[0]), k: 'g' };
        if (Math.abs(gy - p[1]) < tol && (!ay || Math.abs(gy - p[1]) < ay.d)) ay = { v: gy, d: Math.abs(gy - p[1]), k: 'g' };
      }
      if (glOn()) { var gx1 = glNear('x', p[0], tol), gy1 = glNear('y', p[1], tol); glHit = {}; if (gx1 && (!ax || gx1.d <= ax.d)) { ax = { v: gx1.v, d: gx1.d, k: 'gl' }; glHit[gx1.id] = 1; } if (gy1 && (!ay || gy1.d <= ay.d)) { ay = { v: gy1.v, d: gy1.d, k: 'gl' }; glHit[gy1.id] = 1; } } // (3.87)
      if (!ax && !ay) return p;
      var out = [ax ? ax.v : p[0], ay ? ay.v : p[1]];
      if (ax && ax.q) lines.push([ax.q[0], ax.q[1], out[0], out[1]]);
      if (ay && ay.q) lines.push([ay.q[0], ay.q[1], out[0], out[1]]);
      snapHit = { p: out, k: (ax && ay && ax.k === 'g' && ay.k === 'g') ? 'g' : 'a', lines: lines };
      return out;
    }
    function snapMove(d, p) { // Select's move: the moved box's left, middle and right (top, middle, bottom) line up with others'
      snapHit = null;
      glHit = null; var gls = !!d && glOn(), son = snapOn(), lite = son ? 0 : { light: 5, strong: 10 }[mvSet().c] || 0; // (3.87), (3.94) the gentle catch, when Snapping is off
      if ((!son && !gls && !lite) || !d || !d.b) return p;
      if (!d.snapT) d.snapT = son ? snapBegin(mvSkip(d)) : { bx: lite ? mvNear(d) : [], pts: [], items: [], cen: [] };
      mvFrom(d);
      var T = d.snapT, tol = (son ? 10 : lite) / Z(), tolG = 10 / Z(), B = d.snapB, dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      var mx = [B.x + dx, B.x + B.w / 2 + dx, B.x + B.w + dx], my = [B.y + dy, B.y + B.h / 2 + dy, B.y + B.h + dy];
      var tx = [], ty = [];
      if (lite || snapK('e')) T.bx.forEach(function (r) { tx.push({ v: r.x, r: r }, { v: r.x + r.w, r: r }); ty.push({ v: r.y, r: r }, { v: r.y + r.h, r: r }); });
      if (lite || snapK('c')) T.bx.forEach(function (r) { tx.push({ v: r.x + r.w / 2, r: r }); ty.push({ v: r.y + r.h / 2, r: r }); });
      if (snapK('n')) T.pts.forEach(function (q) { tx.push({ v: q[0], q: q }); ty.push({ v: q[1], q: q }); });
      if (gls) glList().forEach(function (g) { (g.a === 'x' ? tx : ty).push({ v: g.p, gl: g.id }); });
      var gr = snapOn() && snapK('g') ? snapGrid() : null;
      var pick = function (vals, ts, step) {
        var b = null;
        vals.forEach(function (v, i) {
          ts.forEach(function (t) { var dd = Math.abs(t.v - v); if (dd < (t.gl ? tolG : tol) && (!b || dd < b.d)) b = { d: dd, c: t.v - v, t: t, i: i }; });
          if (step) { var gv = Math.round(v / step) * step, gd = Math.abs(gv - v); if (gd < tol && (!b || gd < b.d)) b = { d: gd, c: gv - v, t: null, i: i }; }
        });
        return b;
      };
      var bx = pick(mx, tx, gr && (gr.w)), by = pick(my, ty, gr && (gr.h));
      mvBuzz((bx ? 'x' + (bx.t ? bx.t.v : '') : '') + (by ? 'y' + (by.t ? by.t.v : '') : ''));
      if (!bx && !by) return p;
      var cx = bx ? bx.c : 0, cy = by ? by.c : 0, lines = [];
      var nb = { x: B.x + dx + cx, y: B.y + dy + cy, w: B.w, h: B.h };
      if ((bx && bx.t && bx.t.gl) || (by && by.t && by.t.gl)) { glHit = {}; if (bx && bx.t && bx.t.gl) glHit[bx.t.gl] = 1; if (by && by.t && by.t.gl) glHit[by.t.gl] = 1; }
      if (bx && bx.t && !bx.t.gl) { var X = mx[bx.i] + cx, ot = bx.t.r || { y: bx.t.q[1], h: 0 }; lines.push([X, Math.min(nb.y, ot.y), X, Math.max(nb.y + nb.h, ot.y + ot.h)]); }
      if (by && by.t && !by.t.gl) { var Y = my[by.i] + cy, ou = by.t.r || { x: by.t.q[0], w: 0 }; lines.push([Math.min(nb.x, ou.x), Y, Math.max(nb.x + nb.w, ou.x + ou.w), Y]); }
      snapHit = { lines: lines, k: 'a' };
      return [p[0] + cx, p[1] + cy];
    }
    function snapSvg() { // what the last point or move snapped to: a small square on the point, thin guide lines
      if (!snapHit || !(drag || mvNow())) return '';
      var k = 1 / Z(), h = '';
      (snapHit.lines || []).forEach(function (l) { h += '<line x1="' + (l[0] + M) + '" y1="' + (l[1] + M) + '" x2="' + (l[2] + M) + '" y2="' + (l[3] + M) + '" stroke="#e0457b" stroke-width="' + k + '" stroke-dasharray="' + 4 * k + ' ' + 3 * k + '"/>'; });
      if (snapHit.p) { var q = snapHit.p, r = 5 * k; h += '<rect x="' + (q[0] + M - r) + '" y="' + (q[1] + M - r) + '" width="' + 2 * r + '" height="' + 2 * r + '" fill="none" stroke="#e0457b" stroke-width="' + 1.6 * k + '"' + (snapHit.k === 'c' ? ' transform="rotate(45 ' + (q[0] + M) + ' ' + (q[1] + M) + ')"' : '') + '/>'; }
      return h;
    }
    self.snapState = function () { return { on: snapOn(), grid: !!snapGrid(), guides: !!(G && G.count && G.count()) }; };

    // ---- Vector paths (3.64): the Vector tool's Pen (place nodes) and Nodes (edit them), on curves.js's path model ----
    // vedit: the path being drawn or edited { id, picks: node numbers, build: still placing nodes (Pen), out: the
    // handle pulled from the last node while placing, fromStart: placing goes on from the first node, other: an end
    // node of another path picked for Join { id, e } }. A Curve-tool curve becomes a path the first time it is changed
    // here; nothing joins or breaks unless Join or Break is tapped.
    var vedit = null, vNodes = new WeakMap();
    function PT() { return CV().path; }
    function vItems() { var out = []; layers.forEach(function (l) { if (editable(l)) l.items.forEach(function (it) { if (it.t === 's' && it.cv && !lockedS(it)) out.push(it); }); }); return out; }
    function nodesFor(it) { // { n, cl } of a path (a curve: as it would be as a path), kept until its curve changes
      var s = vNodes.get(it.cv); if (s) return s;
      s = PT().nodesOf(it.cv.pa ? it.cv : PT().toPath(it.cv, Math.max(0.4, cvTol() * 0.6)));
      vNodes.set(it.cv, s); return s;
    }
    function vAct() { var e = vedit && byId(vedit.id); if (vedit && (!e || !e.it.cv)) { vedit = null; return null; } return e; }
    function vN() { var e = vAct(); return e ? nodesFor(e.it) : null; }
    function vWrite(N, cl) { // the path being edited takes these nodes (a curve becomes a path here)
      var e = vAct(); if (!e) return null;
      var hk = e.it.sp ? spOf(e.it) : null; // (3.68) a compound path's other outlines stay where they are
      var a0 = angOf(e.it), t = own(e.it); t.cv = PT().cv(N, cl, t.cv); delete t.cva; delete t.sh; raSet(t, a0); t.st = 0; if (hk) t.sp = spMake(t.cv, hk.map(function (h) { return h.c; })); cvApply(t); invalidate(t); patch([t]); // (3.66) a shape whose nodes are moved becomes a path
      vNodes.set(t.cv, { n: PT().copy(N), cl: !!cl && N.length > 1 }); return t;
    }
    function vIsEnd(s, k) { return !s.cl && (k === 0 || k === s.n.length - 1); }
    function vInfo(want) {
      var s = vN(), pk = vedit ? vedit.picks : [];
      var st = !s ? { editing: false } : { editing: true, build: !!vedit.build, n: s.n.length, closed: s.cl, picks: pk.length, path: !!vAct().it.cv.pa, shape: (shOf(vAct().it) || {}).k || '',
        type: pk.length && pk.every(function (k) { return s.n[k] && s.n[k].t === s.n[pk[0]].t; }) ? s.n[pk[0]].t : '',
        canJoin: !!(vedit.other && pk.length === 1 && vIsEnd(s, pk[0])) || (!s.cl && s.n.length > 2 && pk.length === 2 && vIsEnd(s, pk[0]) && vIsEnd(s, pk[1])),
        canBreak: pk.length === 1 && (s.cl || (pk[0] > 0 && pk[0] < s.n.length - 1)), other: !!vedit.other, more: (spOf(vAct().it) || []).length };
      if (want) { st.want = want; if (opt.vector) opt.vector.m = want; } // (3.72) the engine's own mode too: Edit nodes after drawing a shape no longer draws another shape
      if (o.vectorInfo) o.vectorInfo(st);
      return st;
    }
    function vFinish() { // stop placing nodes; a path left with one node goes
      if (!vedit) return;
      var e = vAct(), fr = vedit.build && vedit.fresh; vedit.build = false; vedit.fresh = false; vedit.out = null; vedit.fromStart = false; vedit.picks = [];
      if (e && nodesFor(e.it).n.length < 2) { dropE(e); vedit = null; render(); }
      else if (e && fr) { flushPatch(); mirNew([e.it]); }
      commit();
    }
    function vEnd() { if (vedit && vedit.build) vFinish(); vedit = null; vInfo(); drawUi(); }
    function vStart(it, picks) { if (cedit) cStop(); vedit = { id: it.id, picks: picks || [], build: false, out: null, other: null }; }
    // (3.67) The Vector tool edits every curve kind. A Bézier curve or path: by its nodes and handles (vedit). Line,
    // Catmull-Rom, B-spline, NURBS, T-spline: by their control points (cedit, as the Curve tool did), so each stays its kind.
    function isSpline(it) { return !!it && !!it.cv && !it.cv.pa && it.cv.k !== 'bezier'; }
    function cAct() { var e = cedit && byId(cedit.id); if (cedit && (!e || !e.it.cv)) { cedit = null; return null; } return e; }
    function cStart(it, picks) { if (vedit) { if (vedit.build) vFinish(); vedit = null; } cedit = { id: it.id, pi: picks && picks.length === 1 ? picks[0] : -1, ends: [], picks: picks || [] }; }
    function cStop() { // stop placing points (a curve left with one point goes) and let go of the curve
      var e = cAct(); cedit = null;
      if (e && e.it.cv.c.length < 2) { dropE(e); render(); commit(); }
    }
    function cFinishBuild() { var e = cAct(); if (!e || !cedit.building) return; if (e.it.cv.c.length < 2) { cStop(); return; } cedit.building = false; cedit.pi = -1; cedit.picks = []; mirCurve(); commit(); }
    function cPick(k) { cedit.picks = [k]; cedit.pi = k; }
    function cnDown(p, R) { // Nodes on a spline: its control points
      var e = cAct(); if (!e) return false;
      var cv = e.it.cv, k = CV().nearest(cv, p[0], p[1], R);
      if (k > -1) {
        var pk = cedit.picks || (cedit.picks = []), was = pk.indexOf(k) > -1, prev = pk.slice();
        if (!was) cPick(k);
        var dn = drag = { vec: 'cp', k: k, start: p, last: p, far: false, was: was };
        dn.holdT = setTimeout(function () { // hold: adds this point to the picked ones, or takes it out
          if (drag !== dn || dn.far) return; dn.held = true;
          cedit.picks = was ? prev.filter(function (x) { return x !== k; }) : prev.concat([k]); cedit.pi = cedit.picks.length === 1 ? cedit.picks[0] : -1;
          if (navigator.vibrate) navigator.vibrate(15); curveInfo(); drawUi();
        }, 450);
        curveInfo(); drawUi(); return true;
      }
      var one = (cedit.picks || []).length === 1 ? cedit.picks[0] : -1;
      if (one > -1 && !cv.cl && (one === 0 || one === cv.c.length - 1)) { // an end picked + an open end of another: for Join
        var oe = vEndAt(p, R, e.it.id); if (oe) { cedit.other = { id: oe.it.id, e: oe.e }; drag = { vec: 'none' }; curveInfo(); drawUi(); return true; }
      }
      if (hits(e.it, p[0], p[1], 10 / Z())) { drag = { vec: 'cins', start: p }; return true; } // a tap on the curve: a new point there
      return false;
    }
    function vNodeAt(s, p, R) { var b = -1, bd = R; s.n.forEach(function (nd, k) { var d = Math.hypot(nd.a[0] - p[0], nd.a[1] - p[1]); if (d < bd) { bd = d; b = k; } }); return b; }
    function vEndAt(p, R, skip) { // an open end of any path or curve near p: { it, e: 0 first | 1 last }
      var best = null, bd = R;
      vItems().forEach(function (it) {
        if (it.id === skip || it.cv.cl) return; var c = it.cv.c; if (c.length < 2) return;
        [0, c.length - 1].forEach(function (j) { var d = Math.hypot(c[j][0] - p[0], c[j][1] - p[1]); if (d < bd) { bd = d; best = { it: it, e: j ? 1 : 0 }; } });
      });
      return best;
    }
    function vBuildN() { var s = vN(); return vedit.fromStart ? PT().reverse(PT().copy(s.n)) : PT().copy(s.n); } // placing goes on at the end of this
    function vectorDown(p, ev) {
      if (!CV()) return false;
      var R = (ev && (ev.pointerType === 'mouse' || ev.pointerType === 'pen') ? 12 : 18) / Z(), e = vAct(), s = e && nodesFor(e.it), Pt = PT(); // (3.83.1) the pen is exact: 12 px like the mouse, a finger 18
      var mode = vMode();
      if (mode !== 'curve' && vedit && vedit.build) vFinish();
      if (mode !== 'curve' && cedit && cedit.building) cFinishBuild();
      if (mode === 'curve' && (vHow() === 'trace' || vKind() !== 'bezier')) { // (3.67) the Curve tool's way, in its kinds
        if (vedit) { if (vedit.build) vFinish(); vedit = null; vInfo(); }
        var sd0 = {}; if (vHow() !== 'trace') p = snapPt(sd0, p); // (3.68) a point placed lands on what it snaps to
        var cd = curveDown(p, true); if (drag && sd0.snapT) drag.snapT = sd0.snapT; return cd;
      }
      if (SHAPE_M[mode]) { // (3.66) Rectangle, Ellipse, Polygon, Star: drag to make one; a tap on a path or shape picks it for the card
        var un = null; vItems().forEach(function (it) { if (hits(it, p[0], p[1], 10 / Z())) un = it; });
        var sd1 = { vec: 'shape' }, ps = snapPt(sd1, p); // (3.68) the corner where the drag starts snaps
        drag = { vec: 'shape', start: ps, cur: ps, under: un, far: false, snapT: sd1.snapT }; return true;
      }
      if (mode === 'curve') { // Bézier: placed as the 3.64 Pen did
        if (cedit) { cStop(); curveInfo(); }
        var sd2 = {}, raw = [p[0], p[1]]; p = snapPt(sd2, p); // (3.68) a node placed lands on what it snaps to (the first node too: closes)
        if (vedit && vedit.build && e) {
          var N = vBuildN(), last = N.length - 1;
          if (N.length >= 2 && Math.hypot(p[0] - N[0].a[0], p[1] - N[0].a[1]) < R) { drag = { vec: 'close' }; return true; } // the first node: a closed path
          if (Math.hypot(p[0] - N[last].a[0], p[1] - N[last].a[1]) < R) { if (o.notice && !self._lastHinted) { self._lastHinted = true; o.notice('A tap on the last point finishes the curve. To place a point right beside it, zoom in first.'); } drag = { vec: 'finish' }; return true; } // the last one again: done
          N[last].o = vedit.out ? vedit.out.slice() : N[last].a.slice(); if (N[last].t === 'c' && vedit.out) N[last].t = 's';
          N.push({ a: [p[0], p[1]], i: [p[0], p[1]], o: [p[0], p[1]], t: 'c' });
          vedit.out = null; vedit.fromStart = false; vWrite(N, false);
          drag = { vec: 'pnode', k: N.length - 1, start: p, raw: raw, far: false }; vInfo(); drawUi(); return true;
        }
        var end = vEndAt(p, R);
        if (end) { // go on drawing from an open end
          if (o.notice && !self._endHinted) { self._endHinted = true; o.notice('You tapped the open end of another line: you carry that line on. To start a new one here, zoom in or tap a little further away.'); }
          if (vedit && vedit.build) vFinish();
          vStart(end.it); vedit.build = true; vedit.fromStart = end.e === 0;
          drag = { vec: 'none' }; vInfo(); drawUi(); return true;
        }
        if (vedit && vedit.build) vFinish();
        var L = active();
        if (!editable(L)) { o.notice(L.vis ? 'This layer is locked.' : 'This layer is hidden.'); return false; }
        var it = vLookNew(newCurve({ k: 'bezier', c: [[p[0], p[1]]], pa: 1, nt: 'c' })); L.items.push(it); addEl(L, it);
        vStart(it); vedit.build = true; vedit.fresh = true;
        drag = { vec: 'pnode', k: 0, start: p, raw: raw, far: false }; vInfo(); drawUi(); return true;
      }
      // Nodes
      if (cedit && cnDown(p, R)) return true; // (3.67) a spline's control points
      if (e) {
        for (var q = 0; q < vedit.picks.length; q++) { // a handle of a picked node
          var k = vedit.picks[q], nd = s.n[k]; if (!nd) continue;
          var sides = ['o', 'i'];
          for (var w = 0; w < 2; w++) { var sd = sides[w]; if (s.cl || (sd === 'i' ? k > 0 : k < s.n.length - 1)) if (Math.hypot(nd[sd][0] - nd.a[0], nd[sd][1] - nd.a[1]) > 0.05 && Math.hypot(nd[sd][0] - p[0], nd[sd][1] - p[1]) < R) { drag = { vec: 'h', k: k, side: sd, far: false, start: p }; return true; } }
        }
        var nk = vNodeAt(s, p, R);
        if (nk > -1) {
          var was = vedit.picks.indexOf(nk) > -1, prev = vedit.picks.slice();
          if (!was) vedit.picks = [nk];
          var dn = drag = { vec: 'nodes', k: nk, start: p, last: p, far: false, was: was };
          dn.holdT = setTimeout(function () { // hold: adds this node to the picked ones, or takes it out
            if (drag !== dn || dn.far) return; dn.held = true;
            vedit.picks = was ? prev.filter(function (x) { return x !== nk; }) : prev.concat([nk]);
            if (navigator.vibrate) navigator.vibrate(15); vInfo(); drawUi();
          }, 450);
          vInfo(); drawUi(); return true;
        }
      }
      var other = null, oR = R, ce = cAct(); // a node of another path or curve (a spline: one of its control points)
      vItems().forEach(function (it) {
        if ((e && it.id === e.it.id) || (ce && it.id === ce.it.id)) return;
        var c = it.cv.c;
        if (!isSpline(it)) { var bb = itemBox(it); if (p[0] < bb.x - oR || p[0] > bb.x + bb.w + oR || p[1] < bb.y - oR || p[1] > bb.y + bb.h + oR) return; }
        if (isSpline(it)) { /* its control points can lie off the line (outside its box) */ var ci = CV().nearest(it.cv, p[0], p[1], oR); if (ci > -1) { oR = Math.hypot(c[ci][0] - p[0], c[ci][1] - p[1]); other = { it: it, k: ci, sp: true }; } return; }
        var ss = nodesFor(it), j = vNodeAt(ss, p, oR); if (j > -1) { oR = Math.hypot(ss.n[j].a[0] - p[0], ss.n[j].a[1] - p[1]); other = { it: it, k: j, s: ss }; }
      });
      if (other && other.sp) { // a spline: edit its points
        if (e && vedit.picks.length === 1 && vIsEnd(s, vedit.picks[0]) && !other.it.cv.cl && (other.k === 0 || other.k === other.it.cv.c.length - 1)) { vedit.other = { id: other.it.id, e: other.k ? 1 : 0 }; drag = { vec: 'none' }; vInfo(); drawUi(); return true; }
        cStart(other.it, [other.k]); vInfo(); drag = { vec: 'cp', k: other.k, start: p, last: p, far: false, was: true }; curveInfo(); drawUi(); return true;
      }
      if (other) {
        if (e && vedit.picks.length === 1 && vIsEnd(s, vedit.picks[0]) && vIsEnd(other.s, other.k)) { vedit.other = { id: other.it.id, e: other.k ? 1 : 0 }; drag = { vec: 'none' }; vInfo(); drawUi(); return true; }
        vStart(other.it, [other.k]); drag = { vec: 'nodes', k: other.k, start: p, last: p, far: false, was: true }; vInfo(); drawUi(); return true;
      }
      if (e && hits(e.it, p[0], p[1], 10 / Z())) { var cs = Pt.closestSeg(s.n, s.cl, p[0], p[1]); if (cs.s != null) { drag = { vec: 'seg', s: cs.s, t: cs.t, start: p, last: p, far: false }; return true; } }
      var under = null; vItems().forEach(function (it) { if (hits(it, p[0], p[1], 10 / Z())) under = it; });
      if (under && ce && under.id === ce.it.id) under = null;
      if (under && isSpline(under)) { cStart(under); vInfo(); drag = { vec: 'none' }; curveInfo(); drawUi(); return true; } // (3.67) stays its kind
      if (under) { vStart(under); drag = { vec: 'none' }; vInfo(); curveInfo(); drawUi(); return true; }
      if (!e) { var pl = null; layers.forEach(function (l) { if (editable(l)) l.items.forEach(function (it) { if (it.t === 's' && !it.cv && hits(it, p[0], p[1], 10 / Z())) pl = it; }); }); if (pl) o.notice('A pen line: pick it with Select and tap To path to edit its nodes.'); }
      drag = { vec: 'box', start: p, cur: p }; return true;
    }
    function vectorMove(p) {
      var d = drag, Pt = PT();
      if (d.vec === 'box') { d.cur = p; uiSoon(); return; }
      if (d.vec === 'shape') { // (3.66) the shape follows the drag, from the corner where it started
        d.last = p;
        p = snapPt(d, p); // (3.68)
        d.cur = p;
        if (!d.far && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) > 6 / Z()) d.far = true;
        if (!d.far) return;
        var W = shHow(d), dx1 = p[0] - d.start[0], dy1 = p[1] - d.start[1]; // (3.85) round, from the middle
        if (W.rd) { var sd = Math.max(Math.abs(dx1), Math.abs(dy1)); dx1 = dx1 < 0 ? -sd : sd; dy1 = dy1 < 0 ? -sd : sd; }
        var bx = W.mid ? d.start[0] - Math.abs(dx1) : Math.min(d.start[0], d.start[0] + dx1), by = W.mid ? d.start[1] - Math.abs(dy1) : Math.min(d.start[1], d.start[1] + dy1), bw = Math.max(1, Math.abs(dx1) * (W.mid ? 2 : 1)), bh = Math.max(1, Math.abs(dy1) * (W.mid ? 2 : 1));
        if (!d.id) {
          var L = active();
          if (!editable(L)) { o.notice(L.vis ? 'This layer is locked.' : 'This layer is hidden.'); d.vec = 'none'; return; }
          var it = shNew(vMode(), bx, by, bw, bh); L.items.push(it); addEl(L, it); d.id = it.id; vStart(it); vInfo();
        } else { var e = byId(d.id), s0 = e && (shOf(e.it) || e.it.sh); if (s0) shPut(e.it, Object.assign({}, s0, { x: bx, y: by, w: bw, h: bh })); }
        drawUi(); return;
      }
      if (!d.start) return; // finish, close, none: a tap
      var d0 = d.raw || d.start; // (3.83.3, A11) a node placed by snapping: how far the pen moved from where it came down, not from the spot it snapped to (a tap 5 px off made a smooth node)
      if (!d.far && Math.hypot(p[0] - d0[0], p[1] - d0[1]) > 4 / Z()) { d.far = true; if (d.holdT) clearTimeout(d.holdT); }
      if (!d.far || d.held) return;
      if (d.vec === 'cp') { // (3.67) the picked control points move together
        var ec = cAct(); if (!ec) return;
        if (snapOn()) { // (3.68) the point dragged lands on what it snaps to; the others move with it
          if (!d.a0) { var cc0 = ec.it.cv.c; d.a0 = (cc0[d.k] || d.start).slice(0, 2); d.snapPts = (cedit.picks.length ? cedit.picks : [d.k]).map(function (i) { return cc0[i]; }).filter(Boolean); }
          var wc = snapPt(d, [d.a0[0] + p[0] - d.start[0], d.a0[1] + p[1] - d.start[1]]); p = [wc[0] - d.a0[0] + d.start[0], wc[1] - d.a0[1] + d.start[1]];
        }
        var tc = own(ec.it), mx = p[0] - d.last[0], my = p[1] - d.last[1]; d.last = p;
        (cedit.picks.length ? cedit.picks : [d.k]).forEach(function (i) { CV().movePt(tc.cv, i, mx, my); }); cvRedraw(tc); drawUi(); return;
      }
      var s = vN(); if (!s) return;
      var N = Pt.copy(s.n);
      if (d.vec === 'pnode') { // placing: the drag pulls out the node's handles (smooth)
        var nd = vedit.fromStart ? null : N[d.k]; if (!nd) return;
        if (d.raw) p = [nd.a[0] + p[0] - d.raw[0], nd.a[1] + p[1] - d.raw[1]]; // (3.83.3, A11) the handle goes the way the pen went (from a snapped node it came out tilted)
        vedit.out = [p[0], p[1]]; nd.i = [2 * nd.a[0] - p[0], 2 * nd.a[1] - p[1]]; nd.t = 's';
        if (d.k === 0 && N.length === 1) { vNodes.delete(vAct().it.cv); var t1 = own(vAct().it); t1.cv.nt = 's'; drawUi(); return; }
        vWrite(N, false); drawUi(); return;
      }
      if (d.vec === 'h') { p = snapPt(d, p); Pt.moveHandle(N, d.k, d.side, p[0], p[1]); vWrite(N, s.cl); drawUi(); return; }
      if (d.vec === 'nodes' && snapOn()) { // (3.68) the node dragged lands on what it snaps to; the other picked ones move with it
        if (!d.a0) { d.a0 = (N[d.k] ? N[d.k].a : d.start).slice(0, 2); d.snapPts = vedit.picks.map(function (k2) { return N[k2] && N[k2].a; }).filter(Boolean); }
        var wn = snapPt(d, [d.a0[0] + p[0] - d.start[0], d.a0[1] + p[1] - d.start[1]]); p = [wn[0] - d.a0[0] + d.start[0], wn[1] - d.a0[1] + d.start[1]];
      }
      var dx = p[0] - d.last[0], dy = p[1] - d.last[1]; d.last = p;
      if (d.vec === 'nodes') { Pt.moveNodes(N, vedit.picks, dx, dy); vWrite(N, s.cl); drawUi(); return; }
      if (d.vec === 'seg') { Pt.bend(N, s.cl, d.s, d.t, dx, dy); vWrite(N, s.cl); drawUi(); return; }
    }
    function vectorUp(d, p) {
      var Pt = PT(), s = vN(); snapHit = null;
      if (d.holdT) clearTimeout(d.holdT);
      if (d.vec === 'cp') { if (d.far) { flushPatch(); commit(); } else if (!d.held && d.was) cPick(d.k); curveInfo(); drawUi(); return; }
      if (d.vec === 'cins') {
        var ei = cAct(); if (ei && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) <= 6 / Z()) { var ti = own(ei.it), ni = CV().insertAt(ti.cv, p[0], p[1]); if (ni >= 0) { cPick(ni); cvRedraw(ti); flushPatch(); commit(); } }
        curveInfo(); drawUi(); return;
      }
      if (d.vec === 'shape') {
        if (d.far && d.id) { flushPatch(); var es = byId(d.id); if (es) mirNew([es.it]); commit(); vInfo(); drawUi(); return; }
        if (d.far) return;
        if (d.under) { vStart(d.under); vInfo(); drawUi(); return; }
        if (vedit) { vEnd(); return; }
        var L = active(); if (!editable(L)) { o.notice(L.vis ? 'This layer is locked.' : 'This layer is hidden.'); return; }
        var it = shNew(vMode(), p[0] - 60, p[1] - 60, 120, 120); L.items.push(it); addEl(L, it); vStart(it); mirNew([it]); commit(); vInfo(); drawUi(); return; // a tap: one of a standard size
      }
      if (d.vec === 'finish') { vFinish(); vInfo(); drawUi(); return; }
      if (d.vec === 'close') {
        var N = vBuildN(), last = N.length - 1; N[last].o = vedit.out ? vedit.out.slice() : N[last].a.slice();
        var C = Pt.close(N); vedit.out = null; vedit.fromStart = false;
        if (C) { vWrite(C, true); vedit.build = false; vedit.picks = []; flushPatch(); if (vedit.fresh) { vedit.fresh = false; mirNew([vAct().it]); } commit(); o.notice('Closed.'); } else vFinish();
        vInfo(); drawUi(); return;
      }
      if (d.vec === 'pnode') { flushPatch(); if (s && s.n.length >= 2) commit(); vInfo(); drawUi(); return; }
      if (d.vec === 'box') {
        var b = { x: Math.min(d.start[0], d.cur[0]), y: Math.min(d.start[1], d.cur[1]), w: Math.abs(d.cur[0] - d.start[0]), h: Math.abs(d.cur[1] - d.start[1]) };
        var cb = cAct();
        if (cb) { // (3.67) a spline's control points
          if (b.w < 6 / Z() && b.h < 6 / Z()) { if ((cedit.picks || []).length || cedit.other) { cedit.picks = []; cedit.pi = -1; cedit.other = null; } else { cStop(); vInfo(); } }
          else { cedit.picks = []; cb.it.cv.c.forEach(function (q, i) { if (q[0] >= b.x && q[0] <= b.x + b.w && q[1] >= b.y && q[1] <= b.y + b.h) cedit.picks.push(i); }); cedit.pi = cedit.picks.length === 1 ? cedit.picks[0] : -1; }
          curveInfo(); drawUi(); return;
        }
        if (b.w < 6 / Z() && b.h < 6 / Z()) { if (vedit && (vedit.picks.length || vedit.other)) { vedit.picks = []; vedit.other = null; } else if (vedit) { vEnd(); return; } }
        else if (s) { vedit.picks = []; s.n.forEach(function (nd, k) { if (nd.a[0] >= b.x && nd.a[0] <= b.x + b.w && nd.a[1] >= b.y && nd.a[1] <= b.y + b.h) vedit.picks.push(k); }); }
        vInfo(); drawUi(); return;
      }
      if (d.vec === 'nodes' && !d.far) { if (!d.held && d.was) vedit.picks = [d.k]; vInfo(); drawUi(); return; }
      if (d.vec === 'seg' && !d.far && s) { var N2 = Pt.copy(s.n), k = Pt.splitSeg(N2, s.cl, d.s, d.t); vWrite(N2, s.cl); vedit.picks = [k]; flushPatch(); commit(); vInfo(); drawUi(); return; }
      if (d.far && (d.vec === 'nodes' || d.vec === 'h' || d.vec === 'seg')) { flushPatch(); commit(); }
      vInfo(); drawUi();
    }
    // The buttons in the Vector tool's card and quick panel.
    self.vectorAct = function (a, v) {
      var Pt = PT();
      if (a === 'done') {
        if (cAct()) { if (cedit.building) { cFinishBuild(); curveInfo(); drawUi(); return; } cStop(); curveInfo(); vInfo(); drawUi(); return; }
        if (vedit && vedit.build) { vFinish(); vInfo(); drawUi(); return; } vEnd(); return;
      }
      if (a === 'mode') { // Curve ↔ Nodes or a shape: placing stops
        if (v !== 'curve' && v !== 'pen' && vedit && vedit.build) vFinish();
        if (v !== 'curve' && v !== 'pen' && cedit && cedit.building) cFinishBuild();
        if (SHAPE_M[v] && cedit) cStop();
        if ((v === 'curve' || v === 'pen') && cedit && !cedit.building) cStop(); // (3.67) Curve makes new ones: what Nodes was editing is let go
        if ((v === 'curve' || v === 'pen') && vedit && !vedit.build) vedit = null;
        if (SHAPE_M[v] && vedit && !vedit.build) { var es1 = vAct(); if (!es1 || !es1.it.sh || es1.it.sh.k !== v) vedit = null; } // (3.83.1) another kind of shape: the one just drawn is let go, so a new colour is for the next one and not for it
        curveInfo(); vInfo(); drawUi(); return;
      }
      if (a === 'how') { if (cedit && cedit.building) cFinishBuild(); if (vedit && vedit.build) vFinish(); curveInfo(); vInfo(); drawUi(); return; }
      if (a === 'kind') return vKindTo(v);
      if (a === 'nalign') return nodeAlign(v); // (3.68)
      if (a === 'separate') { var es = vAct(); if (es && es.it.sp) { var sid = es.it.id; vEnd(); self.separatePath(sid); } return; }
      if (cAct()) return cnAct(a, v);
      var e = vAct(); if (!e) return vInfo();
      var s = nodesFor(e.it), N = Pt.copy(s.n), pk = vedit.picks.filter(function (k) { return k < N.length; }), all = N.map(function (x, k) { return k; });
      if (vedit.build && a !== 'all') vFinish();
      if (a === 'all') { vedit.picks = all; return vInfo(), drawUi(); }
      if (a === 'type') { if (!pk.length) return o.notice('Tap a node first (or Select all nodes).'); pk.forEach(function (k) { Pt.setType(N, s.cl, k, v); }); vWrite(N, s.cl); }
      else if (a === 'straight' || a === 'curved') { (a === 'straight' ? Pt.straighten : Pt.curve)(N, s.cl, pk.length ? pk : all); vWrite(N, s.cl); }
      else if (a === 'del') {
        if (!pk.length) return o.notice('Tap the nodes to delete first.');
        var left = Pt.del(N, s.cl, pk);
        if (!left && e.part) return o.notice('A part of a shape keeps at least two nodes: Select › Delete takes the part away.'); // (3.72)
        if (!left) { dropE(e); vedit = null; render(); commit(); o.notice('The path is gone (a path keeps at least two nodes).'); vInfo(); drawUi(); return; }
        vWrite(left, s.cl && left.length > 2); vedit.picks = [];
      }
      else if (a === 'close') { if (s.cl) return; var C = Pt.close(N); if (!C) return; vWrite(C, true); vedit.picks = []; }
      else if (a === 'break') {
        if (pk.length !== 1) return o.notice('Tap the one node to break at first.');
        if (e.part) return o.notice('A part of a shape can\'t be broken in two: Take it out of the shape first.'); // (3.72)
        var parts = Pt.breakAt(N, s.cl, pk[0]); if (!parts) return o.notice('Pick a node between the ends to break there.');
        var made = parts.map(function (pc, i) { var c = JSON.parse(JSON.stringify(e.it)); c.id = i ? uid('s') : e.it.id; c.cv = Pt.cv(pc.n, pc.cl, e.it.cv); delete c.cva; delete c.sp; return cvApply(c); });
        if (e.it.sp) made = made.concat(spSplit(e.it).slice(1)); // (3.68) a compound path's other outlines become paths of their own
        replaceItems(e.it, made); vedit.picks = []; render(); commit(); o.notice(made.length > 1 ? 'Broken into two paths.' : 'The closed path is open there now.'); vInfo(); drawUi(); return;
      }
      else if (a === 'join') {
        if (vedit.other && pk.length === 1 && vIsEnd(s, pk[0])) {
          var B = byId(vedit.other.id); if (!B || !B.it.cv) { vedit.other = null; return vInfo(); }
          if (e.part || B.part) { vedit.other = null; return o.notice('Parts of a shape can\'t be joined to other paths: Take the part out of its shape first.'); } // (3.72)
          var J = Pt.join(N, pk[0] === 0 && N.length > 1 ? 0 : 1, Pt.copy(nodesFor(B.it).n), vedit.other.e);
          vWrite(J, false); B.l.items.splice(B.l.items.indexOf(B.it), 1); vedit.other = null; vedit.picks = []; render(); commit(); o.notice('Joined into one path.'); vInfo(); drawUi(); return;
        }
        if (!s.cl && pk.length === 2 && vIsEnd(s, pk[0]) && vIsEnd(s, pk[1])) { var C2 = Pt.close(N); if (C2) { vWrite(C2, true); vedit.picks = []; } }
        else return o.notice('Tap an end node, then an end node of another path (or the other end of this one), then Join.');
      }
      else return vInfo();
      flushPatch(); commit(); vInfo(); drawUi();
    };
    // (3.67) The kind of the curve or path being edited (Curve or Nodes), or of new ones. A Bézier curve is a path here; the
    // earlier forms are kept until it is edited (cva), so flipping back gives exactly what it was.
    function vKindTo(v) {
      var ce = cAct(), ve = vAct(), e = ce || ve;
      if (vMode() === 'curve' && !(ce && cedit.building) && !(ve && vedit.build)) e = null; // Curve: the kind of new ones (and of the one being placed)
      if (!e || !v) { curveInfo(); vInfo(); drawUi(); return; }
      if (ce && cedit.building) cFinishBuild(); if (ve && vedit.build) vFinish();
      e = cAct() || vAct(); if (!e) { curveInfo(); vInfo(); drawUi(); return; }
      var it = e.it, cv = it.cv, now = cv.pa || cv.k === 'bezier' ? 'bezier' : cv.k; if (now === v) return curveInfo();
      if (shOf(it) && !confirmShape()) return;
      var t = own(it), keep = cv.cl, alt = t.cva || {}; alt[now] = CV().clone(cv);
      var nc = alt[v] ? CV().clone(alt[v]) : CV().convert(cv, v, Math.max(0.4, cvTol() * 0.6));
      if (v === 'bezier' && !nc.pa) nc = PT().toPath(nc);
      t.cv = nc; t.cva = alt; delete t.sh; if (v !== 'bezier') { delete t.cv.pa; delete t.cv.nt; }
      if (keep && v === 'tspline' && !alt.tspline) o.notice('A T-spline stays open: its two ends meet.');
      cvRedraw(t, true); flushPatch(); commit();
      if (v === 'bezier') vStart(t); else cStart(t);
      curveInfo(); vInfo(); drawUi();
    }
    // (3.68) Align and spread the picked nodes (a path's anchors, their handles with them) or control points (other kinds).
    function nodeAlign(v) {
      var ce = cAct(), ve = vAct(), pts, ks, N, s0;
      if (ce) { ks = (cedit.picks || []).filter(function (i) { return i < ce.it.cv.c.length; }); pts = ks.map(function (i) { return ce.it.cv.c[i]; }); }
      else if (ve) { s0 = nodesFor(ve.it); N = PT().copy(s0.n); ks = vedit.picks.filter(function (k) { return k < N.length; }); pts = ks.map(function (k) { return N[k].a; }); }
      else return;
      if (ks.length < 2 || ((v === 'dx' || v === 'dy') && ks.length < 3)) { o.notice(v === 'dx' || v === 'dy' ? 'Pick three or more nodes to spread them.' : 'Pick two or more nodes to line them up.'); return; }
      var xs = pts.map(function (q) { return q[0]; }), ys = pts.map(function (q) { return q[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys), mv = {};
      ks.forEach(function (k, i) {
        var q = pts[i], tx = q[0], ty = q[1];
        if (v === 'l') tx = x0; if (v === 'r') tx = x1; if (v === 'cx') tx = (x0 + x1) / 2;
        if (v === 't') ty = y0; if (v === 'b') ty = y1; if (v === 'cy') ty = (y0 + y1) / 2;
        mv[k] = [tx - q[0], ty - q[1]];
      });
      if (v === 'dx' || v === 'dy') {
        var X = v === 'dx', order = ks.map(function (k, i) { return { k: k, v: X ? pts[i][0] : pts[i][1] }; }).sort(function (a2, b2) { return a2.v - b2.v; });
        var lo = order[0].v, step = (order[order.length - 1].v - lo) / (order.length - 1);
        order.forEach(function (e, i) { var want = lo + step * i; mv[e.k] = X ? [want - e.v, 0] : [0, want - e.v]; });
      }
      if (ce) { var t = own(ce.it); ks.forEach(function (k) { var m = mv[k]; if (m && (m[0] || m[1])) CV().movePt(t.cv, k, m[0], m[1]); }); cvRedraw(t); flushPatch(); commit(); curveInfo(); drawUi(); return; }
      ks.forEach(function (k) { var m = mv[k]; if (m && (m[0] || m[1])) PT().moveNodes(N, [k], m[0], m[1]); });
      vWrite(N, s0.cl); flushPatch(); commit(); vInfo(); drawUi();
    }
    function confirmShape() { o.notice('A live shape becomes an ordinary curve when its kind changes.'); return true; }
    function cnAct(a, v) { // Nodes' buttons on a spline
      var e = cAct(), it = e.it, cv = it.cv, pk = (cedit.picks || []).filter(function (i) { return i < cv.c.length; }), t;
      if (cedit.building && a !== 'all') cFinishBuild();
      if (a === 'all') { cedit.picks = cv.c.map(function (q, i) { return i; }); cedit.pi = -1; }
      else if (a === 'del') {
        if (!pk.length) return o.notice('Tap the points to delete first.');
        t = own(it); var left = 0; pk.slice().sort(function (x, y) { return y - x; }).forEach(function (i) { if (CV().removePt(t.cv, i)) left++; });
        if (!left) return o.notice('A curve keeps at least two points.');
        cedit.picks = []; cedit.pi = -1; cvRedraw(t); flushPatch(); commit();
      }
      else if (a === 'type' || a === 'straight' || a === 'curved') return o.notice('Sharp, Smooth, Symmetric, Straight and Curved are for Bézier curves: change its kind to Bézier first.');
      else if (a === 'break' || a === 'close' || a === 'topen') {
        if (a === 'break') { if (pk.length !== 1) return o.notice('Tap the one point to break at first.'); cedit.pi = pk[0]; }
        return self.curveAct(a);
      }
      else if (a === 'join') {
        var one = pk.length === 1 ? pk[0] : -1;
        if (cedit.other && one > -1) { var B = byId(cedit.other.id); if (!B || !B.it.cv) { cedit.other = null; return curveInfo(); } var eb = cedit.other.e; cedit.other = null; return joinCurves(it, one === 0 ? 0 : 1, B.it, eb); }
        if (pk.length === 2 && !cv.cl) { var c2 = CV().close(cv); if (!c2) return o.notice('It needs at least three points to close.'); t = own(it); t.cv = c2; cedit.picks = []; cedit.pi = -1; cvRedraw(t); flushPatch(); commit(); o.notice('The two ends are joined: a loop.'); }
        else return o.notice('Tap an end point, then an end of another curve or path (or the other end of this one), then Join.');
      }
      curveInfo(); drawUi();
    }
    self.vectorState = vInfo;
    self.vectorStop = function () { if (vedit) vEnd(); if (cedit && tool === 'vector') { cStop(); curveInfo(); } };
    self.editPath = function (id) { var e = byId(id); if (!e || !e.it.cv) return; vStart(e.it); vInfo('node'); drawUi(); };
    // (3.77, #258) A small bar beside the picked nodes (or points): Sharp, Smooth, Symmetric, Delete, Break. The card keeps them all too.
    var nodeBar = document.createElement('div'), nbKey = '', nbSize = null, nbObs = null, nbAt = 0, nbAtXY = null; nodeBar.className = 'inkbar nodebar hidden'; (o.uiHost || stage).appendChild(nodeBar);
    nodeBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    nodeBar.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) self.vectorAct(b.dataset.nb, b.dataset.v); });
    setTimeout(function () { barTips(nodeBar); }, 0); // set up further down
    function nodeBarHide() { if (nbKey) { nbKey = ''; nodeBar.classList.add('hidden'); hideTip(); } }
    function placeNodeBar() {
      if (tool !== 'vector' || (drag && drag.vec && drag.far) || !o.toScreen) return nodeBarHide();
      var pts = null, key = '', brk = false;
      if (vedit && !vedit.build && vedit.picks.length) {
        var s = vN(), pk = s ? vedit.picks.filter(function (k) { return s.n[k]; }) : []; if (!pk.length) return nodeBarHide();
        var ty = s.n[pk[0]].t; if (!pk.every(function (k) { return s.n[k].t === ty; })) ty = '';
        brk = pk.length === 1 && (s.cl || (pk[0] > 0 && pk[0] < s.n.length - 1)); key = 'v' + ty + brk; pts = [];
        pk.forEach(function (k) { pts.push(s.n[k].a); if (pk.length < 4) pts.push(s.n[k].i, s.n[k].o); });
      } else if (cedit && !cedit.building && (cedit.picks || []).length) {
        var ce = cAct(), cv = ce && ce.it.cv, pc = cv ? cedit.picks.filter(function (i) { return cv.c[i]; }) : []; if (!pc.length) return nodeBarHide();
        brk = pc.length === 1 && !!(cv.cl || (pc[0] > 0 && pc[0] < cv.c.length - 1)); key = 'c' + brk; pts = pc.map(function (i) { return cv.c[i]; });
      } else return nodeBarHide();
      var fresh = nodeBar.classList.contains('hidden');
      if (key !== nbKey) {
        var B = function (act, v, name, d, on, off) { return '<button type="button" class="ib" data-nb="' + act + '"' + (v ? ' data-v="' + v + '" aria-pressed="' + on + '"' : '') + (off ? ' style="opacity:.4"' : '') + ' data-tip="' + name + '" aria-label="' + name + '"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg></button>'; };
        nodeBar.innerHTML = (key.charAt(0) === 'v' ? B('type', 'c', 'Sharp', '<path d="M4 20L12 7l8 13"/><path d="M12 3l3.2 3.5L12 10 8.8 6.5z" fill="var(--surface)"/>', ty === 'c') +
            B('type', 's', 'Smooth', '<path d="M3 20C4 10 8 7 12 7s8 3 9 13"/><path d="M6 7h13" stroke-width="1.2"/><circle cx="12" cy="7" r="3" fill="var(--surface)"/>', ty === 's') +
            B('type', 'y', 'Symmetric', '<path d="M3 20C4 10 8 7 12 7s8 3 9 13"/><path d="M3 7h18" stroke-width="1.2"/><circle cx="12" cy="7" r="3" fill="var(--surface)"/><circle cx="3" cy="7" r="1.2" fill="currentColor"/><circle cx="21" cy="7" r="1.2" fill="currentColor"/>', ty === 'y') : '') +
          B('del', '', 'Delete', '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>') +
          B('break', '', brk ? 'Break: opens the path here' : 'Break (pick one node between the ends)', '<path d="M3 17c3-6 5-8 7-9M21 17c-3-6-5-8-7-9"/><path d="M10.5 3.5l3 9" stroke-dasharray="2 2"/>', false, !brk);
        nodeBar.classList.remove('hidden'); nbKey = key; nbSize = [nodeBar.offsetWidth, nodeBar.offsetHeight]; nbObs = null;
      }
      var nbOn = nbAtXY && !fresh; if (nbOn && (drag || barWait)) return; // (3.79) it stays while a node or the page is moved
      var host = o.uiHost || stage, now = Date.now();
      if (!nbObs || now - nbAt > 400) { // what to keep clear of, not measured again on every frame of a pan or a pinch
        var hr = host.getBoundingClientRect(); nbAt = now; nbObs = { W: host.clientWidth, H: host.clientHeight, r: [] };
        [].slice.call(document.querySelectorAll('#penOpts:not(.hidden):not(.shv), #tools.opts #penOpts .shelf, #toolQuick:not(.hidden), #tools:not(.hidden) .tool-row, .tl-wheel:not(.mini), .tl-wscol, .tl-wslayers')).forEach(function (e) {
          var r = e.getBoundingClientRect(); if (r.width && r.height && getComputedStyle(e).display !== 'none') nbObs.r.push([r.left - hr.left - 6, r.top - hr.top - 6, r.right - hr.left + 6, r.bottom - hr.top + 6]);
        });
      }
      var sc = pts.map(function (q) { return o.toScreen(q[0], q[1]); }), xs = sc.map(function (q) { return q[0]; }), ys = sc.map(function (q) { return q[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys), w = nbSize[0], h = nbSize[1], g = 26, W = nbObs.W, H = nbObs.H;
      var fx = function (x) { return Math.max(6, Math.min(W - w - 6, x)); }, fy = function (y) { return Math.max(6, Math.min(H - h - 6, y)); }, mx = fx((x0 + x1 - w) / 2), my = fy((y0 + y1 - h) / 2);
      var best = null, bs = Infinity, lp = (byId((vedit || cedit).id) || { it: {} }).it.p || [], see = []; // and, where it can, not on the line being edited
      for (var li = 0, ls = Math.max(1, Math.ceil(lp.length / 60)); li < lp.length; li += ls) see.push(o.toScreen(lp[li][0], lp[li][1]));
      (nbOn ? [nbAtXY] : []).concat([[mx, y1 + g], [mx, y0 - g - h], [x1 + g, my], [x0 - g - w, my]]).concat(nbObs.r.reduce(function (l, r) { l.push([r[0] - w, y1 + g], [r[0] - w, y0 - g - h], [r[2], y1 + g], [r[2], y0 - g - h]); return l; }, [])).forEach(function (c, i) { // under, over, beside; then the same next to whatever is in the way
        var x = fx(c[0]), y = fy(c[1]), over = 0;
        nbObs.r.concat([[x0 - 14, y0 - 14, x1 + 14, y1 + 14]]).forEach(function (r) { over += Math.max(0, Math.min(x + w, r[2]) - Math.max(x, r[0])) * Math.max(0, Math.min(y + h, r[3]) - Math.max(y, r[1])); });
        see.forEach(function (q) { if (q[0] > x - 6 && q[0] < x + w + 6 && q[1] > y - 6 && q[1] < y + h + 6) over += 12; });
        var sco = over * 10 + (nbOn ? Math.hypot(x - nbAtXY[0], y - nbAtXY[1]) / 100 : i); if (sco < bs) { bs = sco; best = [x, y]; }
      });
      nbAtXY = best; nodeBar.style.left = Math.round(best[0]) + 'px'; nodeBar.style.top = Math.round(best[1]) + 'px';
    }
    function vectorUi() {
      var h = '', k = 1 / Z(), P = function (q) { return (q[0] + M).toFixed(1) + ' ' + (q[1] + M).toFixed(1); };
      var e = vAct(), s = e && nodesFor(e.it);
      var ends = []; // every other open path or curve shows its two ends faintly: tap one to go on (Pen) or to Join (Nodes)
      vItems().forEach(function (it) {
        if (e && it === e.it) return; var c = it.cv.c; if (it.cv.cl || c.length < 2) return;
        ends.push(c[0], c[c.length - 1]);
      });
      h += endDots(ends, k);
      if (vedit && vedit.other) { var ob = byId(vedit.other.id); if (ob && ob.it.cv) { var c0 = ob.it.cv.c, oq = vedit.other.e ? c0[c0.length - 1] : c0[0]; h += '<circle cx="' + (oq[0] + M) + '" cy="' + (oq[1] + M) + '" r="' + 11 * k + '" fill="none" stroke="#e67e22" stroke-width="' + 2.2 * k + '"/>'; } }
      if (cAct()) { if (drag && drag.vec === 'box' && drag.cur) { var cx0 = Math.min(drag.start[0], drag.cur[0]) + M, cy0 = Math.min(drag.start[1], drag.cur[1]) + M; h += '<rect x="' + cx0 + '" y="' + cy0 + '" width="' + Math.abs(drag.cur[0] - drag.start[0]) + '" height="' + Math.abs(drag.cur[1] - drag.start[1]) + '" fill="var(--accent)" fill-opacity=".06" stroke="var(--accent)" stroke-width="' + k + '" stroke-dasharray="' + 4 * k + ' ' + 3 * k + '"/>'; } return h + curveUi(true); } // (3.67)
      if (drag && drag.curve === 'trace') return h + curveUi(true);
      if (drag && drag.vec === 'box' && drag.cur) { var bx = Math.min(drag.start[0], drag.cur[0]) + M, by = Math.min(drag.start[1], drag.cur[1]) + M; h += '<rect x="' + bx + '" y="' + by + '" width="' + Math.abs(drag.cur[0] - drag.start[0]) + '" height="' + Math.abs(drag.cur[1] - drag.start[1]) + '" fill="var(--accent)" fill-opacity=".06" stroke="var(--accent)" stroke-width="' + k + '" stroke-dasharray="' + 4 * k + ' ' + 3 * k + '"/>'; }
      if (!s) return h;
      var shv = SHAPE_M[vMode()] && shOf(e.it); // (3.66) a live shape picked with a shape tool: its frame, no nodes
      if (shv) { var fm = shMap(shv); h += shLabel() + '<path d="M' + [[0, 0], [shv.w, 0], [shv.w, shv.h], [0, shv.h]].map(function (q) { return P(fm(q)); }).join('L') + 'Z" fill="none" stroke="var(--accent)" stroke-width="' + 1.4 * k + '" stroke-dasharray="' + 5 * k + ' ' + 4 * k + '"/>'; return h; }
      var N = s.n, n = N.length, d = 'M' + P(N[0].a);
      for (var i = 1; i < n; i++) d += 'C' + P(N[i - 1].o) + ' ' + P(N[i].i) + ' ' + P(N[i].a);
      if (s.cl && n > 1) d += 'C' + P(N[n - 1].o) + ' ' + P(N[0].i) + ' ' + P(N[0].a) + 'Z';
      if (n > 1) h += '<path d="' + d + '" fill="none" stroke="var(--accent)" stroke-opacity=".75" stroke-width="' + k + '"/>'; // the path itself, thin
      var hs = {}; vedit.picks.forEach(function (x) { hs[x] = 1; });
      var lastK = vedit.build ? (vedit.fromStart ? 0 : n - 1) : -1;
      var handle = function (a, q) { h += '<path d="M' + P(a) + 'L' + P(q) + '" stroke="var(--accent)" stroke-width="' + k + '" fill="none"/><circle cx="' + (q[0] + M) + '" cy="' + (q[1] + M) + '" r="' + 4.5 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 1.6 * k + '"/>'; };
      N.forEach(function (nd, x) {
        if (!hs[x] && x !== lastK) return;
        if ((s.cl || x > 0) && Math.hypot(nd.i[0] - nd.a[0], nd.i[1] - nd.a[1]) > 0.05) handle(nd.a, nd.i);
        if ((s.cl || x < n - 1) && Math.hypot(nd.o[0] - nd.a[0], nd.o[1] - nd.a[1]) > 0.05) handle(nd.a, nd.o);
        if (x === lastK && vedit.out) handle(nd.a, vedit.out);
      });
      N.forEach(function (nd, x) { // nodes: sharp ones are diamonds, smooth and symmetric ones round; picked ones filled
        var on = hs[x], cx = nd.a[0] + M, cy = nd.a[1] + M, r = (vIsEnd(s, x) ? 7 : 6) * k, fill = on ? 'var(--accent)' : 'var(--surface)';
        if (nd.t === 'c') h += '<path d="M' + cx + ' ' + (cy - r * 1.2) + 'L' + (cx + r * 1.2) + ' ' + cy + 'L' + cx + ' ' + (cy + r * 1.2) + 'L' + (cx - r * 1.2) + ' ' + cy + 'Z" fill="' + fill + '" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>';
        else h += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + fill + '" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>';
        if (nd.t === 'y') h += '<circle cx="' + cx + '" cy="' + cy + '" r="' + 2 * k + '" fill="' + (on ? 'var(--surface)' : 'var(--accent)') + '"/>';
      });
      return h;
    }

    // ---- (3.66) Vector V2: shapes made by dragging, a path's stroke and fill, a live shape's settings, exact size and place ----
    // The card (Vector tool) works on the path or shape being edited, or, with none, on the settings for new ones (opt.vector.tpl:
    // { look: 'brush' for the Pen brush look, vs: the exact look, rect / ell / poly / star: each shape's settings }, kept by the
    // app; new paths and shapes take the Pen's colour, size and opacity). The selection bar works on what is picked.
    var SHAPE_M = { rect: 1, ell: 1, poly: 1, star: 1 }, SHAPE_N = { rect: 'Rectangle', ell: 'Ellipse', poly: 'Polygon', star: 'Star' };
    function vMode() { var m = opt.vector.m; return m === 'node' || SHAPE_M[m] ? m : 'curve'; } // (3.67) 'pen' (3.64–3.66) is Curve with Bézier
    function vKind() { var k = opt.vector.k; return CV() && CV().KINDS.some(function (x) { return x[0] === k; }) ? k : 'bezier'; }
    function vHow() { return opt.vector.how === 'trace' ? 'trace' : 'points'; }
    function vTpl() { var t = opt.vector.tpl; return t && typeof t === 'object' ? t : {}; }
    function isVec(it) { return !!it && it.t === 's' && !!it.cv && !!it.cv.c; } // (3.67) every curve kind: Stroke and fill works on all of them
    function vLookNew(it) { var t = vTpl(); if (t.look !== 'brush') it.vs = JSON.parse(JSON.stringify(t.vs || {})); return it; }
    function shNew(k, x, y, w, h) {
      var P = vTpl()[k] || {}, sh = { k: k, x: x, y: y, w: Math.max(1, w), h: Math.max(1, h) };
      ['rc', 'ck', 'n', 'ir', 'a0', 'a1', 'ek'].forEach(function (f) { if (P[f] != null) sh[f] = Array.isArray(P[f]) ? P[f].slice() : P[f]; });
      if (k === 'poly' && sh.n == null) sh.n = 6;
      if (k === 'star') { if (sh.n == null) sh.n = 5; if (sh.ir == null) sh.ir = 0.5; }
      shRound(sh);
      var it = newCurve(shCv(sh)); it.sh = sh; it.vs = JSON.parse(JSON.stringify(vTpl().vs || {})); // shapes always take the exact look
      return it;
    }
    // (3.85) Round (as wide as it is high) and From the middle: the two buttons, or, while a shape is being drawn with the pen,
    // one finger on the page (round) or two (from the middle as well); on a keyboard Shift and Alt.
    function shHow(d) { var v = opt.vector, m = d.mods || 0; return { rd: !!v.rd || m > 0 || !!d.shift, mid: !!v.mid || m > 1 || !!d.alt }; }
    self.shapeDrag = function () { return !!(drag && drag.vec === 'shape'); };
    self.shapeMods = function (n) { // a finger lifted just before the pen still counts
      var d = drag; if (!d || d.vec !== 'shape') return; clearTimeout(d.modT);
      var set = function () { if (drag !== d) return; d.mods = n; if (d.cur) vectorMove(d.last || d.cur); };
      if (n >= (d.mods || 0)) set(); else d.modT = setTimeout(set, 200);
    };
    function shLabel() { // the size, under the shape while it is drawn
      var d = drag; if (!d || d.vec !== 'shape' || !d.far || !d.id) return '';
      var e = byId(d.id), sh = e && shOf(e.it); if (!sh) return '';
      var W = shHow(d), k = 1 / Z(), h = '', cx = sh.x + sh.w / 2 + M, cy = sh.y + sh.h / 2 + M, c0 = o.toScreen(cx - M, cy - M)[1], low = Math.max.apply(null, [[0, 0], [sh.w, 0], [sh.w, sh.h], [0, sh.h]].map(function (q) { return o.toScreen(sh.x + q[0], sh.y + q[1])[1] - c0; })); // under its lowest corner, on a turned page too
      if (W.mid) h += '<path d="M' + (cx - 8 * k) + ' ' + cy + 'h' + 16 * k + 'M' + cx + ' ' + (cy - 8 * k) + 'v' + 16 * k + '" stroke="var(--accent)" stroke-width="' + 2 * k + '" fill="none"/>';
      return h + tagSvg((W.rd ? 'Round  ' : '') + Math.round(sh.w) + ' × ' + Math.round(sh.h), [cx - M, cy - M], low + 28);
    }
    function tagSvg(t, q, dy) { // a small label by a page point, dy screen px below it, straight on a turned page
      var k = 1 / Z(), w = t.length * 7.4 + 18, r = o.center ? o.center()[2] || 0 : 0;
      return '<g transform="translate(' + (q[0] + M) + ' ' + (q[1] + M) + ') rotate(' + (r * 180 / Math.PI) + ') scale(' + k + ')"><rect x="' + -w / 2 + '" y="' + (dy - 14) + '" width="' + w + '" height="24" rx="8" fill="var(--accent)"/>' +
        '<text x="0" y="' + (dy + 2.500) + '" text-anchor="middle" font-size="13" font-weight="600" fill="var(--surface)" style="white-space:pre">' + t + '</text></g>';
    }
    function shPut(it, sh) { var t = own(it); shRound(sh); t.sh = sh; t.cv = shCv(sh, t.cv); delete t.cva; cvApply(t); invalidate(t); patch([t]); return t; }
    function geoBox(items, boxes) { // the outline's own extent (lines without their width): what X, Y, W and H say
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, add = function (q) { if (q[0] < x0) x0 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[0] > x1) x1 = q[0]; if (q[1] > y1) y1 = q[1]; };
      items.forEach(function (it) { eachPoint(it, add); });
      var bb = boxes && boxes.length ? selBox([], boxes) : null; if (bb) { add([bb.x, bb.y]); add([bb.x + bb.w, bb.y + bb.h]); }
      return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    function vTargets(where) { // the items a change goes to; null: the settings for new ones
      if (where === 'sel') return sel ? sel.items.slice() : [];
      var e = vAct() || cAct(); return e ? [e.it] : null; // (3.67) any curve kind
    }
    function vFake() { // the settings for new ones, as an item the same code can change
      var t = vTpl(), pen = opt.pen, k = SHAPE_M[vMode()] ? vMode() : '';
      var f = { t: 's', id: 'tpl', b: pen.b, c: pen.c, s: pen.s, o: pen.o == null ? 1 : pen.o, cv: { k: 'bezier', c: [], pa: 1 } };
      if (k || t.look !== 'brush') f.vs = JSON.parse(JSON.stringify(t.vs || {}));
      if (k) { f.sh = Object.assign({ k: k, x: 0, y: 0, w: 100, h: 100 }, JSON.parse(JSON.stringify(t[k] || {}))); if (k === 'poly' && f.sh.n == null) f.sh.n = 6; if (k === 'star') { if (f.sh.n == null) f.sh.n = 5; if (f.sh.ir == null) f.sh.ir = 0.5; } }
      return f;
    }
    var DASH = { dash: [3, 2], dot: [0, 2], dashdot: [3, 2, 0, 2] };
    var PROF = { taper: [0.15, 1, 0.15], end: [1, 1, 0.1], start: [0.1, 1, 1], swell: [0.45, 1, 0.45], pinch: [1, 0.35, 1] };
    function dashKind(da) { if (!Array.isArray(da) || !da.length) return 'none'; if (da.length >= 4) return 'dashdot'; return +da[0] > 0 ? 'dash' : 'dot'; }
    function vStyleKey(t, k, v) { // a change of look on one path (t is already its own copy); false: nothing to do
      if (k === 'c') { t.c = v; return true; }
      if (k === 'sw') { var wv = +v; if (!(wv > 0)) return false; t.s = Math.max(0.02, wv / (BRUSH[t.b] || BRUSH.pen).size); return true; }
      if (k === 'o') { t.o = Math.max(0.05, Math.min(1, +v / 100)); return true; }
      if (k === 'fgu' || k === 'sgu') { // (3.87) a whole gradient at once (one that was kept)
        if (!grOk(v)) return false; var vu = t.vs || {}, gu = JSON.parse(JSON.stringify(v)); if (k === 'fgu') { vu.fg = gu; vu.fc = gu.s[0][1]; } else { vu.sg = gu; delete vu.n; t.c = gu.s[0][1]; }
        t.vs = vu; return true;
      }
      if (k === 'look') { if (v === 'brush') { if (t.sh) return false; delete t.vs; } else if (!t.vs) t.vs = {}; return true; }
      var vs = t.vs || {};
      var gm = /^([fs])g(k|0|1|m|mt|a|x|e)$/.exec(k); // (3.69) gradients: f fill, s stroke
      if (gm) {
        var wf = gm[1] === 'f', gk = wf ? 'fg' : 'sg', w0 = gm[2], g = grOk(vs[gk]) ? JSON.parse(JSON.stringify(vs[gk])) : null, base = wf ? (vs.fc || (opt.fill.c && opt.fill.c !== 'ink' ? opt.fill.c : '#f2c94c')) : (t.c || 'ink');
        var other = function (c) { return c === '#2b6cb0' ? '#c0392b' : c === '#ffffff' ? '#2b6cb0' : '#ffffff'; };
        if (w0 === 'k') {
          if (v === 'none') { if (!wf) return false; delete vs.fc; delete vs.fo; delete vs.fg; }
          else if (v === 's') { delete vs[gk]; if (wf && !vs.fc) vs.fc = base; if (!wf) delete vs.n; }
          else if (v === 'l' || v === 'r') { if (wf && !vs.fc) vs.fc = base; if (!wf) delete vs.n; g = g || { k: v, s: [[0, base], [1, other(base)]] }; g.k = v; if (v === 'l' && g.a == null) g.a = 0; vs[gk] = g; }
          else return false;
          t.vs = vs; return true;
        }
        if (!g) return false;
        var S0 = g.s, last = S0.length - 1;
        if (w0 === '0' || w0 === '1' || w0 === 'm') {
          var at = w0 === '0' ? 0 : w0 === '1' ? last : S0.length === 3 ? 1 : -1; if (at < 0) return false;
          S0[at] = [S0[at][0], v].concat(S0[at].length > 2 ? [S0[at][2]] : []);
          if (at === 0) { if (wf) vs.fc = v; else t.c = v; } // what older versions show: the first stop's colour
        }
        else if (w0 === 'mt') { if (S0.length === 3) S0.splice(1, 1); else S0.splice(1, 0, [0.5, v && v !== '1' ? v : '#ffffff']); }
        else if (w0 === 'a') { var an = +v; if (!isFinite(an)) return false; g.a = ((Math.round(an) % 360) + 360) % 360; }
        else if (w0 === 'x') { g.s = S0.map(function (q) { var n2 = q.slice(); n2[0] = Math.round((1 - (+q[0] || 0)) * 1000) / 1000; return n2; }).reverse(); if (wf) vs.fc = g.s[0][1]; else t.c = g.s[0][1]; }
        else if (w0 === 'e') { var L0 = S0[last]; if (L0.length > 2 && +L0[2] === 0) S0[last] = [L0[0], L0[1]]; else S0[last] = [L0[0], L0[1], 0]; }
        vs[gk] = g; t.vs = vs; return true;
      }
      if (k === 'st') { if (v === '0') vs.n = 1; else delete vs.n; }
      else if (k === 'cp' || k === 'j') { if (v === 'r') delete vs[k]; else vs[k] = v; }
      else if (k === 'da') { if (DASH[v]) { vs.da = DASH[v].slice(); if (v !== 'dash' && vs.cp === 'b') delete vs.cp; } else delete vs.da; }
      else if (k === 'dl') { if (!vs.da) return false; vs.da = vs.da.map(function (x, i) { return i % 2 === 0 && +x > 0 ? Math.max(0.1, +v / 10) : x; }); }
      else if (k === 'dg') { if (!vs.da) return false; vs.da = vs.da.map(function (x, i) { return i % 2 ? Math.max(0.1, +v / 10) : x; }); }
      else if (k === 'pp') { if (PROF[v]) vs.pp = PROF[v].slice(); else delete vs.pp; }
      else if (k === 'p0' || k === 'p1' || k === 'p2') { vs.pp = Array.isArray(vs.pp) ? vs.pp.slice() : [1, 1, 1]; vs.pp[+k[1]] = Math.max(0, Math.min(1, +v / 100)); }
      else if (k === 'fn') { if (v === '1') { if (!vs.fc) vs.fc = opt.fill.c && opt.fill.c !== 'ink' ? opt.fill.c : '#f2c94c'; } else { delete vs.fc; delete vs.fo; } }
      else if (k === 'fc') { vs.fc = v; if (grOk(vs.fg)) { vs.fg = JSON.parse(JSON.stringify(vs.fg)); vs.fg.s[0][1] = v; } } // (3.85) the row's Fill button on a gradient: its first colour
      else if (k === 'fo') { var fo = Math.max(0.05, Math.min(1, +v / 100)); if (fo >= 1) delete vs.fo; else vs.fo = fo; }
      else return false;
      t.vs = vs; return true;
    }
    function vShapeKey(sh, k, v) { // a change of a live shape's settings: the new settings, or null
      var n = JSON.parse(JSON.stringify(sh)), num = +v;
      if (k === 'ck') { if (v === 'r') delete n.ck; else n.ck = v; }
      else if (k === 'rc') { if (!(num >= 0)) return null; n.rc = Math.round(num * 100) / 100; if (!n.rc) delete n.rc; }
      else if (/^rc[0-3]$/.test(k)) { if (!(num >= 0)) return null; var a = Array.isArray(n.rc) ? n.rc.slice() : [0, 1, 2, 3].map(function () { return +n.rc || 0; }); a[+k[2]] = Math.round(num * 100) / 100; n.rc = a; }
      else if (k === 'rcm') { if (v === 'each') n.rc = Array.isArray(n.rc) ? n.rc : [0, 1, 2, 3].map(function () { return +n.rc || 0; }); else { n.rc = Array.isArray(n.rc) ? +n.rc[0] || 0 : n.rc; if (!n.rc) delete n.rc; } }
      else if (k === 'n') { if (!(num >= 3)) return null; n.n = Math.min(64, Math.round(num)); }
      else if (k === 'ir') { n.ir = Math.max(0.02, Math.min(0.98, num / 100)); }
      else if (k === 'ek') { if (v === 'whole') { delete n.a0; delete n.a1; delete n.ek; } else { n.ek = v; if (n.a0 == null && n.a1 == null) { n.a0 = 0; n.a1 = 270; } } }
      else if (k === 'a0' || k === 'a1') { if (!isFinite(num)) return null; n[k] = ((Math.round(num) % 360) + 360) % 360; if (k === 'a1' && !n[k]) n[k] = 360; if (!n.ek) n.ek = 'pie'; }
      else return null;
      return n;
    }
    var xfUser = null; // (3.83.1) Ratio: until it is tapped, on for pictures and groups, off for the rest
    function xfOn() { if (xfUser !== null) return xfUser; return !!(sel && sel.items.length && (sel.items.some(function (i) { return i.t === 'i'; }) || (sel.items.length > 1 && sel.items[0].g && sel.items.every(function (i) { return i.g === sel.items[0].g; })))); }
    function vXf(where, k, v) { // exact place, size and angle
      var items, boxes, keep = sel, tmp = false, kd = drag;
      if (where === 'sel') { if (!sel) return; items = sel.items; boxes = sel.boxes; } else { var e = vAct(); if (!e) return; items = [e.it]; boxes = []; }
      var one = items.length === 1 && !boxes.length ? shOf(items[0]) : null;
      if (one) { // a live shape: its own frame (turned with it)
        var n = JSON.parse(JSON.stringify(one));
        if (k === 'x' || k === 'y') n[k] = v;
        else if (k === 'w' || k === 'h') { if (!(v > 0)) return; var o2 = k === 'w' ? 'h' : 'w'; if (xfOn()) n[o2] = n[o2] * v / n[k]; n[k] = v; }
        else if (k === 'a') { var m0 = shMap(one), c0 = m0([one.w / 2, one.h / 2]); n.r = v * Math.PI / 180; var c1 = shMap(n)([n.w / 2, n.h / 2]); n.x += c0[0] - c1[0]; n.y += c0[1] - c1[1]; }
        shPut(items[0], n); flushPatch(); commit(); if (sel) refreshBox(); vXfShow(where); return;
      }
      var g = geoBox(items, boxes); if (!g) return;
      var an = selAng(items, boxes), L = turnBox(items, boxes, an || 0, true), A = L.a; g = { x: g.x, y: g.y, w: L.w, h: L.h }; // (3.94) L: its own box, seen straight
      if ((k === 'w' && g.w < 0.01) || (k === 'h' && g.h < 0.01)) { o.notice('It has no ' + (k === 'w' ? 'width' : 'height') + ' to change.'); return; }
      if ((k === 'w' || k === 'h') && !(v > 0)) return;
      if (where !== 'sel') { sel = { items: items.slice(), boxes: [], box: selBox(items, []) }; tmp = true; }
      try {
        if (k === 'x' || k === 'y') { startTransform('move', [0, 0]); applyTransform(k === 'x' ? [v - g.x, 0] : [0, v - g.y]); }
        else if (k === 'a') { var ra = v * Math.PI / 180 - (an || 0); if (Math.abs(ra) < 1e-5) return; var cc = outA(A, [L.x + L.w / 2, L.y + L.h / 2]); startTransform('rotate', [cc[0] + 100, cc[1]]); drag.c = cc; applyTransform([cc[0] + 100 * Math.cos(ra), cc[1] + 100 * Math.sin(ra)]); }
        else if (xfOn()) { var sc = k === 'w' ? v / g.w : v / g.h; startTransform('scale', outA(A, [L.x + L.w, L.y + L.h]), false, L); applyTransform(outA(A, [L.x + L.w * sc, L.y + L.h * sc])); }
        else if (k === 'w') { startTransform('sx1', outA(A, [L.x + L.w, L.y]), false, L); applyTransform(outA(A, [L.x + v, L.y])); }
        else { startTransform('sy1', outA(A, [L.x, L.y + L.h]), false, L); applyTransform(outA(A, [L.x, L.y + v])); }
        refreshBox(); flushPatch(); if ((k === 'x' || k === 'y') && sel) byHand(sel.items, sel.boxes); commit();
      } finally { drag = kd; if (tmp) sel = keep; }
      vXfShow(where);
    }
    function vXfShow(where) { if (where === 'sel' && sel) renderBar(sel.bm); else vInfo(); drawUi(); } // the numbers as they are now
    // A change from the card or the selection bar: k the setting, v its value; phase 'input' (a slider moving: shown, not yet an undo step) or 'change'.
    self.vecSet = function (k, v, where, phase) {
      var live = phase === 'input';
      if (k === 'xl') { xfUser = !xfOn(); if (where === 'sel' && sel) renderBar(sel.bm); else vInfo(); return true; }
      if (k === 'x' || k === 'y' || k === 'w' || k === 'h' || k === 'a') { if (live) return true; vXf(where, k, +v); return true; }
      if (/^(fxe|sd|sd[cobfa])$/.test(k) && where === 'sel') return effSet(k, v, live); // (3.87)
      var list = vTargets(where);
      if (list === null) { // the settings for new ones
        var f = vFake(), t0 = vTpl(), nt = JSON.parse(JSON.stringify(t0));
        if (f.sh) { var ns0 = vShapeKey(f.sh, k, v); if (ns0) { var kk = f.sh.k, keepS = {}; ['rc', 'ck', 'n', 'ir', 'a0', 'a1', 'ek'].forEach(function (q) { if (ns0[q] != null) keepS[q] = ns0[q]; }); nt[kk] = keepS; if (o.vectorTpl) o.vectorTpl(nt, null, live); return true; } }
        if (!vStyleKey(f, k, v)) return false;
        if (f.vs) nt.vs = f.vs; if (k === 'look') nt.look = v === 'brush' ? 'brush' : 'exact';
        if (o.vectorTpl) o.vectorTpl(nt, (k === 'c' || k === 'sw' || k === 'o') ? { c: f.c, s: f.s, o: f.o } : null, live);
        return true;
      }
      var any = [];
      list.forEach(function (it) {
        var sh = shOf(it), ns = sh && !((k === 'rc' || k === 'ck') && sh.k === 'ell') ? vShapeKey(sh, k, v) : null;
        if (ns) { any.push(shPut(it, ns)); return; }
        if (k === 'unshape') { if (it.sh) { var u = own(it); delete u.sh; any.push(u); } return; }
        if (!isVec(it) && !(it.t === 's' && (k === 'c' || k === 'sw' || k === 'o'))) return;
        var t = own(it);
        if (vStyleKey(t, k, v)) { invalidate(t); relooked.add(t); any.push(t); }
      });
      if (!any.length) return false;
      patch(any);
      var lk = any.filter(function (t) { return t.sh && t.vs; }).pop(); // (3.83.1) the next new shape starts with the look of the one just changed, not with the old black line and yellow
      if (lk && !live && o.vectorTpl) { var nt3 = JSON.parse(JSON.stringify(vTpl())); nt3.vs = JSON.parse(JSON.stringify(lk.vs)); o.vectorTpl(nt3, (k === 'c' || k === 'sw' || k === 'o') ? { c: lk.c, s: lk.s, o: lk.o } : null, true); }
      if (!live) { flushPatch(); commit(); if (sel) refreshBox(); if (where === 'sel' && sel) renderBar(sel.bm); else vInfo(); }
      drawUi(); return true;
    };
    // (3.87) Soft edge and shadow of what is picked: fxe the soft edge, sd a shadow on or off, sdc its colour, sdo strength, sdb
    // softness, sdf how far it falls, sda which way (0 right, 90 down).
    function effItems() { return sel ? sel.items.filter(function (it) { return !(it.t === 'i' && it.mk && it.mk !== 'pdf'); }) : []; }
    function effKey(t, k, v) {
      var fx = t.fx && typeof t.fx === 'object' ? JSON.parse(JSON.stringify(t.fx)) : {}, s = fx.s && typeof fx.s === 'object' ? fx.s : null, n = Math.round(+v * 10) / 10;
      if (k === 'fxe') { if (!isFinite(n)) return false; if (n > 0) fx.e = n; else delete fx.e; }
      else if (k === 'sd') { if (v === '0') { if (!s) return false; effLast = s; delete fx.s; } else if (!s) fx.s = JSON.parse(JSON.stringify(effLast)); else return false; }
      else { if (!s) return false;
        if (k === 'sdc') s.c = v === 'ink' ? '#000000' : v; else if (k === 'sdo') s.o = Math.max(0.05, Math.min(1, n / 100)); else if (k === 'sdb') s.b = Math.max(0, n);
        else { var r = Math.hypot(+s.x || 0, +s.y || 0), a = r > 0.01 ? Math.atan2(s.y, s.x) : effDir; if (k === 'sdf') r = Math.max(0, n); else a = n * Math.PI / 180; effDir = a; s.x = Math.round(Math.cos(a) * r * 100) / 100; s.y = Math.round(Math.sin(a) * r * 100) / 100; }
      }
      if (fx.e || fx.s) t.fx = fx; else delete t.fx; return true;
    }
    var effLast = { x: 0, y: 8, b: 12, c: '#000000', o: 0.35 }, effDir = Math.PI / 2;
    function effSet(k, v, live) {
      var any = []; effItems().forEach(function (it) {
        if (k !== 'fxe' && k !== 'sd' && !(it.fx && it.fx.s)) return;
        if (k === 'sd' && v === '1' && it.fx && it.fx.s) return;
        var t = own(it); if (effKey(t, k, v)) { invalidate(t); relooked.add(t); any.push(t); }
      });
      if (!any.length) return false;
      patch(any); if (!live) { flushPatch(); commit(); refreshBox(); renderBar(sel.bm); } return true;
    }
    self.gradOf = function (where, stroke) { // (3.87) the gradient in hand, to keep it: of what is picked, or of the path being edited, or for new ones; null: a plain colour
      var L = vTargets(where), it = L === null ? vFake() : L.filter(isVec).filter(function (x) { return x.vs && grOk(stroke ? x.vs.sg : x.vs.fg); })[0], g = it && it.vs && (stroke ? it.vs.sg : it.vs.fg); return grOk(g) ? JSON.parse(JSON.stringify(g)) : null;
    };
    function effPanel() {
      var L = effItems(), it = L.filter(function (x) { return effOf(x); })[0] || L[0]; if (!it) return '';
      var E = effOf(it) || { e: 0, s: null }, s = E.s, a = s ? Math.round(((Math.hypot(s.x, s.y) > 0.01 ? Math.atan2(s.y, s.x) : effDir) * 180 / Math.PI + 360) % 360) : 0;
      var SL = function (label, k, min, max, val) { return '<label class="oslider">' + label + '<input type="range" data-vk="' + k + '" min="' + min + '" max="' + max + '" step="1" value="' + Math.min(max, Math.round(val)) + '"></label>'; };
      var BB = function (v, label, on) { return '<button type="button" class="ochip" data-vk="sd" data-vv="' + v + '" aria-pressed="' + !!on + '">' + label + '</button>'; };
      return '<div class="vrow">' + SL('Soft edge', 'fxe', 0, 60, E.e) + '</div><div class="vrow"><span class="olab2">Shadow</span>' + BB('0', 'No shadow', !s) + BB('1', 'Shadow', !!s) +
        (s ? '<button type="button" class="swatch custom" data-anyv data-anyc="sdc" data-cur="' + s.c + '" aria-label="Shadow colour" style="background:' + s.c + '"></button>' + SL('Strength', 'sdo', 5, 100, s.o * 100) + '</div><div class="vrow">' + SL('Soft', 'sdb', 0, 60, s.b) + SL('Distance', 'sdf', 0, 80, Math.hypot(s.x, s.y)) + SL('Direction', 'sda', 0, 359, a) : '') + '</div>';
    }
    // Its handles on the page: from the middle of what is picked a line to the dot where the shadow falls, and a ring round the
    // dot, wider when the shadow is softer.
    function effDots() {
      if (!sel || !sel.box || sel.crop || sel.warp || tool !== 'lasso' || (drag && !drag.fxh)) return null;
      var k = 1 / Z(), it = sel.items.filter(function (x) { var E = effOf(x); return E && E.s && !lockedS(x); })[0]; if (!it) return null;
      var b = itemBox(it); if (Math.min(b.w, b.h) < 88 * k) return null; // too small on the screen: the sliders do it
      var s = effOf(it).s, c = [b.x + b.w / 2, b.y + b.h / 2], q = [c[0] + s.x, c[1] + s.y], r = 19 * k + s.b; return { it: it, c: c, q: q, r: r, h: [q[0] + r, q[1]], s: s };
    }
    function effSvg() {
      var D = effDots(); if (!D) return ''; var k = 1 / Z(), p = function (v) { return (v[0] + M).toFixed(2) + ' ' + (v[1] + M).toFixed(2); };
      var ring = function (col, w, da) { return '<circle cx="' + (D.q[0] + M) + '" cy="' + (D.q[1] + M) + '" r="' + D.r + '" fill="none" stroke="' + col + '" stroke-width="' + w * k + '"' + (da ? ' stroke-dasharray="' + 5 * k + ' ' + 4 * k + '"' : '') + '/>'; };
      var dot = function (c, r, w) { return '<circle cx="' + (c[0] + M) + '" cy="' + (c[1] + M) + '" r="' + r * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + w * k + '"/>'; };
      return '<g data-fxh>' + ring('var(--surface)', 3.4) + ring('var(--accent)', 1.6, 1) + '<path d="M' + p(D.c) + 'L' + p(D.q) + '" stroke="var(--surface)" stroke-width="' + 4.4 * k + '"/><path d="M' + p(D.c) + 'L' + p(D.q) + '" stroke="var(--accent)" stroke-width="' + 2 * k + '"/><circle cx="' + (D.c[0] + M) + '" cy="' + (D.c[1] + M) + '" r="' + 4 * k + '" fill="var(--accent)" stroke="var(--surface)" stroke-width="' + 1.4 * k + '"/>' +
        dot(D.q, 9, 2.2) + dot(D.h, 6.500, 2) + '</g>' + (drag && drag.fxh && drag.far ? tagSvg(drag.fxh === 'b' ? 'Soft ' + Math.round(D.s.b) : Math.round(Math.hypot(D.s.x, D.s.y)) + ' · ' + Math.round((Math.atan2(D.s.y, D.s.x) * 180 / Math.PI + 360) % 360) + '°', drag.cur, -34) : '');
    }
    function effAt(p) { var D = effDots(), k = 1 / Z(); if (!D) return null; if (Math.hypot(p[0] - D.h[0], p[1] - D.h[1]) < 15 * k) return 'b'; return Math.hypot(p[0] - D.q[0], p[1] - D.q[1]) < 15 * k ? 'at' : null; }
    function effStart(h, p) { var s = effDots().s; drag = { fxh: h, start: p, cur: p, far: false, v0: [s.x, s.y, s.b] }; drawUi(); }
    function effMove(p) {
      var d = drag, k = 1 / Z(), dx = p[0] - d.start[0], dy = p[1] - d.start[1]; d.cur = p; if (!d.far && Math.hypot(dx, dy) < 3 * k) return; d.far = true;
      var any = []; effItems().forEach(function (it) {
        if (!it.fx || !it.fx.s || lockedS(it)) return; var t = own(it), fx = JSON.parse(JSON.stringify(t.fx)), s = fx.s;
        if (d.fxh === 'b') s.b = Math.round(Math.max(0, Math.min(100, d.v0[2] + dx)) * 10) / 10;
        else { s.x = Math.round((d.v0[0] + dx) * 10) / 10; s.y = Math.round((d.v0[1] + dy) * 10) / 10; if (Math.abs(s.x) < 3 * k) s.x = 0; if (Math.abs(s.y) < 3 * k) s.y = 0; } // straight down, up or sideways is easy to hit
        t.fx = fx; invalidate(t); relooked.add(t); any.push(t);
      });
      patch(any); drawUi();
    }
    function effEnd(d) { if (d.far) { flushPatch(); commit(); if (sel) renderBar(sel.bm); } drawUi(); }
    // The card's and the bar's parts: 'shape' (a live shape's settings), 'style' (stroke and fill), 'xf' (exact place and size).
    self.vecPanel = function (part, where) {
      var list = vTargets(where), it, fake = false;
      if (list === null) { it = vFake(); fake = true; } else it = list.filter(isVec)[0] || (part === 'xf' ? list[0] : null);
      if (part === 'shape' && !fake && list.length > 1) { it = rcItems(list)[0]; if (!it) return ''; } // (3.85) several shapes: their corners
      if (!it && part !== 'xf') return '';
      var B = function (k, v, label, on, tip) { return '<button type="button" class="ochip" data-vk="' + k + '" data-vv="' + v + '"' + (tip ? ' title="' + tip + '"' : '') + ' aria-pressed="' + !!on + '">' + label + '</button>'; };
      var R = function (label, k, min, max, val, step) { return '<label class="oslider">' + label + '<input type="range" data-vk="' + k + '" min="' + min + '" max="' + max + '" step="' + (step || 1) + '" value="' + val + '"></label>'; };
      var N = function (label, k, val, step, min) { return '<label class="op vnl">' + label + '<input type="number" class="vnum" data-vk="' + k + '" step="' + (step || 1) + '"' + (min != null ? ' min="' + min + '"' : '') + ' value="' + (Math.round(val * 100) / 100) + '"></label>'; };
      var L2 = function (t) { return '<span class="olab2">' + t + '</span>'; };
      var row = function (x) { return '<div class="vrow">' + x + '</div>'; };
      var cols = function (k, cur) { var known = SW.indexOf(cur) > -1; return SW.map(function (c) { return '<button type="button" class="swatch" data-vk="' + k + '" data-vv="' + c + '" style="background:' + colorOf(c) + '" aria-label="Colour" aria-pressed="' + (cur === c) + '"></button>'; }).join('') +
'<button type="button" class="swatch custom" data-anyv data-anyc="' + k + '" data-cur="' + (cur || '') + '" aria-label="Any colour (opens Colours)" aria-pressed="' + !!(cur && !known) + '" style="background:' + (known || !cur ? 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' : colorOf(cur)) + '"></button>'; }; // (3.79) the app's own Colours card
      if (part === 'shape') {
        var sh = fake ? it.sh : shOf(it); if (!sh) return '';
        var h = '', ck = sh.ck || 'r', CK = function () { return row(L2('Corners') + B('ck', 'r', 'Round', ck === 'r') + B('ck', 's', 'Straight', ck === 's') + B('ck', 'c', 'Concave', ck === 'c')); };
        var rmax = Math.max(1, Math.round(Math.min(sh.w, sh.h) / 2));
        if (!fake && list.length > 1) { // (3.85)
          var rs = rcItems(list), v0 = Array.isArray(sh.rc) ? +sh.rc[0] || 0 : +sh.rc || 0; rmax = Math.max.apply(null, rs.map(function (x) { return rcMax(shOf(x)); }));
          return CK() + row(N('Corner', 'rc', v0, 1, 0) + R('', 'rc', 0, rmax, Math.min(rmax, v0)));
        }
        if (sh.k === 'rect') {
          var each = Array.isArray(sh.rc);
          h += CK() + row(L2('Size') + B('rcm', 'one', 'All the same', !each) + B('rcm', 'each', 'Each corner', each));
          h += each ? row(['Top left', 'Top right', 'Bottom right', 'Bottom left'].map(function (t, i) { return N(t, 'rc' + i, +sh.rc[i] || 0, 1, 0); }).join('')) : row(N('Corner', 'rc', +sh.rc || 0, 1, 0) + R('', 'rc', 0, rmax, Math.min(rmax, +sh.rc || 0)));
        } else if (sh.k === 'poly' || sh.k === 'star') {
          h += row(N(sh.k === 'star' ? 'Points' : 'Sides', 'n', sh.n || (sh.k === 'star' ? 5 : 6), 1, 3) + R('', 'n', 3, 24, Math.min(24, sh.n || 5)));
          if (sh.k === 'star') h += row(R('Inner size', 'ir', 5, 95, Math.round((sh.ir == null ? 0.5 : sh.ir) * 100)));
          h += CK() + row(N('Corner', 'rc', +sh.rc || 0, 1, 0) + R('', 'rc', 0, rmax, Math.min(rmax, +sh.rc || 0)));
        } else {
          var ek = sh.a0 == null && sh.a1 == null ? 'whole' : sh.ek || 'pie';
          h += row(B('ek', 'whole', 'Whole', ek === 'whole') + B('ek', 'pie', 'Pie', ek === 'pie') + B('ek', 'chord', 'Chord', ek === 'chord') + B('ek', 'arc', 'Arc', ek === 'arc'));
          if (ek !== 'whole') h += row(N('Start °', 'a0', +sh.a0 || 0, 5) + N('End °', 'a1', sh.a1 == null ? 360 : +sh.a1, 5));
        }
        if (!fake) h += row(B('unshape', '1', 'Make it a path', false, 'Its settings go; its nodes stay (Nodes changes it into a path by itself too)'));
        return h;
      }
      if (part === 'style') {
        var vs = it.vs || {}, exact = !!it.vs, w = widthOf(it), hs = '';
        if (!(fake ? it.sh : shOf(it))) hs += row(L2('Look') + B('look', 'exact', 'Exact', exact, 'An exact stroke and fill') + B('look', 'brush', 'Pen brush', !exact, 'The Pen\'s brush, as drawn lines look'));
        var sgg = exact && !vs.n && grOk(vs.sg) ? vs.sg : null, fgg = exact && vs.fc && grOk(vs.fg) ? vs.fg : null;
        var GK = function (w, cur, none) { return (none ? B(w + 'gk', 'none', 'None', cur === 'none') : '') + B(w + 'gk', 's', 'Solid', cur === 's') + B(w + 'gk', 'l', 'Linear', cur === 'l', 'A gradient across it') + B(w + 'gk', 'r', 'Radial', cur === 'r', 'A gradient from its middle out'); };
        var GR = function (w, g) { // (3.69) a gradient's colours, angle, middle colour, swap, fade
          var st = g.s, n3 = st.length === 3, lastS = st[st.length - 1];
          return row(L2('From') + cols(w + 'g0', st[0][1])) + (n3 ? row(L2('Middle') + cols(w + 'gm', st[1][1])) : '') + row(L2('To') + cols(w + 'g1', lastS[1])) +
            row((g.k === 'l' ? R('Angle', w + 'ga', 0, 359, Math.round(+g.a || 0)) : '') + B(w + 'gx', '1', '⇄ Swap', false, 'The colours the other way round') +
              B(w + 'gmt', '1', 'Middle colour', n3, 'A third colour half way') + B(w + 'ge', '1', 'Fade to clear', lastS.length > 2 && +lastS[2] === 0, 'The last colour fades to see-through'));
        };
        hs += row(L2('Stroke') + (exact ? B('st', '1', 'On', !vs.n) + B('st', '0', 'None', !!vs.n) : '') + (sgg ? '' : cols('c', it.c)));
        if (exact && !vs.n) hs += row(L2('Stroke paint') + GK('s', sgg ? sgg.k : 's')) + (sgg ? GR('s', sgg) : '');
        hs += row(N('Width', 'sw', w, 0.5, 0.1) + R('', 'sw', 0.5, 40, Math.min(40, Math.round(w * 2) / 2), 0.5) + R('Opacity', 'o', 5, 100, Math.round((it.o == null ? 1 : it.o) * 100)));
        if (exact) {
          var dk = dashKind(vs.da), pk = Array.isArray(vs.pp) ? (Object.keys(PROF).filter(function (q) { return PROF[q].join() === vs.pp.join(); })[0] || 'own') : 'none';
          hs += row(L2('Ends') + B('cp', 'r', 'Round', !vs.cp) + B('cp', 'b', 'Flat', vs.cp === 'b') + B('cp', 's', 'Square', vs.cp === 's') +
            L2('Corners') + B('j', 'r', 'Round', !vs.j) + B('j', 'm', 'Mitre', vs.j === 'm') + B('j', 'b', 'Bevel', vs.j === 'b'));
          hs += row(L2('Dashes') + B('da', 'none', 'Solid', dk === 'none') + B('da', 'dash', 'Dashed', dk === 'dash') + B('da', 'dot', 'Dotted', dk === 'dot') + B('da', 'dashdot', 'Dash-dot', dk === 'dashdot'));
          if (dk !== 'none') hs += row((dk !== 'dot' ? R('Dash', 'dl', 1, 100, Math.round((+vs.da[0] || 3) * 10)) : '') + R('Gap', 'dg', 1, 100, Math.round((+vs.da[1] || 2) * 10)));
          hs += row(L2('Width along') + B('pp', 'none', 'Even', pk === 'none') + B('pp', 'taper', 'Taper', pk === 'taper') + B('pp', 'start', 'Thin start', pk === 'start') + B('pp', 'end', 'Thin end', pk === 'end') +
            B('pp', 'swell', 'Swell', pk === 'swell') + B('pp', 'pinch', 'Pinch', pk === 'pinch'));
          if (pk !== 'none' && vs.pp.length > 3) hs += row(L2('Rubbed with Nudge › Width: pick a shape or Even to start again')); // (3.76, #279) more values than start, middle and end
          else if (pk !== 'none') hs += row(R('Start', 'p0', 0, 100, Math.round(vs.pp[0] * 100)) + R('Middle', 'p1', 0, 100, Math.round(vs.pp[1] * 100)) + R('End', 'p2', 0, 100, Math.round(vs.pp[2] * 100)));
          hs += row(L2('Fill') + GK('f', !vs.fc ? 'none' : fgg ? fgg.k : 's', true)) + (fgg ? GR('f', fgg) : row(cols('fc', vs.fc || '')));
          if (vs.fc) hs += row(R('Fill opacity', 'fo', 5, 100, Math.round((vs.fo == null ? 1 : vs.fo) * 100)));
          if (o.gradRow) hs += row(L2('My gradients') + o.gradRow(fgg)); // (3.87)
        } else hs += row('<span class="olab2">Exact gives ends, corners, dashes, width along the path and a fill.</span>');
        return hs;
      }
      // 'xf': exact place and size
      var items = list === null ? [] : list, boxes = where === 'sel' && sel ? sel.boxes : [];
      if (!items.length && !boxes.length) return '';
      var one = items.length === 1 && !boxes.length ? shOf(items[0]) : null, g = one ? { x: one.x, y: one.y, w: one.w, h: one.h } : geoBox(items, boxes);
      if (!g) return '';
      var an = one ? null : selAng(items, boxes); if (an) { var tg = turnBox(items, boxes, an, true); if (tg) g = { x: g.x, y: g.y, w: tg.w, h: tg.h }; } // (3.94) turned: its own width and height, its real angle
      return row(N('X', 'x', g.x, 1) + N('Y', 'y', g.y, 1)) + row(N('W', 'w', g.w, 1, 0.1) + N('H', 'h', g.h, 1, 0.1) +
          '<button type="button" class="ochip" data-vk="xl" data-vv="1" aria-pressed="' + xfOn() + '" title="Keep the width and height in proportion (lines get thicker or thinner with it)">⛓ Ratio</button>') +
        row(N(one || an !== null ? 'Angle °' : 'Turn by °', 'a', Math.round((one ? one.r || 0 : an || 0) * 18000 / Math.PI) / 100, 1) +
          (one ? '' : '<span class="olab2">X and Y: its top left · W and H: the outline, without line widths</span>'));
    };
    // ---- Selection (Lasso tool) ----
    // Text boxes can be in the selection too (o.boxes is the page's way to find, move and change them).
    var BX = o.boxes || null;
    function selBox(items, bids) {
      var b = items.length ? unionBox(items) : null;
      (bids || []).forEach(function (id) {
        var r = BX.rect(id); if (!r) return;
        if (r.r) { // (3.63, #239) a turned text box: the outline of its turned corners
          var cx = r.x + r.w / 2, cy = r.y + r.h / 2, c = Math.cos(r.r), sn = Math.sin(r.r), xs = [], ys = [];
          [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) { var dx = q[0] * r.w / 2, dy = q[1] * r.h / 2; xs.push(cx + dx * c - dy * sn); ys.push(cy + dx * sn + dy * c); });
          var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys); r = { x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 };
        }
        if (!b) { b = { x: r.x, y: r.y, w: r.w, h: r.h }; return; }
        var x0 = Math.min(b.x, r.x), y0 = Math.min(b.y, r.y);
        b = { x: x0, y: y0, w: Math.max(b.x + b.w, r.x + r.w) - x0, h: Math.max(b.y + b.h, r.y + r.h) - y0 };
      });
      return b;
    }
    function setSel(items, bids, raw) { if (o.linPicked) setTimeout(function () { o.linPicked(!!(sel && (sel.items.length || sel.boxes.length))); }, 0); // (3.84)
      // (3.87) A thing that joined an artboard a moment ago (new, pasted, duplicated, combined) is a new copy on its layer: the pick
      // takes that one. It held the old copy, so what was done next (a move, a colour) showed but was never saved.
      if (items && items.length && !raw) { var inL = new Set(); layers.forEach(function (l) { l.items.forEach(function (it) { inL.add(it); }); }); items = items.map(function (it) { return inL.has(it) ? it : itemById(it.id) || it; }); }
      items = items || [];
      items = items.filter(function (it) { return !lockedS(it); }); bids = BX ? (bids || []) : [];
      if (!items.length && !bids.length) { sel = null; bar.classList.add('hidden'); hideTip(); if (o.shelves) o.shelves.off(); drawUi(); return; }
      wordsOff(); // (3.91) things or words, not both
      // A collective (items grouped across layers, text boxes too) comes along as one.
      var gs = {}, any = false; items.forEach(function (it) { if (it.g) { gs[it.g] = 1; any = true; } });
      bids.forEach(function (id) { var g = BX.groupOf(id); if (g) { gs[g] = 1; any = true; } });
      if (any) {
        layers.forEach(function (l) { if (editable(l)) l.items.forEach(function (it) { if (it.g && gs[it.g] && items.indexOf(it) < 0) items.push(it); }); });
        if (BX) BX.inGroups(gs).forEach(function (id) { if (bids.indexOf(id) < 0) bids.push(id); });
      }
      // (3.63, #238) Paper picked (a tap on it, or a loop all the way round it) comes with everything on it.
      var tbs = BX ? abTbs() : {}, pk = bids.filter(function (id) { return tbs[id]; });
      if (pk.length) pk.forEach(function (id) {
        var m = abMembers(tbs[id].id); if (!m) return;
        m.items.forEach(function (it) { var l = layerOf(it); if (l && editable(l) && !lockedS(it) && items.indexOf(it) < 0) items.push(it); });
        m.boxes.forEach(function (b) { if (bids.indexOf(b) < 0) bids.push(b); });
      });
      // (3.65, #147) A mask's shape comes with everything it clips (to any depth), unless only the shape was asked for (raw).
      if (!raw) {
        var mkk = null;
        for (var mq = 0; mq < items.length; mq++) {
          if (!canMask(items[mq])) continue;
          mkk = mkk || maskKids();
          (mkk[items[mq].id] || []).forEach(function (k) { var l = layerOf(k); if (l && editable(l) && !lockedS(k) && items.indexOf(k) < 0) items.push(k); });
        }
      }
      if (abSel) abSel = null;
      sel = { items: items, boxes: bids, box: null }; refreshBox(); // (3.94)
      renderBar(); drawUi();
    }
    function startWarp() {
      var b = sel.box, k = 1 / Z(), pd = 6 * k;
      var tb = sel.tb; if (tb) b = tb;
      sel.warp = true; sel.quad = [[b.x - pd, b.y - pd], [b.x + b.w + pd, b.y - pd], [b.x + b.w + pd, b.y + b.h + pd], [b.x - pd, b.y + b.h + pd]].map(function (q) { return tb ? outA(tb.a, q) : q; }); sel.tb = null;
      if (sel.items.some(boxy) || sel.boxes.length) o.notice('Text art, images and text boxes move along but do not bend. Turn Text art into outlines to bend it.');
      drawUi();
    }
    // ---- (3.94) Moving and turning: the box turns along, degrees and distances show, and a gentle catch ----
    // Shapes (sh.r), pictures, Text art and text boxes (r) know their angle; other lines, paths, fills and collectives keep it in
    // `ra`, which only the box and the Angle number read: nothing is drawn by it. sel.ang is the angle of the box. sel.tb is that
    // box { x, y, w, h, a } in directions turned by a round the page's origin (inA: page to those, outA: back); null: it is
    // straight and sel.box is all there is. sel.box always holds the straight outline (the bar and artboards go by it).
    var Q90 = Math.PI / 2, boxMv = null, mvEl = null, mvList = [], mvWas = '';
    function inA(a, p) { if (!a) return [p[0], p[1]]; var c = Math.cos(a), s = Math.sin(a); return [p[0] * c + p[1] * s, p[1] * c - p[0] * s]; }
    function outA(a, p) { return inA(-(a || 0), p); }
    function wrapA(a) { a = Math.atan2(Math.sin(a), Math.cos(a)); return Math.abs(a) < 0.0012 ? 0 : a; }
    function halfA(a) { a = wrapA(a); return a > Q90 + 1e-4 ? wrapA(a - Math.PI) : a < 1e-4 - Q90 ? wrapA(a + Math.PI) : a; } // of a mirrored thing: the same box, the turn handle on top
    function sameQ(a, b) { var d = (a - b) / Q90; return Math.abs(d - Math.round(d)) < 0.002; } // the same box, whichever side is up
    function ownAng(it) { return (boxy(it) && !(it.t === 'x' && tpOk(it))) || !!shOf(it); }
    function angOf(it) { var s = shOf(it); if (s) return s.f ? halfA(+s.r || 0) : +s.r || 0; return wrapA(+(ownAng(it) ? it.r : it.ra) || 0); }
    function raSet(it, a) { a = Math.round(wrapA(a) * 1e4) / 1e4; if (a) it.ra = a; else delete it.ra; }
    function raAfter(it, src, map, bent) { // the angle after a turn, a stretch or a mirroring
      if (ownAng(it) || bent) { delete it.ra; return; }
      var a = angOf(src), O = map([0, 0]), U = map([Math.cos(a), Math.sin(a)]), V = map([-Math.sin(a), Math.cos(a)]);
      var ux = U[0] - O[0], uy = U[1] - O[1], vx = V[0] - O[0], vy = V[1] - O[1];
      if (Math.abs(ux * vx + uy * vy) > 0.01 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) { delete it.ra; return; } // skewed: no angle of its own any more
      a = Math.atan2(uy, ux); raSet(it, ux * vy - uy * vx < 0 ? halfA(a) : a);
    }
    function selAng(items, bids) { // the angle everything picked shares; null: they differ
      var a = null, ok = true, one = function (v) { if (a === null) a = v; else if (!sameQ(v, a)) ok = false; };
      items.every(function (it) { one(angOf(it)); return ok; });
      if (ok) (bids || []).forEach(function (id) { var r = BX.rect(id); if (r) one(r.r || 0); });
      return ok ? a || 0 : null;
    }
    function turnBox(items, bids, a, geo) { // the box round things in directions turned by a (geo: lines without their width)
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, c = Math.cos(a), s = Math.sin(a), pad = 0;
      var add = function (q) { var x = q[0] * c + q[1] * s, y = q[1] * c - q[0] * s; if (x - pad < x0) x0 = x - pad; if (y - pad < y0) y0 = y - pad; if (x + pad > x1) x1 = x + pad; if (y + pad > y1) y1 = y + pad; };
      var each = function (it) { if (it.t === 'b') { it.k.forEach(each); return; } pad = geo || it.t === 'f' || boxy(it) ? 0 : widthOf(it) / 2; eachPoint(it, add); if (it.sp) (spOf(it) || []).forEach(function (h) { h.p.forEach(add); }); };
      items.forEach(each); pad = 0;
      (bids || []).forEach(function (id) { var r = BX.rect(id); if (!r) return; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q) { var d = outA(r.r || 0, [q[0] * r.w / 2, q[1] * r.h / 2]); add([r.x + r.w / 2 + d[0], r.y + r.h / 2 + d[1]]); }); });
      return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0, a: a } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0, a: a };
    }
    function refreshBox() {
      if (!sel) return;
      sel.box = selBox(sel.items, sel.boxes);
      var a = selAng(sel.items, sel.boxes); // things that differ keep the angle they were turned by while picked
      if (a === null) a = sel.ang || 0; else if (sel.ang && sameQ(sel.ang, a)) a = sel.ang;
      sel.ang = a; sel.tb = a && !sel.warp && sel.box ? turnBox(sel.items, sel.boxes, a) : null;
    }
    function mvSet() { var l = opt.lasso || {}; return { c: l.mc || 'light', n: l.mn || 'finger', d: l.md || 'edges' }; }
    function mvNoTurn() { return !!sel && !sel.items.length && sel.boxes.every(function (id) { return BX.isPaper && BX.isPaper(id); }); } // paper stays straight
    function mvBuzz(key) { if (key && key !== mvWas && navigator.vibrate) { try { navigator.vibrate(8); } catch (e) { /* not allowed: no tick */ } } mvWas = key; }
    function mvTurn(d, ang) { // turning catches at every 45° and at the angle it began with (that one only once it has been left)
      d.hit = false; var c = mvSet().c; if (c === 'off' || mvNoTurn()) return ang;
      var tol = (c === 'strong' ? 5 : 2.5) * Math.PI / 180, a = d.a0 + ang, best = null;
      if (Math.abs(wrapA(ang)) > tol * 1.6) d.left = true;
      [Math.round(a / (Q90 / 2)) * (Q90 / 2), d.a0].forEach(function (t) { if (!d.left && Math.abs(wrapA(t - d.a0)) < 0.009) return; var e = Math.atan2(Math.sin(t - a), Math.cos(t - a)); if (Math.abs(e) < tol && (best === null || Math.abs(e) < Math.abs(best))) best = e; });
      if (best === null) { mvBuzz(''); return ang; }
      d.hit = true; mvBuzz('a' + Math.round(wrapA(a + best) * 1000)); return ang + best;
    }
    function mvTurnedBox(id, r0, d, map, k) { // a turned text box scaled or stretched: its top left corner (as it is turned) is what stays or goes along
      var c0 = [r0.x + r0.w / 2, r0.y + r0.h / 2], X = d.kind === 'sx0' || d.kind === 'sx1', c1 = map(c0);
      if (d.kind !== 'scale' && !(X && sameQ(r0.r, d.a) && !(Math.round((r0.r - d.a) / Q90) % 2))) { BX.place(id, c1[0] - r0.w / 2, c1[1] - r0.h / 2); return; }
      var w = Math.max(60, r0.w * Math.abs(k)); BX.place(id, r0.x, r0.y, w);
      var h = BX.rect(id).h, top = outA(r0.r, [0, -r0.h / 2]), m = map([c0[0] + top[0], c0[1] + top[1]]), dn = outA(r0.r, [0, h / 2]);
      BX.place(id, m[0] + dn[0] - w / 2, m[1] + dn[1] - h / 2);
    }
    // What is being moved by hand: a pick (drag), an artboard or paper (abMv), a text box by the Text tool (boxMv).
    // d.snapB its outline at the start, d.mv how far it has come, d.skip what moves with it.
    function mvNow() { return drag && drag.live && drag.kind === 'move' && drag.far ? drag : abMv && abMv.far ? abMv : boxMv; }
    function mvFrom(d) { return d.snapB || (d.snapB = geoBox(sel.items, sel.boxes) || sel.box); }
    function mvSkip(d) {
      if (d.skip) return d.skip;
      var s = d.skip = {}, tbs = sel.boxes.length ? abTbs() : {};
      sel.items.forEach(function (it) { s[it.id] = 1; }); sel.boxes.forEach(function (id) { s['box:' + id] = 1; if (tbs[id]) s['ab:' + tbs[id].id] = 1; });
      return s;
    }
    // What the gentle catch and the distances go by, gathered once for each drag, from what is on the screen: artboards, paper,
    // text, pictures, shapes, paths, fills, collectives as one, and pen lines that are more than handwriting.
    function mvNear(d) {
      if (d.near) return d.near;
      var V = o.view ? o.view() : null, skip = mvSkip(d), out = [], pen = [], gs = {}, mn = 60 / Z();
      var add = function (b, g, list) {
        if (!b || !(b.w >= 0) || (V && (b.x > V.x + V.w || b.x + b.w < V.x || b.y > V.y + V.h || b.y + b.h < V.y))) return;
        if (!g) { (list || out).push(b); return; }
        var u = gs[g]; if (!u) { gs[g] = { x: b.x, y: b.y, w: b.w, h: b.h }; return; }
        var x = Math.min(u.x, b.x), y = Math.min(u.y, b.y); u.w = Math.max(u.x + u.w, b.x + b.w) - x; u.h = Math.max(u.y + u.h, b.y + b.h) - y; u.x = x; u.y = y;
      };
      layers.forEach(function (l) {
        if (l.vis) l.items.forEach(function (it) {
          if (skip[it.id] || it.mi || out.length > 1200) return;
          var b = itemBox(it), p = it.t === 's' ? widthOf(it) / 2 : 0, line = it.t === 's' && !it.cv; if (p) b = { x: b.x + p, y: b.y + p, w: Math.max(0, b.w - 2 * p), h: Math.max(0, b.h - 2 * p) };
          if (!line || it.g || Math.max(b.w, b.h) >= mn) add(b, it.g, line ? pen : null);
        });
      });
      if (pen.length <= 150) out = out.concat(pen);
      if (BX && BX.list) BX.list().forEach(function (b) { if (!skip['box:' + b.id] && !(BX.empty && BX.empty(b.id))) add(selBox([], [b.id]), b.g); });
      abList().forEach(function (a) { if (!a.tb && !skip['ab:' + a.id]) add(abR(a)); });
      Object.keys(gs).forEach(function (g) { out.push(gs[g]); });
      return (d.near = out);
    }
    function mvDims(d) { // the distances to show: [x1, y1, x2, y2, how far, the same on both sides]
      var how = mvSet().d, B = d.snapB || (d === boxMv || d === abMv ? null : mvFrom(d)); if (how === 'off' || !B || !d.mv) return [];
      var l = B.x + d.mv[0], t = B.y + d.mv[1], r = l + B.w, b = t + B.h, cx = (l + r) / 2, cy = (t + b) / 2, P = null, skip = mvSkip(d), all = [];
      abList().forEach(function (a) { if (skip['ab:' + a.id]) return; var R = abR(a); if (cx >= R.x && cx <= R.x + R.w && cy >= R.y && cy <= R.y + R.h && (!P || R.w * R.h < P.w * P.h)) P = R; });
      if (P) all.push([l, cy, P.x, cy, l - P.x, 0], [r, cy, P.x + P.w, cy, P.x + P.w - r, 0], [cx, t, cx, P.y, t - P.y, 1], [cx, b, cx, P.y + P.h, P.y + P.h - b, 1]);
      if (P && how === 'edges') {
        var ex = Math.abs(all[0][4] - all[1][4]) < 0.6, ey = Math.abs(all[2][4] - all[3][4]) < 0.6;
        return all.filter(function (q) { return q[4] > 0.5; }).map(function (q) { q[5] = q[5] ? ey : ex; return q; });
      }
      mvNear(d).forEach(function (q) {
        var qr = q.x + q.w, qb = q.y + q.h, y0 = Math.max(t, q.y), y1 = Math.min(b, qb), x0 = Math.max(l, q.x), x1 = Math.min(r, qr), y = (y0 + y1) / 2, x = (x0 + x1) / 2;
        if (y1 >= y0) { if (qr <= l) all.push([l, y, qr, y, l - qr, 0]); else if (q.x >= r) all.push([r, y, q.x, y, q.x - r, 0]); }
        if (x1 >= x0) { if (qb <= t) all.push([x, t, x, qb, t - qb, 1]); else if (q.y >= b) all.push([x, b, x, q.y, q.y - b, 1]); }
      });
      return [0, 1].map(function (ax) { return all.filter(function (q) { return q[5] === ax && q[4] > 0.5; }).sort(function (p, q) { return p[4] - q[4]; })[0]; }).filter(Boolean).map(function (q) { q[5] = false; return q; });
    }
    function mvSvg() { // the lines; their numbers are put on the screen by mvNums
      mvList = []; var d = mvNow(), k = 1 / Z(), h = '';
      if (drag && drag.live && drag.kind === 'rotate' && drag.far && sel && sel.box && !mvNoTurn()) {
        var dg = Math.round((sel.ang || 0) * 180 / Math.PI), at = mvSet().n === 'mid' || !drag.at ? drag.c : null; if (dg === -180) dg = 180;
        var q = o.toScreen && o.toScreen.apply(null, at || drag.at); if (q && !at) { var c = o.toScreen(drag.c[0], drag.c[1]), dx = q[0] - c[0], L = Math.hypot(dx, q[1] - c[1]) || 1; q = [q[0] + dx / L * 27, q[1] - 54]; } // clear of the finger
        if (q) mvList.push({ x: q[0], y: q[1], t: dg + '°', on: drag.hit, big: true }); return '';
      }
      if (!d) return '';
      mvDims(d).forEach(function (q) {
        var v = Math.abs(q[0] - q[2]) < 1e-6 && Math.abs(q[1] - q[3]) > 1e-6, e = 5 * k, c = q[5] ? '#e0457b' : 'var(--ink)', end = function (x, y) { return v ? 'M' + (x + M - e) + ' ' + (y + M) + 'h' + 2 * e : 'M' + (x + M) + ' ' + (y + M - e) + 'v' + 2 * e; };
        h += '<path d="M' + (q[0] + M) + ' ' + (q[1] + M) + 'L' + (q[2] + M) + ' ' + (q[3] + M) + end(q[0], q[1]) + end(q[2], q[3]) + '" stroke="' + c + '" stroke-width="' + 1.5 * k + '" fill="none"/>';
        if (!o.toScreen) return;
        var a = o.toScreen(q[0], q[1]), b = o.toScreen(q[2], q[3]), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, g = Math.min(L / 2, 36), off = L < 44 ? 20 : 0; // a short line: its number beside it
        mvList.push({ x: a[0] + ux * g + uy * off, y: a[1] + uy * g - Math.abs(ux) * off, t: String(Math.round(q[4])), on: q[5] });
      });
      return h;
    }
    function mvNums() {
      if (!mvList.length) { if (mvEl && mvEl._n) { mvEl.innerHTML = ''; mvEl._n = 0; } return; }
      if (!mvEl) { mvEl = document.createElement('div'); mvEl.className = 'mv-nums'; mvEl.setAttribute('aria-hidden', 'true'); (o.uiHost || stage).appendChild(mvEl); }
      if (!mvEl._n) mvEl._w = [(o.uiHost || stage).clientWidth, (o.uiHost || stage).clientHeight]; // measured once for each drag
      while (mvEl.children.length < mvList.length) mvEl.appendChild(document.createElement('span'));
      while (mvEl.children.length > mvList.length) mvEl.lastChild.remove();
      mvEl._n = mvList.length;
      mvList.forEach(function (n, i) {
        var e = mvEl.children[i], x = Math.max(28, Math.min(mvEl._w[0] - 28, n.x)), y = Math.max(20, Math.min(mvEl._w[1] - 20, n.y)), cl = (n.big ? 'big' : '') + (n.on ? ' on' : '');
        if (e.textContent !== n.t) e.textContent = n.t; if (e.className !== cl) e.className = cl;
        e.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-50%)';
      });
    }
    self.boxMoveStart = function (id, dx, dy) { var b = selBox([], [id]), s = {}; if (!b) return null; b = { x: b.x - dx, y: b.y - dy, w: b.w, h: b.h }; s['box:' + id] = 1; return (boxMv = { b: b, snapB: b, start: [0, 0], skip: s, mv: [0, 0] }); }; // a text box dragged by the Text tool
    self.boxMoveTo = function (d, v) { if (!d) return v; d.mv = snapMove(d, v); uiSoon(); return d.mv; };
    self.boxMoveEnd = function () { if (!boxMv) return; boxMv = null; snapHit = null; mvWas = ''; uiSoon(); };
    var SW = ['ink', '#c0392b', '#d9822b', '#f2c94c', '#2f855a', '#00796b', '#2b6cb0', '#7e57c2', '#ffffff'];
    function renderBar(mode) {
      if (!sel) return;
      if (!mode && sel.pp) mode = 'part'; // (3.72) a part of a live shape
      sel.bm = mode; // (3.66) the part open, drawn again after a change in it
      hideTip();
      var wasCrop = !!sel.crop; sel.crop = mode === 'crop' && sel.items.length === 1 && sel.items[0].t === 'i';
      if (wasCrop !== sel.crop) setTimeout(drawUi, 0);
      if (mode !== 'offset' && offPrev) { offPrev = null; setTimeout(drawUi, 0); } // (3.69) the preview goes with its part
      var pk = pkOn(); if (pk && mode === 'mask') { var ms = maskState(); if (!ms.S && !ms.inside) pk = false; } // which shape is the mask: asked in a line of its own
      if (pk && mode !== 'crop') { // (3.80) on shelves: every part at once, so nothing has to be opened and closed again
        bar.classList.remove('inkbar', 'vtall', 'hidden'); bar.classList.add('pkbar', 'shv'); bar.style.left = bar.style.top = bar.style.maxWidth = '';
        o.shelves.fill(bar, barParts(), { mode: mode, key: sel.items.map(function (it) { return it.id; }).concat(sel.boxes).sort().join(), warp: !!sel.warp, colour: selColour(), fill: selFill(), api: pkApi }); return;
      }
      if (bar.classList.contains('pkbar')) { bar.classList.remove('pkbar', 'shv', 'edit'); bar.classList.add('inkbar'); barPos = null; if (o.shelves) o.shelves.off(true); }
      if (mode === 'color') sel.lw0 = sel.lw1 = null;
      var h = barHtml(mode);
      bar.classList.toggle('vtall', mode === 'fx' || mode === 'vstyle' || mode === 'vshape' || mode === 'xf'); // (3.66) a long part scrolls instead of running off the screen
      bar.innerHTML = h; bar.classList.remove('hidden'); placeBar();
    }
    // (3.80) The bar as shelves (app.js, "The shelves of what is picked"): its buttons and what they do stay here; the
    // shelves only decide where each one sits.
    function pkOn() { return !!(o.shelves && o.toScreen && o.shelves.on()); }
    var PKSUB = { fx: 1, color: 1, vstyle: 1, vshape: 1, xf: 1, align: 1, arrange: 1, flip: 1, offset: 1, bool: 1, cop: 1, newnote: 1, layer: 1, webmodes: 'webmode', lock: 1, tpath: 1, combine: 1, mask: 1 };
    function barParts() { // the bar's own buttons, and what each of its smaller bars holds in the place of the button that opened it
      var d = document.createElement('div'), out = []; d.innerHTML = barHtml(sel.pp ? 'part' : undefined);
      [].slice.call(d.querySelectorAll('[data-act]')).forEach(function (b) {
        var a = b.dataset.act, m = PKSUB[a]; if (!m) return; if (m === 1) m = a;
        if (a === 'mask') { var ms = maskState(); if (!ms.S && !ms.inside) return; }
        b.remove(); out.push(barHtml(m));
      });
      return [d.innerHTML].concat(out);
    }
    function selFill() { // (3.85) the fill shown on the row's Fill button: the first path's that has one, '' when none has; null: nothing here can take one
      var P = sel.items.filter(vsOf); if (!P.length) return null;
      for (var i = 0; i < P.length; i++) { var v = vsOf(P[i]); if (v && v.fc) return v.fc; } return '';
    }
    function selColour() { // the colour shown on the Colour button: the one most of what is picked has
      var n = {}, best = ''; sel.items.forEach(function (it) { if (it.t === 'i') return; n[it.c] = (n[it.c] || 0) + (it.t === 'f' ? 1.5 : 1); if (!best || n[it.c] > n[best]) best = it.c; }); return best;
    }
    var pkApi = {
      place: function () { placeBar(true); }, refill: function () { if (sel) renderBar(); }, vec: function (k, v, phase) { self.vecSet(k, v, 'sel', phase); },
      paint: function (c, end) { if (sel) paintSel(c, end); },
      canNone: function () { return !!sel && sel.items.some(function (it) { return !!(it.cv && it.vs) || !!shOf(it); }); }, // (3.107.1, #387) a path or shape can go without its line or fill
      opv: function (fill) { var it = sel && sel.items[0]; return it ? Math.round(100 * (fill ? (it.vs && it.vs.fo != null ? it.vs.fo : 1) : it.o == null ? 1 : it.o)) : 100; }, // (3.107.1, #387)
      op: function (v, end) { if (!sel || !sel.items.length) return; sel.items.slice().forEach(function (it) { var t = own(it); t.o = Math.max(0.05, Math.min(1, v / 100)); invalidate(t); }); patchSoon(sel.items); if (end) { flushPatch(); commit(); renderBar(sel.bm); } }, fresh: function () { barPos = null; placeBar(true); }
    };
    function paintSel(c, end) {
      var paint = function (it) { it.c = c; if (it.pt) it.pc = c; if (it.t === 'b') it.k.forEach(function (p) { if (p.t !== 'i') paint(p); }); };
      sel.items.slice().forEach(function (it) { var t = own(it); paint(t); invalidate(t); });
      if (end) { done(); renderBar('color'); } else patchSoon(sel.items);
    }
    // ---- (3.87) Copy look, Paste look: a thing's colours, line, fill, gradient, pattern, shadow and soft edge on other things ----
    // The look copied is kept by the app (o.look), so it goes from note to note. After Copy look a strip stays at the bottom: each
    // thing tapped takes the look, until Done (or another tool).
    var BRUSHI = '<path d="M4 20c3.500 0 5-1.500 5-4a3 3 0 0 0-5-2c-1.500 1.500 0 4-1.500 5.500z"/><path d="M9 14L19 4M7 11.500l3 3"/>', lookOn = false;
    var lookBar = document.createElement('div'); lookBar.className = 'abbar lookbar hidden'; (o.uiHost || stage).appendChild(lookBar);
    lookBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    lookBar.addEventListener('click', function (e) { if (e.target.closest('button')) lookStrip(false); });
    var LOOKK = ['c', 'o', 's', 'b', 'st', 'th', 'cs', 'vs', 'pt', 'ps', 'pd', 'pr', 'pc', 'fs', 'font', 'fx'];
    function lookOf(it) {
      var src = it; if (it.t === 'b') src = Object.assign({}, it.k.filter(function (p) { return p.t === 's' || p.t === 'f'; })[0] || it, { fx: it.fx });
      var L = { t: src.t }; LOOKK.forEach(function (k) { if (src[k] != null) L[k] = JSON.parse(JSON.stringify(src[k])); }); return L;
    }
    function lookMain(L) { return L.t === 's' && L.vs && L.vs.fc ? L.vs.fc : L.c || 'ink'; }
    function lookTo(t, L) { // t: a thing's own copy
      var put = function (k) { if (L[k] != null) t[k] = JSON.parse(JSON.stringify(L[k])); else delete t[k]; }, vec = isVec(t);
      if (!(t.t === 'i' && t.mk && t.mk !== 'pdf')) put('fx');
      if (t.t === 'i') { if (L.t === 'i') put('o'); return; }
      if (L.t === 'i') return; // a picture has no colours to give
      if (t.t === 'b') { var paint = function (p) { p.c = lookMain(L); if (p.pt) p.pc = p.c; if (p.t === 's' && p.vs && p.vs.fc) { p.vs = JSON.parse(JSON.stringify(p.vs)); p.vs.fc = p.c; delete p.vs.fg; } if (p.t === 'b') p.k.forEach(function (q) { if (q.t !== 'i') paint(q); }); }; paint(t); return; }
      if (t.t === 'x') { t.c = lookMain(L); if (L.t === 'x') { put('fs'); put('font'); put('o'); } return; }
      if (t.t === 'f') { t.c = lookMain(L); if (L.t === 'f') ['o', 'pt', 'ps', 'pd', 'pr', 'pc'].forEach(put); else { delete t.pt; delete t.pc; var fo = L.vs && L.vs.fc ? L.vs.fo : L.o; if (fo != null) t.o = fo; else delete t.o; } return; }
      if (L.t === 's') {
        var w = widthOf(L); put('c'); put('o');
        if (vec) { if (L.vs) { t.vs = JSON.parse(JSON.stringify(L.vs)); delete t.cs; } else if (!t.sh) { delete t.vs; t.b = L.b; put('cs'); put('st'); } else if (t.vs) { delete t.vs.sg; delete t.vs.n; } }
        else if (!L.vs) { t.b = L.b; put('cs'); }
        t.s = Math.round(w / (BRUSH[t.b] || BRUSH.pen).size * 1000) / 1000; return;
      }
      if (vec && (t.sh || (t.vs && t.vs.fc))) { var vs = JSON.parse(JSON.stringify(t.vs || {})); vs.fc = lookMain(L); delete vs.fg; if (L.t === 'f' && L.o != null && L.o < 1) vs.fo = L.o; else delete vs.fo; t.vs = vs; } else t.c = lookMain(L); // a fill's or a text's look on a shape: its colour
    }
    function lookCopy() {
      var it = sel && effItems()[0]; if (!it) return; if (o.look) o.look(lookOf(it)); lookStrip(true); setSel(null);
    }
    function lookPaste(items) {
      var L = o.look && o.look(), any = []; if (!L) return false;
      items.forEach(function (it) { if (lockedS(it)) return; var l = layerOf(it); if (l ? !editable(l) : !partPath(it)) return; var t = own(it); lookTo(t, L); if (t.cv && !vsOf(t) && t.b) { try { cvApply(t); } catch (e) {} } invalidate(t); relooked.add(t); any.push(t); });
      if (!any.length) return false;
      render(); commit(); if (sel) { refreshBox(); renderBar(sel.bm); } return true;
    }
    function lookStrip(on) {
      lookOn = !!on && !!(o.look && o.look()); lookBar.classList.toggle('hidden', !lookOn); if (!lookOn) return;
      var L = o.look(), fc = L.t === 's' && L.vs ? L.vs.fc : L.t === 'f' ? L.c : '', bg = fc && L.vs && grOk(L.vs.fg) ? grCss(L.vs.fg) : fc ? colorOf(fc) : 'none', line = L.t === 'f' || (L.vs && L.vs.n) ? 'none' : L.vs && grOk(L.vs.sg) ? L.vs.sg.s[0][1] : L.c;
      lookBar.innerHTML = '<i style="background:' + bg + ';border:' + (line === 'none' || L.t === 'i' ? '0' : Math.max(1.5, Math.min(5, widthOf(L.t === 's' ? L : { s: 1 }) * 0.8)).toFixed(1) + 'px solid ' + colorOf(line)) + (L.fx && L.fx.s ? ';box-shadow:0 3px 6px ' + grRgba(effOf({ fx: L.fx }).s.c, 0.5) : '') + '"></i><span>Tap things to give them this look</span><button type="button">Done</button>';
    }
    function lookTap(p) {
      var h = pickAt(p); if (!h) return; if (!h.it) { o.notice('Text boxes and paper keep their own look.'); return; }
      if (sel) setSel(null); lookPaste([h.it]);
    }
    function barHtml(mode) {
      var g0 = sel.items.length ? sel.items[0].g : sel.boxes.length ? BX.groupOf(sel.boxes[0]) : null;
      var grouped = !!g0 && sel.items.every(function (it) { return it.g === g0; }) && sel.boxes.every(function (id) { return BX.groupOf(id) === g0; });
      var count = sel.items.length + sel.boxes.length;
      var inkSel = sel.items.length > 0, h;
      var hasArt = sel.items.some(function (it) { return it.t === 'x'; });
      var isShape = sel.items.length === 1 && sel.items[0].t === 'b';
      var T = function (name) { return '<b class="bt">' + name + '</b>'; }; // the name of the part that is open
      if (mode === 'color') {
        var onlyImg = sel.items.every(function (it) { return it.t === 'i'; });
        var strokes = sel.items.filter(function (it) { return it.t === 's'; }), pfills = sel.items.filter(function (it) { return it.t === 'f' && it.pt; }), fillsAll = sel.items.filter(function (it) { return it.t === 'f'; });
        h = T(onlyImg ? 'Opacity' : 'Colour') + (onlyImg ? '' : SW.map(function (c) { return '<button type="button" class="sw" data-c="' + c + '" style="background:' + colorOf(c) + '" aria-label="Colour"></button>'; }).join('')) +
          '<label class="op">Opacity <input type="range" min="5" max="100" value="' + Math.round((sel.items[0].o == null ? 1 : sel.items[0].o) * 100) + '" data-op></label>' +
          // Lines (outlines from Text art too): thinner or thicker, all by the same amount.
          (strokes.length ? '<label class="op">Line width <input type="range" min="10" max="400" value="' + (sel.lw1 || 100) + '" data-lw></label>' : '') +
          (pfills.length ? '<label class="op">Pattern size <input type="range" min="20" max="400" value="' + Math.round((pfills[0].ps || 1) * 100) + '" data-ps></label>' +
            '<label class="op">Turn <input type="range" min="0" max="180" value="' + Math.round(pfills[0].pr || 0) + '" data-pr></label>' +
            '<label class="op">Spacing <input type="range" min="100" max="400" value="' + Math.round((pfills[0].pd || 1) * 100) + '" data-pd></label>' : '') +
          (fillsAll.length ? '<span class="bt">Pattern</span><button type="button" data-spt=""' + (fillsAll.every(function (f) { return !f.pt; }) ? ' aria-pressed="true"' : '') + '>Plain</button>' +
            Object.keys(DEFS).filter(function (k) { return DEFS[k].k === 'pat'; }).map(function (k) { return '<button type="button" data-spt="' + k + '"' + (fillsAll.every(function (f) { return f.pt === k; }) ? ' aria-pressed="true"' : '') + ' class="ptsw" title="' + esc(DEFS[k].name || 'Pattern') + '" aria-label="' + esc(DEFS[k].name || 'Pattern') + '"><svg viewBox="0 0 30 30" width="26" height="26"><defs>' + patternDef(Object.assign({}, DEFS[k], { sz: 12 }), 'sw-' + k) + '</defs><rect width="30" height="30" rx="5" fill="url(#sw-' + k + ')"/></svg></button>'; }).join('') +
            (o.newPattern ? '<button type="button" data-act="newpat" title="Make a new pattern">+ New</button>' : '') +
            (pfills.length ? '<button type="button" data-spt="~orig" title="Use the pattern\'s own colours">Own colours</button>' : '') : '') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'crop') { // (3.39, #108) how much to cut off each side
        // (3.40, #119) Like Excalidraw/Affinity: drag the frame's corners and sides on the picture; drag inside to slide the picture under it.
        h = T('Crop') + '<span class="op">Drag the corners or sides · drag inside to move the picture</span>' +
          '<button type="button" data-act="cropreset">Whole picture</button><button type="button" data-act="back">Done</button>';
      } else if (mode === 'cop') { // the collective's own opacity, on top of each item's
        var co = sel.items.length ? sel.items[0].co || 1 : 1;
        h = T('Collective') + '<label class="op">Opacity <input type="range" min="5" max="100" value="' + Math.round(co * 100) + '" data-cop></label><button type="button" data-act="back">Done</button>';
      } else if (mode === 'webmode') {
        var wm = sel.items[0].mk;
        var WB = function (v, label) { return '<button type="button" data-wm="' + v + '"' + (wm === v ? ' aria-pressed="true"' : '') + '>' + label + '</button>'; };
        h = T('Link shows as') + WB('link', 'Link card') + WB('web', 'Page in a window') + WB('thumb', 'Picture of the page') + '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'newnote') {
        h = T('To new note') + '<button type="button" data-act="nn-copy" title="This note stays as it is">Copy to new note</button>' +
          '<button type="button" data-act="nn-move" title="It leaves this note">Extract to new note</button><button type="button" data-act="back">Cancel</button>';
      } else if (mode === 'part') { // (3.72) a part of a live shape, edited where it is: the shape stays live
        var pcur = sel.items[0], PP = partPath(pcur) || [], ppar = PP[PP.length - 1];
        var PB = function (act, name, d) { return '<button type="button" class="ib" data-act="' + act + '" data-tip="' + name + '" aria-label="' + name + '"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg></button>'; };
        var PI = function (act, label, d) { return '<button type="button" class="ic" data-act="' + act + '" data-tip="' + label + '" aria-label="' + label + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' + d + '</svg></button>'; };
        h = T('Part of a shape') + (ppar ? ppar.k.map(function (k, i) { return mkChip(k, 'data-pp="' + i + '" data-tip="Edit this part"', k === pcur); }).reverse().slice(0, 12).join('') : '') +
          (pcur.t !== 'i' ? PB('color', 'Colour, opacity, line width', '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>') : '') +
          (isVec(pcur) ? PB('vstyle', 'Stroke and fill', '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" fill-opacity=".25" stroke-width="3"/>') : '') +
          (shOf(pcur) ? PB('vshape', SHAPE_N[shOf(pcur).k] + ' settings', '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>') : '') +
          PB('xf', 'Size and place (exact X, Y, width, height, angle)', '<path d="M3 21V9M3 21h12"/><path d="M8 4h12v12H8z" stroke-dasharray="2.5 2"/>') +
          (pcur.cv && o.toTool ? PB('editpart', 'Edit its nodes (Vector tool, Nodes)', '<path d="M4 18C8 6 16 18 20 6"/><rect x="2.5" y="16.5" width="3" height="3" fill="currentColor"/><rect x="18.5" y="4.5" width="3" height="3" fill="currentColor"/>') : '') +
          PB('warp', sel.warp ? 'Done distorting' : 'Distort (corners: perspective, sides: skew)', sel.warp ? '<path d="M5 12l5 5 9-10"/>' : '<path d="M4 6l16-2-2 16-14-3z"/><path d="M4 6l6 6M20 4l-8 8"/>') +
          PI('pfwd', 'Up in the shape', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M13 11v4M11 13h4"/><path d="M5 15V5h10"/>') + PI('pbwd', 'Down in the shape (the bottom part is the one the others cut)', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M11 13h4"/><path d="M5 15V5h10"/>') +
          '<button type="button" data-act="pout" title="It leaves the shape and becomes a separate thing; the rest stays a shape">Take out</button>' +
          '<button type="button" data-act="pdel" title="This part goes; the rest stays a shape">Delete</button>' +
          '<button type="button" data-act="pall" title="Pick the whole shape again">The whole shape</button>';
      } else if (mode === 'bool') {
        var cur = isShape ? sel.items[0].op : '';
        var BI = function (op, label, d) {
          return '<button type="button" class="bop" data-bop="' + op + '"' + (cur === op ? ' aria-pressed="true"' : '') + '><svg viewBox="0 0 24 24" width="22" height="22">' + d + '</svg>' + label + '</button>';
        };
        var A1 = 'M3 6h11v11H3z', A2 = 'M9 9h12v12H9z', S = 'fill="currentColor"', E = 'fill="none" stroke="currentColor" stroke-width="1.5"';
        var BA = function (v, label, tip) { return '<button type="button" class="mkt" data-act="bas-' + v + '" aria-pressed="' + (boolAs === v) + '" title="' + tip + '">' + label + '</button>'; }; // (3.68)
        h = T('Combine shapes') + BA('path', 'As a path', 'The result is one vector path made from the real outlines: edit its nodes, fill it, combine it again') +
          BA('live', 'Keep parts', 'A live shape: the parts stay as they are and can be switched or released any time') + BI('union', 'Join', '<path d="' + A1 + 'M9 9h12v12H9z" ' + S + '/>') +
          BI('subtract', 'Cut out', '<path d="M3 6h11v3H9v8H3z" ' + S + '/><path d="' + A2 + '" ' + E + ' stroke-dasharray="2 2"/>') +
          BI('intersect', 'Overlap', '<path d="' + A1 + '" ' + E + '/><path d="' + A2 + '" ' + E + '/><path d="M9 9h5v8H9z" ' + S + '/>') +
          BI('exclude', 'Exclude', '<path d="M3 6h11v3H9v8H3z" ' + S + '/><path d="M14 9h7v12H9v-4h5z" ' + S + '/>') +
          (isShape ? '<button type="button" data-act="bakeshape" title="This shape as it is now, as one vector path (its parts are replaced)">Make it a path</button>' : '') +
          (isShape ? '<button type="button" data-act="bakefill" title="This shape as it is now, as one plain fill in its colour or pattern (its parts are replaced)">Make it a fill</button>' : '') + // (3.71) Flatten
          (isShape ? '<button type="button" data-act="pedit" title="Pick one part and change it (move, resize, recolour, its nodes); the shape stays live. A tap on the picked shape does the same">Edit a part</button>' : '') + // (3.72)
          (isShape ? '<button type="button" data-act="release" title="Back to separate parts, each in its own layer">Release</button>' : '') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'mask') { // (3.65, #147/#148) make a mask, see and pick what is inside it, show or hide its shape, release
        var MK = maskState(), ch = function (it, attr, on) { return mkChip(it, attr, on); };
        if (MK.S) {
          var kidsS = MK.kids[MK.S.id] || [];
          h = T('Mask') + kidsS.slice().reverse().slice(0, 12).map(function (k) { return ch(k, 'data-mkp="' + k.id + '" data-tip="Edit this one (it stays inside)"'); }).join('') +
            (kidsS.length > 12 ? '<span class="op">+' + (kidsS.length - 12) + '</span>' : '') +
            '<button type="button" class="mkt" data-act="mk-show" aria-pressed="' + !MK.S.mh + '" title="Draw the shape itself too, or use it only to clip">Show the shape</button>' +
            '<button type="button" data-act="mk-shape" title="Pick the shape alone: move, resize or turn it over what is inside">Only the shape</button>' +
            '<button type="button" data-act="mk-rel" title="Everything inside shows whole again">Release</button><button type="button" data-act="back">Done</button>';
        } else if (MK.inside) {
          var sibs = MK.kids[MK.inside.id] || [];
          var I4 = function (act, label, d) { return '<button type="button" class="ic" data-arr="' + act + '" data-tip="' + label + '" aria-label="' + label + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' + d + '</svg></button>'; };
          h = T('Inside a mask') + sibs.slice().reverse().slice(0, 12).map(function (k) { return ch(k, 'data-mkp="' + k.id + '" data-tip="Edit this one"', sel.items.indexOf(k) > -1); }).join('') +
            I4('fwd', 'Forward', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M13 11v4M11 13h4"/><path d="M5 15V5h10"/>') + I4('bwd', 'Backward', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M11 13h4"/><path d="M5 15V5h10"/>') +
            '<button type="button" data-act="mk-out" title="It shows whole again; the rest stays inside">Take out</button>' +
            '<button type="button" data-act="mk-all" title="The shape with everything inside it">The whole mask</button><button type="button" data-act="back">Done</button>';
        } else if (MK.roots.length > 1 && MK.cands.length) {
          h = T('Clip by') + MK.cands.slice().reverse().map(function (c) { return ch(c, 'data-mks="' + c.id + '" data-tip="The others show only inside this one"'); }).join('') +
            '<span class="op">Tap the shape the others show through</span><button type="button" data-act="back">Cancel</button>';
        } else {
          h = T('Mask') + '<span class="op">' + (MK.roots.length > 1 ? 'One of them must be a line, a vector path or a fill' : 'Pick the shape and what goes inside it') + '</span><button type="button" data-act="back">Done</button>';
        }
      } else if (mode === 'vstyle' || mode === 'vshape' || mode === 'xf') { // (3.66) a path's stroke and fill, a live shape's settings, exact place and size
        var vsh = mode === 'vshape' && sel.items.length === 1 ? shOf(sel.items[0]) : mode === 'vshape' ? { k: 'many' } : null;
        h = '<div class="vrow">' + T(mode === 'vstyle' ? 'Stroke and fill' : mode === 'xf' ? 'Size and place' : (vsh || {}).k === 'many' ? 'Corners' : SHAPE_N[(vsh || {}).k] || 'Shape') + '</div>' +
          self.vecPanel(mode === 'vstyle' ? 'style' : mode === 'xf' ? 'xf' : 'shape', 'sel') + '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'fx') { // (3.87)
        h = '<div class="vrow">' + T('Soft edge, shadow') + '</div>' + effPanel() + '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'tpath') { // (3.69) text on a path
        var tps = sel.items.filter(tpOk), t0 = tps[0];
        var TB = function (a, label, on, tip) { return '<button type="button" class="mkt" data-act="' + a + '"' + (on != null ? ' aria-pressed="' + !!on + '"' : '') + (tip ? ' title="' + tip + '"' : '') + '>' + label + '</button>'; };
        h = T('Text on a path') + (t0 ?
          '<label class="op">Along<input type="range" data-tpo min="0" max="100" step="0.5" value="' + Math.round((+t0.tp.o || 0) * 200) / 2 + '"></label>' +
          '<label class="op">Lift<input type="range" data-tplf min="-40" max="40" step="1" value="' + Math.round(+t0.tp.lf || 0) + '"></label>' +
          TB('tp-sd', 'Other side', !!t0.tp.sd, 'The text on the other side of the path, read the other way') + TB('tp-sh', 'Show the path', !!t0.tp.sh, 'Draw the path too, in its own look') +
          TB('tp-rel', 'Release', null, 'The text straight again and the path back as it was') :
          TB('tp-make', 'Put the text on the path', null, 'The text follows the line or path; Release gives the path back')) + '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'offset') { // (3.69) Offset path (a new path d away, round/mitre/bevel corners), Outline the stroke
        var OJ = function (v, label) { return '<button type="button" class="mkt" data-act="offj-' + v + '" aria-pressed="' + (offSt.j === v) + '">' + label + '</button>'; };
        var hasStroke = sel.items.some(function (it) { var v = vsOf(it); return it.t === 's' && !(v && v.n); });
        h = T('Offset, outline') + '<label class="op vnl">Offset<input type="number" class="vnum" data-off step="1" value="' + offSt.d + '"></label>' +
          '<label class="op"><input type="range" data-offr min="-60" max="60" step="1" value="' + Math.max(-60, Math.min(60, offSt.d)) + '"></label>' +
          OJ('r', 'Round') + OJ('m', 'Mitre') + OJ('b', 'Bevel') +
          '<button type="button" data-act="offmake" title="A new path this far outside (above 0) or inside (below 0); an open line gets the outline round it. The original stays.">Make offset path</button>' +
          (hasStroke ? '<button type="button" data-act="outlinestroke" title="The stroke becomes a filled path of the same shape (width along, dashes, ends and corners included); a fill stays as a path of its own">Outline the stroke</button>' : '') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'align') { // where things sit, next to each other
        var I = function (act, label, d) { return '<button type="button" class="ic" data-arr="' + act + '" data-tip="' + label + '" aria-label="' + label + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' + d + '</svg></button>'; };
        var AT = function (v, label, tip) { return '<button type="button" class="mkt" data-act="alto-' + v + '" aria-pressed="' + (alignTo === v) + '" title="' + tip + '">' + label + '</button>'; }; // (3.68)
        h = T('Align') + AT('sel', 'To each other', 'Line them up with the edges and middle of the whole selection') + AT('ab', 'To its artboard', 'Line them up with the edges and middle of the artboard (or paper) they are on') + I('l', 'Align left', '<path d="M4 3v18M8 7h10M8 15h6"/>') + I('cx', 'Align centres', '<path d="M12 3v18M6 7h12M8 15h8"/>') + I('r', 'Align right', '<path d="M20 3v18M6 7h10M10 15h6"/>') +
          I('t', 'Align top', '<path d="M3 4h18M7 8v10M15 8v6"/>') + I('cy', 'Align middles', '<path d="M3 12h18M7 6v12M15 8v8"/>') + I('b', 'Align bottom', '<path d="M3 20h18M7 6v10M15 10v6"/>') +
          (count > 2 || (alignTo === 'ab' && count > 1) ? I('dx', 'Spread evenly across', '<path d="M4 4v16M20 4v16M10 8v8M14 8v8"/>') + I('dy', 'Spread evenly down', '<path d="M4 4h16M4 20h16M8 10h8M8 14h8"/>') : '') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'arrange') { // in front of or behind other things
        var I2 = function (act, label, d) { return '<button type="button" class="ic" data-arr="' + act + '" data-tip="' + label + '" aria-label="' + label + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' + d + '</svg></button>'; };
        h = T('Arrange') + I2('front', 'To the front', '<rect x="8" y="8" width="10" height="10" rx="1" fill="currentColor"/><path d="M5 15V5h10"/>') + I2('fwd', 'Forward', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M13 11v4M11 13h4"/><path d="M5 15V5h10"/>') +
          I2('bwd', 'Backward', '<rect x="8" y="8" width="10" height="10" rx="1"/><path d="M11 13h4"/><path d="M5 15V5h10"/>') + I2('back', 'To the back', '<rect x="5" y="5" width="10" height="10" rx="1" fill="currentColor"/><path d="M18 9v9H9"/>') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'flip') { // (3.60, B3) Flip (mirror) and quarter turns: a button of their own beside Arrange (3.50.0, #138 had put them inside Arrange)
        var I3 = function (act, label, d) { return '<button type="button" class="ic" data-act="' + act + '" data-tip="' + label + '" aria-label="' + label + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg></button>'; };
        h = T('Flip, turn') + I3('fliph', 'Flip left to right', '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7L4 17h5zM15 7l5 10h-5z"/>') + I3('flipv', 'Flip upside down', '<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M7 9L17 4v5zM7 15l10 5v-5z"/>') +
          I3('rot-90', 'Turn 90° left', '<path d="M9 4H4v5"/><path d="M4 9a8 8 0 1 1 2 7"/>') + I3('rot90', 'Turn 90° right', '<path d="M15 4h5v5"/><path d="M20 9a8 8 0 1 0-2 7"/>') +
          '<button type="button" data-act="back">Done</button>';
      } else if (mode === 'lock') { // two locks: can't be rubbed out, can't be selected (a small sign shows on each)
        var hasE = sel.items.length && sel.items.every(lockedE);
        h = T('Lock') + (sel.items.length ? '<button type="button" data-lk="e" aria-pressed="' + hasE + '">Can\'t be erased</button>' : '') +
          '<button type="button" data-lk="s" title="It stops being selectable; tap its little sign to unlock it">Can\'t be selected</button><button type="button" data-act="back">Done</button>';
      } else if (mode === 'combine') { // (3.58) several cards into one
        h = T('Combine ' + sel.boxes.length + ' cards') + '<button type="button" data-act="cmb-keep" title="A new card beside them with all their text and recordings; these stay">New card beside</button><button type="button" data-act="cmb-move" title="One card in their place with all their text and recordings; these go">In their place</button><button type="button" data-act="back">Cancel</button>';
      } else if (mode === 'layer') {
        h = T('Move to layer') + layers.slice().reverse().map(function (l) { return '<button type="button" data-tol="' + l.id + '">' + esc(l.name) + '</button>'; }).join('') + '<button type="button" data-act="back">Cancel</button>';
      } else {
        // Symbols; the name shows when the pen hovers over one, or on a long press.
        var B = function (act, name, d, on) { return '<button type="button" class="ib"' + (on ? ' aria-pressed="true"' : '') + ' data-act="' + act + '" data-tip="' + name + '" aria-label="' + name + '"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg></button>'; };
        h = B('dup', 'Duplicate', '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>') +
          (o.dupOwn && o.dupOwn() ? B('lkdup', 'Linked duplicate (change one and the other changes)', LDI) : '') + // (3.101, #362)
          (sel.items.length === 1 && !sel.boxes.length && o.cardOf && o.cardOf(sel.items[0]) ? B('lctype', 'Type in it (its note changes too)', '<path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4"/>') + B('lcwhere', 'Its notes: where it shows, its home, own words', '<path d="M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6"/>') : '') + // (3.105)
          (o.toNest && sel.items.length + sel.boxes.length === 1 ? B('nest', 'Open in Nest (with this card in hand)', '<rect x="3" y="9" width="6" height="6" rx="1.500"/><rect x="15" y="3.500" width="6" height="6" rx="1.500"/><rect x="15" y="14.500" width="6" height="6" rx="1.500"/><path d="M9 12h3M15 6.500h-3v11h3"/>') : '') + // (3.108.1, #402)
          (o.toSpace ? B('space', 'To the space (a linked duplicate goes into the small window, this stays)', '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="6.500" y="8" width="5" height="4" rx="1"/><rect x="13" y="12.500" width="5" height="4" rx="1"/>') : '') + // (3.102, #361)
          (o.toBring ? B('bring', 'Bring in: cards of other notes that fit, or a new one', '<path d="M12 3v11M7.500 9.500L12 14l4.500-4.500M4 15v5h16v-5"/>') : '') + // (3.107)
          (o.toRib && (sel.boxes.some(function (id) { return BX.isPaper(id); })) ? B('rib', 'Ribbon: what this card is for', '<path d="M6 4h12v16l-6-4-6 4z"/>') : '') + // (3.110)
          (o.toAsk ? B('ask', 'Ask: a question about this, or the answer to an open one', '<path d="M8 9a4 4 0 1 1 5.500 3.700c-1 .5-1.500 1.100-1.500 2.300M12 19v.01"/>') : '') + // (3.109)
          (o.toSpark ? B('spark', 'Spark: one card of another note, close or far', '<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>') : '') + // (3.108)
          (effItems().length ? B('lookcopy', 'Copy look (fill, line, shadow, soft edge)', BRUSHI + '<path d="M15.500 16h6M18.500 13v6" stroke-width="1.700"/>') + (o.look && o.look() ? B('lookpaste', 'Paste look', BRUSHI + '<path d="M15 17l2.200 2.200L21.500 15"/>') : '') : '') + // (3.87)
          B('del', 'Delete', '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>') +
          (grouped ? B('ungroup', 'Grouped. Tap to ungroup (back to separate things)', '<path d="M2 8V2h6M16 2h6v6M22 16v6h-6M8 22H2v-6"/><circle cx="8.5" cy="8.5" r="3"/><rect x="13" y="13" width="6" height="6" rx="1"/>', true) +
              B('cop', 'Collective opacity', '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>')
            : count > 1 ? B('group', 'Group (move, turn and fade these together, whatever layer each is on)', '<rect x="2" y="2" width="20" height="20" rx="3" stroke-dasharray="3 3"/><circle cx="8.5" cy="8.5" r="3"/><rect x="13" y="13" width="6" height="6" rx="1"/>') : '') +
          (sel.items.length || count > 1 || !BX.isPaper(sel.boxes[0]) ? B('mkcard', 'Make a card (an artboard round what is picked; Nest shows it as a card)', '<path d="M7 3v18M17 3v18M3 7h18M3 17h18"/><path d="M12 9.5v5M9.500 12h5"/>') : '') + // (3.84)
          (inkSel ? B('color', sel.items.every(function (it) { return it.t === 'i'; }) ? 'Opacity' : 'Colour, opacity, line width', '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>') : '') +
          (sel.items.some(isVec) ? B('vstyle', 'Stroke and fill (width, ends, corners, dashes, width along the path, fill)', '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" fill-opacity=".25" stroke-width="3"/>') : '') + // (3.66)
          (effItems().length ? B('fx', 'Soft edge and shadow', '<rect x="8" y="8" width="12.500" height="12.500" rx="2.500" fill="currentColor" fill-opacity=".35" stroke="none"/><rect x="3.500" y="3.500" width="12.500" height="12.500" rx="2"/>') : '') + // (3.87)
          (sel.items.length > 1 && rcItems().length ? B('vshape', 'Corners of the picked shapes', '<path d="M4 20V11a7 7 0 0 1 7-7h9"/>') : '') + // (3.85) one corner size for all of them
          (sel.items.length === 1 && !sel.boxes.length && shOf(sel.items[0]) ? B('vshape', SHAPE_N[shOf(sel.items[0]).k] + ' settings (corners, sides, points, arc)', '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>') : '') +
          B('xf', 'Size and place (exact X, Y, width, height, angle)', '<path d="M3 21V9M3 21h12"/><path d="M8 4h12v12H8z" stroke-dasharray="2.5 2"/><path d="M6 12l-3-3-3 3" transform="translate(3 0)"/>') +
          (count > 1 || selAbR() ? B('align', 'Align', '<path d="M4 3v18M8 7h12M8 15h7"/>') : '') +
          (sel.items.length === 1 && !sel.boxes.length && sel.items[0].t === 'i' && (!sel.items[0].mk || sel.items[0].mk === 'pdf') ? B('crop', (sel.items[0].cp || []).some(Boolean) ? 'Cropped. Tap to change the crop' : 'Crop', '<path d="M6 2v16h16M2 6h16v16"/>', (sel.items[0].cp || []).some(Boolean)) : '') +
          (CV() && sel.items.some(function (it) { return it.t === 's' && !it.cv; }) ? B('tocurve', 'To curve (a ' + curveName() + ' fitted to the line: its points shape it, nudge moves them)', '<path d="M3 18C7 4 15 20 21 6"/><circle cx="3" cy="18" r="1.6" fill="currentColor"/><circle cx="12" cy="11" r="1.6" fill="currentColor"/><circle cx="21" cy="6" r="1.6" fill="currentColor"/>') : '') +
          (sel.items.some(function (it) { return it.cv; }) ? B('topen', 'To pen line (free again: Nudge and Smooth bend it)', '<path d="M3 17c3-5 5 3 8-2s5-7 10-3"/><path d="M15 4l5 5"/>') : '') +
          (CV() && sel.items.some(function (it) { return it.t === 's' && !(it.cv && it.cv.pa); }) ? B('topath', 'To vector path (its nodes and handles: the Vector tool edits them)', '<path d="M4 19C6 9 12 6 20 5"/><path d="M12 6l8-1-4 6"/><rect x="2.5" y="17.5" width="3.5" height="3.5" fill="currentColor"/>') : '') + // (3.64)
          (sel.items.length === 1 && sel.items[0].cv && sel.items[0].cv.pa && o.toTool ? B('editpath', 'Edit its nodes (Vector tool)', '<path d="M4 18C8 6 16 18 20 6"/><path d="M12 9.5l2.5 2.5-2.5 2.5-2.5-2.5z" fill="currentColor"/><rect x="2.5" y="16.5" width="3" height="3" fill="currentColor"/><rect x="18.5" y="4.5" width="3" height="3" fill="currentColor"/>') : '') +
          (sel.items.length === 1 && sel.items[0].cv && !sel.items[0].cv.pa && o.toTool ? B('editcurve', 'Edit its points (Vector tool, Nodes)', '<path d="M4 18C8 6 16 18 20 6"/><rect x="2.5" y="16.5" width="3" height="3" fill="currentColor"/><rect x="18.5" y="4.5" width="3" height="3" fill="currentColor"/>') : '') +
          (inkSel || sel.boxes.length ? B('arrange', 'Arrange (to the front, to the back)', '<rect x="9" y="9" width="11" height="11" rx="1" fill="currentColor"/><path d="M5 15V5h10"/>') : '') +
          (inkSel || sel.boxes.length ? B('flip', 'Flip, turn 90° (mirror it, or turn it a quarter)', '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7L4 17h5zM15 7l5 10h-5z"/>') : '') + // (3.60, B3)
          (sel.items.length > 1 || maskState().any ? B('mask', maskState().any ? 'Mask: what is inside, its shape, release' : 'Mask (the others show only inside one of them)', '<circle cx="12" cy="12" r="8.5"/><path d="M5 15.5l4.5-4.5 3.5 3.5 2.5-2.5 3.5 3.5"/><circle cx="14.5" cy="8.5" r="1.3" fill="currentColor"/>') : '') + // (3.65, #147)
          (sel.items.some(function (it) { return it.sp && spOf(it); }) ? B('separate', 'Separate (each outline of this path becomes a path of its own)', '<circle cx="8" cy="12" r="5"/><circle cx="17" cy="12" r="4" stroke-dasharray="2 2"/>') : '') + // (3.68)
          (sel.items.some(function (it) { return (it.t === 's' && it.p && it.p.length > 1) || it.t === 'f' || it.t === 'b'; }) ? B('offset', 'Offset path, outline the stroke', '<path d="M7 7h10v10H7z"/><path d="M3 3h18v18H3z" stroke-dasharray="2.5 2"/>') : '') + // (3.69)
          (sel.items.length > 1 || isShape ? B('bool', isShape ? 'Shape: join, cut out, overlap, exclude' : 'Combine shapes: join, cut out, overlap, exclude', '<path d="M3 6h11v11H3z"/><path d="M9 9h12v12H9z"/>') : '') +
          (sel.boxes.length && BX.hasImages(sel.boxes) ? B('imgout', 'Take images out (each becomes its own object)', '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M3 15l4-4 4 4M15 3h6v6M21 3l-7 7"/>') : '') +
          (sel.items.length ? B('warp', sel.warp ? 'Done distorting' : 'Distort (corners: perspective, sides: skew)', sel.warp ? '<path d="M5 12l5 5 9-10"/>' : '<path d="M4 6l16-2-2 16-14-3z"/><path d="M4 6l6 6M20 4l-8 8"/>') : '') +
          (sel.items.length ? B('replace', 'Replace: draw the new version, then press Replace; it takes this one\'s place, layer and group', '<path d="M4 7h11l-3-3M20 17H9l3 3"/>') : '') + // (3.50.0, #142)
          B('svgout', 'Save as an SVG file', '<path d="M12 4v10M8 10l4 4 4-4"/><path d="M5 17v3h14v-3"/>') + // (3.69) SVG out
          (o.toNewNote ? B('newnote', 'To new note', '<path d="M6 3h8l4 4v14H6z"/><path d="M12 11v6M9 14h6"/>') : '') +
          (sel.boxes.length && BX.copyText ? B('copytext', 'Copy text (in reading order: each column top to bottom)', '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3M11 12h6M11 16h4"/>') : '') + // (3.58)
          (sel.boxes.length > 1 && BX.combine ? B('combine', 'Combine into one card (text and recordings, in reading order)', '<rect x="3" y="3" width="8" height="7" rx="1.5"/><rect x="3" y="14" width="8" height="7" rx="1.5"/><path d="M11 6.5h3v11h-3M14 12h3"/><rect x="17" y="8" width="5" height="8" rx="1.5"/>') : '') +
          (sel.boxes.length ? B('toart', 'To Text art (part of the drawing)', '<path d="M4 20l6-16 6 16M7 14h6"/><path d="M19 3v5M16.5 5.5h5"/>') : '') +
          (sel.items.some(tpOk) || tpPair() ? B('tpath', 'Text on a path', '<path d="M3 18c5-9 13-9 18 0" stroke-dasharray="2 2"/><path d="M8 12.5l1.5-4 1.5 4M9 11h1.2M13 9.5v-3h2a1.5 1.5 0 0 1 0 3z"/>') : '') + // (3.69)
          (sel.items.some(function (it) { return it.t === 'x' && !tpOk(it); }) ? B('outline', 'To outlines (each letter becomes lines you can erase, nudge, fill)', '<path d="M5 20l7-16 7 16h-3l-1.6-4H9.6L8 20z"/><path d="M10.6 13h2.8L12 9.5z"/>') : '') +
          (sel.items.some(xoOk) ? B('totext', 'Back to text (these outlines become the Text art they came from)', '<path d="M5 20l7-16 7 16"/><path d="M8 14h8"/><path d="M17 3l3 3-3 3" stroke-width="1.6"/>') : '') + // (3.72)
          (hasArt ? B('tobox', 'To text box (normal, editable text)', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10M7 13h7"/>') : '') +
          (layers.length > 1 ? B('layer', 'Move to layer', '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>') : '') +
          (sel.items.length === 1 && /^(link|web|thumb)$/.test(sel.items[0].mk || '') ? B('webmodes', 'How this link shows: card, page in a window, or picture',
            sel.items[0].mk === 'link' ? '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>' : '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h6"/>') : '') +
          (sel.items.length || sel.boxes.length ? B('lock', 'Lock (can\'t be erased, can\'t be selected)', '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>') : '') +
          (o.copyLink ? B('copylink', 'Copy a link to this part (paste it into another note: hold the Add button)', '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>') : '') +
          (o.zoomTo ? B('zoom', 'Zoom to', '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/>') : '') +
          ((sel.items.some(function (it) { return boxy(it) && it.r; }) || (sel.boxes.length && BX.turned(sel.boxes))) ? B('straight', 'Straighten', '<path d="M3 18h18"/><path d="M5 13l14-5" stroke-dasharray="2 2.5"/>') : '');
      }
      return h;
    }
    function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    // (3.79) The bar stays where it is. While something is moved, sized or turned it doesn't move at all and turns faint;
    // while the page moves under it, it waits. Then it moves, once, only if it would cover what is picked, a tool bar or
    // the edge of the screen, and to the nearest place that is free.
    var barPos = null, barWait = 0;
    function barHold() { clearTimeout(barWait); barWait = setTimeout(function () { barWait = 0; placeBar(); placeNodeBar(); }, 170); } // the page is being moved or zoomed
    function placeBar(now) {
      var PS = pkOn() && bar.classList.contains('pkbar') ? o.shelves : null;
      if (!sel || !sel.box) { bar.classList.add('hidden'); bar.classList.remove('still'); barPos = null; if (PS) PS.off(); return; }
      if (!o.toScreen) { var b0 = sel.crop && sel.items[0] ? cropBounds(sel.items[0]) : sel.box; bar.style.left = Math.max(4, b0.x + M - 6) + 'px'; bar.style.top = (b0.y + b0.h + M + 14) + 'px'; return; }
      var moving = !!(drag && barPos); if (bar.classList.contains('still') !== moving) bar.classList.toggle('still', moving);
      if (barPos && (moving || barWait) && !now) return;
      if (PS) pkNums();
      if (PS && PS.rail(bar)) { barPos = [0, 0]; return; } // (3.80, B) beside the tools: placed like a tool's shelves
      var b = sel.crop && sel.items[0] ? cropBounds(sel.items[0]) : sel.box; // on the screen, whatever the zoom and turn
      var pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].concat(sel.tb && !sel.crop ? [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, -40 / Z() / Math.max(1, sel.tb.h)]].map(function (q) { return outA(sel.tb.a, [sel.tb.x + q[0] * sel.tb.w, sel.tb.y + q[1] * sel.tb.h]); }) : []).map(function (q) { return o.toScreen(q[0], q[1]); }), xs = pts.map(function (q) { return q[0]; }), ys = pts.map(function (q) { return q[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var host = o.uiHost, W = host.clientWidth, H = host.clientHeight, hr0 = host.getBoundingClientRect();
      // (3.40, #120) The bar keeps to the side of the tool rail (or wheel): it gets narrower and wraps into rows
      // instead of running under the rail or off the screen. (3.41.3, #135) The Workspaces rails count too. (3.79) And the primary shelf.
      var lane = [6, W - 6];
      [].slice.call(document.querySelectorAll('#tools:not(.hidden) .tool-row, .tl-wheel:not(.mini), .tl-wscol, .tl-wslayers, #tools.opts .shelf[data-sh="0"]')).forEach(function (e) {
        var r = e.getBoundingClientRect(); if (!r.width || !r.height || r.width > W * 0.4 || getComputedStyle(e).display === 'none') return;
        if (PS && r.height < H * 0.25) return; // (3.80) a small pill (Layers) is kept clear of, not given the whole side
        var l = r.left - hr0.left, rr = r.right - hr0.left;
        if (l + rr > W) lane[1] = Math.min(lane[1], l - 8); else lane[0] = Math.max(lane[0], rr + 8);
      });
      if (lane[1] - lane[0] < 200) lane = [6, W - 6];
      var pe = PS ? PS.fit(bar, lane[1] - lane[0]) : null; // (3.80) the primary shelf, as many rows as it needs here
      if (!PS) bar.style.maxWidth = Math.min(520, lane[1] - lane[0]) + 'px';
      var bw = (pe || bar).offsetWidth, bh = (pe || bar).offsetHeight, fx = function (x) { return Math.max(lane[0], Math.min(lane[1] - bw, x)); }, fy = function (y) { return Math.max(6, Math.min(H - bh - 6, y)); };
      var obs = [].slice.call(document.querySelectorAll('#penOpts:not(.hidden):not(.shv), #tools.opts #penOpts .shelf, #toolQuick:not(.hidden), #tools' + (PS ? ', .tl-wslayers, .tl-wstop, #topChrome .bar, #tabBar, #menuFab, #viewCtl' : ''))).map(function (e) {
        var r = e.getBoundingClientRect(); return r.width && r.height ? { l: r.left - hr0.left, t: r.top - hr0.top, r: r.right - hr0.left, b: r.bottom - hr0.top } : null;
      }).filter(Boolean);
      var hit = function (l, t) { return obs.some(function (r) { return l < r.r && l + bw > r.l && t < r.b && t + bh > r.t; }); };
      var over = function (l, t, g) { return Math.max(0, Math.min(l + bw, x1 + g) - Math.max(l, x0 - g)) * Math.max(0, Math.min(t + bh, y1 + g) - Math.max(t, y0 - g)); };
      var put = function () {
        if (!pe) { bar.style.left = barPos[0] + 'px'; bar.style.top = barPos[1] + 'px'; return; }
        pe.style.left = Math.round(barPos[0] + hr0.left) + 'px'; pe.style.top = Math.round(barPos[1] + hr0.top) + 'px';
        PS.rest(bar, { l: x0 + hr0.left, t: y0 + hr0.top, r: x1 + hr0.left, b: y1 + hr0.top }, [lane[0] + hr0.left, lane[1] + hr0.left]);
      };
      var at = PS && PS.at(); if (at) { barPos = [6 + at.x * Math.max(0, W - 12 - bw), 6 + at.y * Math.max(0, H - 12 - bh)]; put(); return; } // (3.80) put there by hand: it stays there
      if (barPos && Math.abs(fx(barPos[0]) - barPos[0]) < 1 && Math.abs(fy(barPos[1]) - barPos[1]) < 1 && !hit(barPos[0], barPos[1]) && !over(barPos[0], barPos[1], 2)) { put(); return; } // nothing in its way: it stays
      var bl = fx(x0), up1 = y0 - bh - 16 - (y0 - bh - 40 > 6 ? PS ? 30 : 24 : 0), cands = [[bl, y1 + 16], [bl, up1], [x1 + 16, fy((y0 + y1 - bh) / 2)], [x0 - bw - 16, fy((y0 + y1 - bh) / 2)]];
      if (PS && !barPos && H - y1 - 16 - bh < 290 && y0 - 40 - bh - 60 > H - y1 - 16 - bh) cands.splice(0, 2, cands[1], cands[0]); // (3.80) the side with room for a second shelf first
      if (barPos) cands.push([fx(barPos[0]), y1 + 16], [fx(barPos[0]), y0 - bh - 40], [fx(barPos[0]), fy(barPos[1])]);
      obs.forEach(function (r) { cands.push([bl, r.t - bh - 6], [bl, r.b + 6]); });
      var best = null, bs = Infinity;
      cands.forEach(function (c, i) {
        var l = c[0], t = c[1]; if (l < lane[0] - 0.5 || l > lane[1] - bw + 0.5 || t < 6 || t > H - bh - 6 || hit(l, t)) return;
        var s = over(l, t, 2) * 10 + (barPos ? Math.hypot(l - barPos[0], t - barPos[1]) : i * 10); if (s < bs) { bs = s; best = c; }
      });
      if (!best) best = barPos && !hit(fx(barPos[0]), fy(barPos[1])) ? [fx(barPos[0]), fy(barPos[1])] : [bl, fy(y1 + 16)];
      barPos = [Math.round(best[0]), Math.round(best[1])]; put();
    }
    function pkNums() { // (3.80) the exact place and size on an open shelf follow what was moved
      var xi = bar.querySelector('input[data-vk=x]'); if (!xi || bar.contains(document.activeElement)) return;
      var d = document.createElement('div'); d.innerHTML = self.vecPanel('xf', 'sel');
      [].slice.call(d.querySelectorAll('input[data-vk]')).forEach(function (i) { var e = bar.querySelector('input[type=number][data-vk=' + i.dataset.vk + ']'); if (e) e.value = i.value; });
    }
    bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    // A symbol's name: shown while the pen (or mouse) hovers over it, or after a long press with a finger.
    var tipEl = document.createElement('div'); tipEl.className = 'inktip hidden'; (o.uiHost || stage).appendChild(tipEl);
    var tipTimer = 0, swallow = false;
    function showTip(b) {
      var hr = (o.uiHost || stage).getBoundingClientRect(), r = b.getBoundingClientRect();
      tipEl.textContent = b.dataset.tip || b.title; tipEl.classList.remove('hidden');
      var W = (o.uiHost || stage).clientWidth, w = tipEl.offsetWidth;
      tipEl.style.left = Math.max(6, Math.min(W - w - 6, r.left - hr.left + r.width / 2 - w / 2)) + 'px';
      tipEl.style.top = Math.max(4, r.top - hr.top - tipEl.offsetHeight - 8) + 'px';
    }
    function hideTip() { clearTimeout(tipTimer); if (tipEl) tipEl.classList.add('hidden'); }
    var tipOn = null;
    function barTips(bar) { // the selection bar, the node bar
    bar.addEventListener('pointerover', function (e) { var b = e.target.closest('[data-tip]'); if (b && e.pointerType !== 'touch') { tipOn = b; showTip(b); } });
    // (3.37, #96) Some pens send only moves while hovering: the name shows at once then too.
    bar.addEventListener('pointermove', function (e) { if (e.pointerType === 'touch' || e.buttons) return; var b = e.target.closest('[data-tip]'); if (b && b !== tipOn) { tipOn = b; showTip(b); } });
    bar.addEventListener('pointerout', function (e) { if (e.pointerType !== 'touch') { tipOn = null; hideTip(); } });
    bar.addEventListener('pointerdown', function (e) {
      var b = e.target.closest('[data-tip], button[title]'); swallow = false; hideTip();
      if (b && e.pointerType !== 'mouse') tipTimer = setTimeout(function () { swallow = true; showTip(b); }, 450); // (3.77, #256) the pen too, and the buttons with words
    });
    bar.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') { clearTimeout(tipTimer); if (swallow) setTimeout(hideTip, 1200); } });
    bar.addEventListener('click', function (e) { if (swallow) { swallow = false; e.stopImmediatePropagation(); } }, true);
    }
    barTips(bar);
    bar.addEventListener('input', function (e) { // (3.69) where the text on a path starts, its lift
      var ds = e.target.dataset; if (!sel || (ds.tpo == null && ds.tplf == null)) return;
      var v = +e.target.value; if (!isFinite(v)) return;
      sel.items.slice().forEach(function (it) { if (!tpOk(it)) return; var t = own(it); t.tp = Object.assign({}, t.tp); if (ds.tpo != null) t.tp.o = Math.max(0, Math.min(1, v / 100)); else if (v) t.tp.lf = v; else delete t.tp.lf; invalidate(t); });
      patchSoon(sel.items); refreshBox();
    });
    bar.addEventListener('change', function (e) { var ds = e.target.dataset; if (sel && (ds.tpo != null || ds.tplf != null)) { sel.items.forEach(function (it) { if (tpOk(it)) tpStraight(it); }); done(); } });
    bar.addEventListener('input', function (e) { // (3.69) the offset, previewed while it changes
      var ds = e.target.dataset; if (!sel || (ds.off == null && ds.offr == null)) return;
      var v = +e.target.value; if (!isFinite(v) || !v) return;
      offSt.d = Math.max(-500, Math.min(500, Math.round(v * 10) / 10)); offKeep(); if (pkOn()) sel.bm = 'offset';
      var other = bar.querySelector(ds.off != null ? '[data-offr]' : '[data-off]'); if (other) other.value = ds.off != null ? Math.max(-60, Math.min(60, offSt.d)) : offSt.d;
      offPreviewSoon();
    });
    bar.addEventListener('input', function (e) {
      if (e.target.dataset.op == null || !sel) return;
      var v = +e.target.value / 100; sel.items.slice().forEach(function (it) { var t = own(it); t.o = v; invalidate(t); }); patchSoon(sel.items);
    });
    // (3.39) Cropping keeps the part that stays exactly where it was on the page.
    function setCrop(t, n) {
      var c = t.cp || [0, 0, 0, 0], W0 = t.w / (1 - c[0] - c[2]), H0 = t.h / (1 - c[1] - c[3]), cs = Math.cos(t.r || 0), sn = Math.sin(t.r || 0);
      var ox = t.x - (c[0] * W0 * cs - c[1] * H0 * sn), oy = t.y - (c[0] * W0 * sn + c[1] * H0 * cs); // the whole picture's corner
      t.x = ox + (n[0] * W0 * cs - n[1] * H0 * sn); t.y = oy + (n[0] * W0 * sn + n[1] * H0 * cs);
      t.w = W0 * (1 - n[0] - n[2]); t.h = H0 * (1 - n[1] - n[3]);
      if (n.some(function (v) { return v > 0; })) t.cp = n; else delete t.cp;
      invalidate(t); render(); refreshBox(); drawUi();
    }
    bar.addEventListener('input', function (e) {
      if (e.target.dataset.crop == null || !sel || !sel.items[0]) return;
      var t = own(sel.items[0]), n = (t.cp || [0, 0, 0, 0]).slice(), i = +e.target.dataset.crop;
      n[i] = Math.min(+e.target.value / 100, 0.9 - n[(i + 2) % 4]); setCrop(t, n);
    });
    bar.addEventListener('input', function (e) {
      if (e.target.dataset.cop == null || !sel) return;
      var v = +e.target.value / 100;
      sel.items.slice().forEach(function (it) { var t = own(it); if (v >= 1) delete t.co; else t.co = v; invalidate(t); });
      if (sel.boxes.length) BX.setGroup(sel.boxes, BX.groupOf(sel.boxes[0]), v);
      patchSoon(sel.items);
    });
    bar.addEventListener('input', function (e) { // line width (from what it was when Colour opened), pattern size and spacing
      var ds = e.target.dataset; if (!sel || (ds.lw == null && ds.ps == null && ds.pd == null && ds.pr == null)) return;
      if (ds.pr != null) { sel.items.forEach(function (it) { if (it.t === 'f' && it.pt) { var f = own(it); f.pr = +e.target.value; if (!f.pr) delete f.pr; invalidate(f); } }); patchSoon(sel.items); return; }
      var v = +e.target.value / 100;
      sel.items.slice().forEach(function (it) {
        if (ds.lw != null) sel.lw1 = +e.target.value;
        if (ds.lw != null && it.t === 's') { if (!sel.lw0) sel.lw0 = {}; if (sel.lw0[it.id] == null) sel.lw0[it.id] = it.s; var t = own(it); t.s = Math.max(0.05, sel.lw0[it.id] * v); invalidate(t); }
        if ((ds.ps != null || ds.pd != null) && it.t === 'f' && it.pt) { var f = own(it); if (ds.ps != null) f.ps = v; else f.pd = v; if (f.ps === 1) delete f.ps; if (f.pd === 1) delete f.pd; invalidate(f); }
      });
      patchSoon(sel.items); refreshBox();
    });
    bar.addEventListener('input', function (e) { var ds = e.target.dataset; if (ds.vk && sel && e.target.type !== 'number') self.vecSet(ds.vk, e.target.value, 'sel', 'input'); }); // (3.66) live while a slider moves
    bar.addEventListener('change', function (e) { var ds = e.target.dataset; if (ds.vk && sel) { self.vecSet(ds.vk, e.target.value, 'sel', 'change'); return; } if (ds.op != null || ds.crop != null || ds.lw != null || ds.ps != null || ds.pd != null || ds.pr != null) commit(); if (ds.cop != null) commit(); });
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || !sel) return;
      var act = b.dataset.act;
      if (b.dataset.anyc && o.pickColour) { var ak = b.dataset.anyc, ac = b.dataset.cur || ''; o.pickColour(b, { k: 'sel:' + ak, get: function () { return ac; }, set: function (c, done) { ac = c; self.vecSet(ak, c, 'sel', done ? 'change' : 'input'); } }); return; } // (3.79)
      if ((b.dataset.gr || b.hasAttribute('data-gradd')) && o.gradTap) { o.gradTap(b, 'sel'); return; } // (3.87)
      if (act === 'lookcopy') { lookCopy(); return; }
      if (act === 'lookpaste') { lookPaste(sel.items.slice()); return; }
      if (b.dataset.vk) { self.vecSet(b.dataset.vk, b.dataset.vv, 'sel', 'change'); return; } // (3.66) Stroke and fill, Shape, Size and place
      if (act && act.indexOf('offj-') === 0) { offSt.j = act.slice(5); offKeep(); renderBar('offset'); offPreviewSoon(); return; } // (3.69)
      if (act === 'offmake') { offsetMake(); return; }
      if (act === 'outlinestroke') { outlineStroke(); return; }
      if (b.dataset.lk) {
        var on = b.dataset.lk === 's' || !sel.items.every(lockedE);
        sel.items.slice().forEach(function (it) {
          var t = own(it), set = (t.lk || '').replace(b.dataset.lk, '');
          if (on) set += b.dataset.lk; if (set) t.lk = set.split('').sort().join(''); else delete t.lk;
        });
        if (b.dataset.lk === 's' && sel.boxes.length) BX.setLock(sel.boxes, true); // (3.90) text and paper too
        commit(); drawLocks();
        if (b.dataset.lk === 's') { o.notice('Locked: it can\'t be selected now. Tap its little sign to unlock it.'); setSel(null); return; }
        renderBar('lock'); return;
      }
      if (b.dataset.c) {
        paintSel(b.dataset.c, true); return;
      }
      if (b.dataset.spt != null) {
        var pv = b.dataset.spt;
        sel.items.slice().forEach(function (it) { var t = own(it); if (t.t !== 'f') return; if (pv === '~orig') delete t.pc; else if (pv) t.pt = pv; else { delete t.pt; delete t.pc; } invalidate(t); });
        done(); renderBar('color'); return;
      }
      if (b.dataset.tol) {
        var to = layers.filter(function (l) { return l.id === b.dataset.tol; })[0];
        sel.items.forEach(function (it) { var l = layerOf(it); if (l && l !== to) { l.items.splice(l.items.indexOf(it), 1); to.items.push(it); } });
        if (sel.boxes.length) BX.setLayer(sel.boxes, to.id);
        done(); renderBar(); return;
      }
      if (act === 'back') return renderBar();
      if (b.dataset.pp != null) { var PQ = partPath(sel.items[0]); if (PQ) { var nx = PQ[PQ.length - 1].k[+b.dataset.pp]; if (nx) pickPart(nx); } return; } // (3.72) parts of a shape
      if (act === 'pedit') { var bsh = sel.items[0]; if (bsh && bsh.t === 'b' && bsh.k.length) pickPart(bsh.k[bsh.k.length - 1]); return; }
      if (act === 'pfwd' || act === 'pbwd') { partMove(act === 'pfwd' ? 1 : -1); return; }
      if (act === 'pout' || act === 'pdel') { partLeave(act === 'pout'); return; }
      if (act === 'pall') { var PA = partPath(sel.items[0]); if (PA) setSel([PA[0]], []); return; }
      if (act === 'editpart') { var ep = sel.items[0]; o.toTool('vector'); self.editCurve(ep.id); return; }
      if (act === 'newpat') { o.newPattern(); return; }
      if (act === 'webmodes') return renderBar('webmode');
      if (b.dataset.wm) {
        var wi2 = own(sel.items[0]), cx1 = wi2.x, cy1 = wi2.y, sz = { link: [360, 84], web: [640, 440], thumb: [360, 270] }[b.dataset.wm];
        if (wi2.mk !== b.dataset.wm) { wi2.mk = b.dataset.wm; wi2.w = Math.max(sz[0], b.dataset.wm === 'link' ? 0 : wi2.w); wi2.h = sz[1]; if (b.dataset.wm === 'link') wi2.w = sz[0]; }
        wi2.x = cx1; wi2.y = cy1; invalidate(wi2); render(); refreshBox(); commit(); renderBar('webmode'); drawUi(); return;
      }
      if (act === 'straight') { // text lines up with the page again
        sel.items.slice().forEach(function (it) { if (boxy(it) && it.r) { var t = own(it); t.r = 0; invalidate(t); } });
        if (sel.boxes.length) BX.straighten(sel.boxes);
        refreshBox(); render(); commit(); renderBar(); return;
      }
      if (act === 'tocurve' || act === 'topen') { // (3.42) pen logic ↔ curve logic; the look (brush, colour, width) stays
        var kind = opt.curve.k || 'bspline';
        sel.items.slice().forEach(function (it) {
          if (it.t !== 's') return;
          if (act === 'topen') { if (!it.cv) return; var tp = own(it); delete tp.cv; invalidate(tp); return; }
          if (it.cv) return;
          var tc = own(it), pr = 0, q3 = null, nq = 0;
          tc.p.forEach(function (q) { pr += q[2] == null ? 0.5 : q[2]; if (q[3] != null) { q3 = (q3 || 0) + q[3]; nq++; } });
          var bx = boundsOfPts(tc.p), a0 = tc.p[0], aN = tc.p[tc.p.length - 1];
          var closed = tc.p.length > 8 && Math.hypot(a0[0] - aN[0], a0[1] - aN[1]) < Math.max(4, 0.06 * Math.hypot(bx.w, bx.h));
          tc.cv = CV().fit(tc.p, kind, Math.max(0.6, widthOf(tc) * 0.12), closed);
          tc.cv.pr = Math.round(pr / tc.p.length * 100) / 100; if (nq) tc.cv.q3 = Math.round(q3 / nq * 100) / 100;
          tc.st = 0; cvApply(tc); invalidate(tc);
        });
        refreshBox(); done(); renderBar();
        o.notice(act === 'topen' ? 'Pen line: Nudge and Smooth bend it freely now.' : 'Curve: nudge moves its points (or a line\'s end); use the Curve tool to edit, join or break it.');
        return;
      }
      if (act === 'topath') { // (3.64) a curve or a pen line becomes a vector path of the same shape; the look stays
        sel.items.slice().forEach(function (it) {
          if (it.t !== 's' || (it.cv && it.cv.pa)) return;
          var tc = own(it);
          if (!tc.cv) {
            var pr = 0, q3 = null, nq = 0; tc.p.forEach(function (q) { pr += q[2] == null ? 0.5 : q[2]; if (q[3] != null) { q3 = (q3 || 0) + q[3]; nq++; } });
            var bx = boundsOfPts(tc.p), a0 = tc.p[0], aN = tc.p[tc.p.length - 1];
            var closed = tc.p.length > 8 && Math.hypot(a0[0] - aN[0], a0[1] - aN[1]) < Math.max(4, 0.06 * Math.hypot(bx.w, bx.h));
            tc.cv = CV().fit(tc.p, 'bezier', Math.max(0.6, widthOf(tc) * 0.12), closed);
            tc.cv.pr = Math.round(pr / tc.p.length * 100) / 100; if (nq) tc.cv.q3 = Math.round(q3 / nq * 100) / 100;
          }
          tc.cv = CV().path.toPath(tc.cv, 0.4); delete tc.cva; tc.st = 0; cvApply(tc); invalidate(tc);
        });
        refreshBox(); done(); renderBar();
        o.notice('Vector path: the Vector tool (Nodes) moves its nodes and handles.');
        return;
      }
      if (act === 'editpath') { var vid = sel.items[0].id; o.toTool('vector'); self.editPath(vid); return; }
      if (act === 'replace') { replaceStart(); return; }
      if (act === 'copytext') { BX.copyText(sel.boxes.slice()); return; } // (3.58)
      if (act === 'combine') return renderBar('combine');
      if (act === 'cmb-keep' || act === 'cmb-move') { var cids = sel.boxes.slice(); setSel(null); var nid = BX.combine(cids, act === 'cmb-keep'); if (nid && o.notice) o.notice(act === 'cmb-keep' ? 'Combined into a new card beside them.' : 'Combined into one card.'); return; }
      if (act === 'fliph' || act === 'flipv' || act === 'rot90' || act === 'rot-90') { quickXf(act); return renderBar('flip'); }
      if (act === 'editcurve') { var cid = sel.items[0].id; o.toTool('vector'); self.editCurve(cid); return; } // (3.67) the Vector tool's Nodes
      if (act === 'zoom') { o.zoomTo(sel.box); return; }
      if (act === 'copylink') { o.copyLink(sel.box); return; }
      if (act === 'cropreset') { setCrop(own(sel.items[0]), [0, 0, 0, 0]); commit(); return renderBar('crop'); }
      if (act === 'fx' || act === 'color' || act === 'crop' || act === 'layer' || act === 'cop' || act === 'arrange' || act === 'flip' || act === 'align' || act === 'bool' || act === 'newnote' || act === 'lock' || act === 'mask' || act === 'vstyle' || act === 'vshape' || act === 'xf') return renderBar(act);
      if (act === 'offset') { renderBar('offset'); offPreviewSoon(); return; } // (3.69)
      if (act === 'tpath') return renderBar('tpath');
      if (act === 'svgout') { self.exportSvg('sel', o.noteTitle ? o.noteTitle() : 'Drawing'); return; }
      if (act === 'tp-make') { tpMake(); return; }
      if (act === 'tp-sd' || act === 'tp-sh') { var kk2 = act === 'tp-sd' ? 'sd' : 'sh'; var on2 = !sel.items.filter(tpOk).every(function (it) { return it.tp[kk2]; });
        sel.items.slice().forEach(function (it) { if (!tpOk(it)) return; var t = own(it); t.tp = Object.assign({}, t.tp); if (on2) t.tp[kk2] = 1; else delete t.tp[kk2]; invalidate(t); });
        done(); renderBar('tpath'); return; }
      if (act === 'tp-rel') { tpRelease(); return; }
      if (b.dataset.mks || b.dataset.mkp || /^mk-/.test(act || '')) { maskAct(act, b.dataset); return; } // (3.65, #147/#148)
      if (act === 'nn-copy' || act === 'nn-move') {
        // What is picked, with the layers it is on (their look kept), its text boxes, and where it all sits.
        var out = [], bb = selBox(sel.items, sel.boxes);
        layers.forEach(function (l) {
          var its = l.items.filter(function (it) { return sel.items.indexOf(it) > -1; });
          if (!its.length) return;
          var c = JSON.parse(JSON.stringify(l)); c.items = JSON.parse(JSON.stringify(its)); out.push(c);
        });
        var ok = o.toNewNote({ ink: out, boxes: BX.exportBoxes(sel.boxes), box: bb }, act === 'nn-move');
        if (ok !== false && act === 'nn-move') {
          sel.items.forEach(function (it) { var l = layerOf(it); if (l) l.items.splice(l.items.indexOf(it), 1); });
          if (sel.boxes.length) BX.remove(sel.boxes);
          setSel(null); done(); return;
        }
        renderBar(); return;
      }
      if (b.dataset.bop) { if (boolAs === 'path') pathBool(b.dataset.bop); else makeShape(b.dataset.bop); return; } // (3.68) as a path, or live with the parts kept
      if (act === 'bas-path' || act === 'bas-live') { boolAs = act === 'bas-path' ? 'path' : 'live'; try { localStorage.setItem('qn-boolAs', boolAs); } catch (e2) { /* private mode */ } renderBar('bool'); return; }
      if (act === 'bakeshape') { var bk = sel.items[0]; if (bk && bk.t === 'b') pathBool(bk.op); return; }
      if (act === 'bakefill') { bakeFill(); return; } // (3.71)
      if (act === 'separate') { spSeparate(); return; }
      if (act === 'alto-sel' || act === 'alto-ab') { alignTo = act === 'alto-ab' ? 'ab' : 'sel'; try { localStorage.setItem('qn-alignTo', alignTo); } catch (e3) { /* private mode */ } renderBar('align'); return; }
      if (act === 'warp') { if (sel.warp) { sel.warp = false; sel.quad = null; refreshBox(); drawUi(); } else startWarp(); renderBar(); return; }
      if (act === 'release') { releaseShape(); return; }
      if (b.dataset.arr) { arrange(b.dataset.arr); return; }
      if (act === 'toart') { // text boxes become Text art, in their layers, looking the same
        var specs = BX.toArt(sel.boxes), made = [];
        specs.forEach(function (s) {
          var L = layers.filter(function (l) { return l.id === s.lid; })[0] || layers[0];
          var it = { id: uid('x'), t: 'x', txt: s.txt, x: s.x, y: s.y, r: s.r || 0, fs: Math.round(s.fs * 10) / 10, font: s.font, c: 'ink', o: 1 };
          var g = BX.groupOf(s.id); if (g) { it.g = g; if (s.co) it.co = s.co; }
          L.items.push(it); made.push(it);
        });
        BX.remove(specs.map(function (s) { return s.id; }));
        render(); commit(); setSel(sel.items.concat(made), []); return;
      }
      if (act === 'imgout') { // images inside text boxes become free objects, where they were, in the box's layer
        var outs = BX.takeImages(sel.boxes), got = [];
        outs.forEach(function (s) {
          var L = layers.filter(function (l) { return l.id === s.lid; })[0] || layers[0];
          var it = { id: uid('i'), t: 'i', src: s.src, x: s.x, y: s.y, w: s.w, h: s.h, r: s.r || 0, c: 'ink', o: 1 };
          L.items.push(it); got.push(it);
        });
        render(); commit(); setSel(got, []); return;
      }
      if (act === 'outline') { // Text art → pen lines round each letter, kept together as a collective
        var arts2 = sel.items.filter(function (it) { return it.t === 'x'; }), made2 = [];
        var fontsReady = document.fonts && document.fonts.load ? Promise.all(arts2.map(function (it) { return document.fonts.load(it.fs + 'px ' + it.font, it.txt).catch(function () {}); })) : Promise.resolve();
        fontsReady.then(function () {
          arts2.forEach(function (it) {
            var l = layerOf(it); if (!l) return;
            var g = it.g || uid('g'), w = Math.max(0.8, it.fs * 0.035), at = l.items.indexOf(it);
            var lines = textOutlines(it).map(function (ring) {
              var p = ring.concat([ring[0]]).map(function (q) { return [q[0], q[1], 0.5]; });
              var s = { id: uid('s'), t: 's', b: 'marker', c: it.c, s: Math.round(w / BRUSH.marker.size * 100) / 100, o: it.o == null ? 1 : it.o, g: g, st: 0, p: p }; // no smoothing: the line follows the letter exactly
              if (it.co) s.co = it.co;
              return s;
            });
            if (!lines.length) return;
            var big = lines.slice().sort(function (a, b) { return xoPick(b.p).area - xoPick(a.p).area; }); // (3.72) Back to text: kept on the line with the widest spread (it is put first)
            big[0].xo = xoMake(it, big); lines = [big[0]].concat(lines.filter(function (x) { return x !== big[0]; }));
            l.items.splice.apply(l.items, [at, 1].concat(lines));
            made2 = made2.concat(lines);
          });
          render(); commit(); setSel(sel ? sel.items.filter(function (it) { return arts2.indexOf(it) < 0; }).concat(made2) : made2, sel ? sel.boxes : []);
        });
        return;
      }
      if (act === 'totext') { // (3.72) outlines made from Text art become that Text art again, where they are now
        var seen = {}, gone = {}, arts3 = [], kept = [];
        sel.items.forEach(function (it) {
          if (!xoOk(it) || seen[it.xo.k]) return; seen[it.xo.k] = 1;
          var l = layerOf(it); if (!l || !editable(l)) return;
          var ids = {}; it.xo.ids.forEach(function (id) { ids[id] = 1; });
          var rest = l.items.filter(function (x) { return x !== it && ids[x.id] && x.t === 's'; });
          var t = xoText(it, rest); t.id = uid('x');
          var gg = it.g, others = gg && layers.some(function (L) { return L.items.some(function (x) { return x.g === gg && x !== it && !ids[x.id]; }); }) || (gg && BX && BX.inGroups && BX.inGroups((function () { var o2 = {}; o2[gg] = 1; return o2; })()).length);
          if (others) { t.g = gg; if (it.co) t.co = it.co; }
          if (it.mi) t.mi = it.mi; if (it.ab) t.ab = it.ab;
          var at = l.items.indexOf(it);
          l.items.splice(at, 0, t);
          [it].concat(rest).forEach(function (x) { gone[x.id] = 1; var k = l.items.indexOf(x); if (k > -1) l.items.splice(k, 1); });
          arts3.push(t);
        });
        if (!arts3.length) { o.notice('These outlines no longer know their text.'); return; }
        layers.forEach(function (L) { L.items.slice().forEach(function (x) { if (xoOk(x) && seen[x.xo.k]) { var t2 = own(x); delete t2.xo; } }); }); // pieces rubbed off the line that kept the text: they no longer bring it back a second time
        sel.items.forEach(function (it) { if (!gone[it.id] && arts3.indexOf(it) < 0) kept.push(it); });
        render(); commit(); setSel(arts3.concat(kept.filter(function (it) { return !!layerOf(it); })), sel.boxes);
        o.notice(arts3.length > 1 ? arts3.length + ' texts are Text art again.' : 'Text art again: tap it with the Text art tool to change the words.');
        return;
      }
      if (act === 'tobox') { // Text art becomes normal text boxes
        var arts = sel.items.filter(function (it) { return it.t === 'x'; }), nb = [];
        arts.forEach(function (it) {
          var l = layerOf(it); if (!l) return;
          var ix = l.items.indexOf(it), under = ix > 0 ? l.items[ix - 1].id : '';
          var id = BX.fromArt({ txt: it.txt, x: it.x, y: it.y, r: it.r, fs: it.fs, font: it.font, lid: l.id, z: under }, layers[0].id);
          if (it.g) BX.setGroup([id], it.g, it.co || 1); nb.push(id);
          l.items.splice(l.items.indexOf(it), 1);
        });
        render(); commit(); setSel(sel.items.filter(function (it) { return arts.indexOf(it) < 0; }), sel.boxes.concat(nb)); return;
      }
      if (act === 'del') { sel.items.forEach(function (it) { var l = layerOf(it); if (l) l.items.splice(l.items.indexOf(it), 1); }); if (sel.boxes.length) BX.remove(sel.boxes); setSel(null); done(); return; }
      if (act === 'lctype' || act === 'lcwhere') { o.cardDo(sel.items[0].id, act, b.getBoundingClientRect()); return; } // (3.105)
      if (act === 'bring') { o.toBring({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.107)
      if (act === 'rib') { o.toRib({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.110)
      if (act === 'ask') { o.toAsk({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.109)
      if (act === 'spark') { o.toSpark({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.108)
      if (act === 'nest') { o.toNest({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.108.1, #402)
      if (act === 'space') { o.toSpace({ items: sel.items.slice(), boxes: sel.boxes.slice() }); return; } // (3.102, #361)
      if (act === 'dup' && !ldGo && o.dupAsk && o.dupAsk(b, function (l) { ldGo = l ? 'l' : 'p'; try { b.click(); } finally { ldGo = ''; } })) return; // (3.101, #362) Plain or Linked is asked first
      if (act === 'lkdup' || act === 'dup' && ldGo === 'l') { { // a linked duplicate
        var lb = sel.boxes.length ? BX.dup(sel.boxes, 20, 20, true) : [], lc = ldCopy(sel.items.slice(), 20, 20); done(); setSel(lc, lb); o.notice(!lb.length && lc.every(liveFam) ? 'A linked duplicate: change the original and this one changes.' : 'A linked duplicate: change one and the other changes.'); return; }
      }
      if (act === 'dup') {
        // (3.106.4, #393) the copies are stacked as the originals are, not in the order they were tapped
        var at = seqAll().map(function (e) { return e.it; });
        var map = {}, idm = {}, copies = sel.items.slice().sort(function (p, q2) { return at.indexOf(p) - at.indexOf(q2); }).map(function (it) {
          var c = JSON.parse(JSON.stringify(it)); c.id = uid(it.t); delete c.ld; delete c.ab; delete c.hp; // (3.63) the copy joins where it lands
          idm[it.id] = c.id;
          if (c.g) c.g = map[c.g] || (map[c.g] = uid('g'));
          shiftItem(c, 20, 20);
          (layerOf(it) || active()).items.push(c); return c;
        });
        copies.forEach(function (c) { if (c.mi && idm[c.mi]) c.mi = idm[c.mi]; if (xoOk(c)) { c.xo.ids = c.xo.ids.map(function (id) { return idm[id] || id; }); c.xo.k = 'xo' + Math.random().toString(36).slice(2, 9); } }); // (3.72) the copy's Back to text takes the copied outlines // (3.65) a mask copied with its shape: the copies clip each other; a thing copied alone stays in its mask
        var boxCopies = sel.boxes.length ? BX.dup(sel.boxes, 20, 20) : [];
        done(); setSel(copies, boxCopies); return;
      }
      if (act === 'mkcard') { makeCard(); return; } // (3.84)
      if (act === 'group') { var g = uid('g'); sel.items.slice().forEach(function (it) { var t = own(it); t.g = g; delete t.co; }); if (sel.boxes.length) BX.setGroup(sel.boxes, g, 1); render(); commit(); renderBar(); return; }
      if (act === 'ungroup') { sel.items.slice().forEach(function (it) { var t = own(it); delete t.g; delete t.co; }); if (sel.boxes.length) BX.setGroup(sel.boxes, null); render(); commit(); renderBar(); return; }
    });

    // ---- Masks (3.65, #147/#148): a line, vector path or fill becomes a window the things inside it show through ----
    // What is picked, read for the Mask card: S, a mask's shape with what it clips (nothing else besides); inside, the shape
    // whose things are picked (and not the shape); roots, the picked things not inside a picked shape; cands, the roots that
    // can clip (lines, vector paths, fills); any, something picked is a mask's shape or inside one.
    function maskState() {
      var kids = maskKids(), picked = {}, byId = {};
      layers.forEach(function (l) { l.items.forEach(function (it) { byId[it.id] = it; }); });
      var live = function (it) { return !!(it.mi && kids[it.mi] && canMask(byId[it.mi])); };
      sel.items.forEach(function (it) { picked[it.id] = 1; });
      var roots = sel.items.filter(function (it) { return !(live(it) && picked[it.mi]); });
      var r = { kids: kids, byId: byId, roots: roots, cands: roots.filter(canMask), S: null, inside: null, any: sel.items.some(function (it) { return live(it) || (kids[it.id] && canMask(it)); }) };
      if (roots.length === 1 && canMask(roots[0]) && kids[roots[0].id]) r.S = roots[0];
      else if (roots.length && roots.every(function (it) { return live(it) && it.mi === roots[0].mi; })) r.inside = byId[roots[0].mi];
      return r;
    }
    function mkChip(it, attr, on) { // a small picture of one thing, as a button
      var b = itemBox(it), pd = Math.max(2, Math.max(b.w, b.h) * 0.08), n = 'mkc' + it.id + '-';
      var inner = bare(itemSvg1(it, true)).replace(/\bid="([^"]+)"/g, 'id="' + n + '$1"').replace(/url\(#([^)]+)\)/g, 'url(#' + n + '$1)');
      return '<button type="button" class="mkc" ' + attr + (on ? ' aria-pressed="true"' : '') + ' aria-label="' + (it.t === 'f' ? 'Fill' : it.t === 'i' ? 'Picture' : it.t === 'x' ? 'Text art' : 'Line') + '">' +
        '<svg viewBox="' + [b.x - pd, b.y - pd, b.w + 2 * pd, b.h + 2 * pd].map(function (v) { return v.toFixed(1); }).join(' ') + '" width="30" height="30" style="color:var(--ink)">' + inner + '</svg></button>';
    }
    // The roots picked (and not the shape, nor what clips the shape) go inside the shape; a shape already clipping things takes
    // more in, and a mask can go inside another (nested). A line is put just in front of what it clips (its edge stays clear),
    // a fill just behind it (a backdrop), when they share a layer. One undo step.
    function makeMask(sid) {
      var MK = maskState(), S = MK.byId[sid]; if (!S || !canMask(S) || sel.items.indexOf(S) < 0) return;
      var up = {}, c = S, n = 0; while (c && c.mi && n++ < 30) { up[c.mi] = 1; c = MK.byId[c.mi]; }
      var go = MK.roots.filter(function (it) { return it !== S && !up[it.id]; });
      if (!go.length) { o.notice('Pick what goes inside it too.'); return; }
      var news = go.map(function (it) { var t = own(it); t.mi = S.id; invalidate(t); return t; });
      var sub = news.slice(), kk = maskKids(); // what it now clips, with what those clip in turn
      for (var q = 0; q < sub.length; q++) (kk[sub[q].id] || []).forEach(function (k) { if (k !== S && sub.indexOf(k) < 0) sub.push(k); });
      var L = layerOf(S), its = L ? L.items : [], on = sub.filter(function (t) { return its.indexOf(t) > -1; });
      if (on.length) {
        var si = its.indexOf(S), idx = on.map(function (t) { return its.indexOf(t); }), hi = Math.max.apply(null, idx), lo = Math.min.apply(null, idx);
        if (S.t === 's' && si < hi) { var top = its[hi]; its.splice(si, 1); its.splice(its.indexOf(top) + 1, 0, S); }
        else if (S.t !== 's' && si > lo) { var bot = its[lo]; its.splice(si, 1); its.splice(its.indexOf(bot), 0, S); }
      }
      done(); setSel([S]); renderBar('mask');
      o.notice(go.length === 1 ? 'Masked: it shows only inside the shape. Tap it to edit it.' : 'Masked: they show only inside the shape. Tap one to edit it.');
    }
    function maskAct(act, ds) {
      if (ds.mks) { makeMask(ds.mks); return; }
      var MK = maskState();
      if (ds.mkp) { var k = MK.byId[ds.mkp]; if (k) { setSel([k], [], true); renderBar(); } return; }
      if (act === 'mk-show' && MK.S) { var t = own(MK.S); if (t.mh) delete t.mh; else t.mh = 1; invalidate(t); done(); renderBar('mask'); return; }
      if (act === 'mk-shape' && MK.S) { setSel([MK.S], [], true); renderBar(); o.notice('The shape alone: move, resize or turn it over what is inside.'); return; }
      if (act === 'mk-all') { var sh = MK.inside; if (sh) { setSel([sh]); renderBar('mask'); } return; }
      if (act === 'mk-rel' && MK.S) {
        var S = MK.S, back = (MK.kids[S.id] || []).map(function (it) { var t = own(it); delete t.mi; invalidate(t); return t; });
        if (S.mh) { var ts = own(S); delete ts.mh; invalidate(ts); }
        done(); setSel(back.concat([itemById(S.id)].filter(Boolean)), [], true); renderBar(); o.notice('Released: everything shows whole again.'); return;
      }
      if (act === 'mk-out') {
        var out = sel.items.filter(function (it) { return it.mi && MK.byId[it.mi]; }).map(function (it) { var t = own(it); delete t.mi; invalidate(t); return t; });
        done(); setSel(out, [], true); renderBar(); return;
      }
    }

    // ---- Shapes: several items become one non-destructive boolean; the bottom one decides its layer and place ----
    function makeShape(op) {
      if (!sel) return;
      if (sel.items.length === 1 && sel.items[0].t === 'b') { // change what an existing shape does
        var t = own(sel.items[0]); t.op = op; invalidate(t); render(); commit(); renderBar('bool'); return;
      }
      var parts = [];
      layers.forEach(function (l, li) { l.items.forEach(function (it, ii) { if (sel.items.indexOf(it) > -1) parts.push({ it: it, l: l, li: li, ii: ii }); }); });
      if (parts.length < 2) { o.notice('Pick two or more drawings, Text art or images.'); return; }
      if (sel.boxes.length) o.notice('Text boxes stay as they are: turn them into Text art to use them in shapes.');
      var home = parts[0].l, at = parts[0].ii;
      var g0 = parts[0].it.g, sameG = parts.every(function (p) { return p.it.g === g0; });
      var shape = { id: uid('b'), t: 'b', op: op, c: 'ink', o: 1, k: parts.map(function (p) {
        var c = JSON.parse(JSON.stringify(p.it)); if (p.l !== home) c.L = p.l.id; delete c.g; delete c.co; delete c.mi; delete c.mh; return c;
      }) };
      if (sameG && g0) shape.g = g0;
      if (parts[0].it.fx) shape.fx = JSON.parse(JSON.stringify(parts[0].it.fx)); // (3.87) the bottom part's soft edge and shadow, round the whole
      parts.slice().reverse().forEach(function (p) { p.l.items.splice(p.l.items.indexOf(p.it), 1); });
      home.items.splice(Math.min(at, home.items.length), 0, shape);
      render(); commit(); setSel([shape], sel.boxes.slice()); renderBar('bool');
    }
    // (3.68) Join, Cut out, Overlap, Exclude on the real outlines: the result is one vector path (holes and pieces apart from
    // it are its other outlines), in the bottom part's place, layer and look. A live shape picked alone: its own parts.
    var boolAs = (function () { try { return localStorage.getItem('qn-boolAs') === 'live' ? 'live' : 'path'; } catch (e) { return 'path'; } })();
    function boolLook(it) {
      if (it && it.t === 'b') { var lead = it.k.filter(function (p) { return p.t === 's' || p.t === 'f'; })[0]; return boolLook(lead || it.k[0]); }
      var L = { b: 'pen', c: (it && it.c) || 'ink', s: 3, o: it && it.o != null ? it.o : 1, vs: {} };
      if (!it) return L;
      if (it.t === 'f') { L.vs = { n: 1, fc: it.c || 'ink' }; if (it.o != null && it.o !== 1) L.vs.fo = it.o; L.o = 1; }
      else if (it.t === 's') { L.b = it.b || 'pen'; L.s = it.s || 3; if (it.cs) L.cs = it.cs; L.vs = vsOf(it) ? JSON.parse(JSON.stringify(it.vs)) : {}; }
      return L;
    }
    function pathBool(op) {
      if (!sel) return;
      if (!PCL()) { o.notice('Booleans on outlines need the app to finish loading: try again in a moment.'); return; }
      var parts = [], one = sel.items.length === 1 && sel.items[0].t === 'b' ? sel.items[0] : null;
      if (one) { var l1 = layerOf(one); if (!l1) return; parts = one.k.map(function (p) { return { it: p, l: l1, li: 0, ii: l1.items.indexOf(one) }; }); }
      else layers.forEach(function (l, li) { l.items.forEach(function (it, ii) { if (sel.items.indexOf(it) > -1) parts.push({ it: it, l: l, li: li, ii: ii }); }); });
      if (parts.length < 2) { o.notice('Pick two or more lines, vector paths or fills.'); return; }
      var reg = [], geos = parts.map(function (p) { try { return outlineGeo(p.it, reg); } catch (e) { return null; } });
      if (geos.some(function (g) { return !g; })) { o.notice('Pictures and Text art have no outline to cut: tap Keep parts to combine them as a live shape.'); return; }
      if (sel.boxes.length && !one) o.notice('Text boxes stay as they are.');
      var res; try { res = boolGeo(op, geos); } catch (e) { o.notice('These outlines could not be combined.'); return; }
      var rb = null; try { rb = reg.length && CV().path.rebuilder ? CV().path.rebuilder(reg) : null; } catch (e) { rb = null; }
      var gc = geoCurves(res, 0.4, rb);
      if (!gc) { o.notice(op === 'intersect' ? 'They don\'t overlap: nothing would be left.' : 'Nothing would be left.'); return; }
      var base = parts[0].it, look = boolLook(base);
      var it = { id: uid('s'), t: 's', b: look.b, c: look.c, s: look.s, o: look.o, f: 1, th: 0, st: 0, cv: gc.cv, p: [], vs: look.vs };
      if (look.cs) it.cs = look.cs;
      var sp = spMake(gc.cv, gc.holes); if (sp) it.sp = sp;
      var src = one || base; if (src.fx) it.fx = JSON.parse(JSON.stringify(src.fx)); // (3.87)
      if (src.mi) it.mi = src.mi; // stays inside the mask the bottom part was in
      var g0 = one ? one.g : parts[0].it.g; if (g0 && (one || parts.every(function (p) { return p.it.g === g0; }))) it.g = g0;
      cvApply(it);
      var home = parts[0].l, at = parts[0].ii;
      if (one) home.items.splice(home.items.indexOf(one), 1, it);
      else { parts.slice().reverse().forEach(function (p) { p.l.items.splice(p.l.items.indexOf(p.it), 1); }); home.items.splice(Math.min(at, home.items.length), 0, it); }
      render(); commit(); setSel([it], one ? sel.boxes.slice() : []); renderBar();
      var nOut = gc.parts.length;
      o.notice({ union: 'Joined', subtract: 'Cut out', intersect: 'Overlap kept', exclude: 'Excluded' }[op] + ': one vector path' + (nOut > 1 ? ' with ' + (nOut - 1) + ' more outline' + (nOut > 2 ? 's' : '') + ' (Separate splits them)' : '') + '.');
    }
    // (3.71) Flatten: a live shape (Combine shapes › Keep parts) as one plain fill, the area it shows now. It takes the colour,
    // opacity and pattern of its first fill (or the fill or line colour of its first line); holes stay holes (even-odd).
    function bakeFill() {
      var one = sel && sel.items.length === 1 && sel.items[0].t === 'b' ? sel.items[0] : null; if (!one) return;
      if (!PCL()) { o.notice('Booleans on outlines need the app to finish loading: try again in a moment.'); return; }
      var l1 = layerOf(one); if (!l1 || !editable(l1)) { o.notice('That layer is locked.'); return; }
      var geo = null; try { geo = outlineGeo(one); } catch (e) { geo = null; }
      if (!geo) { o.notice('Pictures and Text art have no outline to fill: the shape stays as it is.'); return; }
      var rings = [];
      geo.forEach(function (poly) { poly.forEach(function (r) { if (r && r.length > 3) rings.push(r.map(function (q) { return [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]; })); }); });
      if (!rings.length) { o.notice('Nothing would be left.'); return; }
      var lead = one.k.filter(function (p) { return p.t === 'f'; })[0] || one.k.filter(function (p) { return p.t === 's'; })[0] || one.k[0];
      var col = lead.t === 'f' ? lead.c : (vsOf(lead) && lead.vs.fc) || lead.c || 'ink';
      var it = { id: uid('f'), t: 'f', c: col, d: rings };
      if (lead.t === 'f') ['o', 'pt', 'ps', 'pd', 'pr'].forEach(function (k) { if (lead[k] != null) it[k] = lead[k]; });
      else if (lead.o != null && lead.o !== 1) it.o = lead.o;
      if (one.mi) it.mi = one.mi; if (one.g) it.g = one.g; if (one.co) it.co = one.co;
      l1.items.splice(l1.items.indexOf(one), 1, it);
      render(); commit(); setSel([it], sel.boxes.slice()); renderBar();
      o.notice('One fill now' + (rings.length > 1 ? ', ' + rings.length + ' outlines (holes stay holes).' : '.'));
    }
    function spSeparate() { // a compound path → one path for each of its outlines (holes become paths of their own)
      if (!sel) return;
      var out = [], any = false;
      sel.items.slice().forEach(function (it) {
        if (!it.sp || !spOf(it)) { out.push(it); return; }
        var ps = spSplit(it); replaceItems(it, ps); out = out.concat(ps); any = true;
      });
      if (!any) return;
      render(); commit(); setSel(out, sel.boxes.slice()); o.notice('Each outline is a path of its own now.');
    }
    // ---- (3.69) Text on a path ----
    function tpPair() { // one Text art (not on a path yet) and one line or path picked: what goes on what
      if (!sel || sel.items.length !== 2) return null;
      var x = sel.items.filter(function (it) { return it.t === 'x' && !tpOk(it); })[0], k = sel.items.filter(function (it) { return it.t === 's' && it.p && it.p.length > 1; })[0];
      return x && k ? { x: x, k: k } : null;
    }
    function tpMake() {
      var pr = tpPair(); if (!pr) { o.notice('Pick one Text art and one line or path.'); return; }
      var lk = layerOf(pr.k), lx = layerOf(pr.x); if (!lk || !lx || !editable(lk) || !editable(lx)) { o.notice('That layer is locked.'); return; }
      var shapes = false; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.mi === pr.k.id) shapes = true; }); });
      if (shapes || pr.k.mh) { o.notice('That path shapes a mask: release the mask first.'); return; }
      var k = JSON.parse(JSON.stringify(pr.k)); delete k.g; delete k.ab; delete k.lk;
      lk.items.splice(lk.items.indexOf(pr.k), 1); invalidate(pr.k);
      var t = own(pr.x); t.tp = { k: k, o: 0 }; invalidate(t); tpStraight(t);
      render(); commit(); setSel([t], []); renderBar('tpath');
      o.notice('The text follows the path. Along moves it; Release gives the path back.');
    }
    function tpStraight(t) { // where the text goes straight: from its first letter, along the line to its last (the box's corner a line above the baseline). Also what 3.46–3.68 show.
      var lay = tpLayout(t), f0 = lay.ch[0]; if (!f0) return;
      var fl = lay.ch[lay.ch.length - 1], a = fl !== f0 ? Math.atan2(fl.y - f0.y, fl.x - f0.x) : f0.a * Math.PI / 180; if (Math.abs(a) < 0.035) a = 0;
      t.x = f0.x + Math.sin(a) * t.fs * 0.93; t.y = f0.y - Math.cos(a) * t.fs * 0.93; t.r = a; if (!t.r) delete t.r;
    }
    function tpRelease() {
      var list = sel ? sel.items.filter(tpOk) : []; if (!list.length) return;
      var back = [], keep = sel.items.filter(function (it) { return !tpOk(it); });
      list.forEach(function (src) {
        var l = layerOf(src); if (!l || !editable(l)) { keep.push(src); return; }
        var t = own(src), k = JSON.parse(JSON.stringify(t.tp.k));
        tpStraight(t); delete t.tp; invalidate(t);
        if (itemById(k.id)) k.id = uid('s');
        if (k.cv) { try { cvApply(k); } catch (e) {} }
        if (t.g) k.g = t.g;
        l.items.splice(l.items.indexOf(t), 0, k); // the path just behind the text
        back.push(k); keep.push(t);
      });
      render(); commit(); setSel(back.concat(keep), sel.boxes.slice());
      o.notice('Released: the text is straight and the path is back.');
    }
    // ---- (3.69) SVG in and out ----
    // In: its shapes become vector paths on the layer in use, as one collective, in the middle of the view (made smaller to
    // fit when bigger than about three quarters of it; at its own size otherwise); picked after.
    self.importSvg = function (text) {
      var first = svgParse(text, null);
      if (!first) { o.notice('That isn\'t an SVG this app can read.'); return 0; }
      if (!first.items.length) { o.notice(first.skipped ? 'That SVG has only pictures: nothing to bring in as paths.' : 'That SVG has no shapes to bring in.'); return 0; }
      var l = active(); if (!l || !editable(l)) { o.notice(l && l.vis ? 'This layer is locked.' : 'This layer is hidden.'); return 0; }
      var b = null; first.items.forEach(function (it) { (it.t === 'x' ? textCorners(it) : it.cv.c).forEach(function (q) { if (!b) b = [q[0], q[1], q[0], q[1]]; else { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); } }); });
      var V = (o.view && o.view()) || { x: 0, y: 0, w: 800, h: 600 }, bw = Math.max(1, b[2] - b[0]), bh = Math.max(1, b[3] - b[1]);
      var k = Math.min(1, V.w * 0.75 / bw, V.h * 0.75 / bh); if (bw * k < 24 && bh * k < 24) k = 24 / Math.max(bw, bh); // a tiny icon comes in big enough to see
      var tx = V.x + V.w / 2 - (b[0] + bw / 2) * k, ty = V.y + V.h / 2 - (b[1] + bh / 2) * k;
      var res = svgParse(text, [k, 0, 0, k, tx, ty]), made = res.items;
      if (made.length > 1) { var g = uid('g'); made.forEach(function (it) { it.g = g; }); }
      made.forEach(function (it) { l.items.push(it); });
      render(); commit(); setSel(made, []);
      o.notice('Brought in ' + made.length + ' thing' + (made.length > 1 ? 's (one collective: Ungroup to take them apart)' : '') + (res.skipped ? '; ' + res.skipped + ' picture' + (res.skipped > 1 ? 's' : '') + ' left out' : '') + '.');
      return made.length;
    };
    // Out: the picked things (or the whole drawing: every shown layer) as a standalone SVG file. Colours that follow the
    // theme are written as they look now; pictures go inside the file. Text boxes are not part of the drawing.
    self.svgOf = function (which) {
      var src = which === 'sel' && sel && sel.items.length ? [{ id: 'sel', name: 'Selection', vis: true, op: 1, items: sel.items.slice().sort(function (a, b2) { var la = layers.indexOf(layerOf(a)), lb = layers.indexOf(layerOf(b2)); return la - lb || layerOf(a).items.indexOf(a) - layerOf(b2).items.indexOf(b2); }) }]
        : layers.filter(function (l) { return l.vis && l.items.length; });
      var list = []; src.forEach(function (l) { list = list.concat(l.items); });
      var bb = unionBox(list); if (!bb) return null;
      list.forEach(function (it) { if (!it.fx) return; var q = effBox(it), x1 = Math.max(bb.x + bb.w, q.x + q.w), y1 = Math.max(bb.y + bb.h, q.y + q.h); bb.x = Math.min(bb.x, q.x); bb.y = Math.min(bb.y, q.y); bb.w = x1 - bb.x; bb.h = y1 - bb.y; }); // (3.87)
      var m = 8, W = Math.ceil(bb.w + 2 * m), H = Math.ceil(bb.h + 2 * m);
      EFFV = true; var body; try { body = markup(src, 'qx-', (m - bb.x).toFixed(1), (m - bb.y).toFixed(1), false); } finally { EFFV = false; }
      body = body.replace(/ data-[a-z]+="[^"]*"/g, '');
      var cs = getComputedStyle(stage), vars = {};
      body = body.replace(/var\((--[\w-]+)\)/g, function (m0, n) { if (!(n in vars)) vars[n] = (cs.getPropertyValue(n) || '').trim() || '#000000'; return vars[n]; });
      return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + body + '</svg>\n';
    };
    self.exportSvg = function (which, name) {
      var svg = self.svgOf(which); if (!svg) { o.notice(which === 'sel' ? 'Pick something first.' : 'Nothing drawn on this page yet.'); return Promise.resolve(false); }
      var hrefs = []; svg.replace(/href="((?!data:|#)[^"]+)"/g, function (m0, u) { if (hrefs.indexOf(u) < 0) hrefs.push(u); return m0; });
      return Promise.all(hrefs.map(function (u) { // pictures inside the file, so it opens anywhere
        return fetch(u.replace(/&amp;/g, '&')).then(function (r) { return r.blob(); }).then(function (bl) { return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok([u, fr.result]); }; fr.onerror = function () { ok(null); }; fr.readAsDataURL(bl); }); }).catch(function () { return null; });
      })).then(function (pairs) {
        pairs.forEach(function (pr) { if (pr) svg = svg.split('href="' + pr[0] + '"').join('href="' + pr[1] + '"'); });
        var nm = String(name || 'Drawing').replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Drawing';
        var blob = new Blob([svg], { type: 'image/svg+xml' }), url = URL.createObjectURL(blob), ln = document.createElement('a');
        ln.href = url; ln.download = nm + (which === 'sel' ? ' (selection)' : '') + '.svg'; document.body.appendChild(ln); ln.click(); ln.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        o.notice('Saved as an SVG file' + (pairs.some(function (p0) { return !p0; }) ? ' (a picture that could not be read was left as a link)' : '') + '.');
        return true;
      });
    };
    // ---- (3.69) Offset path, Outline the stroke (Select bar › Offset, outline) ----
    var offSt = (function () { try { var v = JSON.parse(localStorage.getItem('qn-offset') || 'null'); if (v && isFinite(+v.d) && +v.d) return { d: +v.d, j: v.j === 'm' || v.j === 'b' ? v.j : 'r' }; } catch (e) {} return { d: 10, j: 'r' }; })();
    var offPrev = null, offRaf = 0;
    function offKeep() { try { localStorage.setItem('qn-offset', JSON.stringify(offSt)); } catch (e) {} }
    function geoD(geo) { return (geo || []).map(function (poly) { return poly.map(function (r) { return 'M' + r.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'Z'; }).join(''); }).join(''); }
    function offTargets() { return sel ? sel.items.filter(function (it) { return (it.t === 's' && it.p && it.p.length > 1) || it.t === 'f' || it.t === 'b'; }) : []; }
    function offPreview() {
      offPrev = null;
      if (sel && sel.bm === 'offset' && PCL()) { var d = ''; offTargets().forEach(function (it) { try { var g = offsetGeo(it, offSt.d, offSt.j); if (g) d += geoD(g); } catch (e) {} }); offPrev = d || null; }
      drawUi();
    }
    function offPreviewSoon() { if (offRaf) return; offRaf = requestAnimationFrame(function () { offRaf = 0; offPreview(); }); }
    function pathFromGeo(geo, look, src, tol) { // a result → a new vector path with this look (holes and pieces apart: its other outlines)
      var L = Math.max(12, 40 * tol), E = Math.max(tol, 0.25); // arcs smaller than E become their chords (a thin line's round corner is a corner),
      var rdp = function (P, a, b, keep) { var m = -1, md = E; for (var i = a + 1; i < b; i++) { var d = segOff(P[i], P[a], P[b]); if (d > md) { md = d; m = i; } } if (m > 0) { rdp(P, a, m, keep); keep[m] = 1; rdp(P, m, b, keep); } };
      var segOff = function (q, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); };
      var thin = function (r) { if (r.length < 6) return r; var n = r.length - 1, far = 0, fd = -1; for (var i = 1; i < n; i++) { var d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > fd) { fd = d; far = i; } } var keep = {}; keep[0] = keep[far] = keep[n] = 1; rdp(r, 0, far, keep); rdp(r, far, n, keep); return r.filter(function (q, i) { return keep[i]; }); };
      geo = (geo || []).map(function (poly) { return poly.map(function (r) { r = thin(r); var o2 = []; /* long straight edges get points along them again, so the fit can't bow out between two far points */ for (var i = 0; i < r.length; i++) { var a = r[i]; o2.push(a); var b = r[i + 1]; if (!b) break; var n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / L); for (var k = 1; k <= n; k++) o2.push([a[0] + (b[0] - a[0]) * k / (n + 1), a[1] + (b[1] - a[1]) * k / (n + 1)]); } return o2; }); });
      var gc = geoCurves(geo, tol); if (!gc) return null;
      var it = { id: uid('s'), t: 's', b: look.b, c: look.c, s: look.s, o: look.o, f: 1, th: 0, st: 0, cv: gc.cv, p: [], vs: look.vs };
      if (look.cs) it.cs = look.cs;
      var sp = spMake(gc.cv, gc.holes); if (sp) it.sp = sp;
      if (src && src.mi) it.mi = src.mi; if (src && src.g) it.g = src.g;
      cvApply(it); return { it: it, n: gc.parts.length };
    }
    function offsetMake() {
      if (!PCL()) { o.notice('Offset needs the app to finish loading: try again in a moment.'); return; }
      var list = offTargets(); if (!list.length) { o.notice('Pick a line, vector path, fill or shape.'); return; }
      var made = [], none = 0;
      list.forEach(function (src) {
        var l = layerOf(src); if (!l || !editable(l)) return;
        var g; try { g = offsetGeo(src, offSt.d, offSt.j); } catch (e) { g = null; }
        var r = g && pathFromGeo(g, boolLook(src), src, 0.3); if (!r) { none++; return; }
        var at = l.items.indexOf(src); l.items.splice(offSt.d > 0 ? at : at + 1, 0, r.it); made.push(r.it); // grown: just behind it; shrunk: just in front
      });
      offPrev = null;
      if (!made.length) { o.notice(offSt.d < 0 ? 'Shrunk that far, nothing would be left.' : 'Nothing to offset.'); drawUi(); return; }
      render(); commit(); setSel(made, []);
      o.notice('Offset ' + (offSt.d > 0 ? 'out' : 'in') + ' by ' + Math.abs(offSt.d) + ': ' + made.length + ' new path' + (made.length > 1 ? 's' : '') + (offSt.d > 0 ? ' (just behind)' : ' (just in front)') + (none ? '; ' + none + ' left nothing' : '') + '. The original stays.');
    }
    function outlineStroke() {
      if (!PCL()) { o.notice('Outline needs the app to finish loading: try again in a moment.'); return; }
      var list = sel ? sel.items.filter(function (it) { var v = vsOf(it); return it.t === 's' && it.p && it.p.length && !(v && v.n); }) : [];
      if (!list.length) { o.notice('Pick a line or a vector path that has a stroke.'); return; }
      var out = [], keep = sel.items.filter(function (it) { return list.indexOf(it) < 0; }), n = 0;
      list.forEach(function (src) {
        var l = layerOf(src); if (!l || !editable(l)) { keep.push(src); return; }
        var g; try { g = strokeGeo(src); } catch (e) { g = null; }
        var vs = vsOf(src), w = widthOf(src);
        var look = { b: src.b || 'pen', c: src.c || 'ink', s: src.s || 3, o: 1, vs: { n: 1, fc: src.c || 'ink' } };
        if (src.o != null && src.o !== 1) look.vs.fo = src.o;
        if (vs && grOk(vs.sg)) look.vs.fg = JSON.parse(JSON.stringify(vs.sg));
        var r = g && pathFromGeo(g, look, src, Math.max(0.08, Math.min(0.35, w * 0.08)));
        if (!r) { keep.push(src); return; }
        var rep = [r.it];
        if (vs && vs.fc) { // its fill stays: the same path with no stroke, just behind the outline
          var fl = JSON.parse(JSON.stringify(src)), fv = fl.vs; fv.n = 1; ['cp', 'j', 'da', 'pp', 'sg'].forEach(function (q) { delete fv[q]; });
          cvApply(fl); rep.unshift(fl);
        }
        rep[0].id = src.id; if (src.mh) rep[0].mh = 1; // the first keeps its id (a mask it shapes, a link to it); only one of them is new
        if (rep.length > 1 && src.mh) rep[1].mh = 1;
        l.items.splice.apply(l.items, [l.items.indexOf(src), 1].concat(rep)); // in its place
        out = out.concat(rep); n++;
      });
      if (!out.length) { o.notice('These have no stroke to outline.'); return; }
      render(); commit(); setSel(out.concat(keep), sel.boxes.slice());
      o.notice('Outlined: ' + (n === 1 ? 'the stroke is' : n + ' strokes are') + ' a filled path now (Nodes edits its outline).');
    }
    self.separatePath = function (id) { var e = byId(id); if (!e || !e.it.sp) return; if (vedit) vEnd(); setSel([e.it], []); spSeparate(); };
    function releaseShape() {
      if (!sel || sel.items.length !== 1 || sel.items[0].t !== 'b') return;
      var sh = sel.items[0], home = layerOf(sh); if (!home) return;
      var at = home.items.indexOf(sh), back = [];
      home.items.splice(at, 1);
      sh.k.forEach(function (p) {
        var c = JSON.parse(JSON.stringify(p)), to = home;
        if (c.L) { var l = layers.filter(function (x) { return x.id === c.L; })[0]; if (l && editable(l)) to = l; delete c.L; }
        if (sh.g) c.g = sh.g;
        if (to === home) home.items.splice(at++, 0, c); else to.items.push(c);
        back.push(c);
      });
      render(); commit(); setSel(back, []);
    }

    // ---- Align and arrange: each collective counts as one piece, each other item and text box as one ----
    function arrange(a) {
      if (!sel) return;
      if (a === 'front' || a === 'back' || a === 'fwd' || a === 'bwd') { // order within each item's own layer
        // Text boxes not picked stay at the same depth; picked ones move in the whole order.
        var bl = BX && BX.list ? resolveAnchors() : [], keep = {}, q0 = seqAll(), isSelIt = {}, after = {};
        sel.items.forEach(function (it) { isSelIt[it.id] = 1; });
        bl.forEach(function (b) {
          if (sel.boxes.indexOf(b.id) < 0) { keep[b.id] = b.pos; return; }
          // A picked text box keeps its place among the other picked things: just after the picked item before it.
          for (var k = b.pos - 1; k >= 0; k--) if (isSelIt[q0[k].it.id]) { after[b.id] = q0[k].it.id; break; }
        });
        layers.forEach(function (l) {
          var its = l.items, isSel = function (it) { return sel.items.indexOf(it) > -1; };
          if (!its.some(isSel)) return;
          if (a === 'front') l.items = its.filter(function (it) { return !isSel(it); }).concat(its.filter(isSel));
          else if (a === 'back') l.items = its.filter(isSel).concat(its.filter(function (it) { return !isSel(it); }));
          else if (a === 'fwd') { for (var i = its.length - 2; i >= 0; i--) if (isSel(its[i]) && !isSel(its[i + 1])) { var t = its[i]; its[i] = its[i + 1]; its[i + 1] = t; } }
          else { for (var j = 1; j < its.length; j++) if (isSel(its[j]) && !isSel(its[j - 1])) { var u = its[j]; its[j] = its[j - 1]; its[j - 1] = u; } }
        });
        // (3.106.4, #397) The order is kept within a layer. "To the front" of a line on a lower layer than the picture over it did nothing:
        // what is picked now goes up to the highest layer that covers it (never into a clipped, locked or hidden one).
        var up = null, under = null;
        if (a === 'front') {
          var hit = function (p, q2) { var A = itemBox(p), B = itemBox(q2); return A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h; };
          var isP = function (it) { return sel.items.indexOf(it) > -1; };
          for (var t2 = layers.length - 1; t2 > 0 && !up; t2--) {
            var T = layers[t2]; if (!T.vis) continue;
            var covers = layers.slice(0, t2).some(function (l) { return l.items.some(function (p) { return isP(p) && T.items.some(function (c) { return !isP(c) && hit(p, c); }); }); });
            if (!covers) continue;
            if (T.clip || !editable(T)) under = under || T; else up = T;
          }
          if (up) {
            var lift = [];
            layers.slice(0, layers.indexOf(up)).forEach(function (l) { var m = l.items.filter(isP); if (m.length) { lift = lift.concat(m); l.items = l.items.filter(function (it) { return !isP(it); }); } });
            up.items = up.items.filter(function (it) { return !isP(it); }).concat(lift, up.items.filter(isP));
          }
        }
        var q = seqAll();
        // Sent to the back, or back a step with nothing left to pass: the picked drawings sit at the very bottom, so a text box
        // that was below everything is lifted just above them, and now really is in front of them (3.24.1; before, a shape could
        // never go behind text that sat at the bottom).
        if (a === 'back' || a === 'bwd') {
          var lead = 0; while (lead < q.length && isSelIt[q[lead].it.id]) lead++;
          if (lead) Object.keys(keep).forEach(function (id) { if (keep[id] < lead) keep[id] = lead; });
        }
        Object.keys(keep).forEach(function (id) { var ps = keep[id]; BX.setAnchor(id, ps > 0 && q[ps - 1] ? q[ps - 1].it.id : ''); });
        var firstSel = -1; q.some(function (e, k) { if (isSelIt[e.it.id]) { firstSel = k; return true; } return false; });
        var picked = bl.filter(function (b) { return sel.boxes.indexOf(b.id) > -1; }).sort(function (x, y) { return x.pos - y.pos || (x.zt || 0) - (y.zt || 0); });
        picked.forEach(function (b, n) { BX.setTie(b.id, 1e6 + n); }); // boxes at the same place keep their order
        picked.forEach(function (b) {
          var ps = b.pos;
          if (firstSel > -1) { // moving together with picked drawings: nothing changes between the picked things
            if (after[b.id]) BX.setAnchor(b.id, after[b.id]);
            else BX.setAnchor(b.id, firstSel > 0 ? q[firstSel - 1].it.id : '');
            BX.setPos(b.id, null); return;
          }
          if (a === 'front') BX.setAnchor(b.id, topAnchor());
          else if (a === 'back') BX.setAnchor(b.id, '');
          else if (a === 'fwd') { ps = Math.min(q.length, ps + 1); BX.setAnchor(b.id, ps ? q[ps - 1].it.id : ''); }
          else { ps = Math.max(0, ps - 1); BX.setAnchor(b.id, ps ? q[ps - 1].it.id : ''); }
          BX.setPos(b.id, ps);
        });
        render(); commit(); renderBar('arrange');
        o.notice(under ? 'It is still under the layer \u201c' + under.name + '\u201d (clipped, or locked)' : up ? 'Brought to the front, up to the layer \u201c' + up.name + '\u201d' : { front: 'Brought to the front', back: 'Sent to the back', fwd: 'Moved forward one step', bwd: 'Moved back one step' }[a]); return;
      }
      var units = [], byG = {};
      sel.items.forEach(function (it) { if (it.g) { if (!byG[it.g]) units.push(byG[it.g] = { items: [], boxes: [] }); byG[it.g].items.push(it); } else units.push({ items: [it], boxes: [] }); });
      sel.boxes.forEach(function (id) { var g = BX.groupOf(id); if (g) { if (!byG[g]) units.push(byG[g] = { items: [], boxes: [] }); byG[g].boxes.push(id); } else units.push({ items: [], boxes: [id] }); });
      if (units.length === 1) { // one collective on its own: line up its members
        units = units[0].items.map(function (it) { return { items: [it], boxes: [] }; }).concat(units[0].boxes.map(function (id) { return { items: [], boxes: [id] }; }));
      }
      units.forEach(function (u) { u.r = selBox(u.items, u.boxes); });
      units = units.filter(function (u) { return u.r; });
      if (units.length < (alignTo === 'ab' && selAbR() ? 1 : 2)) { o.notice('Pick two or more things to line up.'); return; }
      var B = sel.box;
      if (alignTo === 'ab') { // (3.68) line up with the artboard (or paper) they are on, instead of with each other
        var ar = selAbR(); if (!ar) { o.notice('These are not on an artboard: aligning to each other.'); } else { B = ar; if (units.length === 1 && (a === 'dx' || a === 'dy')) { o.notice('Pick two or more to spread them.'); return; } }
      }
      var move = function (u, dx, dy) {
        if (!dx && !dy) return;
        u.items.forEach(function (it) { var t = own(it); shiftItem(t, dx, dy); invalidate(t); });
        u.boxes.forEach(function (id) { var r0 = BX.rect(id); BX.place(id, r0.x + dx, r0.y + dy); });
      };
      if (a === 'dx' || a === 'dy') {
        var X = a === 'dx', pos = function (u) { return X ? u.r.x : u.r.y; }, size = function (u) { return X ? u.r.w : u.r.h; };
        units.sort(function (p, q) { return pos(p) + size(p) / 2 - pos(q) - size(q) / 2; });
        var start = X ? B.x : B.y, span = X ? B.w : B.h, used = units.reduce(function (s, u) { return s + size(u); }, 0);
        var gap = (span - used) / (units.length - 1), at = start;
        units.forEach(function (u) { move(u, X ? at - u.r.x : 0, X ? 0 : at - u.r.y); at += size(u) + gap; });
      } else units.forEach(function (u) {
        var r0 = u.r;
        if (a === 'l') move(u, B.x - r0.x, 0);
        if (a === 'r') move(u, B.x + B.w - r0.x - r0.w, 0);
        if (a === 'cx') move(u, B.x + B.w / 2 - r0.x - r0.w / 2, 0);
        if (a === 't') move(u, 0, B.y - r0.y);
        if (a === 'b') move(u, 0, B.y + B.h - r0.y - r0.h);
        if (a === 'cy') move(u, 0, B.y + B.h / 2 - r0.y - r0.h / 2);
      });
      byHand(sel.items, sel.boxes); refreshBox(); render(); commit(); renderBar('align');
    }

    // (3.68) Align › To: the selection itself, or the artboard (or paper) the picked things are on.
    var alignTo = (function () { try { return localStorage.getItem('qn-alignTo') === 'ab' ? 'ab' : 'sel'; } catch (e) { return 'sel'; } })();
    function selAbR() {
      if (!sel) return null;
      var id = null, bl = BX && BX.list ? BX.list() : [];
      sel.items.some(function (it) { if (it.ab) { id = it.ab; return true; } return false; });
      if (!id) sel.boxes.some(function (bid) { var e = bl.filter(function (x) { return x.id === bid; })[0]; if (e && e.ab) { id = e.ab; return true; } return false; });
      if (!id) return null;
      var r = self.abRect(id); return r && r.w > 0 ? { x: r.x, y: r.y, w: r.w, h: r.h } : null;
    }
    // ---- What the selection tools reach: all layers, the layer being worked on, or its group ----
    function inScope(l) {
      if (!editable(l)) return false;
      var sc = opt.lasso.sc || 'all'; if (sc === 'all') return true;
      var A = active(); if (sc === 'group' && A.gid) return l.gid === A.gid;
      return l === A;
    }
    function scopeId(id) { if (!id) return true; var l = layers.filter(function (x) { return x.id === id; })[0]; return !l || inScope(l); }
    function lockedS(it) { return !!(it.lk && it.lk.indexOf('s') > -1); }
    function lockedE(it) { return !!(it.lk && it.lk.indexOf('e') > -1); }
    // New selection, add to it, or take away from it (3.21): the lasso's choice in its corner.
    function combineSel(prev, items, boxes) {
      var op = opt.lasso.op || 'new';
      if (op === 'new' || !prev) { setSel(op === 'sub' ? null : items, op === 'sub' ? [] : boxes); return; }
      var I = prev.items.slice(), Bx = prev.boxes.slice();
      if (op === 'add') { items.forEach(function (it) { if (I.indexOf(it) < 0) I.push(it); }); boxes.forEach(function (b) { if (Bx.indexOf(b) < 0) Bx.push(b); }); }
      else { I = I.filter(function (it) { return items.indexOf(it) < 0; }); Bx = Bx.filter(function (b) { return boxes.indexOf(b) < 0; }); }
      setSel(I, Bx);
    }
    function pickAt(p) { // the top thing under a tap: an item, or else a text box
      for (var li = layers.length - 1; li >= 0; li--) {
        if (!inScope(layers[li])) continue;
        for (var j = layers[li].items.length - 1; j >= 0; j--) if (!lockedS(layers[li].items[j]) && hits(layers[li].items[j], p[0], p[1], 8 / Z()) && seenAt(layers[li].items[j], p[0], p[1])) return { it: layers[li].items[j] }; // (3.65) not where a mask hides it
      }
      var bh = BX && BX.at(p[0], p[1], scopeId); return bh ? { box: bh } : null;
    }
    function wordsOff() { if (BX && BX.wdOff) BX.wdOff(); }
    function wordTap(p, hold) { // (3.91, #297) a tap on a word: with Select's Words button on, or while words are picked and a tap adds or takes away
      if (!BX || !BX.wdTap) return false; var op = opt.lasso.op || 'new'; if (opt.lasso.wd !== 'on' && !(BX.wdOn() && (op !== 'new' || hold))) return false;
      if (!BX.wdTap(p, hold ? 'flip' : op, scopeId)) return false; setSel(null); drawUi(); return true;
    }
    function tapPick(p) {
      if (wordTap(p)) return;
      var h = pickAt(p); if (!h) { setSel(null); wordsOff(); return; }
      // (3.72) A tap on a live shape that is already picked, or on the shape whose part is being edited, picks the part under it
      // (the top one there: a cutting part too, where it makes a hole). A part that is itself a shape: the next tap goes into it.
      if (h.it && h.it.t === 'b' && sel && sel.items.length === 1 && !sel.boxes.length) {
        var cur = sel.items[0], P = sel.pp ? partPath(cur) : null, r = 8 / Z();
        var inside = function (sh) { for (var i = sh.k.length - 1; i >= 0; i--) if (hits(sh.k[i], p[0], p[1], r)) return sh.k[i]; return null; };
        var pt = cur === h.it ? inside(h.it) : P && P[0] === h.it ? (cur.t === 'b' && cur.k && hits(cur, p[0], p[1], r) ? inside(cur) : null) || inside(P[P.length - 1]) || inside(h.it) : null;
        if (pt) { pickPart(pt); return; }
      }
      setSel(h.it ? [h.it] : [], h.box ? [h.box] : []);
    }
    function pickPart(pt) { partEd = true; setSel([pt], [], true); if (!sel) return; sel.pp = true; renderBar(); drawUi(); } // (3.72)
    // (3.72) The part picked leaves its shape (Take out: it goes just in front of the shape, on its own layer if it came from one;
    // Delete: it is gone). A shape left with one part becomes that part, in the shape's place.
    function partLeave(keep) {
      var cur = sel && sel.pp ? sel.items[0] : null, P = cur ? partPath(cur) : null; if (!P) return;
      var top = P[0], home = layerOf(top); if (!home || !editable(home)) { o.notice('That layer is locked.'); return; }
      var at = home.items.indexOf(top), par = P[P.length - 1], j = par.k.indexOf(cur);
      var pc = own(par), out = pc.k.splice(j, 1)[0], nt = home.items[at];
      if (pc.k.length < 2) {
        var lone = pc.k[0], up = P.length > 1 ? own(P[P.length - 2]) : null; // own() of the shape it sits in gives the copy made above
        if (up) up.k[up.k.indexOf(pc)] = lone;
        else { ['g', 'mi', 'co'].forEach(function (k) { if (pc[k] != null) lone[k] = pc[k]; }); delete lone.L; home.items[at] = lone; nt = lone; }
      }
      if (keep) {
        var to = home;
        if (out.L) { var l2 = layers.filter(function (x) { return x.id === out.L; })[0]; if (l2 && editable(l2)) to = l2; delete out.L; }
        if (top.g) out.g = top.g;
        if (to === home) home.items.splice(home.items.indexOf(nt) + 1, 0, out); else to.items.push(out);
      }
      render(); commit();
      if (keep) { setSel([out], []); o.notice('Taken out of the shape: it is a separate thing again.'); }
      else setSel([nt], []);
    }
    function partMove(dir) { // (3.72) a part one step up or down in its shape (the bottom part is what the others cut or overlap)
      var cur = sel && sel.pp ? sel.items[0] : null, P = cur ? partPath(cur) : null; if (!P) return;
      var par = P[P.length - 1], j = par.k.indexOf(cur), k = j + dir; if (k < 0 || k >= par.k.length) return;
      var pc = own(par), t = pc.k[j]; pc.k[j] = pc.k[k]; pc.k[k] = t;
      render(); commit(); pickPart(t);
    }
    function toggleAt(p) { // the item selector: a tap adds to the selection, or takes away what is already in it
      if (sel && sel.pp) { tapPick(p); return; } // (3.72) a part is edited alone
      if (wordTap(p, true)) return;
      var h = pickAt(p);
      if (!h) { setSel(null); return; }
      var items = sel ? sel.items.slice() : [], bids = sel ? sel.boxes.slice() : [];
      var g = h.it ? h.it.g : BX.groupOf(h.box);
      var isIn = h.it ? items.indexOf(h.it) > -1 : bids.indexOf(h.box) > -1;
      if (isIn) {
        items = items.filter(function (it) { return g ? it.g !== g : it !== h.it; });
        bids = bids.filter(function (id) { return g ? BX.groupOf(id) !== g : id !== h.box; });
      } else if (h.it) items.push(h.it); else bids.push(h.box);
      setSel(items, bids);
    }

    // ---- Crop on the picture (3.40, #119) ----
    // The whole picture's frame in page units: origin (its top-left corner on the page) and local axes (it may be turned).
    function cropGeo(t) {
      var c = t.cp || [0, 0, 0, 0], W0 = t.w / (1 - c[0] - c[2]), H0 = t.h / (1 - c[1] - c[3]), cs = Math.cos(t.r || 0), sn = Math.sin(t.r || 0);
      var ox = t.x - (c[0] * W0 * cs - c[1] * H0 * sn), oy = t.y - (c[0] * W0 * sn + c[1] * H0 * cs);
      return { c: c, W0: W0, H0: H0, ox: ox, oy: oy, a: [c[0] * W0, c[1] * H0], b: [(1 - c[2]) * W0, (1 - c[3]) * H0],
        toL: function (p) { var dx = p[0] - ox, dy = p[1] - oy; return [dx * cs + dy * sn, -dx * sn + dy * cs]; },
        toP: function (u, v) { return [ox + u * cs - v * sn, oy + u * sn + v * cs]; } };
    }
    function cropBounds(t) { // the whole picture's box on the page (for placing the bar)
      var g = cropGeo(t), P = [g.toP(0, 0), g.toP(g.W0, 0), g.toP(0, g.H0), g.toP(g.W0, g.H0)];
      var xs = P.map(function (q) { return q[0]; }), ys = P.map(function (q) { return q[1]; }), x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
      return { x: x, y: y, w: Math.max.apply(null, xs) - x, h: Math.max.apply(null, ys) - y };
    }
    function cropHit(p) {
      var t = sel.items[0], g = cropGeo(t), L = g.toL(p), u = L[0], v = L[1], a = g.a, b = g.b, r = 24 / Z();
      var nl = Math.abs(u - a[0]) < r, nr = Math.abs(u - b[0]) < r, nt = Math.abs(v - a[1]) < r, nb = Math.abs(v - b[1]) < r;
      var inU = u > a[0] - r && u < b[0] + r, inV = v > a[1] - r && v < b[1] + r;
      if (nt && nl) return 'tl'; if (nt && nr) return 'tr'; if (nb && nr) return 'br'; if (nb && nl) return 'bl';
      if (nl && inV) return 'l'; if (nr && inV) return 'r'; if (nt && inU) return 't'; if (nb && inU) return 'b';
      if (u >= 0 && u <= g.W0 && v >= 0 && v <= g.H0) return 'pan';
      return null;
    }
    function startCrop(k, p) {
      var t = own(sel.items[0]), g = cropGeo(t);
      drag = { crop: k, t: t, p0: p, g: g, L0: g.toL(p), o: { x: t.x, y: t.y, w: t.w, h: t.h, cp: t.cp ? t.cp.slice() : null } };
    }
    function moveCrop(p) {
      var d = drag, t = d.t, g = d.g;
      if (!d.far) { if (Math.hypot(p[0] - d.p0[0], p[1] - d.p0[1]) < 4 / Z()) return; d.far = true; }
      t.x = d.o.x; t.y = d.o.y; t.w = d.o.w; t.h = d.o.h; if (d.o.cp) t.cp = d.o.cp.slice(); else delete t.cp;
      var L = g.toL(p), du = (L[0] - d.L0[0]) / g.W0, dv = (L[1] - d.L0[1]) / g.H0, c = d.o.cp || [0, 0, 0, 0], n = c.slice();
      var mw = Math.min(0.5, 16 / (Z() * g.W0)), mh = Math.min(0.5, 16 / (Z() * g.H0)), cl = function (x, lo, hi) { return Math.max(lo, Math.min(hi, x)); };
      if (d.crop === 'pan') { // the frame stays; the picture slides under it
        du = cl(du, -c[2], c[0]); dv = cl(dv, -c[3], c[1]);
        n = [c[0] - du, c[1] - dv, c[2] + du, c[3] + dv];
        if (n.some(function (q) { return q > 1e-4; })) t.cp = n; else delete t.cp;
        invalidate(t); render(); refreshBox(); drawUi(); return;
      }
      var k = d.crop;
      if (k.indexOf('l') > -1) n[0] = cl(c[0] + du, 0, 1 - n[2] - mw);
      if (k.indexOf('r') > -1) n[2] = cl(c[2] - du, 0, 1 - n[0] - mw);
      if (k.indexOf('t') > -1) n[1] = cl(c[1] + dv, 0, 1 - n[3] - mh);
      if (k.indexOf('b') > -1) n[3] = cl(c[3] - dv, 0, 1 - n[1] - mh);
      setCrop(t, n.map(function (q) { return q < 1e-4 ? 0 : q; }));
    }
    function cropSvg() {
      var t = sel.items[0], g = cropGeo(t), k = 1 / Z(), u = imageUrl(t.src), a = g.a, b = g.b, w = b[0] - a[0], hh = b[1] - a[1];
      var h = '<g transform="translate(' + (g.ox + M) + ' ' + (g.oy + M) + ')' + (t.r ? ' rotate(' + (t.r * 180 / Math.PI) + ')' : '') + '">';
      // the parts cut off: the picture, faded, so you see what you can bring back
      if (u) h += '<image href="' + xmlEsc(u) + '" width="' + g.W0 + '" height="' + g.H0 + '" preserveAspectRatio="none" opacity=".35"/>';
      h += '<rect width="' + g.W0 + '" height="' + g.H0 + '" fill="none" stroke="var(--muted)" stroke-width="' + k + '" stroke-dasharray="' + 4 * k + ' ' + 4 * k + '"/>';
      // the part kept: a frame with thirds and handles
      h += '<rect x="' + a[0] + '" y="' + a[1] + '" width="' + w + '" height="' + hh + '" fill="none" stroke="#fff" stroke-width="' + 3 * k + '" opacity=".8"/>' +
        '<rect x="' + a[0] + '" y="' + a[1] + '" width="' + w + '" height="' + hh + '" fill="none" stroke="var(--accent)" stroke-width="' + 1.5 * k + '"/>';
      [1, 2].forEach(function (i) {
        h += '<line x1="' + (a[0] + w * i / 3) + '" y1="' + a[1] + '" x2="' + (a[0] + w * i / 3) + '" y2="' + b[1] + '" stroke="#fff" stroke-opacity=".6" stroke-width="' + k + '"/>' +
          '<line x1="' + a[0] + '" y1="' + (a[1] + hh * i / 3) + '" x2="' + b[0] + '" y2="' + (a[1] + hh * i / 3) + '" stroke="#fff" stroke-opacity=".6" stroke-width="' + k + '"/>';
      });
      var Lc = Math.min(22 * k, w / 3, hh / 3), Lb = Math.min(26 * k, w / 3, hh / 3), cmx = a[0] + w / 2, cmy = a[1] + hh / 2;
      var ps = ['M' + a[0] + ' ' + (a[1] + Lc) + 'V' + a[1] + 'H' + (a[0] + Lc), 'M' + (b[0] - Lc) + ' ' + a[1] + 'H' + b[0] + 'V' + (a[1] + Lc),
        'M' + b[0] + ' ' + (b[1] - Lc) + 'V' + b[1] + 'H' + (b[0] - Lc), 'M' + (a[0] + Lc) + ' ' + b[1] + 'H' + a[0] + 'V' + (b[1] - Lc),
        'M' + (cmx - Lb / 2) + ' ' + a[1] + 'H' + (cmx + Lb / 2), 'M' + (cmx - Lb / 2) + ' ' + b[1] + 'H' + (cmx + Lb / 2),
        'M' + a[0] + ' ' + (cmy - Lb / 2) + 'V' + (cmy + Lb / 2), 'M' + b[0] + ' ' + (cmy - Lb / 2) + 'V' + (cmy + Lb / 2)].join('');
      h += '<path d="' + ps + '" fill="none" stroke="#fff" stroke-width="' + 7 * k + '" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="' + ps + '" fill="none" stroke="var(--accent)" stroke-width="' + 4 * k + '" stroke-linecap="round" stroke-linejoin="round"/>';
      return h + '</g>';
    }

    // ---- Transforming the selection: drag inside to move, the corner to scale, the knob to rotate ----
    // ---- Corner dots (3.85): on picked rectangles, polygons and stars; dragging one changes the corner size of every picked shape
    function rcItems(list) { return (list || (sel ? sel.items : [])).filter(function (it) { var s = shOf(it); return s && s.k !== 'ell'; }); }
    function rcMax(sh) { return Math.max(1, Math.round(Math.min(sh.w, sh.h) / 2)); }
    function rcDots() { // { it, i: which corner, q: where, u: the way into the shape }, page units
      if (!sel || !sel.box || sel.crop || sel.warp || tool !== 'lasso' || (drag && !drag.rc)) return [];
      var L = rcItems(), k = 1 / Z(), out = []; if (!L.length || L.length > 12) return out;
      L.forEach(function (it) {
        if (lockedS(it)) return; var sh = shOf(it); if (Math.min(sh.w, sh.h) < 64 * k) return; // too small on the screen: the dots would lie over the handles and each other
        var m = shMap(sh), n = sh.k === 'rect' ? 4 : 1, V = sh.k === 'rect' ? [[0, 0], [sh.w, 0], [sh.w, sh.h], [0, sh.h]] : [[sh.w / 2, 0]];
        for (var i = 0; i < n; i++) {
          var rc = Array.isArray(sh.rc) ? +sh.rc[i] || 0 : +sh.rc || 0, c = Math.min(Math.max(rc, 16 * k), Math.min(sh.w, sh.h) / 2 - 7 * k), v = V[i], d = n === 4 ? [v[0] ? -1 : 1, v[1] ? -1 : 1] : [0, 1.4];
          var a = m(v), q = m([v[0] + d[0] * c, v[1] + d[1] * c]); out.push({ it: it, i: i, n: n, q: q, u: [(q[0] - a[0]) / c, (q[1] - a[1]) / c] });
        }
      });
      return out;
    }
    function rcSvg() {
      var k = 1 / Z(), h = ''; rcDots().forEach(function (d) { h += '<circle cx="' + (d.q[0] + M) + '" cy="' + (d.q[1] + M) + '" r="' + 5 * k + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + 2 * k + '"/>'; });
      if (drag && drag.rc && drag.far) h += tagSvg('Corners ' + Math.round(drag.v), drag.cur, -34);
      return h;
    }
    function rcAt(p) { var k = 1 / Z(), best = null, bd = 13 * k; rcDots().forEach(function (d) { var r = Math.hypot(p[0] - d.q[0], p[1] - d.q[1]); if (r < bd) { bd = r; best = d; } }); return best; }
    function rcStart(h, p) {
      var sh = shOf(h.it), ar = Array.isArray(sh.rc);
      drag = { rc: h, start: p, cur: p, far: false, one: ar && rcItems().length === 1, v0: Math.min(rcMax(sh), ar ? +sh.rc[h.i] || 0 : +sh.rc || 0), v: 0, L: rcItems().map(function (it) { return it.id; }), max: Math.max.apply(null, rcItems().map(function (it) { return rcMax(shOf(it)); })) };
      drawUi();
    }
    function rcMove(p) {
      var d = drag, u = d.rc.u, l = u[0] * u[0] + u[1] * u[1]; d.cur = p;
      if (!d.far && Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) < 5 / Z()) return; d.far = true;
      d.v = Math.max(0, Math.min(d.max, Math.round(d.v0 + ((p[0] - d.start[0]) * u[0] + (p[1] - d.start[1]) * u[1]) / l)));
      d.L.forEach(function (id) { var e = byId(id), sh = e && shOf(e.it); if (sh) { var ns = vShapeKey(sh, d.one ? 'rc' + d.rc.i : 'rc', d.v); if (ns) shPut(e.it, ns); } }); // (a shape set corner by corner, picked alone: only that corner)
      uiSoon();
    }
    function rcEnd(d) {
      if (!d.far) { var h = pickAt(d.start), op = opt.lasso.op || 'new'; if (opt.lasso.how !== 'loop' && h && op === 'new') { drawUi(); tapPick(d.start); return; } drawUi(); return; }
      flushPatch(); commit(); if (sel) { refreshBox(); renderBar(sel.bm); } drawUi();
    }
    // (3.107.1, #389) A resize handle at every corner, once the picked thing is big enough on the screen to keep them apart
    function fourCorners(b) { return Math.min(b.w, b.h) * Z() >= 56; }
    function handleAt(p) {
      if (sel && sel.warp && sel.quad) {
        var kq = 1 / Z(), Qd = sel.quad;
        for (var i = 0; i < 4; i++) if (Math.hypot(p[0] - Qd[i][0], p[1] - Qd[i][1]) < 22 * kq) return 'warp' + i;
        for (var e = 0; e < 4; e++) { var n = Qd[(e + 1) % 4]; if (Math.hypot(p[0] - (Qd[e][0] + n[0]) / 2, p[1] - (Qd[e][1] + n[1]) / 2) < 20 * kq) return 'warp' + (4 + e); }
        return inPoly(p[0], p[1], Qd) ? 'move' : null;
      }
      if (!sel || !sel.box) return null;
      var k = 1 / Z(), b = sel.tb || sel.box, x = b.x - 6 * k, y = b.y - 6 * k, w = b.w + 12 * k, h = b.h + 12 * k;
      if (sel.tb) p = inA(sel.tb.a, p); // (3.94) as the turned box sees it
      if (Math.hypot(p[0] - (x + w / 2), p[1] - (y - 28 * k)) < 20 * k) return 'rotate';
      if (Math.hypot(p[0] - (x + w), p[1] - (y + h)) < 22 * k) return 'scale';
      if (fourCorners(b)) { // (3.107.1, #389)
        if (Math.hypot(p[0] - x, p[1] - y) < 22 * k) return 'sctl';
        if (Math.hypot(p[0] - (x + w), p[1] - y) < 22 * k) return 'sctr';
        if (Math.hypot(p[0] - x, p[1] - (y + h)) < 22 * k) return 'scbl';
      }
      if (Math.hypot(p[0] - x, p[1] - (y + h / 2)) < 16 * k) return 'sx0';
      if (Math.hypot(p[0] - (x + w), p[1] - (y + h / 2)) < 16 * k) return 'sx1';
      if (Math.hypot(p[0] - (x + w / 2), p[1] - (y + h)) < 16 * k) return 'sy1';
      if (Math.hypot(p[0] - (x + w / 2), p[1] - y) < 14 * k) return 'sy0';
      if (p[0] >= x && p[0] <= x + w && p[1] >= y && p[1] <= y + h) return 'move';
      return null;
    }
    // (3.50.0, #142) Replace: the picked things are remembered (with their layer, where they sit in it and the collective they
    // are in); whatever is drawn, written or filled after that, on any layer, takes their place when Replace is pressed:
    // same layer, same place in front/behind, same collective, as one undo step. Cancel leaves everything as it is.
    var repl = null;
    function replaceStart() {
      if (!sel || !sel.items.length) return;
      var ids = {}, before = {}, L = null, at = Infinity, g = sel.items[0].g || null, mi = sel.items[0].mi || null, mh = false;
      sel.items.forEach(function (it) { ids[it.id] = 1; if (it.g !== g) g = null; if (it.mi !== mi) mi = null; if (it.mh) mh = true; });
      if (mi && ids[mi]) mi = null;
      layers.forEach(function (l) { l.items.forEach(function (it, i) { before[it.id] = 1; if (ids[it.id] && (!L || l === L)) { if (!L) L = l; at = Math.min(at, i); } }); });
      if (!L) return;
      var ld0 = sel.items[0].ld || null; if (!sel.items.every(function (it) { return (it.ld || null) === ld0; })) ld0 = null;
      repl = { ld: ld0, ids: ids, before: before, layer: L.id, at: at, g: g, mi: mi, mh: mh }; // (3.65) inside a mask: the new version goes inside too
      setSel(null); replaceBar();
      if (o.toTool) o.toTool('pen');
    }
    function replaceBar() {
      var host = o.uiHost; if (!host) return;
      var bar = host.querySelector('.qn-replbar');
      if (!repl) { if (bar) bar.remove(); return; }
      if (!bar) {
        bar = document.createElement('div'); bar.className = 'qn-replbar';
        bar.style.cssText = 'position:absolute;left:50%;bottom:76px;transform:translateX(-50%);z-index:40;display:flex;gap:8px;align-items:center;padding:8px 10px 8px 14px;border-radius:14px;background:var(--surface);border:1px solid var(--rule);box-shadow:0 10px 30px rgba(0,0,0,.18);font:500 14px/1.3 var(--font);color:var(--ink);max-width:calc(100% - 24px)';
        bar.innerHTML = '<span>Draw, write or fill the new version, then</span><button type="button" data-rp="go" style="padding:6px 12px;border-radius:10px;border:0;background:var(--accent);color:var(--accent-ink);font:inherit">Replace</button><button type="button" data-rp="no" style="padding:6px 10px;border-radius:10px;border:1px solid var(--rule);background:transparent;color:inherit;font:inherit">Cancel</button>';
        bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
        bar.addEventListener('click', function (e) { var b = e.target.closest('[data-rp]'); if (!b) return; e.stopPropagation(); if (b.dataset.rp === 'go') replaceFinish(); else { repl = null; replaceBar(); } });
        host.appendChild(bar);
      }
    }
    function replaceFinish() {
      var R = repl; if (!R) return;
      var fresh = [];
      layers.forEach(function (l) { l.items.forEach(function (it) { if (!R.before[it.id]) fresh.push(it); }); });
      if (!fresh.length) { o.notice('Nothing new yet: draw the new version first (or Cancel).'); return; }
      var L = layers.filter(function (l) { return l.id === R.layer; })[0];
      if (!L) { o.notice('Its layer is gone, so there is nothing to replace.'); repl = null; replaceBar(); return; }
      layers.forEach(function (l) { l.items = l.items.filter(function (it) { return !R.ids[it.id] && fresh.indexOf(it) < 0; }); });
      var at = Math.min(R.at, L.items.length);
      if (R.ld) fresh = fresh.map(function (it) { if ((it.t === 'i') !== (R.ld[0] === 'p')) return it; var c = JSON.parse(JSON.stringify(it)); c.ld = R.ld; return c; }); // (3.101) linked duplicates follow the new version (a copy: Undo keeps the one without the mark)
      fresh.forEach(function (it) { if (R.g) it.g = R.g; else delete it.g; if (R.mi) it.mi = R.mi; invalidate(it); });
      // (3.65, #148) A mask's shape replaced: what it clipped is clipped by the new version (its first line or fill).
      var ns = fresh.filter(canMask)[0];
      layers.forEach(function (l) { l.items.forEach(function (it, i) {
        if (!it.mi || !R.ids[it.mi]) return;
        var t = JSON.parse(JSON.stringify(it)); if (ns) t.mi = ns.id; else delete t.mi; l.items[i] = t;
      }); });
      if (ns && R.mh) ns.mh = 1;
      Array.prototype.splice.apply(L.items, [at, 0].concat(fresh));
      repl = null; replaceBar(); done('ink');
      if (o.toTool) o.toTool('lasso'); setSel(fresh, []);
    }
    // (3.50.0, #138) Flip and quarter turns from the Select bar: the same as dragging the handles exactly that far (a side
    // handle dragged across the middle mirrors; the turn handle a quarter of the way round), so everything picked, text
    // boxes and pictures included, behaves as it does by hand, and it is one undo step.
    function quickXf(kind) {
      if (!sel || !sel.box || (!sel.items.length && !sel.boxes.length)) return;
      var b = sel.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = 100, keep = drag;
      if (kind === 'rot90' || kind === 'rot-90') { startTransform('rotate', [cx + R, cy]); applyTransform(kind === 'rot90' ? [cx, cy + R] : [cx, cy - R]); }
      else if (kind === 'fliph') { startTransform('sx1', [cx + R, cy]); drag.b = { x: cx, y: cy, w: 0, h: 0 }; applyTransform([cx - R, cy]); }
      else { startTransform('sy1', [cx, cy + R]); drag.b = { x: cx, y: cy, w: 0, h: 0 }; applyTransform([cx, cy - R]); }
      if (kind.indexOf('flip') === 0) sel.ang = null; // (3.94) mirrored: its angle is another one now
      drag = keep; refreshBox(); flushPatch(); commit();
    }
    // (3.94) live: by hand (it catches, and shows its degrees or distances). L: the box it works from, seen straight (turnBox); at
    // first the picked box, turned along when dragged by hand. d.tl and d.b are in that box's own directions.
    function startTransform(kind, p, live, L) {
      sel.items.slice().forEach(own); mvWas = '';
      var b = L || (live && sel.tb) || sel.box, A = b.a || 0, cn = { sctl: [-1, -1], sctr: [1, -1], scbl: [-1, 1] }[kind]; // (3.107.1, #389) the other three corners: the same resize, from the opposite corner
      if (cn) kind = 'scale';
      drag = { kind: kind, start: p, live: !!live, L: b, a: A, a0: sel.ang || 0, c: outA(A, [b.x + b.w / 2, b.y + b.h / 2]), tl: [b.x, b.y], b: { x: b.x, y: b.y, w: b.w, h: b.h }, orig: sel.items.map(function (it) { return JSON.parse(JSON.stringify(it)); }),
        borig: sel.boxes.map(function (id) { return BX.rect(id); }), q0: sel.quad ? sel.quad.map(function (q) { return q.slice(); }) : null };
      if (cn) { drag.sg = cn; drag.tl = [cn[0] < 0 ? b.x + b.w : b.x, cn[1] < 0 ? b.y + b.h : b.y]; }
    }
    function applyTransform(p) {
      var d = drag, ang = 0, s = 1;
      if (d.live && o.ldMove) o.ldMove(); // (3.101) the marks of linked pictures wait until it is let go
      if (d.kind === 'move' && d.live) { mvFrom(d); p = snapMove(d, p); } // (3.68) lines up with other things' edges and middles, nodes, the grid
      if (d.kind === 'rotate') ang = Math.atan2(p[1] - d.c[1], p[0] - d.c[0]) - Math.atan2(d.start[1] - d.c[1], d.start[0] - d.c[0]);
      if (d.kind === 'rotate' && d.live) { ang = mvTurn(d, ang); d.at = p; }
      var A = d.a || 0, lp = inA(A, p), ls = inA(A, d.start); // (3.94) as the turned box sees them
      if (d.kind === 'scale') {
        var sg = d.sg || [1, 1], a0 = (ls[0] - d.tl[0]) * sg[0] + (ls[1] - d.tl[1]) * sg[1], a1 = (lp[0] - d.tl[0]) * sg[0] + (lp[1] - d.tl[1]) * sg[1];
        s = Math.max(0.05, a0 > 1 ? a1 / a0 : 1);
      }
      var sx = 1, sy = 1, ax = 0, ay = 0, side = /^s[xy][01]$/.test(d.kind); // stretching one way, from the opposite side
      if (side) {
        var B0 = d.b, X = d.kind[1] === 'x', far = d.kind[2] === '1';
        if (X) { ax = far ? B0.x : B0.x + B0.w; var den = ls[0] - ax; sx = Math.abs(den) > 1e-6 ? (lp[0] - ax) / den : 1; if (Math.abs(sx) < 0.02) sx = sx < 0 ? -0.02 : 0.02; }
        else { ay = far ? B0.y : B0.y + B0.h; var den2 = ls[1] - ay; sy = Math.abs(den2) > 1e-6 ? (lp[1] - ay) / den2 : 1; if (Math.abs(sy) < 0.02) sy = sy < 0 ? -0.02 : 0.02; }
      }
      var cos = Math.cos(ang), sin = Math.sin(ang), dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      var H = null;
      if (d.kind.indexOf('warp') === 0) {
        var wi = +d.kind.slice(4), q1 = d.q0.map(function (q) { return q.slice(); });
        if (wi < 4) { q1[wi][0] += dx; q1[wi][1] += dy; }
        else { var e1 = wi - 4, e2 = (e1 + 1) % 4; q1[e1][0] += dx; q1[e1][1] += dy; q1[e2][0] += dx; q1[e2][1] += dy; }
        H = homography(d.q0, q1); if (!H) return;
        d.q1 = q1; sel.quad = q1;
      } else if (d.q0) sel.quad = d.q0.map(function (q) { return [q[0] + dx, q[1] + dy]; }); // moving keeps the frame with it
      var tl = outA(A, d.tl);
      var map = H || function (q) {
        if (d.kind === 'move') return [q[0] + dx, q[1] + dy];
        if (side) { if (!A) return [ax + (q[0] - ax) * sx, ay + (q[1] - ay) * sy]; q = inA(A, q); return outA(A, [ax + (q[0] - ax) * sx, ay + (q[1] - ay) * sy]); }
        if (d.kind === 'scale') return [tl[0] + (q[0] - tl[0]) * s, tl[1] + (q[1] - tl[1]) * s];
        var x = q[0] - d.c[0], y = q[1] - d.c[1];
        return [d.c[0] + x * cos - y * sin, d.c[1] + x * sin + y * cos];
      };
      var xf = function (it, src) {
        if (it.t === 'b') it.k.forEach(function (p, j) { xf(p, src.k[j]); });
        else if (it.t === 'f') it.d = src.d.map(function (ring) { return ring.map(map); });
        else if (boxy(it) && H) { // text art and images go where their middle goes (they do not bend)
          var cs0 = textCorners(src), cx0 = (cs0[0][0] + cs0[2][0]) / 2, cy0 = (cs0[0][1] + cs0[2][1]) / 2, mc = H([cx0, cy0]);
          it.x = src.x + mc[0] - cx0; it.y = src.y + mc[1] - cy0;
        }
        else if (boxy(it) && side) { // images stretch; Text art keeps its letters and moves with its middle
          if (it.t === 'i' && sameQ(src.r || 0, A)) { // (3.94) a turned picture too, along its own sides
            var ir = src.r || 0, cs2 = textCorners(src).map(function (q) { return inA(ir, map(q)); }), ix = cs2.map(function (q) { return q[0]; }), iy = cs2.map(function (q) { return q[1]; }), lx = Math.min.apply(null, ix), ly = Math.min.apply(null, iy), po = outA(ir, [lx, ly]);
            it.x = po[0]; it.y = po[1]; it.w = Math.max(4, Math.max.apply(null, ix) - lx); it.h = Math.max(4, Math.max.apply(null, iy) - ly);
          }
          else { var cs1 = textCorners(src), mx0 = (cs1[0][0] + cs1[2][0]) / 2, my0 = (cs1[0][1] + cs1[2][1]) / 2, mm = map([mx0, my0]); it.x = src.x + mm[0] - mx0; it.y = src.y + mm[1] - my0; }
        }
        else if (boxy(it)) {
          var a0 = map([src.x, src.y]); it.x = a0[0]; it.y = a0[1];
          if (d.kind === 'rotate') it.r = (src.r || 0) + ang;
          if (d.kind === 'scale') { if (it.t === 'x') it.fs = Math.max(4, src.fs * s); else { it.w = Math.max(4, src.w * s); it.h = Math.max(4, src.h * s); } }
        }
        else if (src.cv && !H && shOf(src)) { // (3.66) a live shape: its frame moves, turns, mirrors or stretches; its corners keep their size (scaled with it at the corner)
          var ns = shAfter(shOf(src), map);
          if (ns && d.kind === 'scale' && ns.rc != null) ns.rc = Array.isArray(ns.rc) ? ns.rc.map(function (v) { return Math.round(v * s * 100) / 100; }) : Math.round(ns.rc * s * 100) / 100;
          if (ns) { it.sh = ns; it.cv = shCv(ns, src.cv); } else { delete it.sh; it.cv = JSON.parse(JSON.stringify(src.cv)); it.cv.c = src.cv.c.map(function (q) { var m = map(q); return [m[0], m[1]]; }); }
          delete it.cva; cvApply(it); if (d.kind === 'scale') it.s = src.s * s;
        }
        else if (src.cv) { if (H) delete it.sh; it.cv = JSON.parse(JSON.stringify(src.cv)); it.cv.c = src.cv.c.map(function (q) { var m = map(q); return [m[0], m[1]]; }); delete it.cva; cvApply(it); if (d.kind === 'scale') it.s = src.s * s; }
        else { it.p = src.p.map(function (q) { var m = map(q); var o2 = [m[0], m[1], q[2]]; if (q[3] != null) o2.push(q[3]); return o2; }); if (d.kind === 'scale') it.s = src.s * s; }
        if (it.t === 's' && src.vs && d.kind !== 'move') grFollow(it, src, map); // (3.69) a linear gradient turns and mirrors with it
        if (it.t === 'x' && tpOk(src)) { var tk = JSON.parse(JSON.stringify(src.tp.k)); xf(tk, src.tp.k); it.tp = Object.assign({}, src.tp, { k: tk }); } // (3.69) its path goes along
        if (src.fx && d.kind === 'scale') it.fx = effScale(src.fx, s); // (3.87) a soft edge and a shadow grow with it
        invalidate(it);
      };
      sel.items.forEach(function (it, i) { xf(it, d.orig[i]); if (d.kind !== 'move' && d.kind !== 'scale') raAfter(it, d.orig[i], map, !!H); });
      // Text boxes move with it: their corner follows (turning moves them round the middle); scaling changes their width.
      sel.boxes.forEach(function (id, i) {
        var r0 = d.borig[i]; if (!r0) return;
        if (d.kind === 'rotate' || H) { var c0 = map([r0.x + r0.w / 2, r0.y + r0.h / 2]); BX.place(id, c0[0] - r0.w / 2, c0[1] - r0.h / 2); if (d.kind === 'rotate' && BX.turn) BX.turn(id, (r0.r || 0) + ang); } // (3.63, #239) and turns with it (paper stays straight)
        else if (r0.r && d.kind !== 'move' && !(BX.isPaper && BX.isPaper(id))) mvTurnedBox(id, r0, d, map, side ? sx : s); // (3.94) a turned one, along its own sides
        else if (side) { // a text box gets wider or narrower (its height follows its text); up and down it just moves
          var e1 = map([r0.x, r0.y]), e2 = map([r0.x + r0.w, r0.y + r0.h]);
          if (sx !== 1) { BX.place(id, Math.min(e1[0], e2[0]), r0.y, Math.max(60, Math.abs(e2[0] - e1[0]))); if (BX.isPaper && BX.isPaper(id)) paperHand(id); }
          else if (BX.isPaper && BX.isPaper(id)) BX.place(id, r0.x, Math.min(e1[1], e2[1]), null, Math.max(60, Math.abs(e2[1] - e1[1]))), paperHand(id); // (3.60, #230, #233) paper gets taller or shorter
          else { var cy1 = map([0, r0.y + r0.h / 2])[1]; BX.place(id, r0.x, cy1 - r0.h / 2); }
        }
        else { var q = map([r0.x, r0.y]); BX.place(id, q[0], q[1], d.kind === 'scale' ? Math.max(60, r0.w * s) : null, d.kind === 'scale' && BX.isPaper && BX.isPaper(id) ? r0.h * s : null); if (d.kind === 'scale' && Math.abs(r0.h * (s - 1)) > 1 && BX.isPaper && BX.isPaper(id)) paperHand(id); }
      });
      if (H) sel.ang = null;
      else if (d.kind === 'rotate' && !mvNoTurn()) sel.ang = wrapA(d.a0 + ang);
      if (d.live && !H) { // the turned box follows by the same sum, not by going through every point
        var L = d.L, n = { x: L.x, y: L.y, w: L.w, h: L.h, a: A };
        if (d.kind === 'move') { d.mv = [dx, dy]; var sh = inA(A, [dx, dy]); n.x += sh[0]; n.y += sh[1]; }
        else if (d.kind === 'rotate') { n.a = sel.ang || 0; var nc = inA(n.a, d.c); n.x = nc[0] - L.w / 2; n.y = nc[1] - L.h / 2; }
        else if (d.kind === 'scale') { n.w *= s; n.h *= s; }
        else { var ex = [ax + (L.x - ax) * sx, ax + (L.x + L.w - ax) * sx], ey = [ay + (L.y - ay) * sy, ay + (L.y + L.h - ay) * sy]; n.x = Math.min(ex[0], ex[1]); n.w = Math.abs(ex[1] - ex[0]); n.y = Math.min(ey[0], ey[1]); n.h = Math.abs(ey[1] - ey[0]); }
        sel.tb = n.a ? n : null; sel.box = selBox(sel.items, sel.boxes);
      } else refreshBox();
      patch(sel.items); if (H) drawUi();
    }

    // A pen point as it is kept: its width from pressure (through the pressure curve) and tilt, and, when pressure
    // or tilt is set to change the ink's strength, that strength. Input: [x, y, pressure, tilt 0 (upright)–1 (flat)].
    // (3.46, #176) The pressure curve: the pen's pressure (0–1) in, the pressure the line goes by out. Soft, Normal and Firm are ready-made
    // curves (pen.pc). 'custom' uses the curve dragged in the pen's card: pen.pcv = the two handles [x1, y1, x2, y2] of a cubic Bézier from
    // (0,0) to (1,1), like a CSS easing, read from a table of 64 steps made once per curve. Nothing new is saved in a note: a stroke keeps
    // the widths this gives, as before.
    var pcKey = '', pcLut = null;
    function pressCurve(x) {
      var pen = opt.pen, v = pen.pcv;
      if (pen.pc === 'custom' && Array.isArray(v) && v.length === 4) {
        var key = v.join(',');
        if (key !== pcKey) {
          pcKey = key; pcLut = [];
          var xs = [], ys = [], n = 256, i, t, mt;
          for (i = 0; i <= n; i++) { t = i / n; mt = 1 - t; xs.push(3 * mt * mt * t * v[0] + 3 * mt * t * t * v[2] + t * t * t); ys.push(3 * mt * mt * t * v[1] + 3 * mt * t * t * v[3] + t * t * t); }
          for (var j = 0, k = 0; j <= 64; j++) { while (k < n && xs[k + 1] < j / 64) k++; var dx = xs[k + 1] - xs[k]; pcLut.push(Math.max(0, Math.min(1, dx > 1e-9 ? ys[k] + (ys[k + 1] - ys[k]) * Math.max(0, Math.min(1, (j / 64 - xs[k]) / dx)) : ys[k]))); }
        }
        var f = x * 64, fi = Math.min(63, Math.floor(f)); return pcLut[fi] + (pcLut[fi + 1] - pcLut[fi]) * (f - fi);
      }
      return Math.pow(x, pen.pc === 'soft' ? 0.55 : pen.pc === 'firm' ? 1.8 : 1);
    }
    // (3.46, #174) Averaging: the line goes through the average of the last stretch of the pen's path (a stretch up to 40 screen pixels
    // long at the top of the slider; newer points count more), so a shaky hand comes out smooth. Takes a point and gives it with its
    // position averaged; the rest of the point (pressure, tilt) is kept. av.b holds the recent positions.
    function avgOf(av, q) {
      var b = av.b, W = Math.max(0.001, opt.pen.avg * 40 / Z()), i, d = 0, cut = 0, sx = 0, sy = 0, sw = 0, w;
      b.push([q[0], q[1]]); if (b.length > 400) b.splice(0, b.length - 400); // (a pen held still keeps adding points)
      for (i = b.length - 1; i >= 0; i--) {
        if (i < b.length - 1) d += Math.hypot(b[i][0] - b[i + 1][0], b[i][1] - b[i + 1][1]);
        if (d > W) { cut = i; break; }
        w = 1 - 0.9 * d / W; sx += b[i][0] * w; sy += b[i][1] * w; sw += w;
      }
      if (cut) b.splice(0, cut);
      return [sx / sw, sy / sw].concat(q.slice(2));
    }
    // (3.47, #176) Speed, taper and minimum size: device-side pen settings (pen.spd, pen.tap, pen.mnz, each 0–1; none set = nothing below runs
    // and the stroke is exactly what it was). They only change each point's width (the pressure number the stroke already keeps), so
    // nothing new is saved. The line's width follows the pen's pressure through `thinning` (th), so when one of them is on, the stroke is
    // kept with th = FX_TH (an existing saved field) and each point's number says the width exactly, whatever Thickness is set to:
    //   width in the line's own units r = 0.5 - th * (0.5 - number)   ·   number = (r - 0.5 + FX_TH / 2) / FX_TH
    // Pressure darkness is Pressure › Opacity (pen.po, the ink strength above); it is not repeated here.
    var FX_TH = 0.95, FX_FULL = 3; // FX_FULL: pen speed (screen px per ms) that counts as "full speed"
    function fxOn(pen) { return pen.spd > 0 || pen.tap > 0 || pen.mnz > 0; }
    function fxThick(pen) { return pen.th != null ? pen.th : Math.min(0.7, (BRUSH[pen.b] || BRUSH.pen).thin + 0.1); } // what outline() uses when th isn't kept
    function fxWidth(pen, num, sv, q, dt) { // num: the number shapePt made (pressure curve and tilt); sv: this stroke's speed state, if any
      var th = fxThick(pen), r = 0.5 - th * (0.5 - num);
      if (sv) { // how fast the pen is going: distance since the last point over its time, smoothed
        var d = Math.hypot(q[0] - sv.x, q[1] - sv.y) * Z(); sv.x = q[0]; sv.y = q[1];
        if (dt > 0) sv.v += (d / dt - sv.v) * 0.3;
        if (pen.spd > 0) r *= 1 - 0.75 * pen.spd * Math.min(1, sv.v / FX_FULL);
      }
      if (pen.mnz > 0) r = Math.max(r, pen.mnz * (0.5 + 0.5 * th)); // never thinner than this share of the widest the pen gives
      return Math.max(0.03, Math.min(1, (r - 0.5 + FX_TH / 2) / FX_TH));
    }
    // The two ends thin out, each over up to `tap` × 60 screen pixels (never more than 45% of the line); done when the pen lifts,
    // when the line's length is known.
    function fxTaper(p) {
      var n = p.length, cum = [0], tot = 0, i, L, f, r, q;
      if (n < 3) return;
      for (i = 1; i < n; i++) { tot += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); cum.push(tot); }
      if (tot * Z() < 12) return; // a dot or a tiny tick stays as it is
      L = Math.min(opt.pen.tap * 60 / Z(), tot * 0.45);
      for (i = 0; i < n; i++) {
        f = Math.min(cum[i], tot - cum[i]) / L; if (f >= 1) continue;
        q = p[i]; r = 0.5 - FX_TH * (0.5 - q[2]); r *= 0.08 + 0.92 * f * f * (3 - 2 * f);
        q[2] = Math.max(0.03, Math.min(1, (r - 0.5 + FX_TH / 2) / FX_TH));
      }
    }
    function tiltOf(q) { return Math.round(Math.max(0, Math.min(1, q[3] || 0)) * 100) / 100; }
    function shapePt(q, isPen, sv, dt) {
      if (!isPen) return [q[0], q[1], q[2]];
      var pen = opt.pen, t = q[3] || 0;
      var pc = pressCurve(Math.max(0.01, Math.min(1, q[2] == null ? 0.5 : q[2])));
      var out = [q[0], q[1], Math.max(0.03, Math.min(1, pc + (pen.tw || 0) * t * 0.7))];
      if (fxOn(pen)) out[2] = fxWidth(pen, out[2], sv, q, dt);
      if (pen.po || pen.to) out.push(Math.max(0.06, Math.min(1, 1 - (pen.po || 0) * (1 - pc) - (pen.to || 0) * t * 0.85)));
      return out;
    }

    // ---- Pointer input (positions are note coordinates) ----
    self.down = function (p, ev) {
      picEnd();
      if (tool === 'artboard') return abDown(p, ev); // (3.52, #145)
      if (MIRT[tool] && G) { // (3.85) the mirror line's handles work while drawing too
        var mh = G.mirrorHit(p, 1 / Z(), false); if (mh) { mirBarOn = true; drag = { guide: mh }; drawUi(); return true; }
        if (mirBarOn) { mirBarOn = false; mirPlace(); }
      }
      if (tool === 'guide') { // a guide: move it, turn it with its knob, size it with its corner
        var gh = G && (G.hit(p, 18 / Z()) || G.mirrorHit(p, 1 / Z(), true));
        if (!gh) { // (3.87) a guide line: a tap picks it, a drag moves it
          var gi = glSel && glGet(glSel), gf = gi && glFoot(gi), ga = gf && Math.hypot(p[0] - gf[0], p[1] - gf[1]) < 24 / Z() ? glSel : glAt(p);
          if (!ga) { if (glSel) { glSel = null; drawUi(); } return false; }
          glSel = ga; var gg = glGet(ga); drag = { gline: ga, start: p, sx: ev && ev.clientX, sy: ev && ev.clientY }; if (!gg.l) drag.go = { id: ga, a: gg.a, z: glZero(), far: false, off: false, at: p, d0: gg.p - (gg.a === 'x' ? p[0] : p[1]) }; drawUi(); return true;
        }
        drag = { guide: gh }; drawUi(); return true;
      }
      if (tool === 'lasso') {
        if (sel && sel.crop && sel.items[0]) { var chit = cropHit(p); if (chit) { startCrop(chit, p); return true; } }
        if (BX && BX.wdAt && BX.wdAt(p)) { // (3.91, #297) on picked words: held, they come along; else a tap or a loop as ever
          var wd = drag = opt.lasso.how === 'tap' ? { pick: p } : { lasso: [p], t: Date.now(), prev: null };
          wd.holdT = setTimeout(function () { if (drag === wd && !wd.far && BX.wdGrab(p)) { wd.wdrag = true; drawUi(); if (navigator.vibrate) navigator.vibrate(15); } }, 350); return true;
        }
        if (abSel) { // (3.63) an artboard picked in Select: its handles size it; anything else lets it go
          var abh = abHandleAt(p); if (abh) { var aa0 = abR(abGet(abSel)); drag = { abSize: abSel, h: abh, a0: { x: aa0.x, y: aa0.y, w: aa0.w, h: aa0.h }, start: p, cur: null }; return true; }
          abSel = null; drawUi();
        }
        var fxa = effAt(p); if (fxa) { effStart(fxa, p); return true; } // (3.87) the shadow's handles
        var rch = rcAt(p); if (rch) { rcStart(rch, p); return true; } // (3.85) a corner dot
        var hnd = handleAt(p);
        // Tap (3.21.1): a quick tap picks just that thing (or, on empty space, picks nothing); tap and hold adds it to
        // what is picked, or takes it away if it is already in. A drag on the selection still moves it.
        var holdTap = function (d) { d.holdT = setTimeout(function () { if (drag === d && !d.far) { d.held = true; toggleAt(p); if (navigator.vibrate) navigator.vibrate(15); } }, 450); };
        if (hnd) { startTransform(hnd, p, true); if ((opt.lasso.how === 'tap' || opt.lasso.how === 'both') && hnd === 'move') holdTap(drag); return true; }
        var abe = abEdgeAt(p); if (abe) { drag = { abPend: abe.id, start: p, fromSel: true }; return true; } // (3.52, #145) an artboard's outline moves it
        if (opt.lasso.how === 'tap') { drag = { pick: p }; holdTap(drag); return true; }
        drag = { lasso: [p], t: Date.now(), prev: sel ? { items: sel.items.slice(), boxes: sel.boxes.slice() } : null };
        if (opt.lasso.how === 'both') holdTap(drag); // (3.50.0, #149) Tap and lasso: holding still adds the thing under the pen, or takes it out
        if ((opt.lasso.op || 'new') === 'new' && opt.lasso.how !== 'both') setSel(null); return true; // (Tap and lasso keeps it until the loop or tap decides)
      }
      if (tool === 'curve') return curveDown(p);
      if (tool === 'vector') return vectorDown(p, ev); // (3.64)
      if (tool === 'pen') {
        var L = active();
        if (!editable(L)) { o.notice(L.vis ? 'This layer is locked.' : 'This layer is hidden.'); return false; }
        var pen = opt.pen, isPen = ev.pointerType === 'pen';
        var p1 = shapePt(p, isPen), lk = G && G.count() && opt.guide.snap !== false ? G.snap(p, 16 / Z()) : null; // starting at a guide's edge: the line follows it
        if (lk) { var fp = G.follow(lk, p1); p1 = [fp[0], fp[1]].concat(p1.slice(2)); G.highlight(lk); drawUi(); }
        var it = { id: uid('s'), t: 's', b: pen.b, c: pen.c, s: pen.s, o: pen.o, p: [p1] };
        if (pen.cs && DEFS[pen.cs]) it.cs = pen.cs; // a home-made tip or line style
        if (isPen && it.cs && DEFS[it.cs].k === 'tip' && DEFS[it.cs].spt) it.tl = [tiltOf(p)]; // (3.70, #91) spacing that follows the tilt
        if (pen.st != null) it.st = pen.st;
        if (isPen) { it.f = 1; if (fxOn(pen)) it.th = FX_TH; else if (pen.th != null) it.th = pen.th; if (pen.dk > 0) it.dk = Math.round(pen.dk * 100) / 100; } // (3.47) with speed / taper / minimum size on, the line keeps th = FX_TH and exact widths
        drag = { stab: pen.stab > 0 ? { x: p[0], y: p[1] } : null, avg: pen.avg > 0 ? { b: [[p[0], p[1]]] } : null, sv: isPen && (pen.spd > 0) ? { x: p[0], y: p[1], v: 0, tm: ev && ev.timeStamp > 0 ? ev.timeStamp : null } : null, stroke: it, layer: L, lock: lk, dirFrom: !lk && G && opt.guide.snap !== false && G.dirKind && G.dirKind() ? [p1[0], p1[1]] : null };
        startLive(drag); liveSoon();
        return true;
      }
      if (tool === 'erase') { drag = { erase: true, any: false }; cursor = [p[0], p[1], opt.erase.s / Z()]; eraseAt(p); drawUi(); return true; }
      if (tool === 'nudge') { if (opt.nudge.sc === 'sel' && !nudgeSel) o.notice('Nudge / Smooth works on the selection: pick lines with Select first, then come back.'); drag = { nudge: true, last: p, any: false }; cursor = [p[0], p[1], opt.nudge.r / Z()];
        if (opt.nudge.m === 'width') { drag.wTap = true; self.move(p, ev); drag.wTap = false; } // (3.76, #279) a tap gives a shape, or a little rub, at once
        drawUi(); return true; }
      if (tool === 'fill') {
        if (opt.fill.m === 'lasso') drag = { lasso: [p], fillShape: true };
        else drag = { tap: p, t: Date.now() };
        return true;
      }
      return false;
    };
    // (3.77, #250/#251) Nudge: the first move takes hold of what lay under the circle when the pen touched down (or, if that was
    // empty page, of the first things the circle comes to); from then on only those follow the pen.
    function pull(p, R, k, nsc) {
      var H = drag.hold0, x = drag.last[0], y = drag.last[1], near = Infinity;
      if (!H) {
        H = [];
        layers.forEach(function (l) {
          if (!editable(l)) return;
          l.items.forEach(function (it) {
            if (boxy(it) || it.t === 'b') return; // nudging bends lines; text, images and shapes are moved with Select
            if (nsc === 'first' && it.id !== drag.only) return;
            if (nsc === 'sel' && !(nudgeSel && nudgeSel[it.id])) return;
            var b = itemBox(it); if (x < b.x - R || x > b.x + b.w + R || y < b.y - R || y > b.y + b.h + R) return;
            if (it.cv) { var gi = CV().nearest(it.cv, x, y, R); if (gi >= 0) H.push({ it: it, gi: gi }); return; } // (3.42) a curve doesn't bend: its nearest control point (or line end) takes the whole move
            var h = pullHold(it, x, y, R); if (h) H.push({ it: it, h: h });
          });
        });
        if (!H.length) return;
        if (!H.some(function (e) { return e.h && e.h.line; })) H.forEach(function (e) { if (e.h) pullSolid(e.it, e.h, x, y, R); });
        H.forEach(function (e) { if (e.h && e.h.d < near) near = e.h.d; });
        H.top = Math.max(1e-200, pullW(near / R, k)); H.R = R; H.x = x; H.y = y; drag.hold0 = H;
      }
      H.forEach(function (e) {
        var t = e.it = own(e.it);
        if (e.h) pullTo(t, e.h, p[0] - H.x, p[1] - H.y, H.R, k, H.top);
        else { CV().movePt(t.cv, e.gi, p[0] - x, p[1] - y); delete t.cva; cvApply(t); invalidate(t); }
        patch([t]);
      });
      drag.any = true;
    }
    // (3.76, #279) Nudge › Width on one item under the circle: rub it thicker or thinner, or give the line a shape (once a stroke)
    function widthAt(it, p, R, k, mv) {
      if (it.t !== 's' || !it.p) return;
      if (it.cv && !vsOf(it)) { // a curve with the pen look is drawn again from its points at every edit: widths would not last
        if (!drag.toldCv && hits(it, p[0], p[1], R)) { drag.toldCv = true; o.notice('Width works on pen lines and vector paths. For this curve: Select › To pen line, or Vector › Look › Exact.'); }
        return;
      }
      var wk = opt.nudge.w || 'thick';
      if (wk === 'thick' || wk === 'thin') {
        if (!(mv > 0) || !hits(it, p[0], p[1], R)) return;
        var tw = own(it); if (widthRub(tw, p[0], p[1], R, k, wk === 'thick' ? 1 : -1, mv)) { drag.any = true; patch([tw]); }
        return;
      }
      var dn = drag.shaped || (drag.shaped = {}); if (dn[it.id] || !hits(it, p[0], p[1], R)) return;
      dn[it.id] = 1; var ts = own(it); if (widthShape(ts, wk)) { drag.any = true; patch([ts]); }
    }
    self.move = function (p, ev, pts, pred) {
      if (!drag) {
        if (ev.pointerType !== 'touch' && (tool === 'erase' || tool === 'nudge')) { cursor = [p[0], p[1], (tool === 'erase' ? opt.erase.s : opt.nudge.r) / Z()]; drawUi(); }
        return;
      }
      if (drag.held) return;
      if ((drag.abPend || drag.abMove || drag.abSize || drag.abNew) && abMove(p)) return;
      if (drag.curve) { curveMove(p); return; }
      if (drag.vec) { if (drag.vec === 'shape' && ev) { drag.shift = !!ev.shiftKey; drag.alt = !!ev.altKey; } vectorMove(p); return; }
      if (drag.guide) { G.drag(drag.guide, p); drawUi(); return; }
      if (drag.rc) { rcMove(p); return; }
      if (drag.fxh) { effMove(p); return; }
      if (drag.gline) { // (3.87)
        if (!drag.go || (!glDrag && Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) < 4 / Z())) return;
        glDrag = drag.go; glDrag.at = p; var dq = glDrag.d0; glMove(glDrag.a === 'x' ? [p[0] + dq, p[1]] : [p[0], p[1] + dq], ev && ev.clientX, ev && ev.clientY); return;
      }
      if (drag.crop) { moveCrop(p); return; }
      if (drag.kind) { if (Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) > 6 / Z()) { drag.far = true; clearTimeout(drag.holdT); } if (drag.far) applyTransform(p); return; }
      if (drag.pick && !drag.wdrag) { if (Math.hypot(p[0] - drag.pick[0], p[1] - drag.pick[1]) > 6 / Z()) { drag.far = true; clearTimeout(drag.holdT); } return; }
      if (drag.stroke && drag.snap) { // a clean shape: the pen now sizes and turns it (a line: moves its end)
        var S0 = drag.snap, it0 = drag.stroke;
        if (S0.name === 'line') { var e0 = S0.base[0]; it0.p = dense([e0, p], Math.max(1, 2 / Z())).map(function (q) { return [q[0], q[1], S0.pr].concat(S0.q3 != null ? [S0.q3] : []); }); }
        else {
          var v0 = [S0.at[0] - S0.c[0], S0.at[1] - S0.c[1]], v1 = [p[0] - S0.c[0], p[1] - S0.c[1]];
          var sc = Math.max(0.05, Math.hypot(v1[0], v1[1]) / Math.max(1e-6, Math.hypot(v0[0], v0[1]))), an = Math.atan2(v1[1], v1[0]) - Math.atan2(v0[1], v0[0]);
          var ca2 = Math.cos(an) * sc, sa2 = Math.sin(an) * sc;
          it0.p = S0.base.map(function (q) { var dx = q[0] - S0.c[0], dy = q[1] - S0.c[1]; return [S0.c[0] + dx * ca2 - dy * sa2, S0.c[1] + dx * sa2 + dy * ca2, S0.pr].concat(S0.q3 != null ? [S0.q3] : []); });
        }
        drag.pred = null; liveSoon(); return;
      }
      if (drag.stroke) {
        var sp = drag.stroke.p, isPen = !!drag.stroke.f;
        if (opt.pen.snap !== false) { // still for a moment (and the line long enough)? then it becomes a shape
          var hs = drag.hold, cur = sp[sp.length - 1] || p;
          if (!hs || Math.hypot(p[0] - hs.x, p[1] - hs.y) > 5 / Z()) {
            clearTimeout(hs && hs.t);
            drag.hold = { x: p[0], y: p[1], t: setTimeout(function () { snapShape(); }, 550) };
          }
        }
        if (drag.dirFrom && !drag.lock && Math.hypot(p[0] - drag.dirFrom[0], p[1] - drag.dirFrom[1]) > 12 / Z()) {
          // (3.28) A perspective / isometric guide is on: the line takes the nearest of its directions, or stays free.
          drag.lock = G.dirLock(drag.dirFrom, p); drag.dirFrom = null;
          if (drag.lock) { drag.raw = sp.map(function (q) { return q.slice(); }); sp.forEach(function (q) { var w = G.follow(drag.lock, q); q[0] = w[0]; q[1] = w[1]; }); G.highlight(drag.lock); drawUi(); }
        }
        var lockPt = function (q) {
          if (drag.lock && drag.lock.t === 'r' && drag.raw) { // a perspective/grid direction: let go if the pen clearly leaves it
            drag.raw.push(q.slice());
            var w0 = G.follow(drag.lock, q);
            if (Math.hypot(q[0] - w0[0], q[1] - w0[1]) > 28 / Z()) {
              drag.lock = null; G.highlight(null); drawUi();
              var keep = drag.raw; drag.raw = null; sp.length = 0; keep.slice(0, -1).forEach(function (x) { sp.push(x); });
              return q;
            }
          }
          if (!drag.lock) return q; var w = G.follow(drag.lock, q); return [w[0], w[1]].concat(q.slice(2)); };
        // (3.45.2, #210) Stabiliser: the line is held back by a rope. The pen has to move further than the rope is long before the line follows, so small shakes of the hand never reach it. The rope is in screen pixels (up to 40 at the top of the slider).
        var stabOf = function (q) {
          var st = drag.stab; if (!st) return q;
          var rope = opt.pen.stab * 40 / Z(), dx = q[0] - st.x, dy = q[1] - st.y, dd = Math.hypot(dx, dy);
          if (dd > rope) { var kk = (dd - rope) / dd; st.x += dx * kk; st.y += dy * kk; }
          return [st.x, st.y].concat(q.slice(2));
        };
        if ((drag.stab || drag.avg) && pts && pts.length) drag.rawLast = pts[pts.length - 1];
        else if (drag.stab || drag.avg) drag.rawLast = p;
        var sv = drag.sv, dtE = 0; // (3.47) the time each of this move's points stands for (the pen's points between two moves share the time between them)
        if (sv) { var t1 = ev && ev.timeStamp > 0 ? ev.timeStamp : 0; dtE = sv.tm != null && t1 > sv.tm ? Math.max(1, (t1 - sv.tm) / (pts ? pts.length : 1)) : 8; if (t1) sv.tm = t1; }
        var tlA = drag.stroke && Array.isArray(drag.stroke.tl) ? drag.stroke.tl : null; // (3.70, #91) the tilt, kept beside the points
        (pts || [p]).forEach(function (q0) {
          var q = stabOf(q0); if (drag.avg) q = avgOf(drag.avg, q);
          var tq = tlA ? tiltOf(q) : 0;
          q = lockPt(shapePt(q, isPen, sv, dtE));
          var last = sp[sp.length - 1];
          if (last && Math.abs(q[0] - last[0]) + Math.abs(q[1] - last[1]) < 0.15 / Z()) { last[2] = Math.max(last[2], q[2]); return; } // no movement
          sp.push(q); if (tlA) tlA.push(tq);
        });
        drag.pred = pred && pred.length && !drag.stab && !drag.avg ? pred.slice(-2).map(function (q) { return lockPt(shapePt(q, isPen)); }) : null;
        liveSoon();
        return;
      }
      if (drag.lasso && drag.fsnap) { // a clean filled shape: the pen now sizes and turns it
        var F = drag.fsnap, u0 = [F.at[0] - F.c[0], F.at[1] - F.c[1]], u1 = [p[0] - F.c[0], p[1] - F.c[1]];
        var fsc = Math.max(0.05, Math.hypot(u1[0], u1[1]) / Math.max(1e-6, Math.hypot(u0[0], u0[1]))), fan = Math.atan2(u1[1], u1[0]) - Math.atan2(u0[1], u0[0]);
        var fc = Math.cos(fan) * fsc, fs = Math.sin(fan) * fsc;
        drag.lasso = F.base.map(function (q) { var ex = q[0] - F.c[0], ey = q[1] - F.c[1]; return [F.c[0] + ex * fc - ey * fs, F.c[1] + ex * fs + ey * fc]; });
        drawUi(); return;
      }
      if (drag.wdrag) { BX.wdMove(p); return; } // (3.91)
      if (drag.lasso) {
        if (drag.held) return;
        if (drag.holdT && Math.hypot(p[0] - drag.lasso[0][0], p[1] - drag.lasso[0][1]) > 6 / Z()) { clearTimeout(drag.holdT); drag.holdT = null; }
        drag.lasso.push(p);
        if (drag.fillShape && opt.pen.snap !== false) { // hold still at the end: a clean filled shape, like the pen's shapes
          var fh = drag.fhold;
          if (!fh || Math.hypot(p[0] - fh.x, p[1] - fh.y) > 5 / Z()) { clearTimeout(fh && fh.t); drag.fhold = { x: p[0], y: p[1], t: setTimeout(snapFill, 550) }; }
        }
        uiSoon(); return; // (3.37) once per frame: the outline and its fill were redrawn on every pen event
      }
      if (drag.erase) { cursor = [p[0], p[1], opt.erase.s / Z()]; eraseAt(p); uiSoon(); return; }
      if (drag.nudge) {
        cursor = [p[0], p[1], opt.nudge.r / Z()];
        var R = opt.nudge.r / Z(), k = opt.nudge.k, dx = p[0] - drag.last[0], dy = p[1] - drag.last[1];
        // (3.50.0, #139/#140) What it works on: everything under the circle (as before), only the first thing the circle
        // touched in this stroke (the top one), or only what was picked with Select before switching to Nudge / Smooth.
        var nsc = opt.nudge.sc || 'all';
        if (nsc === 'first' && !drag.only) {
          for (var li = layers.length - 1; li >= 0 && !drag.only; li--) { var l0 = layers[li]; if (!editable(l0)) continue;
            for (var ii = l0.items.length - 1; ii >= 0; ii--) { var c0 = l0.items[ii]; if (!boxy(c0) && c0.t !== 'b' && hits(c0, drag.last[0], drag.last[1], R)) { drag.only = c0.id; break; } } }
          if (!drag.only) { drag.last = p; drawUi(); return; }
        }
        if (opt.nudge.m !== 'smooth' && opt.nudge.m !== 'width') { pull(p, R, k, nsc); drag.last = p; drawUi(); return; } // (3.77, #250/#251)
        layers.forEach(function (l) {
          if (!editable(l)) return;
          l.items.forEach(function (it) {
            if (boxy(it) || it.t === 'b') return; // nudging bends lines; text, images and shapes are moved with Select
            if (nsc === 'first' && it.id !== drag.only) return;
            if (nsc === 'sel' && !(nudgeSel && nudgeSel[it.id])) return;
            var b = itemBox(it);
            if (p[0] < b.x - R || p[0] > b.x + b.w + R || p[1] < b.y - R || p[1] > b.y + b.h + R) return;
            if (opt.nudge.m === 'width') { widthAt(it, p, R, k, drag.wTap ? R * 0.25 : Math.hypot(dx, dy)); return; } // (3.76, #279)
            if (it.cv) { // (#255) say why nothing changes, once a stroke
              if (!drag.toldCv && hits(it, p[0], p[1], R)) { drag.toldCv = true; o.notice('Smooth works on pen lines. A curve is shaped by its points: use Nudge or Vector › Nodes.'); }
              return;
            }
            var t = own(it);
            if (smooth(t, p[0], p[1], R, k)) { drag.any = true; patch([t]); }
          });
        });
        drag.last = p; drawUi(); return;
      }
    };
    function snapFill() {
      var d = drag; if (!d || !d.fillShape || d.fsnap) return;
      // (3.37, #92/#93) Only when the pen has come back to where it began: a pause half way through a free shape
      // used to turn the part drawn so far into a clean shape, and the rest of the line only sized that shape.
      var a0 = d.lasso[0], aN = d.lasso[d.lasso.length - 1], bx = boundsOfPts(d.lasso);
      if (Math.hypot(aN[0] - a0[0], aN[1] - a0[1]) > Math.max(24 / Z(), 0.18 * Math.hypot(bx.w, bx.h))) return;
      var sh = recognize(d.lasso); if (!sh || !sh.closed) return;
      var last = d.lasso[d.lasso.length - 1];
      d.fsnap = { base: sh.pts, c: sh.c || sh.pts[0], at: [last[0], last[1]] };
      d.lasso = sh.pts.slice();
      if (navigator.vibrate) navigator.vibrate(15);
      drawUi();
    }
    function snapShape() {
      var d = drag; if (!d || !d.stroke || d.snap) return;
      var it = d.stroke, len = 0;
      for (var i = 1; i < it.p.length; i++) len += Math.hypot(it.p[i][0] - it.p[i - 1][0], it.p[i][1] - it.p[i - 1][1]);
      if (len < 30 / Z()) return;
      var sh = recognize(it.p); if (!sh) return;
      var pr = 0, q3 = null, n = 0;
      it.p.forEach(function (q) { pr += q[2] == null ? 0.5 : q[2]; if (q[3] != null) { q3 = (q3 || 0) + q[3]; n++; } });
      pr /= it.p.length; if (n) q3 /= n;
      var last = it.p[it.p.length - 1];
      d.snap = { name: sh.name, base: sh.pts, c: sh.c || sh.pts[0], at: [last[0], last[1]], pr: pr, q3: q3 };
      it.p = sh.pts.map(function (q) { return [q[0], q[1], pr].concat(q3 != null ? [q3] : []); });
      it.st = 0; // keep the corners sharp
      if (navigator.vibrate) navigator.vibrate(15);
      if (o.notice && !self._shapeHinted) { self._shapeHinted = true; o.notice(sh.name.charAt(0).toUpperCase() + sh.name.slice(1) + ': keep holding and move to size or turn it'); }
      liveSoon();
    }
    self.up = function (p) {
      var d = drag; drag = null;
      if (bar.classList.contains('still')) bar.classList.remove('still'); // (3.83.1) the row was faded for the touch; a hold that added or took out a thing returned below without waking it
      if (!d) return;
      if (d.wdrag) { drawUi(); BX.wdDrop(p); return; } // (3.91)
      if ((d.abPend || d.abMove || d.abSize || d.abNew) && abUp(d)) return;
      if (d.curve) { curveUp(d, p); return; }
      if (d.vec) { vectorUp(d, p); return; }
      if (d.guide) { G.end(); drawUi(); return; }
      if (d.rc) { rcEnd(d); return; }
      if (d.fxh) { effEnd(d); return; }
      if (d.gline) { glEnd(); drawUi(); return; } // (3.87)
      if (d.lock) { G.highlight(null); drawUi(); }
      if (d.hold) clearTimeout(d.hold.t);
      if (d.fhold) clearTimeout(d.fhold.t);
      clearTimeout(d.holdT);
      if (d.held) return; // tap and hold: already added or taken away
      if (lookOn && tool === 'lasso' && !d.far) { // (3.87) Copy look: a tap gives the thing the look
        var lq = d.pick || (d.kind === 'move' ? d.start : null) || (d.lasso && !d.fillShape && d.lasso.every(function (q) { return Math.hypot(q[0] - d.lasso[0][0], q[1] - d.lasso[0][1]) < 7 / Z(); }) ? d.lasso[0] : null);
        if (lq) { drawUi(); lookTap(lq); return; }
      }
      if (d.crop) { if (d.far) { refreshBox(); commit(); } drawUi(); return; }
      if (d.kind && !d.far && (opt.lasso.how === 'tap' || opt.lasso.how === 'both') && d.kind === 'move') { if (d.held) return; tapPick(d.start); return; } // a quick tap: just that
      if (d.kind === 'move' && !d.far && (opt.lasso.op || 'new') !== 'new') { var th = pickAt(d.start); if (th) combineSel({ items: sel ? sel.items.slice() : [], boxes: sel ? sel.boxes.slice() : [] }, th.it ? [th.it] : [], th.box ? [th.box] : []); return; } // (3.83.1) Adds / Takes away: a tap inside the dashed box adds (or takes away) the thing there, as outside it
      if (d.kind) { if (!d.far) return; refreshBox(); flushPatch(); if (sel) { abPaperSync(); abPlace(sel.items, sel.boxes); if (d.kind === 'move') byHand(sel.items, sel.boxes); } commit(); return; } // (3.63) dragged in or out of an artboard
      if (d.pick) { if (!d.far) tapPick(d.pick); return; }
      if (d.stroke) {
        cancelAnimationFrame(liveRaf); liveRaf = 0;
        if (d.avg && d.rawLast && !d.snap && d.stroke.p.length > 1) { // (3.46, #174) the average catches up: the pen's last point is fed in until the line has reached it
          var sa = d.stroke.p, ea = sa[sa.length - 1], ra = d.rawLast, ka;
          for (ka = 0; ka < 40 && Math.hypot(ea[0] - ra[0], ea[1] - ra[1]) > 0.3 / Z(); ka++) { var na = avgOf(d.avg, [ra[0], ra[1]]); if (Math.hypot(na[0] - ea[0], na[1] - ea[1]) < 1e-6) break; ea = [na[0], na[1]].concat(ea.slice(2)); sa.push(ea); }
        }
        if ((d.stab || d.avg) && d.rawLast && !d.snap && d.stroke.p.length > 1) { // (3.45.2) the rope lets go at the end: the line runs on to where the pen was lifted
          var sp1 = d.stroke.p, e1 = sp1[sp1.length - 1], q1 = d.rawLast;
          for (var ci = 1; ci <= 6; ci++) sp1.push([e1[0] + (q1[0] - e1[0]) * ci / 6, e1[1] + (q1[1] - e1[1]) * ci / 6].concat(e1.slice(2)));
        }
        if (d.stroke.p.length === 1) { var p0 = d.stroke.p[0]; d.stroke.p.push([p0[0] + 0.4, p0[1] + 0.4].concat(p0.slice(2))); }
        if (Array.isArray(d.stroke.tl) && !d.snap) { var tlv = d.stroke.tl; while (tlv.length && tlv.length < d.stroke.p.length) tlv.push(tlv[tlv.length - 1]); } // (3.70, #91) points added at the end keep the last tilt
        if (opt.pen.tap > 0 && d.stroke.f && d.stroke.th === FX_TH && !d.snap) fxTaper(d.stroke.p); // (3.47) the ends thin out as the pen lifts
        if (d.snap && d.snap.name === 'line' && CV()) { // (3.42) a straight line made by holding stays straight: a nudge turns it about its other end
          var sp0 = d.stroke.p, lc = { k: 'line', c: [[sp0[0][0], sp0[0][1]], [sp0[sp0.length - 1][0], sp0[sp0.length - 1][1]]], pr: d.snap.pr };
          if (d.snap.q3 != null) lc.q3 = d.snap.q3; d.stroke.cv = lc; cvApply(d.stroke);
        }
        d.layer.items.push(d.stroke); invalidate(d.stroke);
        addEl(d.layer, d.stroke); dropLiveSvg(d); mirNew([d.stroke]);
        // Take the live stroke away once the saved one is on screen (two frames), unless a new stroke has begun.
        requestAnimationFrame(function () { requestAnimationFrame(function () { if (!drag || !drag.stroke) clearLive(); }); });
        commit(); return;
      }
      if (d.erase) { cursor = null; if (d.fills) mendFills(d.fills); drawUi(); if (d.any) commit(); return; }
      if (d.nudge) { cursor = null; flushPatch(); if (d.any) commit(); return; }
      if (d.tap) { fillAt(d.tap); return; }
      if (d.lasso) {
        clearTimeout(d.holdT); if (d.held) { drawUi(); return; } // (3.50.0, #149) the hold already added or took out the thing
        var poly = d.lasso, len = 0;
        for (var i = 1; i < poly.length; i++) len += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
        if (d.fillShape) {
          drawUi();
          if (len < 20 / Z()) return;
          var L = active();
          if (!editable(L)) { o.notice('This layer is locked or hidden.'); return; }
          addFill(L, [simplify(smoothRing(poly.map(function (q) { return [q[0], q[1]]; }), (opt.fill.sm || 0) * 40 / Z()), Math.min(0.8, 0.6 / Z()))], true); // (3.43, #166) tolerance of under a screen pixel: zoomed in, a curved fill no longer comes out as a polygon
          return;
        }
        if (len < 12 / Z()) { // a tap: pick what is under it
          if (wordTap(p)) return; // (3.91, #297)
          var hit = pickAt(p);
          if (!hit) { setSel(null); wordsOff(); return; } // a tap on empty space clears the selection, whichever way a loop adds (3.24.1)
          if ((opt.lasso.op || 'new') === 'new') { setSel(hit ? hit.it ? [hit.it] : [] : null, hit && hit.box ? [hit.box] : []); return; }
          return combineSel(d.prev, hit && hit.it ? [hit.it] : [], hit && hit.box ? [hit.box] : []);
        }
        var picked = [];
        layers.forEach(function (l) {
          if (!inScope(l)) return;
          l.items.forEach(function (it) {
            var n = 0, inside = 0;
            eachPoint(it, function (q) { n++; if (inPoly(q[0], q[1], poly)) inside++; });
            // Partly: any of it inside the loop; Fully: all of it; Mostly (standard): at least half.
            var need = opt.lasso.m === 'part' ? 1 : opt.lasso.m === 'full' ? n : n / 2;
            if (n && inside >= need && !lockedS(it)) picked.push(it);
          });
        });
        var pb = BX ? BX.pick(poly, inPoly, opt.lasso.m, scopeId) : [];
        if (BX && BX.wdLoop && BX.wdLoop(poly, inPoly, { on: opt.lasso.wd === 'on', op: opt.lasso.op || 'new', m: opt.lasso.m, okL: scopeId, items: picked.length, boxes: pb.length, sel: !!d.prev })) { setSel(null); return; } // (3.91, #297) words, not things
        wordsOff();
        combineSel(d.prev, picked, pb);
      }
    };
    self.cancel = function () {
      if (drag && drag.wdrag) { drag = null; BX.wdDragOff(); drawUi(); return; } // (3.91)
      if (drag && drag.abMove) { abMoveCancel(drag); drag = null; drawUi(); return; }
      if (drag && (drag.abPend || drag.abSize || drag.abNew)) { drag = null; drawUi(); return; }
      if (drag && drag.rc) { var dr = drag; drag = null; rcEnd(dr); return; }
      if (drag && drag.gline) { drag = null; glEnd(); drawUi(); return; }
      if (drag && drag.fxh) { var dx9 = drag; drag = null; effEnd(dx9); return; }
      if (drag && drag.curve) { var dc = drag; drag = null; flushPatch(); if (dc.curve === 'pt' && dc.far) commit(); drawUi(); return; }
      if (drag && drag.stroke) { cancelAnimationFrame(liveRaf); liveRaf = 0; clearLive(); dropLiveSvg(drag); }
      if (drag && (drag.kind || drag.crop || drag.nudge || drag.erase) && drag.any !== false) { drag = null; cursor = null; flushPatch(); commit(); return; }
      if (G) { G.end(); G.highlight(null); }
      drag = null; cursor = null; drawUi();
    };
    self.pickPending = function () { return !!(drag && drag.pick && !drag.far); }; // (3.32, #85) a Tap-mode touch that began on empty space
    self.wordsHeld = function () { return !!(drag && drag.wdrag); }; // (3.91) picked words come along with the finger: not panning
    self.busy = function () { return !!drag; };
    self.leave = function () { if (!drag) { cursor = null; drawUi(); } };

    function eraseAt(p) {
      var r = opt.erase.s / Z();
      layers.forEach(function (l) {
        if (!editable(l)) return;
        for (var i = l.items.length - 1; i >= 0; i--) {
          var it = l.items[i];
          var sliceF = opt.erase.m === 'slice' && it.t === 'f';
          if (it.t === 'i' || it.t === 'b' || lockedE(it) || (!sliceF && !hits(it, p[0], p[1], r)) || !seenAt(it, p[0], p[1])) continue; // locked things, images and shapes are removed with Select › Delete, never rubbed out by accident
          var e = elOf(it);
          if (sliceF) { // a colour fill: only the part under the eraser goes
            var fres = sliceFill(it, p[0], p[1], r);
            if (!fres) continue;
            var fparts = fres.length === undefined ? [fres] : fres;
            if (!drag.fills) drag.fills = {}; // (3.68, #150) at pen-up the fill as it was minus every eraser spot: one clean outline
            var root = drag.fills[it.id] || { d: it.d, at: [], r: r }; root.at.push([p[0], p[1]]);
            fparts.forEach(function (q) { drag.fills[q.id] = root; });
            Array.prototype.splice.apply(l.items, [i, 1].concat(fparts));
            if (e) e.insertAdjacentHTML('afterend', fparts.map(function (q) { return itemSvg(q); }).join(''));
          } else if (opt.erase.m === 'slice' && it.t !== 'f' && it.t !== 'x') {
            var parts = slice(it, p[0], p[1], r);
            if (!parts) continue;
            Array.prototype.splice.apply(l.items, [i, 1].concat(parts));
            if (e) e.insertAdjacentHTML('afterend', parts.map(function (q) { return itemSvg(q); }).join(''));
          } else l.items.splice(i, 1);
          if (e) e.remove(); else soon();
          drag.any = true;
        }
      });
    }
    // (3.68, #150) The slicer cuts a fill into wedge-shaped pieces around the eraser (cheap while rubbing); their shared edges
    // showed as hairlines. When the pen lifts, each fill it cut is merged back into one clean outline (holes kept).
    function mendFills(roots) {
      layers.forEach(function (l) {
        for (var i = l.items.length - 1; i >= 0; i--) {
          var it = l.items[i], root = roots[it.id];
          if (!root || it.t !== 'f') continue;
          var rings = cleanFill(root.d, root.at, root.r); if (!rings) continue;
          var e = elOf(it);
          if (!rings.length) { l.items.splice(i, 1); if (e) e.remove(); else soon(); continue; }
          var c = JSON.parse(JSON.stringify(it)); c.d = rings; PIECE.add(c); l.items[i] = c;
          if (e) { e.insertAdjacentHTML('afterend', itemSvg(c)); e.remove(); } else soon();
        }
      });
    }
    // (3.50.0, #164) Fill › Smoothing: each point of a drawn shape's outline moves to the average of the outline within R
    // (page units) either side of it, measured along the outline, which goes all the way round; R 0 leaves it as drawn.
    function smoothRing(P, R) {
      var n = P.length; if (!(R > 0) || n < 5) return P;
      var acc = [0]; for (var i = 1; i <= n; i++) acc.push(acc[i - 1] + Math.hypot(P[i % n][0] - P[i - 1][0], P[i % n][1] - P[i - 1][1]));
      var L = acc[n]; if (L < R * 2) R = L / 2; if (!(R > 0)) return P;
      return P.map(function (q, i) {
        var sx = q[0], sy = q[1], c = 1;
        for (var d = 1; d < n; d++) { var j = (i + d) % n, a = acc[i + d >= n ? i + d - n : i + d] - acc[i] + (i + d >= n ? L : 0); if (a > R) break; sx += P[j][0]; sy += P[j][1]; c++; }
        for (d = 1; d < n; d++) { var k = (i - d + n) % n, b = acc[i] - acc[i - d < 0 ? i - d + n : i - d] + (i - d < 0 ? L : 0); if (b > R) break; sx += P[k][0]; sy += P[k][1]; c++; }
        return [sx / c, sy / c];
      });
    }
    function addFill(L, rings, onTop) {
      var f = { id: uid('f'), t: 'f', c: opt.fill.c, o: opt.fill.o, d: rings };
      if (opt.fill.pt && DEFS[opt.fill.pt]) { f.pt = opt.fill.pt; if (opt.fill.ps && opt.fill.ps !== 1) f.ps = opt.fill.ps; if (opt.fill.pd && opt.fill.pd !== 1) f.pd = opt.fill.pd; } // a home-made pattern
      var at = L.items.findIndex(function (it) { return it.t !== 'f'; });
      // A tapped fill colours inside the lines, so it goes under them. (3.43, #167) A drawn fill shape is new drawing, like
      // a pen line: it goes on top of what is there, pictures included.
      if (onTop || at < 0) L.items.push(f); else L.items.splice(at, 0, f);
      mirNew([f], true);
      done();
    }
    function fillAt(p) {
      var L = active();
      if (!editable(L)) { o.notice('This layer is locked or hidden.'); return; }
      var rings = floodOutline(layers, o.view(), p[0], p[1]);
      if (!rings) { o.notice('Tap inside a closed shape to fill it, or switch Fill to “Shape”.'); return; }
      addFill(L, rings);
    }

    // ---- What the canvas and the app can ask ----
    self.zBox = function (id) { var pl = makePlan(); if (BX && BX.setZ && pl.boxZ[id] != null) BX.setZ(id, pl.boxZ[id]); }; // (3.83.1) a new text box gets its place in front of the drawing at once (it had none until the page was drawn again)
    self.render = render;
    self.viewChanged = function () { if (sel || !nodeBar.classList.contains('hidden')) barHold(); picView(); drawUi(); if (lockHost.firstChild) drawLocks(); };
    self.redraw = function () { layers.forEach(function (l) { l.items.forEach(invalidate); }); lastSig = null; render(); }; // a tip, line style or pattern changed
    self.box = function () { var all = []; layers.forEach(function (l) { if (l.vis) all = all.concat(l.items); }); return unionBox(all); };
    // (3.82, #290) The drawings for the map, painted on a canvas with the page picture's parts (no second copy of every line on
    // the page). Gives back a function that paints for about so many ms and says whether it is done, so a busy page never holds
    // the app up. m: page to canvas pixels, R: the part that shows. Thin lines are drawn as their own points, a pixel wide at
    // least. Masks, clipping artboards and clipping layers count. st.miss: pictures that are not loaded yet.
    self.mapPaint = function (ctx, m, R, st) {
      var k = Math.hypot(m[0], m[1]), x1 = R.x + R.w, y1 = R.y + R.h, ids = null, css = getComputedStyle(svg), cv1 = null, cv2 = null;
      var v = function (n, d) { return css.getPropertyValue(n).trim() || d; }, inkC = v('--ink', '#202124'), ink0 = inkC, surf = v('--surface', '#fff'), rule = v('--rule', '#ccc');
      var solid = function (c) { return c && c !== 'ink' ? c : inkC; };
      function shapeOf(id) { if (!ids) { ids = {}; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.mh || CLIPSH[it.id]) ids[it.id] = it; }); }); } return ids[id]; }
      function clipTo(c, it) {
        var r = it.ab && CLIPAB[it.ab], mi = it.mi, n = 0;
        if (r) { c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip(); }
        while (mi && CLIPSH[mi] && n++ < 8) { var sh = shapeOf(mi); if (!sh) break; c.clip(new Path2D(maskGeo(sh)), sh.t === 'f' || sh.sp ? 'evenodd' : 'nonzero'); mi = sh.mi; }
      }
      function spare(c) { if (!c) c = document.createElement('canvas'); if (c.width !== ctx.canvas.width || c.height !== ctx.canvas.height) { c.width = ctx.canvas.width; c.height = ctx.canvas.height; } else { var g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); } return c; }
      function frame(c, it, label) { // a live window, or a picture not here yet
        c.fillStyle = surf; c.strokeStyle = rule; c.lineWidth = 1 / k; c.fillRect(0, 0, it.w, it.h); c.strokeRect(0, 0, it.w, it.h);
        if (label && 16 * k > 4) { c.fillStyle = inkC; c.font = '16px sans-serif'; c.fillText(label, 14, Math.min(30, it.h / 2 + 6), Math.max(10, it.w - 20)); }
      }
      function one(c, it, al) {
        var a = (it.o == null ? 1 : it.o) * (it.co || 1) * al, i, ef = it.fx && effOf(it);
        if (ef) { if (effPic(it, ef)) { if (effCanvas(c, it, al)) return; } else if ('filter' in c) c.filter = (ef.e ? 'blur(' + (ef.e * k).toFixed(2) + 'px) ' : '') + (ef.s ? 'drop-shadow(' + (ef.s.x * k).toFixed(2) + 'px ' + (ef.s.y * k).toFixed(2) + 'px ' + (ef.s.b * k).toFixed(2) + 'px ' + grRgba(ef.s.c, ef.s.o) + ')' : ''); } // (3.87)
        c.globalAlpha = a;
        if (it.t === 'i') {
          c.translate(it.x, it.y); if (it.r) c.rotate(it.r);
          var lf = liveFam(it), ll = lf && liveDeep < 3 ? liveItems(lf, layers) : [], lb0 = ll.length && unionBox(ll);
          if (lb0) { // (3.101) a drawing shown live
            c.scale(it.w / Math.max(1, lb0.w), it.h / Math.max(1, lb0.h)); c.translate(-lb0.x, -lb0.y); liveDeep++;
            try { ll.forEach(function (q) { c.save(); one(c, q, a); c.restore(); }); } finally { liveDeep--; } return;
          }
          if (it.mk && it.mk !== 'pdf') { frame(c, it, it.ttl || ''); return; }
          var u = imageUrl(it.src), far = u && /^https?:/i.test(u) && u.indexOf(location.origin + '/') !== 0, im = u && !far && picImage(u); // (a picture from another site would lock the canvas, and the feedback picture with it)
          if (!im) { if (!far) st.miss = (st.miss || 0) + 1; frame(c, it); return; }
          if (it.cp) { var q = it.cp; c.drawImage(im, q[0] * im.naturalWidth, q[1] * im.naturalHeight, (1 - q[0] - q[2]) * im.naturalWidth, (1 - q[1] - q[3]) * im.naturalHeight, 0, 0, it.w, it.h); }
          else c.drawImage(im, 0, 0, it.w, it.h);
          return;
        }
        if (it.t === 'x') {
          c.fillStyle = solid(it.c); c.font = it.fs + 'px ' + (it.font || 'sans-serif');
          if (tpOk(it)) { tpLayout(it).ch.forEach(function (q) { c.save(); c.translate(q.x, q.y); c.rotate(q.a * Math.PI / 180); c.fillText(q.c, 0, 0); c.restore(); }); return; }
          c.translate(it.x, it.y); if (it.r) c.rotate(it.r);
          String(it.txt || '').split('\n').forEach(function (l, j) { c.fillText(l, 0, it.fs * (0.93 + 1.25 * j)); });
          return;
        }
        if (it.t === 'b') { combined(c, it, a); return; }
        var B = BRUSH[it.b] || {}, col = solid(it.c), fcv = it.vs && it.vs.fc;
        if (B.blend) c.globalCompositeOperation = B.blend;
        if (vsOf(it)) { vecCanvas(c, it, col, solid(fcv), (it.co || 1) * al, solid); if (widthOf(it) * k < 1 && !it.vs.n) { c.lineWidth = 1 / k; c.strokeStyle = col; c.stroke(new Path2D(vecD(it))); } return; }
        if (it.t === 's' && it.p && widthOf(it) * k < 1.6) {
          var p = it.p, gap = 0.6 / k, lx = p[0][0], ly = p[0][1];
          c.beginPath(); c.moveTo(lx, ly); if (p.length === 1) c.lineTo(lx + 0.01, ly);
          for (i = 1; i < p.length; i++) if (i === p.length - 1 || Math.abs(p[i][0] - lx) + Math.abs(p[i][1] - ly) > gap) { lx = p[i][0]; ly = p[i][1]; c.lineTo(lx, ly); }
          c.lineWidth = Math.max(1 / k, widthOf(it)); c.lineCap = c.lineJoin = 'round'; c.strokeStyle = col; c.stroke(); return;
        }
        var P = picPaths(it); if (!P) return;
        var pat = it.t === 'f' && it.pt && DEFS[it.pt] && picPattern(c, it); if (it.t === 'f' && it.pt && DEFS[it.pt] && !pat) c.globalAlpha *= 0.3;
        c.fillStyle = pat || col; c.fill(P, it.t === 'f' ? 'evenodd' : 'nonzero');
      }
      function combined(c, it, a) { // shapes put together: the parts over, out of or inside each other, on a canvas of their own
        var b = itemBox(it), T = c.getTransform(), w = Math.ceil(b.w * k) + 4, h = Math.ceil(b.h * k) + 4; if (w < 2 || h < 2 || w > 4096 || h > 4096) return;
        var t = document.createElement('canvas'); t.width = w; t.height = h; var g = t.getContext('2d');
        it.k.forEach(function (p, i) {
          g.save(); g.setTransform(k, 0, 0, k, 2 - b.x * k, 2 - b.y * k);
          var t2 = null, g2 = g; if (i) { t2 = document.createElement('canvas'); t2.width = w; t2.height = h; g2 = t2.getContext('2d'); g2.setTransform(k, 0, 0, k, 2 - b.x * k, 2 - b.y * k); }
          one(g2, p, 1); g.restore();
          if (t2) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = { subtract: 'destination-out', intersect: 'destination-in', exclude: 'xor' }[it.op] || 'source-over'; g.drawImage(t2, 0, 0); g.restore(); }
        });
        if (it.op !== 'subtract' && it.op !== 'intersect') { var ld = it.k.filter(function (p) { return p.t !== 'i' && p.t !== 'b'; })[0]; if (ld || it.op === 'exclude') { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-in'; g.fillStyle = solid(it.c && it.c !== 'ink' ? it.c : ld && ld.c); g.fillRect(0, 0, w, h); } }
        c.setTransform(T); c.globalAlpha = a; c.drawImage(t, b.x - 2 / k, b.y - 2 / k, w / k, h / k);
      }
      function item(c, it, al, lb) {
        if (it.mh && CLIPSH[it.id] || st.only && !st.only.has(it)) return; // (3.84) only: the picture on a Lineage card
        var b = it.fx ? effBox(it) : itemBox(it); if (!b || b.x > x1 || b.y > y1 || b.x + b.w < R.x || b.y + b.h < R.y) return;
        inkC = inkOwn(it) ? INKD : ink0; // (3.87)
        c.save(); c.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
        try { if (it.mi || it.ab) clipTo(c, it); if (lb) c.globalCompositeOperation = lb; one(c, it, al); } catch (e) {}
        c.restore();
      }
      var li = 0, i = 0, bgs = !st.only;
      return function (ms) {
        var t0 = performance.now(), n = 0;
        if (bgs) { bgs = false; ctx.save(); ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]); abBgList(layers).forEach(function (a) { ctx.fillStyle = grOk(a.bg) ? grCanvas(ctx, bgBox(a), a.bg, solid) || '#fff' : solid(a.bg); ctx.fillRect(a.x, a.y, a.w, a.h); }); ctx.restore(); } // (3.87)
        for (; li < layers.length; li++, i = 0) {
          var l = layers[li]; if (!l || !l.vis) continue;
          var op = l.op == null ? 1 : l.op, lb = l.blend && l.blend !== 'normal' ? l.blend : '';
          if (l.clip && li > 0) { // only where the layer below has something
            cv1 = spare(cv1); cv2 = spare(cv2); var g1 = cv1.getContext('2d'), g2 = cv2.getContext('2d');
            l.items.forEach(function (it) { item(g1, it, 1, ''); }); layers[li - 1].items.forEach(function (it) { item(g2, it, 1, ''); });
            g1.save(); g1.setTransform(1, 0, 0, 1, 0, 0); g1.globalCompositeOperation = 'destination-in'; g1.drawImage(cv2, 0, 0); g1.restore();
            ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = op; if (lb) ctx.globalCompositeOperation = lb; ctx.drawImage(cv1, 0, 0); ctx.restore();
          } else for (; i < l.items.length; i++) { if ((n++ & 7) === 7 && performance.now() - t0 > ms) return false; item(ctx, l.items[i], op, lb); }
          if (performance.now() - t0 > ms && li < layers.length - 1) { li++; i = 0; return false; }
        }
        return true;
      };
    };
    var nudgeSel = null; // (3.50.0, #140) what was picked when Nudge / Smooth was chosen: ids
    self.setTool = function (t) {
      if (t !== 'text') finishText(); if (t !== 'curve' && t !== 'vector' && cedit) curveEnd(); if (t !== 'vector' && vedit) vEnd(); if (t === 'curve' && tool === 'vector' && cedit && (cedit.picks || []).length > 1) cedit.picks = []; // (3.67) the Vector tool edits curves too
      if (t === 'nudge' && tool !== 'nudge') { nudgeSel = null; if (sel && sel.items.length) { nudgeSel = {}; sel.items.forEach(function (it) { nudgeSel[it.id] = 1; }); } }
      tool = t; if (t !== 'lasso') { setSel(null); wordsOff(); if (lookOn) lookStrip(false); } if (t !== 'artboard' && t !== 'lasso') abSel = null; if (t !== 'artboard') abNext = null; cursor = null; drawUi();
    };
    self.tool = function () { return tool; };
    // Guides (3.24): put one on the page (or take it away), ask which are there, clear them all.
    self.guideToggle = function (k) { var c = (o.center ? o.center() : [200, 200, 0]).slice(); c[3] = 1 / Z(); var on = G.toggle(k, c, c[2] || 0); drawUi(); return on; };
    self.guideHas = function (k) { return !!G && G.has(k); };
    self.guideKinds = function () { return G ? G.kinds().map(function (k) { return [k, G.label(k)]; }) : []; };
    self.guideDirKinds = function () { return G && G.dirKinds ? G.dirKinds().map(function (k) { return [k, G.label(k)]; }) : []; };
    self.guideClear = function () { var L = glList(), keep = L.filter(function (g) { return g.l; }); if (keep.length < L.length) { glPut(keep); glSel = null; commit(); } if (G) G.clear(); drawUi(); }; // (3.87) guide lines too, but the locked ones
    self.opts = function (k, v) {
      // A setting the app has taken away (no home-made tip any more: plain) goes here too; before 3.18 it stayed.
      if (v) { Object.keys(opt[k]).forEach(function (key) { if (!(key in v)) delete opt[k][key]; }); Object.assign(opt[k], v); }
      if (k === 'text' && v && editing) styleEdit(); // the text being written takes the new look at once
      return opt[k];
    };

    // ---- Artistic text: tap the page with the Text tool to write; tap text to change it ----
    var editing = null;
    function styleEdit() {
      var e = editing, t = opt.text, lk = e.look = { font: t.font, fs: t.fs, c: t.c, o: t.o == null ? 1 : t.o }; // the saved text is only changed when writing ends
      var ta = e.ta;
      ta.style.font = lk.fs + 'px/1.25 ' + lk.font; ta.style.color = colorOf(lk.c); ta.style.opacity = lk.o;
      sizeEdit();
    }
    function sizeEdit() {
      var ta = editing.ta; ta.style.width = '10px'; ta.style.height = '10px';
      ta.style.width = (ta.scrollWidth + editing.look.fs * 0.6) + 'px'; ta.style.height = ta.scrollHeight + 'px';
    }
    function editText(it, isNew) {
      finishText();
      var ta = document.createElement('textarea');
      ta.className = 'ink-textedit'; ta.value = it.txt || ''; ta.setAttribute('wrap', 'off'); ta.spellcheck = true;
      var ex = it.x, ey = it.y, er = it.r || 0, onPath = tpOk(it);
      if (onPath) { var lb = tpLayout(it).box; ex = lb[0]; ey = lb[1] - it.fs * 1.5; er = 0; } // (3.69) text on a path: written straight just above it, the path's copy stays in view
      ta.style.left = (ex + M) + 'px'; ta.style.top = (ey + M) + 'px';
      ta.style.transform = 'rotate(' + er + 'rad)';
      stage.appendChild(ta);
      editing = { it: it, ta: ta, isNew: isNew, look: {} };
      opt.text = { font: it.font, fs: it.fs, c: it.c, o: it.o == null ? 1 : it.o };
      if (o.textLook) o.textLook(opt.text); // the Text card shows this text's font, size and colour
      styleEdit();
      var el = !isNew && !onPath && elOf(it); if (el) el.style.visibility = 'hidden';
      ta.addEventListener('input', sizeEdit);
      ta.addEventListener('keydown', function (e) { if (e.key === 'Escape') ta.blur(); });
      ta.addEventListener('blur', function () {
        setTimeout(function () {
          var a = document.activeElement; // a slider or colour on the Text card: still writing
          if (editing && editing.ta === ta && !document.hasFocus() && document.visibilityState === 'visible') return; // another app on top (split screen, a panel): still writing
          if (editing && editing.ta === ta && a !== ta && !(a && a.closest && a.closest('[data-keeps-text]'))) finishText();
        }, 0);
      });
      ta.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      setTimeout(function () { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 20);
    }
    var awayText = null; // 3.27: the Text art being written when the app went to the background
    function finishText() {
      if (!editing) return;
      var e = editing; editing = null;
      awayText = document.visibilityState === 'hidden' || !document.hasFocus() ? e.it.id : null;
      var txt = e.ta.value.replace(/\s+$/, ''); e.ta.remove();
      var lk = e.look;
      if (e.isNew) {
        if (!txt) return;
        e.it.txt = txt; e.it.font = lk.font; e.it.fs = lk.fs; e.it.c = lk.c; e.it.o = lk.o;
        var L = active(); if (!editable(L)) { o.notice('This layer is locked or hidden.'); return; }
        L.items.push(e.it); invalidate(e.it); addEl(L, e.it); commit(); return;
      }
      var l = layerOf(e.it);
      if (!l) return;
      if (!txt) { var el0 = elOf(e.it); l.items.splice(l.items.indexOf(e.it), 1); if (el0) el0.remove(); commit(); return; }
      var it0 = e.it, changedLook = it0.font !== lk.font || it0.fs !== lk.fs || it0.c !== lk.c || (it0.o == null ? 1 : it0.o) !== lk.o;
      if (txt !== it0.txt || changedLook) { var t = own(it0); t.txt = txt; t.font = lk.font; t.fs = lk.fs; t.c = lk.c; t.o = lk.o; invalidate(t); render(); commit(); }
      else { var el1 = elOf(it0); if (el1) el1.style.visibility = ''; }
    }
    // A tap with the Text tool: on text (in a layer that can be changed), edit it; elsewhere, start new text there,
    // straight to the screen (angle), then it belongs to the page.
    self.textAt = function (p, angle) {
      for (var li = layers.length - 1; li >= 0; li--) {
        if (!editable(layers[li])) continue;
        for (var j = layers[li].items.length - 1; j >= 0; j--) {
          var it = layers[li].items[j];
          if (it.t === 'x' && hits(it, p[0], p[1], 6 / Z())) { setSel(null); editText(it, false); return; }
        }
      }
      if (editing) { finishText(); return; } // a tap elsewhere ends the writing
      var t = opt.text;
      setSel(null);
      var a = angle || 0; // the tap is about the middle of the first line: its top-left corner is a little "up" the text
      editText({ id: uid('x'), t: 'x', txt: '', x: p[0] + Math.sin(a) * t.fs * 0.6, y: p[1] - Math.cos(a) * t.fs * 0.6, r: Math.abs(a) > 0.01 ? Math.round(a * 1000) / 1000 : 0, fs: t.fs, font: t.font, c: t.c, o: t.o }, true);
    };
    self.finishText = finishText;
    self.forgetText = function () { awayText = null; };
    self.awayPending = function () { return !!awayText; };
    self.resumeText = function () { // back from another app: the text being written opens for writing again
      if (editing) { editing.ta.focus(); return; }
      var id = awayText; awayText = null; if (!id) return;
      for (var li = layers.length - 1; li >= 0; li--) {
        if (!editable(layers[li])) continue;
        for (var j = 0; j < layers[li].items.length; j++) if (layers[li].items[j].id === id) { editText(layers[li].items[j], false); return; }
      }
    };
    // A new image on the page: in the layer being worked on, straight to the screen (angle), selected.
    self.addMedia = function (spec, x, y, w, h, angle) { // a video, a sound, a link or a live page
      var L = active(); if (!editable(L)) { o.notice('This layer is locked or hidden.'); return null; }
      var it = { id: uid('i'), t: 'i', src: spec.src, mk: spec.mk, x: x, y: y, w: w, h: h, r: Math.abs(angle || 0) > 0.01 ? Math.round(angle * 1000) / 1000 : 0, c: 'ink', o: 1 };
      if (spec.ttl) it.ttl = spec.ttl; if (spec.pg) it.pg = spec.pg; if (spec.of) it.of = spec.of;
      L.items.push(it); render(); commit(); setSel([it], []); return it.id;
    };
    self.addImage = function (src, x, y, w, h, angle) {
      var L = active(); if (!editable(L)) { o.notice('This layer is locked or hidden.'); return null; }
      var it = { id: uid('i'), t: 'i', src: src, x: x, y: y, w: w, h: h, r: Math.abs(angle || 0) > 0.01 ? Math.round(angle * 1000) / 1000 : 0, c: 'ink', o: 1 };
      L.items.push(it); render(); commit(); setSel([it], []); return it.id;
    };
    self.editingText = function () { return !!editing; };
    self.building = function () { return !!((vedit && vedit.build) || (cedit && cedit.building)); }; // (3.83.1) a path is being placed: its next node may go anywhere, even over the title
    // Fonts arrive a moment after the page: measure and draw text again with them.
    // (3.27.1) Taken off again when the note closes: left on, every note ever opened stayed in memory.
    function onFonts() {
      var any = false; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.t === 'x') { invalidate(it); any = true; } }); });
      if (any) { soon(); if (sel) { refreshBox(); drawUi(); } }
    }
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', onFonts);
    self.destroy = function () { clearTimeout(movT); if (o.shelves) o.shelves.off(); abHostEl.remove(); abBar.remove(); abBgEl.remove(); glBar.remove(); if (rulEl) rulEl.forEach(function (c) { c.remove(); }); mirBar.remove(); lookBar.remove(); nodeBar.remove(); var li = inkLive.indexOf(ownedNow); if (li > -1) inkLive.splice(li, 1); if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', onFonts); };
    self.bounds = function () {
      var all = []; layers.forEach(function (l) { all = all.concat(l.items); });
      var b = unionBox(all), r = b ? { r: b.x + b.w, b: b.y + b.h } : { r: 0, b: 0 };
      abList().forEach(function (a) { r.r = Math.max(r.r, a.x + a.w); r.b = Math.max(r.b, a.y + a.h); }); // (3.52) artboards are part of the page
      return r;
    };
    self.shift = function (dx, dy) {
      layers.forEach(function (l) { l.items = l.items.map(function (it) { var c = JSON.parse(JSON.stringify(it)); shiftItem(c, dx, dy); return c; }); });
      if (abList().length) abPut(abList().map(function (a) { return abWith(a, { x: a.x + dx, y: a.y + dy }); }));
      render(); owned = new WeakSet();
    };
    self.clearSelection = function () { setSel(null); wordsOff(); };
    self.selectBoxes = function (ids) { setSel([], ids); drawUi(); }; // (3.91)
    self.wdTaken = function () { var out = []; layers.forEach(function (l) { l.items.forEach(function (it) { out.push(itemBox(it)); }); }); return out; }; // where the drawn things are
    self.wdJoin = function (ids) { abPaperSync(); abPlace([], ids); };
    self.pickAt = function (p) { return !!pickAt(p); }; // 3.27: the Hand's double tap
    self.pictureAt = function (p) { var it = pickAt(p); return !!it && it.t === 'i'; }; // (3.39) a picture, video, PDF page or link under the finger
    self.selectAt = function (p) { tapPick(p); };
    self.selBox = function () { return sel && sel.box ? { x: sel.box.x, y: sel.box.y, w: sel.box.w, h: sel.box.h } : null; };
    self.selection = function () { return sel ? { items: sel.items.length, boxes: sel.boxes.length } : null; };
    // (3.61, #240) A colour chosen while text boxes are picked (Select): the whole text of each box takes it. true = something changed.
    self.recolourBoxes = function (hx) { var n = 0; if (sel && sel.boxes.length && BX.recolour) sel.boxes.forEach(function (id) { if (BX.recolour(id, hx)) n++; }); return n > 0; };
    // (3.62, #242) What a page holds, as counts only (usage analytics): lines, fills, pictures, clips, text art, shapes, artboards, layers.
    self.shape = function () {
      var o = { layers: layers.length, artboards: abList().length }, nm = { b: 'strokes', f: 'fills', x: 'textart', s: 'shapes' }, mk = { audio: 'clips', video: 'videos', link: 'links', web: 'links', thumb: 'links', note: 'links', notecard: 'links', pdf: 'pdfpages', file: 'files' };
      layers.forEach(function (l) { l.items.forEach(function (it) { var k = it.t === 'i' ? (mk[it.mk] || 'pictures') : (nm[it.t] || 'other'); o[k] = (o[k] || 0) + 1; }); });
      return o;
    };
    self.clips = function () { // (3.57) the sound clips on the page (Transcribe), the picked one first
      var out = []; layers.forEach(function (l) { l.items.forEach(function (it) { if (it.t === 'i' && it.mk === 'audio' && it.src) out.push({ id: it.id, src: it.src, ttl: it.ttl || 'Sound', x: it.x, y: it.y, w: it.w, h: it.h, sel: !!(sel && sel.items.indexOf(it) > -1) }); }); });
      return out.sort(function (a, b) { return b.sel - a.sel; });
    };
    self.reset = function () { // after undo/redo replaced the layers
      if (!layers.length) layers.push(newLayer());
      if (!active() || active().id !== activeId) activeId = layers.filter(function (l) { return l.id === activeId; }).length ? activeId : layers[layers.length - 1].id;
      sel = null; bar.classList.add('hidden'); if (o.shelves) o.shelves.off(); owned = new WeakSet(); if (abSel && !abGet(abSel)) abSel = null; abMv = null; LDS = null; LDP = {}; ldViews().forEach(function (v) { invalidate(v.it); }); ldLive(); render(); drawUi();
    };
    // Little pictures of each layer, all at the same scale, for the layers panel.
    // (3.44.6, #175) Each layer's picture is kept and given again (the same text) while the layer holds the same items,
    // unchanged, at the same scale. Before, every picture was built again from every line after each stroke while the
    // panel was open (about a quarter of a second on a busy page). keep: a changed layer keeps its last picture for now
    // (thumbsStale() then says so); the panel asks again once the pen rests.
    var thumbMemo = {}, thumbStale = false;
    function sameItems(a, b) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (a[i] !== b[i] || !thumbOk.has(b[i])) return false;
      return true;
    }
    self.layerThumbs = function (w, h, keep) {
      var all = []; layers.forEach(function (l) { all = all.concat(l.items); });
      var b = unionBox(all), out = {}, memo = {}, bk = b ? [b.x, b.y, b.w, b.h, w, h].join(',') : '';
      thumbStale = false;
      layers.forEach(function (l) {
        if (!b || !l.items.length) { out[l.id] = ''; return; }
        var m = thumbMemo[l.id];
        if (m && (keep || (m.bk === bk && sameItems(m.items, l.items)))) {
          if (m.bk !== bk || !sameItems(m.items, l.items)) thumbStale = true;
          out[l.id] = m.svg; memo[l.id] = m; return;
        }
        var sc = Math.min(w / Math.max(1, b.w), h / Math.max(1, b.h));
        var copy = { id: l.id, vis: true, op: 1, blend: 'normal', clip: false, items: l.items };
        out[l.id] = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + (w / sc) + ' ' + (h / sc) + '" preserveAspectRatio="xMidYMid meet">' +
          markup([copy], 'lt' + (++thumbN) + '-', -b.x + (w / sc - b.w) / 2, -b.y + (h / sc - b.h) / 2, true) + '</svg>';
        l.items.forEach(function (it) { thumbOk.add(it); });
        memo[l.id] = { bk: bk, items: l.items.slice(), svg: out[l.id] };
      });
      thumbMemo = memo; // layers that are gone are forgotten
      return out;
    };
    self.thumbsStale = function () { return thumbStale; };
    // Layers
    self.layers = function () { return layers.map(function (l) { return { id: l.id, name: l.name, vis: l.vis, lock: l.lock, op: l.op, blend: l.blend, clip: l.clip, gid: l.gid, gname: l.gname, n: l.items.length, active: l.id === activeId }; }).reverse(); };
    self.activeLayer = function () { return activeId; };
    self.layerInfo = function (id) { var l = layers.filter(function (x) { return x.id === id; })[0]; return l ? { vis: l.vis, lock: l.lock, op: l.op } : null; };
    self.bottomLayer = function () { return layers[0].id; };
    // Several layers at once (selected with tap-and-hold): group, ungroup, hide, merge, delete.
    self.layersOp = function (op, ids, val) {
      var set = layers.filter(function (l) { return ids.indexOf(l.id) > -1; });
      if (!set.length) return;
      if (op === 'group') {
        // A group is a run of layers next to each other: the chosen layers gather just under the topmost of them.
        var gid = uid('G'), top = Math.max.apply(null, set.map(function (l) { return layers.indexOf(l); }));
        var anchor = layers[top];
        var order = layers.filter(function (l) { return set.indexOf(l) < 0 || l === anchor; }); // the note's own array is reordered in place
        var at = order.indexOf(anchor);
        var rest = set.filter(function (l) { return l !== anchor; }).sort(function (a, b) { return layers.indexOf(a) - layers.indexOf(b); });
        Array.prototype.splice.apply(order, [at, 0].concat(rest));
        layers.length = 0; order.forEach(function (l) { layers.push(l); });
        set.forEach(function (l) { l.gid = gid; l.gname = val || 'Group'; });
      }
      if (op === 'ungroup') set.forEach(function (l) { delete l.gid; delete l.gname; });
      if (op === 'vis') { var show = set.some(function (l) { return !l.vis; }); set.forEach(function (l) { l.vis = show; }); }
      if (op === 'lock') { var lk = set.some(function (l) { return !l.lock; }); set.forEach(function (l) { l.lock = lk; }); }
      if (op === 'gname') set.forEach(function (l) { l.gname = String(val || '').trim().slice(0, 40) || l.gname; });
      if (op === 'merge') {
        var order = set.slice().sort(function (a, b) { return layers.indexOf(a) - layers.indexOf(b); }), base = order[0];
        order.slice(1).forEach(function (l) { base.items = base.items.concat(l.items); carry(l, base); layers.splice(layers.indexOf(l), 1); });
        activeId = base.id;
      }
      if (op === 'delete') {
        set.forEach(function (l) { layers.splice(layers.indexOf(l), 1); });
        if (!layers.length) layers.push(newLayer());
        keepTop(set);
        if (!layers.some(function (l) { return l.id === activeId; })) activeId = layers[layers.length - 1].id;
      }
      setSel(null); done('ink');
    };
    // Drag a layer to a new place in the list (index counted from the bottom), into a group or out of one.
    self.moveLayer = function (id, to, gid, gname) {
      var i = layers.findIndex(function (l) { return l.id === id; }); if (i < 0) return;
      var l = layers.splice(i, 1)[0];
      to = Math.max(0, Math.min(layers.length, to));
      layers.splice(to, 0, l);
      if (gid) { l.gid = gid; l.gname = gname || 'Group'; } else { delete l.gid; delete l.gname; }
      setSel(null); done('ink');
    };
    // (3.46) What a layer holds that this version can't show (_xi, _xt) goes with it when layers are merged; the top-level keys
    // (_xt) are never lost when the layer carrying them is deleted.
    function carry(from, to) { if (from._xi && from._xi.length) to._xi = (to._xi || []).concat(from._xi); if (from._xt && !to._xt) to._xt = from._xt; if (from._ab && from._ab.length) to._ab = abFrom(from._ab, (to._ab || []).slice()); }
    function keepTop(gone) {
      var t = null, ab = []; gone.forEach(function (l) { if (l._xt) t = l._xt; abFrom(l._ab, ab); });
      if (t && layers.length && !layers.some(function (l) { return l._xt; })) layers[0]._xt = t;
      if (ab.length && layers.length) { var h = abHost(); h._ab = abFrom(ab, (h._ab || []).slice()); } // (3.52) artboards never go with a deleted layer
    }
    self.layerOp = function (op, id, val) {
      var i = layers.findIndex(function (l) { return l.id === id; }), l = layers[i];
      if (op === 'add') { var nl = newLayer('Layer ' + (layers.length + 1)); var at = i < 0 ? layers.length : i + 1; layers.splice(at, 0, nl); activeId = nl.id; done('ink'); return; }
      if (!l) return;
      if (op === 'active') { activeId = id; setSel(null); return; }
      if (op === 'vis') l.vis = !l.vis;
      if (op === 'lock') l.lock = !l.lock;
      if (op === 'clip') l.clip = !l.clip;
      if (op === 'op') { l.op = val; render(); return; }      // live while sliding; 'opdone' records it
      if (op === 'opdone') l.op = val;
      if (op === 'blend') l.blend = val;
      if (op === 'name') l.name = String(val || '').trim().slice(0, 40) || l.name;
      if (op === 'up' && i < layers.length - 1) { layers.splice(i, 1); layers.splice(i + 1, 0, l); }
      if (op === 'down' && i > 0) { layers.splice(i, 1); layers.splice(i - 1, 0, l); }
      if (op === 'merge' && i > 0) { layers[i - 1].items = layers[i - 1].items.concat(l.items); carry(l, layers[i - 1]); layers.splice(i, 1); activeId = layers[i - 1].id; }
      if (op === 'delete') {
        layers.splice(i, 1);
        if (!layers.length) layers.push(newLayer());
        keepTop([l]);
        if (activeId === id) activeId = layers[Math.max(0, i - 1)].id;
      }
      if (op === 'dup') { var c = JSON.parse(JSON.stringify(l)); delete c._xi; delete c._xt; delete c._ab; c.id = uid('L'); c.name = l.name + ' copy'; c.items.forEach(function (it) { it.id = uid(it.t); }); layers.splice(i + 1, 0, c); activeId = c.id; }
      setSel(null); done('ink');
    };
    render();
  }

  // For moving drawings between notes: shift them, and give items, collectives and layers new ids.
  function shiftAll(layers, dx, dy) { layers.forEach(function (l) { l.items.forEach(function (it) { shiftItem(it, dx, dy); invalidate(it); }); }); }
  function freshIds(layers) {
    var lmap = {}, gmap = {}, imap = {};
    var re = function (it) { inkJSON.delete(it); thumbOk.delete(it); var was = it.id; it.id = uid(it.t || 's'); imap[was] = it.id; delete it.ab; if (it.g) it.g = gmap[it.g] || (gmap[it.g] = uid('g')); if (it.t === 'b') it.k.forEach(re); };
    layers.forEach(function (l) {
      var nid = uid('L'); lmap[l.id] = nid; l.id = nid;
      if (l.gid) l.gid = gmap['L' + l.gid] || (gmap['L' + l.gid] = uid('G'));
      l.items.forEach(re);
    });
    layers.forEach(function (l) { l.items.forEach(function fixL(it) { if (it.t === 'b') it.k.forEach(function (p) { if (p.L) p.L = lmap[p.L] || undefined; fixL(p); }); }); });
    layers.forEach(function (l) { l.items.forEach(function (it) { if (xoOk(it)) it.xo = Object.assign({}, it.xo, { ids: it.xo.ids.map(function (id) { return imap[id] || id; }) }); }); }); // (3.72) Back to text finds its outlines
    layers.forEach(function (l) { l.items.forEach(function (it) { if (it.mi) { if (imap[it.mi]) it.mi = imap[it.mi]; else delete it.mi; } }); }); // (3.65) a mask goes with its shape, or not at all
    return { layers: lmap, groups: gmap };
  }
  function boundsOf(layers) { var all = []; layers.forEach(function (l) { all = all.concat(l.items); }); return unionBox(all); }
  window.QNInk = { grCss: grCss, grOk: grOk, bgCss: bgCss, warm: function (it) { if (it.t === 'b') it.k.forEach(window.QNInk.warm); else itemD(it); }, inkText: inkText, inkPieces: inkPieces, recognize: recognize, pictureAuto: pictureAuto, Engine: Engine, addDefs: addDefs, defs: DEFS, itemSvg: function (it) { return itemSvg(it); }, patternDef: patternDef, widthOf: widthOf, shiftAll: shiftAll, freshIds: freshIds, boundsOf: boundsOf, svgFor: function (layers, prefix, dx, dy, plain) { return markup(layers, prefix, dx, dy, plain); }, normalize: normalize, hasInk: hasInk, toJSON: toJSON, thumb: thumb, BRUSH: BRUSH, BLENDS: BLENDS, newLayer: newLayer,
    _test: { slice: slice, pullHold: pullHold, pullSolid: pullSolid, pullTo: pullTo, pullW: pullW, smooth: smooth, wRel: wRel, wTake: wTake, widthRub: widthRub, widthShape: widthShape, outline: outline, floodOutline: floodOutline, trace: trace, hits: hits, inPoly: inPoly } };
})();
