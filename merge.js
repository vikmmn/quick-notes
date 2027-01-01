// Serendipity (3.36): combining a note changed on two devices. Nothing is lost and nothing is asked.
// Three versions are compared: the shared original (what both devices last had from Drive), mine and theirs.
// - Text boxes, drawing items, layers and connectors are matched by id: added on either side stays; deleted on
//   one side and untouched on the other goes; changed on one side takes that change; edited on one side and
//   deleted on the other stays with the edit (an edit beats a delete).
// - A text box changed on both sides is combined paragraph by paragraph. Paragraphs changed on one side only take
//   that side; the same paragraph rewritten differently on both sides keeps both, each under a small label
//   ("from phone, 24 Nov 06:40").
// - With no shared original (notes from before 3.36), what both versions share counts as the original.
(function () {
  'use strict';

  function canon(v) { // the same value, written the same way whatever the key order
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
        .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function same(a, b) { return canon(a) === canon(b); }
  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  // ---- Lists of paragraphs: a three-way merge (like diff3) ----
  function lcs(a, b) { // pairs [i, j] of equal entries, in order
    var n = a.length, m = b.length, i, j, t = [];
    for (i = 0; i <= n; i++) t.push(new Array(m + 1).fill(0));
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    var out = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push([i, j]); i++; j++; }
      else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
    }
    return out;
  }
  function eqList(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
  // ---- Tables, row by row (3.92.1, #316) ----
  // A row changed, added or deleted on one side takes that side; changed differently on both, both versions of the row stay, one
  // under the other; a row changed on one side and deleted on the other stays. Where the columns or the headings differ in a way
  // that can't be put together, null: both tables are kept whole, as before.
  function cells(row) { return row.trim().replace(/\\\|/g, '\u0001').replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); } // (\\| is a sign in a cell)
  function tableOf(p) {
    var L = String(p).split('\n'); if (L.length < 2 || !/^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(L[1]) || L[1].indexOf('|') < 0) return null;
    if (!L.every(function (l) { return /^\s*\|/.test(l); })) return null;
    return { head: L[0], line: L[1], rows: L.slice(2), n: cells(L[0]).length };
  }
  function tablesIn(list) { var r = []; list.forEach(function (p, i) { if (tableOf(p)) r.push(i); }); return r; }
  function rowPairs(o, a) { // which row of a is which row of o, in order: the same row, or one that still has its first cell or another one
    function like(x, y) { if (x === y) return 5; var p = cells(x), q = cells(y); if (p[0] && p[0] === q[0]) return 3; return p.some(function (c, i) { return c && c === q[i]; }) ? 1 : 0; }
    var n = o.length, m = a.length, t = [], s = [], i, j, r = {};
    for (i = 0; i <= n; i++) t.push(new Array(m + 1).fill(0));
    for (i = n - 1; i >= 0; i--) { s[i] = []; for (j = m - 1; j >= 0; j--) { s[i][j] = like(o[i], a[j]); t[i][j] = Math.max(t[i + 1][j], t[i][j + 1], s[i][j] ? t[i + 1][j + 1] + s[i][j] : 0); } }
    for (i = 0, j = 0; i < n && j < m;) { if (s[i][j] && t[i][j] === t[i + 1][j + 1] + s[i][j]) r[i++] = j++; else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++; }
    return r;
  }
  function mergeTable(op, ap, bp) {
    var o = tableOf(op), a = tableOf(ap), b = tableOf(bp); if (o.n !== a.n || o.n !== b.n) return null;
    function one(k) { return a[k] === b[k] || b[k] === o[k] ? a[k] : a[k] === o[k] ? b[k] : null; }
    var head = one('head'), line = one('line'); if (head == null) return null; if (line == null) line = a.line;
    var A = rowPairs(o.rows, a.rows), B = rowPairs(o.rows, b.rows), out = [], clash = 0, ja = 0, jb = 0;
    function added(ea, eb) { // rows that are new on either side
      var na = a.rows.slice(ja, ea), nb = b.rows.slice(jb, eb), left = na.slice(); out.push.apply(out, na);
      nb.forEach(function (r) { var i = left.indexOf(r); if (i < 0) out.push(r); else left.splice(i, 1); });
    }
    o.rows.forEach(function (r, i) {
      var x = A[i], y = B[i]; added(x == null ? ja : x, y == null ? jb : y);
      var ra = x == null ? null : a.rows[x], rb = y == null ? null : b.rows[y]; if (x != null) ja = x + 1; if (y != null) jb = y + 1;
      if (ra === rb) { if (ra != null) out.push(ra); } else if (ra === r) { if (rb != null) out.push(rb); } else if (rb === r) { if (ra != null) out.push(ra); }
      else { if (ra != null) out.push(ra); if (rb != null) out.push(rb); if (ra != null && rb != null) clash++; }
    });
    added(a.rows.length, b.rows.length);
    return { out: [head, line].concat(out).join('\n'), clash: clash };
  }
  // o: original, a: mine, b: theirs. Returns { out: [...], clash: n }.
  function merge3(o, a, b, labelA, labelB) {
    var ma = {}, mb = {};
    lcs(o, a).forEach(function (p) { ma[p[0]] = p[1]; });
    lcs(o, b).forEach(function (p) { mb[p[0]] = p[1]; });
    var out = [], clash = 0, i = 0, j = 0, k = 0;
    // (3.92.1, #316; Founder OK 30 Dec) A table changed on both sides is combined row by row, the paragraphs round it as always.
    function splitTables(oc, ac, bc) {
      var io = tablesIn(oc), ia = tablesIn(ac), ib = tablesIn(bc); if (!io.length || io.length !== ia.length || io.length !== ib.length) return false;
      var ts = io.map(function (at, n) { return mergeTable(oc[at], ac[ia[n]], bc[ib[n]]); }); if (ts.some(function (t) { return !t; })) return false;
      var po = 0, pa = 0, pb = 0;
      for (var n = 0; n <= io.length; n++) {
        var r = merge3(oc.slice(po, io[n]), ac.slice(pa, ia[n]), bc.slice(pb, ib[n]), labelA, labelB); out.push.apply(out, r.out); clash += r.clash;
        if (n < io.length) { out.push(ts[n].out); clash += ts[n].clash; po = io[n] + 1; pa = ia[n] + 1; pb = ib[n] + 1; }
      }
      return true;
    }
    function chunk(x, ea, eb) {
      var oc = o.slice(i, x), ac = a.slice(j, ea), bc = b.slice(k, eb);
      if (eqList(ac, oc)) out.push.apply(out, bc);
      else if (eqList(bc, oc)) out.push.apply(out, ac);
      else if (eqList(ac, bc)) out.push.apply(out, ac);
      else if (!oc.length) { // both added different paragraphs at the same place: keep both
        out.push.apply(out, ac); out.push.apply(out, bc.filter(function (p) { return ac.indexOf(p) < 0; }));
      } else if (!ac.length) out.push.apply(out, bc); // deleted on mine, changed on theirs: the change stays
      else if (!bc.length) out.push.apply(out, ac);
      else if (splitTables(oc, ac, bc)) return;
      else {
        // Inside a clash, a paragraph one side left as it was and the other deleted is deleted on both.
        var ac2 = ac.filter(function (p) { return !(oc.indexOf(p) > -1 && bc.indexOf(p) < 0); });
        var bc2 = bc.filter(function (p) { return !(oc.indexOf(p) > -1 && ac.indexOf(p) < 0); });
        if (!ac2.length || !bc2.length || eqList(ac2, bc2)) out.push.apply(out, ac2.length ? ac2 : bc2);
        else { clash++; out.push(labelA); out.push.apply(out, ac2); out.push(labelB); out.push.apply(out, bc2); }
      }
    }
    for (var x = 0; x < o.length; x++) {
      if (ma[x] == null || mb[x] == null || ma[x] < j || mb[x] < k) continue;
      chunk(x, ma[x], mb[x]);
      out.push(o[x]); i = x + 1; j = ma[x] + 1; k = mb[x] + 1;
    }
    chunk(o.length, a.length, b.length);
    return { out: out, clash: clash };
  }
  function paras(md) { md = String(md || '').replace(/\s+$/, ''); return md ? md.split(/\n{2,}/) : []; }
  function mergeText(o, a, b, ctx) {
    if (a === b) return a;
    if (o != null) { if (a === o) return b; if (b === o) return a; }
    var pa = paras(a), pb = paras(b);
    var po = o != null ? paras(o) : lcs(pa, pb).map(function (p) { return pa[p[0]]; });
    var r = merge3(po, pa, pb, '*' + ctx.labelA + '*', '*' + ctx.labelB + '*');
    if (r.clash) ctx.clashes += r.clash;
    return r.out.join('\n\n');
  }

  // ---- Objects with ids (text boxes, layers, drawing items, connectors) ----
  // fields: how to merge one object found on both sides that changed on both.
  function mergeById(oList, aList, bList, both, ctx) {
    var O = {}, A = {}, B = {};
    (oList || []).forEach(function (x) { if (x && x.id) O[x.id] = x; });
    (aList || []).forEach(function (x) { if (x && x.id) A[x.id] = x; });
    (bList || []).forEach(function (x) { if (x && x.id) B[x.id] = x; });
    var out = [];
    function one(id) {
      var o = O[id], a = A[id], b = B[id];
      if (a && b) {
        if (same(a, b)) return clone(a);
        if (o && same(a, o)) return clone(b);
        if (o && same(b, o)) return clone(a);
        return both(o, a, b, ctx);
      }
      var x = a || b;
      if (!o) return clone(x); // added on one side
      return same(x, o) ? null : clone(x); // deleted on the other side: gone, unless it was changed here (edit beats delete)
    }
    (aList || []).forEach(function (a) { if (a && a.id) { var r = one(a.id); if (r) out.push(r); } });
    // Theirs only: put each after the thing it followed on their side.
    (bList || []).forEach(function (b, bi) {
      if (!b || !b.id || A[b.id]) return;
      var r = one(b.id);
      if (!r) return;
      var at = -1;
      for (var p = bi - 1; p >= 0 && at < 0; p--) { var prev = bList[p] && bList[p].id; for (var q = 0; q < out.length; q++) if (out[q].id === prev) { at = q; break; } }
      out.splice(at + 1, 0, r);
    });
    return out;
  }
  // A plain object: each field from whichever side changed it; both changed: the newer side.
  function mergeFields(o, a, b, ctx, skip) {
    var r = {}, keys = {};
    [o || {}, a, b].forEach(function (x) { Object.keys(x).forEach(function (k) { keys[k] = 1; }); });
    Object.keys(keys).forEach(function (k) {
      if (skip && skip[k]) return;
      var ov = o ? o[k] : undefined, av = a[k], bv = b[k], v;
      if (same(av, bv)) v = av;
      else if (o && same(av, ov)) v = bv;
      else if (o && same(bv, ov)) v = av;
      else v = ctx.mineNewer ? av : bv;
      if (v !== undefined) r[k] = clone(v);
    });
    return r;
  }
  function mergeBox(o, a, b, ctx) {
    var r = mergeFields(o, a, b, ctx, { md: 1 });
    // (3.95) Results in tables aren't compared: they are worked out again from the combined numbers, or a total would be there twice.
    var T = window.QNTab, sums = !!T && [o, a, b].some(function (x) { return x && T.hasF(x.tb); }), words = function (x) { return sums ? T.mask(x.md || '', x.tb) : x.md || ''; };
    r.md = mergeText(o ? (sums ? words(o) : o.md) : null, words(a), words(b), ctx);
    if (sums) { var u = T.unmask(r.md, r.tb); r.md = u.md; if (u.tb) r.tb = u.tb; else delete r.tb; }
    return r;
  }
  function mergeLayer(o, a, b, ctx) {
    var r = mergeFields(o, a, b, ctx, { items: 1, _ab: 1 });
    r.items = mergeById(o && o.items, a.items, b.items, function (oi, ai, bi) {
      var w = clone(ctx.mineNewer ? ai : bi), A = typeof ai.ow === 'string', B = typeof bi.ow === 'string', O = oi && typeof oi.ow === 'string' ? oi.ow : null;
      // (3.105, Founder OK 1 Jan) a card of another note with words of its own (ow): words typed on either side stay, whichever side moved it last
      if (w.mk === 'note' && (A || B)) { if (A && B) w.ow = mergeText(O, ai.ow, bi.ow, ctx); else { var x = A ? ai.ow : bi.ow; if (x === O) delete w.ow; else w.ow = x; } }
      return w;
    }, ctx);
    // (3.52, #145) Artboards (kept on a layer as _ab) one by one by id: added, moved, resized, renamed or deleted on either side
    // stays; one changed on both sides takes each field from the side that changed it (both changed the same field: the newer).
    if (a._ab || b._ab || (o && o._ab)) { var ab = mergeById(o && o._ab, a._ab, b._ab, function (oa, aa, ba) { return mergeFields(oa, aa, ba, ctx); }, ctx); if (ab.length) r._ab = ab; }
    // (3.87) Guide lines (gl, among the drawing's other keys) one by one by id too: a line added on one side and one moved on the other both stay.
    var gl = function (x) { return x && x._xt && Array.isArray(x._xt.gl) ? x._xt.gl : null; };
    if (gl(a) || gl(b)) { var gs = mergeById(gl(o) || [], gl(a) || [], gl(b) || [], function (oa, aa, ba) { return mergeFields(oa, aa, ba, ctx); }, ctx); r._xt = Object.assign({}, r._xt); if (gs.length) r._xt.gl = gs; else delete r._xt.gl; if (!Object.keys(r._xt).length) delete r._xt; }
    return r;
  }
  function mergeSet(o, a, b) { // labels: what each side added or removed
    o = o || []; a = a || []; b = b || [];
    var out = a.filter(function (x) { return b.indexOf(x) > -1 || o.indexOf(x) < 0; });
    b.forEach(function (x) { if (out.indexOf(x) < 0 && o.indexOf(x) < 0) out.push(x); });
    return out;
  }
  function pick(o, a, b, mineNewer) {
    if (same(a, b)) return clone(a);
    if (o !== undefined && same(a, o)) return clone(b);
    if (o !== undefined && same(b, o)) return clone(a);
    return clone(mineNewer ? a : b);
  }

  // (3.101, #362, Founder OK 31 Dec) Linked duplicates (ld) have the same words. Each copy was combined by itself above, which gives
  // the same words for all of them, but for one: a copy made on one device while the other changed the words still has the old ones.
  // It takes those of the copies both sides had. Should several still differ, their words are put together, so nothing is lost.
  var LDK = ['md', 'ta', 'tb', 'hr', 'au', 'au2'];
  function mergeLinked(list, o, a, b, ctx) {
    var F = {}, inA = {}, inB = {}, O = {};
    list.forEach(function (x) { if (x.ld) (F[x.ld] = F[x.ld] || []).push(x); });
    (a || []).forEach(function (x) { inA[x.id] = 1; }); (b || []).forEach(function (x) { inB[x.id] = 1; }); (o || []).forEach(function (x) { O[x.id] = x; });
    function sig(x) { return canon(LDK.map(function (k) { return x[k] == null ? null : x[k]; })); }
    Object.keys(F).forEach(function (k) {
      var L = F[k], both = L.filter(function (x) { return inA[x.id] && inB[x.id]; }), from = both.length ? both : L, seen = {}, V;
      if (L.length < 2 || L.every(function (x) { return sig(x) === sig(L[0]); })) return;
      V = from.filter(function (x) { var s = sig(x); if (seen[s]) return false; seen[s] = 1; return true; });
      var win = clone(V[0]), base = from.map(function (x) { return O[x.id]; }).filter(Boolean)[0];
      V.slice(1).forEach(function (x) { win.md = mergeText(base ? base.md : null, win.md, x.md, ctx); });
      L.forEach(function (x) { LDK.forEach(function (f) { if (win[f] == null) delete x[f]; else x[f] = clone(win[f]); }); });
    });
  }

  // The note: o (original, may be null), a (mine), b (theirs). Returns the combined fields and how many clashes.
  // opts: { mineNewer, labelA, labelB }
  function mergeNote(o, a, b, opts) {
    var ctx = { mineNewer: !!opts.mineNewer, labelA: opts.labelA, labelB: opts.labelB, clashes: 0 };
    var r = {};
    r.boxes = mergeById(o && o.boxes, a.boxes, b.boxes, mergeBox, ctx);
    mergeLinked(r.boxes, o && o.boxes, a.boxes, b.boxes, ctx);
    if (!r.boxes.length) r.boxes = [{ id: 'b0', x: 0, y: 0, w: null, md: '' }];
    r.ink = mergeById(o && o.ink, a.ink, b.ink, mergeLayer, ctx);
    // An empty layer each side made on its own (every note starts with one): keep one, not two.
    var mineL = {}; (a.ink || []).forEach(function (l) { mineL[l.id] = 1; });
    var kept = r.ink.filter(function (l) { return (l.items && l.items.length) || (l._xi && l._xi.length) || (l._ab && l._ab.length) || mineL[l.id]; });
    r.ink = kept.length ? kept : r.ink.slice(0, 1);
    var ids = {}; r.boxes.forEach(function (x) { ids[x.id] = 1; });
    r.ink.forEach(function (l) { (l._ab || []).forEach(function (x) { if (x && x.id) ids[x.id] = 1; }); }); // (3.63, #238) connectors may join artboards
    r.links = mergeById(o && o.links, a.links, b.links, function (ol, al, bl) { return mergeFields(ol, al, bl, ctx); }, ctx)
      .filter(function (l) { return ids[l.a] && ids[l.b]; });
    // The title: one side's change; both changed: the newer one, and the other one kept as the note's first line.
    var oT = o ? o.title || '' : undefined, aT = a.title || '', bT = b.title || '';
    r.title = pick(oT, aT, bT, ctx.mineNewer);
    var lost = r.title === aT ? bT : aT;
    if (aT !== bT && lost && (o ? lost !== oT : true) && r.title !== lost) {
      var first = r.boxes.slice().sort(function (x, y) { return (x.y - y.y) || (x.x - y.x); })[0];
      first.md = '*' + (r.title === aT ? ctx.labelB : ctx.labelA) + ', title:* ' + lost + (first.md ? '\n\n' + first.md : '');
      ctx.clashes++;
    }
    r.labels = mergeSet(o && o.labels, a.labels, b.labels);
    ['pinned', 'order', 'page'].forEach(function (k) { r[k] = pick(o ? o[k] : undefined, a[k], b[k], ctx.mineNewer); });
    r.updated = String(a.updated || '') > String(b.updated || '') ? a.updated : b.updated;
    r.clashes = ctx.clashes;
    return r;
  }

  window.QNMerge = { mergeNote: mergeNote, mergeText: function (o, a, b, la, lb) { var c = { labelA: la || 'mine', labelB: lb || 'theirs', clashes: 0 }; return mergeText(o, a, b, c); }, merge3: merge3, same: same };
})();
