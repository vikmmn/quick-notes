// Drawing guides (3.24): a ruler, two set squares (45° and 30/60°) and a protractor that sit on the page.
// They are only helpers: the pen can follow their edges (a straight edge, or the protractor's curved rim), and
// they are not saved with the note. One set per open note (the engine makes one with QNGuides.create()).
// Positions are note coordinates; every size that must stay the same on screen is given as "screen px / zoom".
(function () {
  'use strict';

  var CM = 37.8; // one centimetre, in note units at 100% zoom
  var S = 1 / 3;
  var SQ30 = 1 / Math.sqrt(3);

  // The shapes, at size 1, around their own centre (y goes down). poly: outline; edges: pairs of poly indices the pen
  // can follow; rule: edges with marks (from, to, which side is inside); arc: the protractor's rim.
  var SHAPES = {
    ruler: { label: 'Ruler', poly: [[-285, -26], [285, -26], [285, 26], [-285, 26]], edges: [[0, 1], [1, 2], [2, 3], [3, 0]],
      rule: [[[-285, -26], [285, -26], [0, 1]], [[-285, 26], [285, 26], [0, -1], 1]], grip: [285, 26] },
    sq45: { label: 'Set square 45°', poly: [[-330 * S, -330 * S], [330 * (1 - S), -330 * S], [-330 * S, 330 * (1 - S)]], edges: [[0, 1], [1, 2], [2, 0]],
      rule: [[[-330 * S, -330 * S], [330 * (1 - S), -330 * S], [0, 1]], [[-330 * S, -330 * S], [-330 * S, 330 * (1 - S)], [1, 0]]], grip: [330 * (1 - S), -330 * S] },
    sq30: { label: 'Set square 30/60°', poly: [[-380 * S, -380 * SQ30 * S], [380 * (1 - S), -380 * SQ30 * S], [-380 * S, 380 * SQ30 * (1 - S)]], edges: [[0, 1], [1, 2], [2, 0]],
      rule: [[[-380 * S, -380 * SQ30 * S], [380 * (1 - S), -380 * SQ30 * S], [0, 1]], [[-380 * S, -380 * SQ30 * S], [-380 * S, 380 * SQ30 * (1 - S)], [1, 0]]], grip: [380 * (1 - S), -380 * SQ30 * S] },
    prot: { label: 'Protractor', r: 175, poly: null, edges: null, rule: null, grip: [175, 0] }
  };
  // The protractor: a half disc, its flat edge along the bottom, its rim above.
  (function () {
    var r = SHAPES.prot.r, n = 36, rim = [];
    for (var j = 1; j < n; j++) { var b = -Math.PI * j / n; rim.push([r * Math.cos(b), r * Math.sin(b)]); }
    SHAPES.prot.poly = [[-r, 0], [r, 0]].concat(rim); // the flat edge left to right, then the rim from the right end back round
    SHAPES.prot.edges = [[0, 1]];
    SHAPES.prot.dy = -r / 2; // the shape's middle, so it sits in the middle of the screen
  })();

  // (3.28) Direction guides: they don't sit on the page as objects but steer lines. A line drawn while one is on
  // takes the nearest of its directions once it has started (within about 20°): towards a vanishing point, or one of
  // the isometric (30°, 90°, 150°) or square (0°, 90°) directions. A curve that starts off any of them stays free.
  var DIRK = { p1: { label: '1-point perspective', n: 1 }, p2: { label: '2-point perspective', n: 2 }, p3: { label: '3-point perspective', n: 3 },
    iso: { label: 'Isometric', a: [30, 90, 150] }, ortho: { label: 'Square (0° and 90°)', a: [0, 90] } };
  function rot(v, a) { var c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c]; }
  function top(sh) { var m = 0; (sh.poly || []).forEach(function (q) { if (q[1] < m) m = q[1]; }); return m; }
  function inPoly(p, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  function segDist(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function f(n) { return Math.round(n * 100) / 100; }

  function create() {
    var list = []; // {k, x, y, a (radians), s (size)}, the last is in front
    var self = {}, hl = null, badge = null;
    function shape(g) { return SHAPES[g.k]; }
    function toW(g, q) { var r = rot([q[0] * g.s, q[1] * g.s], g.a); return [g.x + r[0], g.y + r[1]]; }
    function toL(g, p) { var r = rot([p[0] - g.x, p[1] - g.y], -g.a); return [r[0] / g.s, r[1] / g.s]; }
    function polyW(g) { return shape(g).poly.map(function (q) { return toW(g, q); }); }

    var dir = null; // the one direction guide: { k, v: [[x, y]…] vanishing points, or { k, x, y } for iso/square }
    self.count = function () { return list.length + (dir ? 1 : 0); };
    self.dirKind = function () { return dir ? dir.k : null; };
    self.has = function (k) { return DIRK[k] ? !!(dir && dir.k === k) : list.some(function (g) { return g.k === k; }); };
    self.kinds = function () { return Object.keys(SHAPES); };
    self.dirKinds = function () { return Object.keys(DIRK); };
    self.label = function (k) { return (SHAPES[k] || DIRK[k]).label; };
    self.clear = function () { list = []; dir = null; hl = null; badge = null; mir = null; };
    // (3.85) The mirror line: what is drawn on one side shows on the other too (ink.js, "Mirror"). { x, y: its middle, a: its
    // direction (radians), n: 2 or 4 sides }. One per open note; like the other guides it is not saved with the note.
    var mir = null, MARM = 190; // MARM: how far its two handles sit from its middle, in screen px
    self.mirror = function () { return mir; };
    self.mirrorSet = function (c, n) { // c: the middle of the screen, and the turn that is straight on it; n 0 takes it away
      if (!n) { mir = null; badge = null; return; }
      if (mir) mir.n = n; else mir = { x: c[0], y: c[1], a: (c[2] || 0) - Math.PI / 2, n: n };
    };
    function mirAt(d) { return [mir.x + Math.cos(mir.a) * d, mir.y + Math.sin(mir.a) * d]; }
    self.mirrorFoot = function (k) { return mir ? mirAt(-MARM * k) : null; }; // the handle that moves it
    self.mirrorHit = function (p, k, any) { // k: page units per screen px; any: the line itself counts too (the Guides tool)
      if (!mir) return null;
      var up = mirAt(MARM * k), dn = mirAt(-MARM * k), m = null;
      if (Math.hypot(p[0] - up[0], p[1] - up[1]) < 20 * k) m = 'rot';
      else if (Math.hypot(p[0] - dn[0], p[1] - dn[1]) < 20 * k) m = 'move';
      else if (any) {
        var dx = p[0] - mir.x, dy = p[1] - mir.y, c = Math.cos(mir.a), s = Math.sin(mir.a);
        if (Math.abs(dx * s - dy * c) < 12 * k || (mir.n === 4 && Math.abs(dx * c + dy * s) < 12 * k)) m = 'move';
      }
      return m && { mir: m, p0: [p[0], p[1]], x0: mir.x, y0: mir.y };
    };
    // The maps from what is drawn to its copies, as canvas / SVG matrices [a, b, c, d, e, f].
    self.mirrorMaps = function () {
      if (!mir) return [];
      var flip = function (a) { var c = Math.cos(2 * a), s = Math.sin(2 * a); return [c, s, s, -c, mir.x - c * mir.x - s * mir.y, mir.y - s * mir.x + c * mir.y]; };
      var out = [flip(mir.a)]; if (mir.n === 4) out.push(flip(mir.a + Math.PI / 2), [-1, 0, 0, -1, 2 * mir.x, 2 * mir.y]);
      return out;
    };
    function mirSvg(Z, M) {
      var k = 1 / Z, L = 60000, h = '', ns = ' vector-effect="non-scaling-stroke"', up = mirAt(MARM * k), dn = mirAt(-MARM * k), deg = mir.a * 180 / Math.PI;
      for (var i = 0; i < mir.n / 2; i++) {
        var c = Math.cos(mir.a + i * Math.PI / 2), s = Math.sin(mir.a + i * Math.PI / 2);
        h += '<line x1="' + f(mir.x + M - c * L) + '" y1="' + f(mir.y + M - s * L) + '" x2="' + f(mir.x + M + c * L) + '" y2="' + f(mir.y + M + s * L) + '" stroke="var(--accent)" stroke-width="1.8" stroke-dasharray="9 7" stroke-opacity="' + (i ? '.6' : '.9') + '"' + ns + '/>';
      }
      h += '<circle cx="' + f(up[0] + M) + '" cy="' + f(up[1] + M) + '" r="' + f(10 * k) + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + f(2.4 * k) + '"/>' +
        '<g transform="translate(' + f(dn[0] + M) + ' ' + f(dn[1] + M) + ') rotate(' + f(deg + 90) + ') scale(' + k + ')"><rect x="-15" y="-11" width="30" height="22" rx="11" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.4"/>' +
        '<path d="M-4 -4l-4 4 4 4M4 -4l4 4-4 4" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>';
      if (badge && badge.mir) { var dg = Math.round((((mir.a * 180 / Math.PI + 90) % 180) + 180) % 180 * 10) / 10; h += '<text x="' + f(up[0] + M + 16 * k) + '" y="' + f(up[1] + M + 4 * k) + '" font-size="' + f(13 * k) + '" fill="var(--ink)" font-weight="600">' + dg + '°</text>'; }
      return h;
    }
    // Put one on the page (c: the middle of what is on screen), or take it away if it is already there.
    self.toggle = function (k, c, a) {
      if (DIRK[k]) { // one at a time: picking another replaces it; picking the same takes it away
        if (dir && dir.k === k) { dir = null; return false; }
        var u = c[3] || 1; // screen px in note units
        if (k === 'p1') dir = { k: k, v: [[c[0], c[1] - 120 * u]] };
        else if (k === 'p2') dir = { k: k, v: [[c[0] - 360 * u, c[1] - 120 * u], [c[0] + 360 * u, c[1] - 120 * u]] };
        else if (k === 'p3') dir = { k: k, v: [[c[0] - 360 * u, c[1] - 160 * u], [c[0] + 360 * u, c[1] - 160 * u], [c[0], c[1] + 520 * u]] };
        else dir = { k: k, x: c[0], y: c[1] };
        return true;
      }
      for (var i = 0; i < list.length; i++) if (list[i].k === k) { list.splice(i, 1); return false; }
      var sh = SHAPES[k], n = list.length;
      list.push({ k: k, x: c[0] + n * 24, y: c[1] - (sh.dy || 0) + n * 24, a: a || 0, s: 1 });
      return true;
    };

    // What is under the pen: its turning knob, its size handle, or the guide itself.
    function knob(g, k) { var r = rot([0, top(shape(g)) * g.s - 36 * k], g.a); return [g.x + r[0], g.y + r[1]]; } // 36 screen px above its top edge
    function grip(g) { return toW(g, shape(g).grip); }
    self.hit = function (p, tol) {
      if (dir) {
        var pts = dir.v || [[dir.x, dir.y]];
        for (var q = 0; q < pts.length; q++) if (Math.hypot(p[0] - pts[q][0], p[1] - pts[q][1]) < tol * 1.2) return { dirv: q, p0: [p[0], p[1]], v0: pts.map(function (z) { return z.slice(); }) };
      }
      for (var i = list.length - 1; i >= 0; i--) {
        var g = list[i], kn = knob(g, tol / 18), gp = grip(g), mode = null;
        if (Math.hypot(p[0] - kn[0], p[1] - kn[1]) < tol) mode = 'rot';
        else if (Math.hypot(p[0] - gp[0], p[1] - gp[1]) < tol) mode = 'size';
        else {
          var pw = polyW(g), near = false;
          for (var j = 0; j < pw.length; j++) if (segDist(p, pw[j], pw[(j + 1) % pw.length]) < tol * 0.6) { near = true; break; }
          if (near || inPoly(p, pw)) mode = 'move';
        }
        if (mode) { list.push(list.splice(i, 1)[0]); return { g: g, mode: mode, p0: [p[0], p[1]], x0: g.x, y0: g.y, a0: g.a, s0: g.s, r0: Math.atan2(p[1] - g.y, p[0] - g.x), d0: Math.max(1, Math.hypot(p[0] - g.x, p[1] - g.y)) }; }
      }
      return null;
    };
    self.drag = function (h, p) {
      if (h.mir) {
        if (!mir) return;
        if (h.mir === 'move') { mir.x = h.x0 + p[0] - h.p0[0]; mir.y = h.y0 + p[1] - h.p0[1]; return; }
        var ma = Math.atan2(p[1] - mir.y, p[0] - mir.x), ms = Math.PI / 12, mn = Math.round(ma / ms) * ms; // catches every 15°, as the other guides do
        mir.a = Math.abs(ma - mn) < Math.PI / 72 ? mn : ma; badge = { mir: 1 }; return;
      }
      if (h.dirv != null) { // a vanishing point (or the grid's anchor): 1- and 2-point keep the horizon level
        var dx = p[0] - h.p0[0], dy = p[1] - h.p0[1];
        if (!dir.v) { dir.x = h.v0[0][0] + dx; dir.y = h.v0[0][1] + dy; return; }
        dir.v[h.dirv] = [h.v0[h.dirv][0] + dx, h.v0[h.dirv][1] + dy];
        if (h.dirv < 2) for (var j = 0; j < Math.min(2, dir.v.length); j++) dir.v[j][1] = h.v0[j][1] + dy;
        return;
      }
      var g = h.g;
      if (h.mode === 'move') { g.x = h.x0 + p[0] - h.p0[0]; g.y = h.y0 + p[1] - h.p0[1]; }
      else if (h.mode === 'size') { g.s = Math.max(0.4, Math.min(3, h.s0 * Math.hypot(p[0] - g.x, p[1] - g.y) / h.d0)); }
      else {
        var a = h.a0 + Math.atan2(p[1] - g.y, p[0] - g.x) - h.r0, step = Math.PI / 12, nearest = Math.round(a / step) * step; // sticks at every 15°
        if (Math.abs(a - nearest) < Math.PI / 72) a = nearest;
        g.a = a; badge = { g: g };
      }
    };
    self.end = function () { badge = null; };

    // Where the pen would snap: the nearest edge of any guide within tol. A straight edge or the protractor's rim.
    self.snap = function (p, tol) {
      var best = null;
      list.forEach(function (g, gi) {
        var sh = shape(g);
        sh.edges.forEach(function (e, ei) {
          var a = toW(g, sh.poly[e[0]]), b = toW(g, sh.poly[e[1]]), d = segDist(p, a, b);
          if (d < tol && (!best || d < best.d)) best = { t: 'l', a: a, b: b, d: d, gi: gi, ei: ei };
        });
        if (g.k === 'prot') {
          var l = toL(g, p), r = SHAPES.prot.r, dd = Math.abs(Math.hypot(l[0], l[1]) - r) * g.s;
          if (dd < tol && l[1] < 6 && (!best || dd < best.d)) best = { t: 'a', c: [g.x, g.y], r: r * g.s, g: g, d: dd, gi: gi };
        }
      });
      return best;
    };
    // The directions a line starting at p may take (angles in radians), or null with no direction guide on.
    self.dirs = function (p) {
      if (!dir) return null;
      if (!dir.v) return DIRK[dir.k].a.map(function (d) { return -d * Math.PI / 180; });
      var out = dir.v.map(function (v) { return Math.atan2(v[1] - p[1], v[0] - p[0]); });
      if (dir.k === 'p1') out.push(0, Math.PI / 2); // 1-point: also level and upright
      if (dir.k === 'p2') out.push(Math.PI / 2); // 2-point: also upright
      return out;
    };
    // A line that has started (from a to b): the direction it locks to, if one is near enough.
    self.dirLock = function (a, b) {
      var ds = self.dirs(a); if (!ds) return null;
      var m = Math.atan2(b[1] - a[1], b[0] - a[0]), best = null;
      ds.forEach(function (d) {
        var diff = Math.abs(((m - d) % Math.PI + Math.PI * 1.5) % Math.PI - Math.PI / 2); // the same line either way along it
        if (diff < Math.PI / 9 && (!best || diff < best.diff)) best = { diff: diff, d: d };
      });
      return best ? { t: 'r', a: [a[0], a[1]], u: [Math.cos(best.d), Math.sin(best.d)] } : null;
    };
    self.follow = function (lock, q) {
      if (lock.t === 'r') { var t0 = (q[0] - lock.a[0]) * lock.u[0] + (q[1] - lock.a[1]) * lock.u[1]; return [lock.a[0] + t0 * lock.u[0], lock.a[1] + t0 * lock.u[1]]; }
      if (lock.t === 'l') {
        var dx = lock.b[0] - lock.a[0], dy = lock.b[1] - lock.a[1], l2 = dx * dx + dy * dy, t = l2 ? ((q[0] - lock.a[0]) * dx + (q[1] - lock.a[1]) * dy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        return [lock.a[0] + t * dx, lock.a[1] + t * dy];
      }
      var l = rot([q[0] - lock.c[0], q[1] - lock.c[1]], -lock.g.a), th = Math.atan2(l[1], l[0]);
      if (th > 0) th = l[0] < 0 ? -Math.PI : 0; // below the flat edge: the nearest end of the rim
      var w = rot([lock.r * Math.cos(th), lock.r * Math.sin(th)], lock.g.a);
      return [lock.c[0] + w[0], lock.c[1] + w[1]];
    };
    var ray = null;
    self.highlight = function (lock) { ray = lock && lock.t === 'r' ? lock : null; hl = lock && lock.t !== 'r' ? { gi: lock.gi, ei: lock.ei, arc: lock.t === 'a' } : null; };

    // How they look: drawn in the note's overlay (M: the margin the overlay has around the note).
    function dirSvg(Z, M) {
      var k = 1 / Z, h = '', ns = ' vector-effect="non-scaling-stroke"', L = 60000;
      if (dir.v) {
        if (dir.k !== 'p3' || true) { // the horizon through the first two points (or the one point)
          var h0 = dir.v[0], h1 = dir.v[1] || [h0[0] + 1, h0[1]], an = Math.atan2(h1[1] - h0[1], h1[0] - h0[0]);
          h += '<line x1="' + f(h0[0] + M - Math.cos(an) * L) + '" y1="' + f(h0[1] + M - Math.sin(an) * L) + '" x2="' + f(h0[0] + M + Math.cos(an) * L) + '" y2="' + f(h0[1] + M + Math.sin(an) * L) + '" stroke="var(--accent)" stroke-opacity=".55" stroke-width="1.2"' + ns + '/>';
        }
        dir.v.forEach(function (v) { // a fan of lines from each vanishing point
          for (var d = 0; d < 360; d += 7.5) {
            var r = d * Math.PI / 180;
            h += '<line x1="' + f(v[0] + M) + '" y1="' + f(v[1] + M) + '" x2="' + f(v[0] + M + Math.cos(r) * L) + '" y2="' + f(v[1] + M + Math.sin(r) * L) + '" stroke="var(--accent)" stroke-opacity=".16" stroke-width="1"' + ns + '/>';
          }
        });
      } else { // an isometric or square grid, as repeating lines around its anchor
        var sp = 48;
        DIRK[dir.k].a.forEach(function (deg, i) {
          var id = 'qn-dg' + i;
          h += '<defs><pattern id="' + id + '" patternUnits="userSpaceOnUse" width="' + sp + '" height="' + sp + '" patternTransform="translate(' + f(dir.x + M) + ' ' + f(dir.y + M) + ') rotate(' + (-deg) + ')">' +
            '<line x1="0" y1="0" x2="' + sp + '" y2="0" stroke="var(--accent)" stroke-opacity=".22" stroke-width="' + f(k) + '"/></pattern></defs>' +
            '<rect x="' + f(dir.x + M - 20000) + '" y="' + f(dir.y + M - 20000) + '" width="40000" height="40000" fill="url(#' + id + ')" pointer-events="none"/>';
        });
      }
      (dir.v || [[dir.x, dir.y]]).forEach(function (v) { // the handles, the same size at any zoom
        h += '<circle cx="' + f(v[0] + M) + '" cy="' + f(v[1] + M) + '" r="' + f(10 * k) + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + f(2.4 * k) + '"/>' +
          '<circle cx="' + f(v[0] + M) + '" cy="' + f(v[1] + M) + '" r="' + f(3 * k) + '" fill="var(--accent)"/>';
      });
      if (ray) h += '<line x1="' + f(ray.a[0] + M - ray.u[0] * L) + '" y1="' + f(ray.a[1] + M - ray.u[1] * L) + '" x2="' + f(ray.a[0] + M + ray.u[0] * L) + '" y2="' + f(ray.a[1] + M + ray.u[1] * L) + '" stroke="var(--accent)" stroke-opacity=".7" stroke-width="1.6"' + ns + '/>';
      return h;
    }
    self.svg = function (Z, M) {
      var pre = (dir ? dirSvg(Z, M) : '') + (mir ? mirSvg(Z, M) : '');
      if (!list.length) return pre;
      var k = 1 / Z, h = pre, ns = ' vector-effect="non-scaling-stroke"';
      list.forEach(function (g, gi) {
        var sh = shape(g), deg = g.a * 180 / Math.PI, tf = 'translate(' + f(g.x + M) + ' ' + f(g.y + M) + ') rotate(' + f(deg) + ') scale(' + g.s + ')', body = '';
        if (g.k === 'prot') {
          var r = sh.r;
          body += '<path d="M' + -r + ' 0A' + r + ' ' + r + ' 0 0 1 ' + r + ' 0Z" fill="var(--accent)" fill-opacity=".1" stroke="var(--accent)" stroke-width="1.4"' + ns + '/>';
          var inner = r * 0.62;
          body += '<path d="M' + -inner + ' 0A' + inner + ' ' + inner + ' 0 0 1 ' + inner + ' 0" fill="none" stroke="var(--accent)" stroke-opacity=".4" stroke-width="1"' + ns + '/>';
          for (var d = 0; d <= 180; d += 5) {
            var a = -d * Math.PI / 180, long = d % 10 === 0, l1 = long ? 14 : 8, c = Math.cos(a), s = Math.sin(a);
            body += '<line x1="' + f(r * c) + '" y1="' + f(r * s) + '" x2="' + f((r - l1) * c) + '" y2="' + f((r - l1) * s) + '" stroke="var(--ink)" stroke-opacity=".7" stroke-width="1"' + ns + '/>';
            if (d % 30 === 0) body += '<text x="' + f((r - 28) * c) + '" y="' + f((r - 28) * s + 3) + '" font-size="10" text-anchor="middle" fill="var(--ink)" fill-opacity=".8">' + d + '</text>';
          }
          body += '<line x1="0" y1="-6" x2="0" y2="6" stroke="var(--accent)" stroke-width="1.4"' + ns + '/><line x1="-6" y1="0" x2="6" y2="0" stroke="var(--accent)" stroke-width="1.4"' + ns + '/>';
        } else {
          body += '<path d="M' + sh.poly.map(function (q) { return f(q[0]) + ' ' + f(q[1]); }).join('L') + 'Z" fill="var(--accent)" fill-opacity=".1" stroke="var(--accent)" stroke-width="1.4"' + ns + '/>';
          sh.rule.forEach(function (ru) {
            var a0 = ru[0], b0 = ru[1], n = ru[2], len = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]), ux = (b0[0] - a0[0]) / len, uy = (b0[1] - a0[1]) / len;
            for (var m = 0; m * CM / 10 <= len; m++) {
              var cm = m % 10 === 0, half = m % 5 === 0, tl = cm ? 12 : half ? 8 : 5;
              if (!cm && !half && Z < 0.7) continue;
              var px = a0[0] + ux * m * CM / 10, py = a0[1] + uy * m * CM / 10;
              body += '<line x1="' + f(px) + '" y1="' + f(py) + '" x2="' + f(px + n[0] * tl) + '" y2="' + f(py + n[1] * tl) + '" stroke="var(--ink)" stroke-opacity=".7" stroke-width="1"' + ns + '/>';
              if (cm && m > 0 && !ru[3]) body += '<text x="' + f(px + n[0] * 22) + '" y="' + f(py + n[1] * 22 + 3) + '" font-size="9" text-anchor="middle" fill="var(--ink)" fill-opacity=".8">' + (m / 10) + '</text>';
            }
          });
        }
        if (hl && hl.gi === gi) {
          if (hl.arc) { var rr = sh.r; body += '<path d="M' + -rr + ' 0A' + rr + ' ' + rr + ' 0 0 1 ' + rr + ' 0" fill="none" stroke="var(--accent)" stroke-width="3.2"' + ns + '/>'; }
          else { var e = sh.edges[hl.ei], pa = sh.poly[e[0]], pb = sh.poly[e[1]]; body += '<line x1="' + f(pa[0]) + '" y1="' + f(pa[1]) + '" x2="' + f(pb[0]) + '" y2="' + f(pb[1]) + '" stroke="var(--accent)" stroke-width="3.2"' + ns + '/>'; }
        }
        h += '<g transform="' + tf + '">' + body + '</g>';
        // The knob (turn) and the corner (size), the same size at any zoom
        var kn = knob(g, k), gp = grip(g), base = toW(g, [0, top(sh)]);
        h += '<line x1="' + f(base[0] + M) + '" y1="' + f(base[1] + M) + '" x2="' + f(kn[0] + M) + '" y2="' + f(kn[1] + M) + '" stroke="var(--accent)" stroke-width="' + f(1.4 * k) + '"/>' +
          '<circle cx="' + f(kn[0] + M) + '" cy="' + f(kn[1] + M) + '" r="' + f(8 * k) + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + f(2 * k) + '"/>' +
          '<rect x="' + f(gp[0] + M - 8 * k) + '" y="' + f(gp[1] + M - 8 * k) + '" width="' + f(16 * k) + '" height="' + f(16 * k) + '" rx="' + f(3 * k) + '" fill="var(--surface)" stroke="var(--accent)" stroke-width="' + f(1.6 * k) + '"/>';
        if (badge && badge.g === g) {
          var dg = Math.round(((g.a * 180 / Math.PI) % 360 + 360) % 360 * 10) / 10;
          h += '<text x="' + f(kn[0] + M + 14 * k) + '" y="' + f(kn[1] + M + 4 * k) + '" font-size="' + f(13 * k) + '" fill="var(--ink)" font-weight="600">' + dg + '°</text>';
        }
      });
      return h;
    };
    return self;
  }

  window.QNGuides = { create: create };
})();
