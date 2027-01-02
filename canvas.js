// Serendipity: the note canvas. Text boxes (rich text, saved as Markdown) and ink, placed anywhere.
// The page starts like Keep: one text box at the top left. Double-tap empty space for another text box,
// draw with the pen (an S Pen draws without switching tools), and move things with the Move tool.
// ---- Tables and lines (3.95, #315, #317) ----
// What a table works out, how it looks, and changing its rows and columns. In the note file a table stays a Markdown table and each
// result an ordinary number in it; the look and the sums are kept beside it, in the text box's tb (and hr for --- lines):
//   tb: [{ i: which table, m: a mark of its heading row, l: look, c: [[row, a mark of its first cell, column, { b: colour, f: sum }]] }]
//   hr: [[which line, a mark of the words before it, { k, c, w, s }]]
// The marks find a row again after a merge or a change in another app; where one can't be found its sum is left out, never put in a guess.
window.QNTab = (function () {
  'use strict';
  var ALIAS = { AVG: 'AVERAGE', MULTIPLY: 'PRODUCT', TOTAL: 'SUM' }, WHERE = { ABOVE: 1, LEFT: 1, COLUMN: 1, ROW: 1 }, FNS = { SUM: 1, AVERAGE: 1, MIN: 1, MAX: 1, PRODUCT: 1, COUNT: 1, ROUND: 1 };
  function col(c) { var s = ''; for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s; }
  function colNo(s) { var n = 0; s.toUpperCase().split('').forEach(function (x) { n = n * 26 + x.charCodeAt(0) - 64; }); return n - 1; }
  function bad(m) { var e = new Error(m); e.qn = m; return e; }

  // ---- Numbers as people write them: 1,200 · 1,20,000 · ₹1,200.50 · Rs. 500/- · 1.5% · (300) ----
  function num(t) {
    t = String(t || '').replace(/[\u00a0\s]+/g, ' ').trim(); var neg = /^\((.*)\)$/.exec(t); if (neg) t = neg[1].trim();
    var m = /^([-\u2212+]?)\s*((?:[\u20b9$\u20ac\u00a3\u00a5]|Rs\.?|INR)\s?)?([-\u2212]?)(\d[\d,]*(?:\.\d+)?|\.\d+)\s?(%)?(?:\/-)?$/i.exec(t); if (!m) return null;
    var ip = m[4].split('.')[0]; if (ip.indexOf(',') >= 0 && !/^\d{1,3}(,\d{2,3})+$/.test(ip)) return null;
    var n = parseFloat(m[4].replace(/,/g, '')); if (/[-\u2212]/.test(m[1] + m[3]) || neg) n = -n;
    return { n: m[5] ? n / 100 : n, pct: !!m[5], cur: m[2] || '', grp: ip.indexOf(',') < 0 ? '' : /^\d{1,2}(,\d\d)*,\d{3}$/.test(ip) && ip.split(',').length > 2 ? 'in' : 'any', dec: (m[4].split('.')[1] || '').length };
  }
  function group(s, how) { return how === 'in' ? s.replace(/(\d)(?=(\d\d)+\d{3}$)/g, '$1,').replace(/(\d)(\d{3})$/, '$1,$2') : s.replace(/(\d)(?=(\d{3})+$)/g, '$1,'); }
  function show(v) { // a result, written like the numbers it came from
    if (v.bl) return ''; var n = v.pct ? v.n * 100 : v.n; if (!isFinite(n)) throw bad('That can\u2019t be worked out (a division by nothing?)');
    var a = Math.abs(n), d = v.fix ? Math.min(v.dec || 0, 6) : a && a < 1 ? 4 : 2, s = (Math.round((a + a * 1e-15) * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
    if (!v.fix && d && !(v.dec === 2 && !/\.00$/.test(s) && d === 2)) s = s.replace(/\.?0+$/, '');
    var p = s.split('.'); if (v.grp) p[0] = group(p[0], v.grp); s = p.join('.');
    return (n < 0 && /[1-9]/.test(s) ? '-' : '') + (v.cur || '') + s + (v.pct ? '%' : '');
  }

  // ---- Reading a sum ----
  function lex(f) {
    var o = [], i = 0, st = [], m, s; f = String(f || '');
    while (i < f.length) {
      s = f.slice(i); if ((m = /^\s+/.exec(s))) { i += m[0].length; continue; }
      if ((m = /^(\$?)([A-Za-z]{1,2})(\$?)(\d{1,3})(?![A-Za-z0-9.])/.exec(s)) && +m[4] > 0) o.push({ t: 'ref', c: colNo(m[2]), r: +m[4] - 1, ac: m[1], ar: m[3] });
      else if ((m = /^#/.exec(s))) o.push({ t: 'gone' });
      else if ((m = (st.indexOf('f') < 0 ? /^(?:\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)/ : /^(?:\d+(?:\.\d+)?|\.\d+)/).exec(s))) o.push({ t: 'num', s: m[0].replace(/,/g, '') });
      else if ((m = /^[A-Za-z]+/.exec(s))) { var N = m[0].toUpperCase(); N = ALIAS[N] || N; if (N === 'OF') o.push({ t: 'op', s: '*' }); else if (FNS[N] || WHERE[N]) o.push({ t: 'name', s: N }); else return null; }
      else if ((m = /^[\u20b9$\u20ac\u00a3]/.exec(s))) { i += 1; continue; }
      else if ((m = /^[-+*\/%(),;:\u00d7\u00f7\u2212\u2013]/.exec(s))) {
        var c = { '\u00d7': '*', '\u00f7': '/', '\u2212': '-', '\u2013': '-', ';': ',' }[m[0]] || m[0], l = o[o.length - 1];
        if (c === '(') st.push(l && l.t === 'name' ? 'f' : 'p'); if (c === ')') { if (!st.length) return null; st.pop(); } o.push({ t: 'op', s: c });
      } else return null;
      i += m[0].length;
    }
    while (st.length) { st.pop(); o.push({ t: 'op', s: ')' }); } // brackets left open are closed
    return o;
  }
  function print(tk) { return tk.map(function (x) { return x.t === 'ref' ? x.ac + col(x.c) + x.ar + (x.r + 1) : x.t === 'gone' ? '#' : x.s; }).join(''); }
  var asts = {};
  function parse(f) {
    if (f in asts) return asts[f]; var tk = lex(f), i = 0, r = null;
    function is(s) { return tk[i] && tk[i].t === 'op' && tk[i].s === s; }
    function need(s) { if (!is(s)) throw bad('?'); i++; }
    function expr() { var a = term(); while (is('+') || is('-')) { var o = tk[i++].s; a = { t: 'b', o: o, a: a, b: term() }; } return a; }
    function term() { var a = unary(); while (is('*') || is('/')) { var o = tk[i++].s; a = { t: 'b', o: o, a: a, b: unary() }; } return a; }
    function unary() { if (is('-')) { i++; return { t: 'u', a: unary() }; } if (is('+')) { i++; return unary(); } var a = prim(); while (is('%')) { i++; a = { t: 'p', a: a }; } return a; }
    function ref() { var a = tk[i++]; if (is(':')) { i++; var b = tk[i++]; if (!b || b.t !== 'ref') throw bad('?'); return { t: 'g', r1: Math.min(a.r, b.r), r2: Math.max(a.r, b.r), c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c) }; } return { t: 'r', r: a.r, c: a.c }; }
    function prim() {
      var x = tk[i]; if (!x) throw bad('?');
      if (x.t === 'num') { i++; return { t: 'n', n: +x.s, d: (x.s.split('.')[1] || '').length }; }
      if (x.t === 'gone') { i++; return { t: 'x' }; }
      if (x.t === 'ref') { var q = ref(); if (q.t === 'g') throw bad('?'); return q; }
      if (x.t === 'name' && FNS[x.s]) { i++; need('('); var a = []; while (!is(')')) { var y = tk[i]; if (!y) throw bad('?'); if (y.t === 'name' && WHERE[y.s]) { i++; a.push({ t: 'k', k: y.s }); } else if (y.t === 'ref' && tk[i + 1] && tk[i + 1].s === ':') a.push(ref()); else a.push(expr()); if (is(',')) i++; else if (!is(')')) throw bad('?'); } i++; if (!a.length) throw bad('?'); return { t: 'f', n: x.s, a: a }; }
      if (is('(')) { i++; var e = expr(); need(')'); return e; }
      throw bad('?');
    }
    if (tk && tk.length) try { r = expr(); if (i < tk.length) r = null; } catch (e) { if (!e.qn) throw e; }
    return (asts[f] = r);
  }
  function norm(f) { var tk = lex(String(f || '').replace(/^\s*=/, '')), s = tk && print(tk); return s && parse(s) ? s : null; } // as it is kept; null: not a sum
  function walk(a, fn) { if (!a) return; fn(a); if (a.a && a.a.length) a.a.forEach(function (x) { walk(x, fn); }); else if (a.a) walk(a.a, fn); if (a.b) walk(a.b, fn); }
  function runs(f, way) { var hit = false; walk(parse(f || ''), function (x) { if (x.t === 'k' && (way === 'v' ? /ABOVE|COLUMN/ : /LEFT|ROW/).test(x.k)) hit = true; }); return hit; } // sums up a column (v) or a row (h)
  function ownRow(f, r) { var ok = true; walk(parse(f || ''), function (x) { if (x.t === 'x' || x.t === 'r' && x.r !== r || x.t === 'g' && (x.r1 !== r || x.r2 !== r) || x.t === 'k' && /ABOVE|COLUMN/.test(x.k)) ok = false; }); return ok; }
  function nice(f) { return String(f || '').replace(/\*/g, ' \u00d7 ').replace(/\//g, ' \u00f7 ').replace(/([^(,])([-+])/g, '$1 $2 ').replace(/ - /g, ' \u2212 ').replace(/% \u00d7 /g, '% of ').replace(/\((ABOVE|LEFT|COLUMN|ROW)\)/g, function (m, k) { return { ABOVE: ' of the numbers above', LEFT: ' of the numbers at the left', COLUMN: ' of the column', ROW: ' of the row' }[k]; }).replace(/[A-Z]{3,}/g, function (w) { return w[0] + w.slice(1).toLowerCase(); }); }

  // ---- Working it out. g: rows of cells { t: words, h: heading, f: sum } ----
  function mix(a, b, o) {
    var v = { cur: a.cur || b.cur || '', grp: a.grp === 'in' || b.grp === 'in' ? 'in' : a.grp || b.grp || '', dec: 0, fix: false, pct: false }, dc = function (x) { return (x.dec || 0) + (x.pct && !v.pct ? 2 : 0); };
    if (o === '+' || o === '-') { v.n = o === '+' ? a.n + b.n : a.n - b.n; v.pct = (a.pct || a.bl) && (b.pct || b.bl) && !(a.bl && b.bl); v.dec = Math.max(dc(a), dc(b)); v.fix = a.fix !== false && b.fix !== false; }
    else if (o === '*') { v.n = a.n * b.n; v.pct = !!(a.pct && b.pct); v.dec = Math.max(a.dec || 0, b.dec || 0); }
    else { v.n = a.n / b.n; if (b.cur) v.cur = ''; }
    return v;
  }
  function book(g) {
    var memo = {}, B = { used: null };
    function at(r, c) {
      var x = g[r] && g[r][c]; if (!x) throw bad('There is no cell ' + col(c) + (r + 1));
      if (x.f) { var q = B.val(r, c); if (q.er) throw bad(col(c) + (r + 1) + ' could not be worked out'); return q.v; }
      var t = x.t.trim(); if (!t) return { n: 0, bl: true }; var v = num(t); return v || { tx: true, r: r, c: c };
    }
    function ev(a, r, c, k) { // k: counts what was used
      function one(rr, cc) { var v = at(rr, cc); k.refs++; if (!v.bl) k.full++; if (B.used) B.used.push([rr, cc]); return v; }
      if (a.t === 'n') return { n: a.n, dec: a.d };
      if (a.t === 'x') throw bad('A cell it used is gone');
      if (a.t === 'r') { var v = one(a.r, a.c); if (v.tx) throw bad(col(a.c) + (a.r + 1) + ' is not a number'); return v; }
      if (a.t === 'u') { var u = ev(a.a, r, c, k); return Object.assign({}, u, { n: -u.n }); }
      if (a.t === 'p') { var p = ev(a.a, r, c, k); return p.pct ? p : Object.assign({}, p, { n: p.n / 100, pct: true, cur: '' }); }
      if (a.t === 'b') return mix(ev(a.a, r, c, k), ev(a.b, r, c, k), a.o);
      var L = [], add = function (rr, cc) { if (rr === r && cc === c) return; var y = g[rr] && g[rr][cc]; if (!y) return; var v = at(rr, cc); k.refs++; if (v.tx || v.bl) return; k.full++; if (B.used) B.used.push([rr, cc]); L.push(v); };
      if (a.n === 'ROUND') { var z = ev(a.a[0], r, c, k), d = a.a[1] ? Math.max(0, Math.min(6, Math.round(ev(a.a[1], r, c, k).n))) : 0, m = Math.pow(10, d + (z.pct ? 2 : 0)); return Object.assign({}, z, { n: Math.round(z.n * m) / m, dec: d, fix: true }); }
      a.a.forEach(function (x) {
        var i, j; if (x.t === 'g') { for (i = x.r1; i <= x.r2; i++) for (j = x.c1; j <= x.c2; j++) add(i, j); }
        else if (x.t === 'r') add(x.r, x.c);
        else if (x.t === 'k') { // sums in the same direction are left out, so an average under a sum, or a grand total, counts each number once
          if (x.k === 'ABOVE' || x.k === 'COLUMN') { for (i = 0; i < (x.k === 'ABOVE' ? r : g.length); i++) if (g[i][c] && !g[i][c].h && !(g[i][c].f && runs(g[i][c].f, 'v'))) add(i, c); }
          else for (j = 0; j < (x.k === 'LEFT' ? c : g[r].length); j++) if (g[r][j] && !(g[r][j].f && runs(g[r][j].f, 'h'))) add(r, j);
        } else L.push(ev(x, r, c, k));
      });
      if (a.n === 'COUNT') { k.full++; return { n: L.length, dec: 0, fix: true }; }
      if (!L.length) return { n: 0, bl: true };
      if (a.n === 'MIN' || a.n === 'MAX') return L.reduce(function (p, q) { return (a.n === 'MIN' ? q.n < p.n : q.n > p.n) ? q : p; });
      var s = L.reduce(function (p, q) { return mix(p, q, a.n === 'PRODUCT' ? '*' : '+'); }); if (a.n === 'AVERAGE') s = Object.assign({}, s, { n: s.n / L.length, fix: false }); return s;
    }
    B.val = function (r, c) {
      var key = r + ',' + c; if (memo[key]) { if (memo[key] === 1) throw bad('It uses its own result'); return memo[key]; }
      memo[key] = 1; var o, was = B.used; B.used = null; try { o = B.run(g[r][c].f, r, c); } finally { B.used = was; } return (memo[key] = o);
    };
    B.run = function (f, r, c) {
      var a = parse(f), k = { refs: 0, full: 0 }; if (!a) return { er: 'This can\u2019t be read as a sum', s: '?' };
      try { var v = ev(a, r, c, k); if (k.refs && !k.full) v = { n: 0, bl: true }; if (v.fix === undefined) v.fix = true; return { v: v, s: show(v), n: k.full }; } catch (e) { if (!e.qn) throw e; return { er: e.qn, s: '?' }; }
    };
    return B;
  }
  function calc(g) { var B = book(g), out = []; g.forEach(function (R, r) { R.forEach(function (x, c) { if (x.f) { var q; try { q = B.val(r, c); } catch (e) { if (!e.qn) throw e; q = { er: e.qn, s: '?' }; } out.push({ r: r, c: c, s: q.s, er: q.er }); } }); }); return out; }
  function peek(g, r, c, f) { // what f would give in that cell, and from which cells
    var h = g.map(function (R, i) { return i !== r ? R : R.map(function (x, j) { return j !== c ? x : { t: '', h: x.h, f: f }; }); }), B = book(h); B.used = []; var q = B.run(f, r, c); q.used = B.used; return q;
  }

  // ---- A sum after its table changed. fr, fc: where a row or column is now (null: gone); at: the row the sum is in ----
  function remap(f, fr, fc, grow) {
    var tk = lex(f); if (!tk) return f;
    for (var i = 0; i < tk.length; i++) {
      var a = tk[i]; if (a.t !== 'ref') continue;
      if (tk[i + 1] && tk[i + 1].s === ':' && tk[i + 2] && tk[i + 2].t === 'ref') {
        var b = tk[i + 2], span = function (x, y, fn) { var L = []; for (var q = Math.min(x, y); q <= Math.max(x, y); q++) { var z = fn(q); if (z != null) L.push(z); } return L.length ? [Math.min.apply(null, L), Math.max.apply(null, L)] : null; }, R = span(a.r, b.r, fr), C = span(a.c, b.c, fc);
        if (!R || !C) { tk.splice(i, 3, { t: 'gone' }); continue; } if (grow) grow(R, C); a.r = R[0]; b.r = R[1]; a.c = C[0]; b.c = C[1]; i += 2; continue;
      }
      var r = fr(a.r), c = fc(a.c); if (r == null || c == null) tk[i] = { t: 'gone' }; else { a.r = r; a.c = c; }
    }
    return print(tk);
  }
  function down(f, dr, g) { // the same sum in another row: cells move along, except $ ones and totals
    var tk = lex(f); if (!tk) return f; tk.forEach(function (x) { if (x.t !== 'ref' || x.ar) return; var y = g[x.r] && g[x.r][x.c]; if (y && y.f && runs(y.f, 'v')) return; x.r = Math.max(0, x.r + dr); }); return print(tk);
  }

  // ---- Looks ----
  function okC(c) { return c === 'ink' || /^#[0-9a-f]{3,8}$/i.test(c || ''); }
  function css(c) { return c === 'ink' ? 'var(--ink)' : c; }
  function inkOn(c) { var h = String(c).slice(1); if (h.length < 6) h = h.split('').slice(0, 3).map(function (x) { return x + x; }).join(''); var n = parseInt(h.slice(0, 6), 16), l = 0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255); return l > 140 ? '#2b2723' : '#ffffff'; }
  function lookOk(l) { // only what is known, and only when it says something
    if (!l || typeof l !== 'object') return null; var o = {};
    if (/^(across|outer|none)$/.test(l.n)) o.n = l.n; ['st', 'tr', 'fc', 'nh'].forEach(function (k) { if (l[k]) o[k] = 1; });
    if (l.hc === '-' || okC(l.hc)) o.hc = l.hc; if (okC(l.lc)) o.lc = l.lc; if (+l.lw > 1 && +l.lw <= 6) o.lw = +l.lw;
    if (Array.isArray(l.w) && l.w.length && l.w.every(function (x) { return +x > 0; })) o.w = l.w.map(function (x) { return Math.round(x * 10) / 10; });
    return Object.keys(o).length ? o : null;
  }
  function tableAttrs(l) {
    var c = ['tbl'], s = ''; if (l.n) c.push('tl-' + l.n); ['st', 'tr', 'fc', 'nh'].forEach(function (k) { if (l[k]) c.push('tl-' + k); });
    if (l.hc && okC(l.hc)) { c.push('tl-hc'); s += '--th:' + css(l.hc) + ';--thi:' + (l.hc === 'ink' ? 'var(--paper)' : inkOn(l.hc)) + ';'; } else if (l.hc) c.push('tl-h0');
    if (okC(l.lc)) s += '--tlc:' + css(l.lc) + ';'; if (l.lw) s += '--tlw:' + (+l.lw) + 'px;'; var o = { 'class': c.join(' ') }; if (s) o.style = s; return o;
  }
  function cellAttrs(b) { return okC(b) && b !== 'ink' ? { style: 'background-color: ' + b + '; color: ' + inkOn(b) } : {}; }
  function hrOk(l) { if (!l || typeof l !== 'object') return null; var o = {}; if (/^(dash|dot|double|wave)$/.test(l.k)) o.k = l.k; if (okC(l.c)) o.c = l.c; if (+l.w >= 1 && +l.w <= 12 && +l.w !== 2) o.w = +l.w; if (l.s) o.s = 1; if (l.k === 'line') o.k = 'line'; return Object.keys(o).length ? o : null; }
  function hrAttrs(l) {
    var w = l.w || 2, c = css(l.c || 'ink'), s = 'border:0;';
    if (l.k === 'wave') { var h = 5 + w * 2, L = h * 2, u = 'url(\'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + L + '" height="' + h + '" viewBox="0 0 ' + L + ' ' + h + '"><path d="M' + (-L / 4) + ' ' + h / 2 + 'q' + L / 8 + ' ' + (-h + w) + ' ' + L / 4 + ' 0t' + L / 4 + ' 0 ' + L / 4 + ' 0 ' + L / 4 + ' 0 ' + L / 4 + ' 0 ' + L / 4 + ' 0" fill="none" stroke="#000" stroke-width="' + w + '"/></svg>').replace(/'/g, '%27') + '\')'; s += 'height:' + h + 'px;background:' + c + ';-webkit-mask:' + u + ' repeat-x left center;mask:' + u + ' repeat-x left center;'; }
    else s += 'height:0;border-top:' + (l.k === 'double' ? w * 2 + 1 : w) + 'px ' + ({ dash: 'dashed', dot: 'dotted', 'double': 'double' }[l.k] || 'solid') + ' ' + c + ';';
    if (l.s) s += 'width:34%;margin-left:auto;margin-right:auto;'; return { 'class': 'hrl', style: s };
  }

  // ---- Finding tables and rows again ----
  function mark(t) { t = String(t || '').replace(/<[^>]*>/g, '').replace(/\]\([^)]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, ''); var h = 5381; for (var i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return (h % 1679616).toString(36); }
  function nearest(L, i, m, used) { var at = -1; L.forEach(function (x, k) { if (x === m && !(used && used[k]) && (at < 0 || Math.abs(k - i) < Math.abs(at - i))) at = k; }); return at; }
  function pair(es, tabs) { // which entry goes with which table; tabs: [{ m, rows: [marks] }]
    var ms = tabs.map(function (t) { return t.m; }), used = {}, out = es.map(function (e) { var k = ms[e.i] === e.m && !used[e.i] ? e.i : nearest(ms, e.i, e.m, used); if (k >= 0) used[k] = 1; return k; });
    es.forEach(function (e, n) { if (out[n] < 0 && ms[e.i] != null && !used[e.i]) { out[n] = e.i; used[e.i] = 1; } }); return out;
  }
  function rowAt(rows, r, m) { return m === '~' ? (r < rows.length ? r : -1) : rows[r] === m ? r : nearest(rows, r, m); }
  function plainNo(t) { t = String(t || '').trim(); return !t || t === '?' || !!num(t); }
  function tbOk(v) {
    if (!Array.isArray(v)) return null; v = v.filter(function (e) { return e && e.i >= 0; }).map(function (e) {
      var o = { i: e.i | 0, m: String(e.m || '') }, l = lookOk(e.l), c = (Array.isArray(e.c) ? e.c : []).filter(function (q) { return Array.isArray(q) && q[0] >= 0 && q[2] >= 0 && q[3]; }).map(function (q) { var x = {}; if (okC(q[3].b) && q[3].b !== 'ink') x.b = q[3].b; var f = q[3].f && norm(q[3].f); if (f) x.f = f; return [q[0] | 0, String(q[1]), q[2] | 0, x]; }).filter(function (q) { return q[3].b || q[3].f; });
      if (l) o.l = l; if (c.length) o.c = c; return o;
    }).filter(function (e) { return e.l || e.c; }); return v.length ? v : null;
  }
  function hrsOk(v) { if (!Array.isArray(v)) return null; v = v.map(function (q) { return Array.isArray(q) && q[0] >= 0 && hrOk(q[2]) ? [q[0] | 0, String(q[1]), hrOk(q[2])] : null; }).filter(Boolean); return v.length ? v : null; }
  function hasF(tb) { return !!(tb && tb.some(function (e) { return (e.c || []).some(function (q) { return q[3].f; }); })); }

  // ---- Two devices changed the note (merge.js) ----
  // Before the texts are combined each result is swapped for its sum, so a total never counts as a change and a row keeps its sum
  // when it moves; afterwards the sums are taken out again and worked out anew.
  var A0 = '\ue000', A1 = '\ue001', TOK = /\ue000([^\ue001|\n]*)\ue001/g;
  function split(row) { return row.trim().replace(/\\\|/g, '\ue002').replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim().replace(/\ue002/g, '\\|'); }); }
  function mdTables(md) {
    var L = String(md || '').split('\n'), out = [], fence = null;
    for (var i = 0; i < L.length; i++) {
      var f = /^\s*(```|~~~)/.exec(L[i]); if (f) { fence = fence ? (L[i].indexOf(fence) >= 0 ? null : fence) : f[1]; continue; } if (fence) continue;
      if (/^\s*<table\b/i.test(L[i])) { out.push({ html: true, m: '', rows: [] }); while (i < L.length && !/<\/table>/i.test(L[i])) i++; continue; }
      if (!/^\s*\|/.test(L[i]) || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(L[i + 1] || '')) continue;
      var t = { a: i, g: [split(L[i])] }, k = i + 2; while (k < L.length && /^\s*\|/.test(L[k])) t.g.push(split(L[k++])); t.b = k; i = k - 1; out.push(t);
    }
    out.forEach(function (t) { if (!t.html) { t.m = mark(t.g[0].map(function (c) { return TOK.test(c) ? '' : c; }).join('')); TOK.lastIndex = 0; t.rows = t.g.map(function (R) { return (R[0] || '').indexOf(A0) >= 0 ? '~' : mark(R[0]); }); } });
    return { L: L, t: out };
  }
  function mdPut(M) { M.t.slice().reverse().forEach(function (t) { if (!t.dirty) return; var R = t.g.map(function (r) { return '| ' + r.join(' | ') + ' |'; }); M.L.splice.apply(M.L, [t.a, t.b - t.a, R[0], M.L[t.a + 1]].concat(R.slice(1))); }); return M.L.join('\n'); }
  function mask(md, tb) {
    if (!hasF(tb)) return md; var M = mdTables(md), to = pair(tb, M.t);
    tb.forEach(function (e, n) {
      var t = M.t[to[n]]; if (!t || t.html) return;
      (e.c || []).forEach(function (q) {
        if (!q[3].f) return; var r = rowAt(t.rows, q[0], q[1]), x = r < 0 ? null : t.g[r][q[2]]; if (x == null) return;
        var w = /^((?:\*\*|\*|~~|<[^>]+>)*)([\s\S]*?)((?:\*\*|\*|~~|<\/[^>]+>)*)$/.exec(x); if (!plainNo(w[2])) return;
        var tk = lex(q[3].f), s = tk.map(function (y) { return y.t === 'ref' ? y.ac + col(y.c) + y.ar + '[' + (y.r === r ? '~' : y.r + '.' + (t.rows[y.r] || '')) + ']' : y.t === 'gone' ? '#' : y.s; }).join('');
        t.g[r][q[2]] = w[1] + A0 + s + A1 + w[3]; t.dirty = 1;
      });
    });
    return mdPut(M);
  }
  function unmask(md, tb) {
    var M = mdTables(md), put = [];
    M.t.forEach(function (t, n) {
      if (t.html) return; var fs = [], g = t.g.map(function (R, r) { return R.map(function (x, c) {
        TOK.lastIndex = 0; var m = TOK.exec(x); if (!m) return { t: x.replace(/\*\*|~~|<[^>]*>/g, ''), h: !r };
        var f = m[1].replace(/(\$?)([A-Z]{1,2})(\$?)\[(~|\d+\.\w*)\]/g, function (a, d1, C, d2, w) { if (w === '~') return d1 + C + d2 + (r + 1); var p = w.split('.'), rr = nearest(t.rows, +p[0], p[1]); return rr < 0 ? '#' : d1 + C + d2 + (rr + 1); });
        fs.push([r, c, f]); return { t: '', h: !r, f: f };
      }); });
      if (!fs.length) return; t.dirty = 1; calc(g).forEach(function (q) { t.g[q.r][q.c] = t.g[q.r][q.c].replace(TOK, function () { return q.s; }).replace(/^(\*\*|~~|\*)\1$/, ''); });
      fs.forEach(function (q) { put.push([n, q[0], t.rows[q[0]], q[1], q[2]]); });
    });
    md = mdPut(M).replace(TOK, '?');
    var es = JSON.parse(JSON.stringify(tb || [])), to = pair(es, M.t), by = {};
    es.forEach(function (e, n) { var t = M.t[to[n]]; if (!t) return; if (!t.html && e.c) e.c = e.c.map(function (q) { delete q[3].f; return q; }).filter(function (q) { return q[3].b; }); e.i = to[n]; if (!t.html) e.m = t.m; by[to[n]] = e; });
    put.forEach(function (q) { var e = by[q[0]] = by[q[0]] || { i: q[0], m: M.t[q[0]].m }, L = e.c = e.c || [], h = L.filter(function (z) { return z[0] === q[1] && z[2] === q[3]; })[0]; if (h) h[3].f = q[4]; else L.push([q[1], q[2], q[3], { f: q[4] }]); });
    return { md: md, tb: tbOk(Object.keys(by).map(function (k) { return by[k]; })) };
  }

  // ---- In the editor ----
  function words(n) { return n.textBetween(0, n.content.size, ' ', ' '); }
  function tables(doc) { var out = []; doc.descendants(function (n, p) { if (n.type.name === 'table') { out.push({ n: n, p: p }); return false; } return !n.isTextblock; }); return out; }
  function grid(n) { // its cells with their places in the document (from the table's start); joined: some cells are joined, so rows and columns don't line up
    var g = [], joined = false; n.forEach(function (row, ro) { var R = []; row.forEach(function (c, co) { if (c.attrs.colspan > 1 || c.attrs.rowspan > 1) joined = true; R.push({ t: words(c), h: c.type.name === 'tableHeader' && !ro, f: c.attrs.f, n: c, p: 1 + ro + 1 + co }); }); g.push(R); });
    if (g.some(function (R) { return R.length !== g[0].length; })) joined = true; g.joined = joined; return g;
  }
  function marks(g) { return { m: mark(g[0].map(function (x) { return x.f ? '' : x.t; }).join('')), rows: g.map(function (R) { return R[0] && R[0].f ? '~' : mark(R[0] ? R[0].t : ''); }) }; }
  function at(ed) { // the cell with the caret
    var s = ed.state.selection, $p = s.$headCell ? ed.state.doc.resolve(s.$headCell.pos + 1) : s.$head, d = $p.depth; while (d > 0 && $p.node(d).type.name !== 'table') d--; if (!d || $p.depth < d + 2) return null;
    var pos = $p.before(d), L = tables(ed.state.doc), i = -1; L.forEach(function (t, k) { if (t.p === pos) i = k; }); return i < 0 ? null : { i: i, r: $p.index(d), c: $p.index(d + 1) };
  }
  function get(ed, i) { var t = tables(ed.state.doc)[i]; if (!t) return null; var g = grid(t.n); return { n: t.n, p: t.p, g: g, look: t.n.attrs.look, joined: g.joined, R: g.length, C: g[0].length }; }
  function setText(tr, p, cell, s) { // p: before the cell
    var q = cell.firstChild; if (!q) return; var mk = q.firstChild ? q.firstChild.marks : [], from = tr.mapping.map(p + 2), to = tr.mapping.map(p + 2 + q.content.size); if (s) tr.replaceWith(from, to, cell.type.schema.text(s, mk)); else if (to > from) tr.delete(from, to);
  }
  // Works out what is left to work out. A cell that starts with = becomes a sum once the caret has left it; words typed over a
  // result take its place. o: { end: also the cell with the caret, quiet: not a change to save, over: called when a result was typed over }
  function work(ed, o) {
    o = o || {}; var tr = ed.state.tr, me = !o.end && ed.view.hasFocus() ? at(ed) : null, open = false, over = false;
    tables(ed.state.doc).forEach(function (t, ti) {
      var g = grid(t.n), any = false; g.forEach(function (R) { R.forEach(function (x) { if (x.f || /^\s*=(?![>=])/.test(x.t)) any = true; }); }); if (!any) return;
      g.forEach(function (R, r) { R.forEach(function (x, c) {
        if (x.f && x.n.attrs.v != null && x.t !== x.n.attrs.v) { x.f = null; x.set = true; over = true; }
        if (/^\s*=(?![>=])/.test(x.t)) { if (me && me.i === ti && me.r === r && me.c === c) { open = true; return; } var f = g.joined ? null : norm(x.t); if (f) { x.f = f; x.set = true; } }
      }); });
      if (!g.joined) calc(g).forEach(function (q) { g[q.r][q.c].s = q.s; });
      g.forEach(function (R) { R.forEach(function (x) {
        var p = t.p + x.p, v = x.f ? x.s : null; if (x.f && v == null) return; if (x.set || x.f && x.n.attrs.v !== v) tr.setNodeMarkup(tr.mapping.map(p), null, Object.assign({}, x.n.attrs, { f: x.f, v: v }));
        if (x.f && x.t !== v) setText(tr, p, x.n, v);
      }); });
    });
    if (tr.docChanged) { tr.setMeta('addToHistory', false).setMeta('qnTab', true); if (o.quiet) tr.setMeta('preventUpdate', true); ed.view.dispatch(tr); }
    if (over && o.over) o.over(); return open;
  }
  function cells(ed, i, list, fn) { // change some cells' settings: fn gets a copy of them
    var t = get(ed, i), tr = ed.state.tr; if (!t) return; list.forEach(function (q) { var x = t.g[q[0]] && t.g[q[0]][q[1]]; if (!x) return; var a = Object.assign({}, x.n.attrs); fn(a, x); tr.setNodeMarkup(t.p + x.p, null, a); }); if (tr.docChanged) ed.view.dispatch(tr);
  }
  function setLook(ed, i, l) { var t = get(ed, i); if (t) ed.view.dispatch(ed.state.tr.setNodeMarkup(t.p, null, Object.assign({}, t.n.attrs, { look: lookOk(l) }))); }
  function setF(ed, i, r, c, f) { cells(ed, i, [[r, c]], function (a) { a.f = f; a.v = null; }); work(ed, { end: true }); }
  function unF(ed, i, r, c) { cells(ed, i, [[r, c]], function (a) { a.f = null; a.v = null; }); }
  function write(ed, i, r, c, s) { // these words in a cell, the caret behind them
    var t = get(ed, i), x = t && t.g[r] && t.g[r][c]; if (!x) return; var tr = ed.state.tr; tr.setNodeMarkup(t.p + x.p, null, Object.assign({}, x.n.attrs, { f: null, v: null })); setText(tr, t.p + x.p, x.n, s); ed.view.dispatch(tr); ed.commands.setTextSelection(t.p + x.p + 2 + s.length);
  }
  function caret(ed, i, r, c) { var t = get(ed, i), x = t && t.g[Math.min(r, t.R - 1)][Math.min(c, t.C - 1)]; if (x) ed.commands.setTextSelection(t.p + x.p + 2 + (x.n.firstChild ? x.n.firstChild.content.size : 0)); }
  // Its rows and columns in a new order: the old numbers, -1 for a new one. from: the row a new one takes its sums from.
  function reorder(ed, i, rows, cols, o) {
    var t = get(ed, i); if (!t || t.joined || !rows.length || !cols.length) return false; o = o || {}; var S = ed.schema.nodes, head = t.g[0].every(function (x) { return x.n.type.name === 'tableHeader'; });
    function where(L) { var m = {}; L.forEach(function (x, k) { if (x >= 0) m[x] = k; }); return function (x) { return x in m ? m[x] : null; }; } var fr = where(rows), fc = where(cols);
    var kids = rows.map(function (r, nr) {
      return S.tableRow.create(r >= 0 ? t.n.child(r).attrs : null, cols.map(function (c, nc) {
        var x = r >= 0 && c >= 0 ? t.g[r][c].n : null, ty = head ? (nr ? S.tableCell : S.tableHeader) : x ? x.type : S.tableCell, a = x ? Object.assign({}, x.attrs) : {};
        if (!x && c >= 0) { a.align = t.g[0][c].n.attrs.align; if (r < 0 && o.from != null) { var y = t.g[o.from][c]; if (y.n.attrs.bg && t.g[o.from].every(function (z) { return z.n.attrs.bg === y.n.attrs.bg; }) === false) a.bg = y.n.attrs.bg; if (y.f && ownRow(y.f, o.from)) { a.f = remap(y.f, function () { return nr; }, fc); a.v = ''; } } }
        else if (a.f) { a.f = remap(settle(t.g, a.f, r, c, rows, cols, nr, nc), fr, fc, function (R) { if (rows[R[1] + 1] === -1 && nr === R[1] + 2) R[1]++; }); }
        return ty.create(a, x ? x.content : S.paragraph.create());
      }));
    });
    var l = t.look ? Object.assign({}, t.look) : null; if (l && l.w) { var avg = 100 / t.C, w = cols.map(function (c) { return c >= 0 ? l.w[c] || avg : avg; }), sum = w.reduce(function (p, q) { return p + q; }, 0); l.w = w.map(function (x) { return x * 100 / sum; }); }
    ed.view.dispatch(ed.state.tr.replaceWith(t.p, t.p + t.n.nodeSize, t.n.type.create(Object.assign({}, t.n.attrs, { look: lookOk(l) }), kids)));
    work(ed, { end: true }); if (o.caret) caret(ed, i, o.caret[0], o.caret[1]); return true;
  }
  // "The numbers above" (or at the left) must stay the same numbers when rows or columns change places: the wider word where that
  // fits, or else the cells by name.
  function settle(g, f, r, c, rows, cols, nr, nc) {
    [['ABOVE', 'v', 'COLUMN'], ['COLUMN', 'v', 'COLUMN'], ['LEFT', 'h', 'ROW'], ['ROW', 'h', 'ROW']].forEach(function (K) {
      if (!new RegExp('\\b' + K[0] + '\\b').test(f)) return; var v = K[1] === 'v', n = v ? g.length : g[r].length, me = v ? r : c, ord = v ? rows : cols, nme = v ? nr : nc;
      function ok(i) { var x = v ? g[i][c] : g[r][i]; return i !== me && x && !(v && x.h) && !(x.f && runs(x.f, K[1])) && !!num(x.t); }
      function sees(w) { return ord.filter(function (i, at) { return i >= 0 && ok(i) && (w === 'COLUMN' || w === 'ROW' || at < nme); }).sort().join(); }
      var was = [], i; for (i = 0; i < n; i++) if (ok(i) && ord.indexOf(i) >= 0 && (K[0] === 'COLUMN' || K[0] === 'ROW' || i < me)) was.push(i); if (!was.length) return; var w0 = was.slice().sort().join();
      var to = sees(K[0]) === w0 ? K[0] : sees(K[2]) === w0 ? K[2] : was.map(function (i) { return v ? col(c) + (i + 1) : col(i) + (r + 1); }).join(','); if (to !== K[0]) f = f.replace(new RegExp('\\b' + K[0] + '\\b', 'g'), to);
    }); return f;
  }
  function seq(n) { var L = []; for (var i = 0; i < n; i++) L.push(i); return L; }
  function addRow(ed, i, r, below) { var t = get(ed, i); if (!t) return; var a = t.g[0][0].h ? 1 : 0, L = seq(t.R), k = r + (below ? 1 : 0); L.splice(k, 0, -1); return reorder(ed, i, L, seq(t.C), { from: below ? Math.max(r, Math.min(a, t.R - 1)) : r - 1 >= a ? r - 1 : Math.min(Math.max(r, a), t.R - 1), caret: [k, 0] }); }
  function addCol(ed, i, c, right) { var t = get(ed, i); if (!t) return; var L = seq(t.C), k = c + (right ? 1 : 0); L.splice(k, 0, -1); return reorder(ed, i, seq(t.R), L, { caret: [0, k] }); }
  function delRow(ed, i, r) { var t = get(ed, i); if (!t || t.R < 2) return false; var L = seq(t.R); L.splice(r, 1); return reorder(ed, i, L, seq(t.C), { caret: [Math.min(r, t.R - 2), 0] }); }
  function delCol(ed, i, c) { var t = get(ed, i); if (!t || t.C < 2) return false; var L = seq(t.C); L.splice(c, 1); return reorder(ed, i, seq(t.R), L, { caret: [0, Math.min(c, t.C - 2)] }); }
  function move(ed, i, kind, a, b, other) { var t = get(ed, i); if (!t || b < 0 || b >= (kind === 'row' ? t.R : t.C) || a === b) return false; var L = seq(kind === 'row' ? t.R : t.C); L.splice(b, 0, L.splice(a, 1)[0]); return kind === 'row' ? reorder(ed, i, L, seq(t.C), { caret: [b, other || 0] }) : reorder(ed, i, seq(t.R), L, { caret: [other || 0, b] }); }
  function feet(t) { var k = t.R; while (k > 1 && (t.g[k - 1].some(function (x) { return x.f && runs(x.f, 'v'); }) || k === t.R && (t.look && t.look.tr || /^(?:grand |sub)?(?:total|sum)\b/i.test(t.g[k - 1][0].t.trim())))) k--; return k; } // where the totals at the foot start
  function sort(ed, i, c, desc) {
    var t = get(ed, i); if (!t || t.joined) return false; var a = t.g[0][0].h ? 1 : 0, z = feet(t), L = seq(t.R).slice(a, z);
    L.sort(function (p, q) { var x = t.g[p][c].t.trim(), y = t.g[q][c].t.trim(), nx = num(x), ny = num(y), d; if (!x || !y) return !x && !y ? p - q : x ? -1 : 1; d = nx && ny ? nx.n - ny.n : nx ? -1 : ny ? 1 : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }); return (desc ? -d : d) || p - q; });
    return reorder(ed, i, seq(a).concat(L, seq(t.R).slice(z)), seq(t.C), { caret: [a, c] });
  }
  function fill(ed, i, r, c) { // the sum in this cell for every row under it, down to the totals
    var t = get(ed, i), f = t && t.g[r][c].f; if (!f) return 0; var z = feet(t), L = []; for (var k = r + 1; k < z; k++) L.push([k, c]); var tr = ed.state.tr;
    L.forEach(function (q) { var x = t.g[q[0]][c]; tr.setNodeMarkup(t.p + x.p, null, Object.assign({}, x.n.attrs, { f: down(f, q[0] - r, t.g), v: null })); }); if (tr.docChanged) ed.view.dispatch(tr); work(ed, { end: true }); return L.length;
  }
  function align(ed, i, c, a) { // a whole column, kept in the Markdown itself
    var t = get(ed, i), tr = ed.state.tr; if (!t) return; t.g.forEach(function (R) { var x = R[c]; if (!x) return; tr.setNodeMarkup(t.p + x.p, null, Object.assign({}, x.n.attrs, { align: a === 'left' ? null : a })); x.n.forEach(function (q, o) { if (q.attrs.textAlign) tr.setNodeMarkup(t.p + x.p + 1 + o, null, Object.assign({}, q.attrs, { textAlign: null })); }); }); if (tr.docChanged) ed.view.dispatch(tr);
  }

  // ---- To and from the text box ----
  function tbOf(ed) {
    var out = []; tables(ed.state.doc).forEach(function (t, i) {
      var l = lookOk(t.n.attrs.look), g = grid(t.n), M = null, L = []; g.forEach(function (R, r) { R.forEach(function (x, c) { var o = {}; if (x.n.attrs.bg) o.b = x.n.attrs.bg; if (x.f) o.f = x.f; if (o.b || o.f) { M = M || marks(g); L.push([r, M.rows[r], c, o]); } }); });
      if (l || L.length) { var e = { i: i, m: (M || marks(g)).m }; if (l) e.l = l; if (L.length) e.c = L; out.push(e); }
    }); return out.length ? out : null;
  }
  function hrs(doc) { var L = [], w = ''; doc.descendants(function (n, p) { if (n.type.name === 'horizontalRule') L.push({ p: p, n: n, m: mark(w) }); if (n.isTextblock) { if (n.textContent.trim()) w = n.textContent; return false; } }); return L; }
  function hrOf(ed) { var L = hrs(ed.state.doc).map(function (h, i) { var l = hrOk(h.n.attrs.look); return l ? [i, h.m, l] : null; }).filter(Boolean); return L.length ? L : null; }
  function putIn(ed, tb, hr) { // as it was saved
    var tr = ed.state.tr;
    if (tb) { var ts = tables(ed.state.doc).map(function (t) { var g = grid(t.n); return Object.assign({ t: t, g: g }, marks(g)); }), to = pair(tb, ts);
      tb.forEach(function (e, n) {
        var q = ts[to[n]]; if (!q) return; if (e.l) { var l = Object.assign({}, e.l); if (l.w && l.w.length !== q.g[0].length) delete l.w; tr.setNodeMarkup(q.t.p, null, Object.assign({}, q.t.n.attrs, { look: lookOk(l) })); }
        (e.c || []).forEach(function (z) { var r = rowAt(q.rows, z[0], z[1]), x = r < 0 ? null : q.g[r][z[2]]; if (!x) return; var f = z[3].f && !q.g.joined && plainNo(x.t) ? (r === z[0] ? z[3].f : ownRow(z[3].f, z[0]) ? remap(z[3].f, function () { return r; }, function (c) { return c; }) : null) : null; if (z[3].b || f) tr.setNodeMarkup(q.t.p + x.p, null, Object.assign({}, x.n.attrs, { bg: z[3].b || null, f: f, v: null })); });
      }); }
    if (hr) { var L = hrs(ed.state.doc), ms = L.map(function (h) { return h.m; }), used = {}; hr.forEach(function (z) { var k = ms[z[0]] === z[1] && !used[z[0]] ? z[0] : nearest(ms, z[0], z[1], used); if (k < 0 && L[z[0]] && !used[z[0]]) k = z[0]; if (k < 0) return; used[k] = 1; tr.setNodeMarkup(L[k].p, null, { look: hrOk(z[2]) }); }); }
    if (tr.docChanged) ed.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true)); if (hasF(tb)) work(ed, { quiet: true, end: true });
  }
  function html(tb, hr, h) { // a preview made from the Markdown: the same looks, by place
    if (!tb && !hr) return h; function at(o) { return Object.keys(o).map(function (k) { return ' ' + k + '="' + String(o[k]).replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"'; }).join(''); }
    if (tb) { var i = 0; h = h.replace(/<table>[\s\S]*?<\/table>/g, function (t) { var n = i++, e = tb.filter(function (x) { return x.i === n; })[0], r = -1; if (!e) return t; t = t.replace(/<tr>[\s\S]*?<\/tr>/g, function (R) { r++; var c = -1; return R.replace(/<(t[hd])( style="([^"]*)")?>/g, function (m, k, s, st) { c++; var q = (e.c || []).filter(function (z) { return z[0] === r && z[2] === c && z[3].b; })[0]; return q ? '<' + k + ' style="' + (st ? st + ';' : '') + cellAttrs(q[3].b).style + '">' : m; }); });
      return e.l ? t.replace('<table>', '<table' + at(tableAttrs(e.l)) + '>' + (e.l.w ? '<colgroup>' + e.l.w.map(function (x) { return '<col style="width:' + (+x) + '%">'; }).join('') + '</colgroup>' : '')) : t; }); }
    if (hr) { var j = 0; h = h.replace(/<hr>/g, function (m) { var n = j++, z = hr.filter(function (x) { return x[0] === n; })[0]; return z ? '<hr' + at(hrAttrs(z[2])) + '>' : m; }); }
    return h;
  }
  return { col: col, num: num, norm: norm, nice: nice, lex: lex, calc: calc, peek: peek, remap: remap, down: down, runs: runs, lookOk: lookOk, tableAttrs: tableAttrs, cellAttrs: cellAttrs, hrAttrs: hrAttrs, hrOk: hrOk, tbOk: tbOk, hrsOk: hrsOk, hasF: hasF, mask: mask, unmask: unmask, mark: mark,
    tables: tables, at: at, get: get, work: work, cells: cells, setLook: setLook, setF: setF, unF: unF, write: write, caret: caret, addRow: addRow, addCol: addCol, delRow: delRow, delCol: delCol, move: move, sort: sort, fill: fill, align: align, feet: feet, tbOf: tbOf, hrOf: hrOf, hrs: hrs, putIn: putIn, html: html };
})();

(function () {
  'use strict';
  // ---------- (3.103, #361) A part of a card, shown live ----------
  // A linked duplicate (ld) with `pt` shows only some lines of the words; the box keeps all of them in the note file, like every linked
  // duplicate (an older version shows the whole card). pt: [[which line, its mark]], a line found again by its words, else by its number
  // (as taTo does); [[n, '']]: no line is left, new ones go in before line n. A line is a line of Markdown that isn't empty; a table or a
  // code block counts as one. take: the words shown; put: the words of the editor back into the whole; follow: the same lines after
  // the whole changed somewhere else.
  // ---------- (3.109, Founder OK 2 Jan 2027) Questions ----------
  // `rb` on a paper's own entry (every version keeps an entry's fields): what stands on its ribbon. { k: 'q', a: what it asks about
  // ('c' the card above it, 'g' the cards beside it, 'w' words: t), ok: 1 said to be answered }, or { k: 'ai' } a card from an AI app.
  // Q: the questions to start with [angle, about a card, about a group, about words]. of(): every question of a note
  // { id: { rb, tb: its text box, kid: a card is under it } } (null: none); also for notes that aren't open.
  window.QNAsk = {
    Q: [['Turn it round', 'What if the opposite were true?', 'What would the opposite of all this look like?', 'What is the opposite of *?'], ['Another view', 'Who would disagree, and why?', 'Who is not in this picture?', 'Who would never say *?'], ['Elsewhere', 'Where else does this happen?', 'Where else do all of these meet?', 'Where else do you find *?'],
      ['What is missing', 'What does this leave out?', 'Which card is missing here?', 'What does * leave out?'], ['Cause', 'What makes this happen?', 'Which of these causes the others?', 'Where does * come from?'], ['A small test', 'How could I try this in one hour?', 'What could I test tomorrow morning?', 'How could I test * in one hour?'],
      ['Proof', 'Did I see this, or only hear it?', 'Which of these am I least sure of?', 'How do I know it is *?'], ['Size', 'What changes with ten times as many?', 'What stays true if this is ten times bigger?', 'What if * were ten times more?'], ['Use', 'What could I make from this?', 'What do these have in common?', 'What could I make from *?']],
    of: function (ink, boxes, links) {
      var A = [], q = null, tb = {}; (ink || []).forEach(function (l) { if (l && Array.isArray(l._ab)) A.push.apply(A, l._ab); });
      A.forEach(function (a) { if (a && a.rb && a.rb.k === 'q') (q = q || {})[a.id] = { rb: a.rb, tb: a.tb || null, n: a.n || '', kid: false }; }); if (!q) return null;
      A.forEach(function (a) { if (a && a.tb) tb[a.tb] = a.id; });
      function under(p, c) { p = tb[p] || p; c = tb[c] || c; if (q[p] && p !== c && !q[c]) q[p].kid = true; } // (a question under a question is no answer)
      A.forEach(function (a) { if (a && a.p) under(a.p, a.id); }); (boxes || []).forEach(function (b) { if (b.ab) under(b.ab, b.id); });
      (ink || []).forEach(function (l) { (l && l.items || []).forEach(function (it) { if (it && it.ab && it.t === 'i') under(it.ab, it.id); }); });
      (links || []).forEach(function (l) { if (l && l.e !== '') under(l.a, l.b); }); return q;
    },
    open: function (x, done) { return !!x && !(x.rb.ok || done !== 'me' && x.kid); }
  };
  // ---------- (3.110, Founder OK 2 Jan 2027) Ribbons ----------
  // `rb` on the entry of a paper or an artboard, next to the values of Questions: { k: 'r', w: the words (a little HTML: bold, colour, size …,
  // always read through clean()), c: colour, i: its sign (idea, src, todo, dec, mic; none: his own words), ta: 'c' | 'r', ok: 1 a To do that is done }.
  // key: what makes two ribbons the same (their plain words). of(): every ribbon of a note, also one that isn't open: [{ id, tb, rb, a }].
  window.QNRib = (function () {
    var COL = ['#1f5fa8', '#0d6b61', '#8a4b00', '#3a3540', '#7c3a86', '#a3321d'], KEEP = { STRONG: 'b', B: 'b', EM: 'i', I: 'i', U: 'u', S: 's', DEL: 's', SUB: 'sub', SUP: 'sup' }, memo = {}, mn = 0;
    function esc(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function walk(n) {
      var h = ''; [].forEach.call(n.childNodes, function (x) {
        if (x.nodeType === 3) { h += esc(x.nodeValue.replace(/\s+/g, ' ')); return; } if (x.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|IMG|SVG|IFRAME)$/i.test(x.tagName)) return;
        var t = x.tagName, i = walk(x), s = '', c; if (KEEP[t]) h += i && '<' + KEEP[t] + '>' + i + '</' + KEEP[t] + '>';
        else if (t === 'MARK') { c = x.getAttribute('data-color') || ''; c = /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#fde68a'; h += i && '<mark data-color="' + c + '" style="background-color: ' + c + '; color: ' + (darkC(c) ? '#fff' : '#1b1b1f') + '">' + i + '</mark>'; }
        else if (t === 'SPAN') { c = x.style; if (c.color) s += 'color: ' + c.color + ';'; if (/^\d/.test(c.fontSize)) s += 'font-size: ' + Math.max(8, Math.min(40, parseFloat(c.fontSize))) + 'px;'; if (c.fontFamily) s += 'font-family: ' + c.fontFamily + ';'; h += i && s ? '<span style="' + esc(s) + '">' + i + '</span>' : i; }
        else if (/^H[1-6]$/.test(t)) h += i && '<span style="font-size: ' + [21, 18, 16, 15, 14, 13][t[1] - 1] + 'px;"><b>' + i + '</b></span> ';
        else h += i + (/^(P|DIV|LI|BR|TR|TD|TH|BLOCKQUOTE|PRE)$/.test(t) ? ' ' : '');
      }); return h;
    }
    function clean(w) {
      w = String(w || ''); if (!/[<&]/.test(w)) return esc(w); if (memo[w] != null) return memo[w]; if (++mn > 600) { memo = {}; mn = 0; }
      var d = new DOMParser().parseFromString('<!DOCTYPE html><body>' + w, 'text/html'); return memo[w] = walk(d.body).trim();
    }
    function plain(w) { return clean(w).replace(/<[^>]*>/g, '').replace(/&(lt|gt|quot);/g, function (m, k) { return { lt: '<', gt: '>', quot: '"' }[k]; }).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
    function word(rb) { return rb.k === 'q' ? 'Question' : rb.k === 'ai' ? 'From an AI app' : plain(rb.w) || 'Ribbon'; }
    function colour(c, d) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c : d || COL[4]; }
    return {
      COL: COL, SET: [['Idea', COL[0], 'idea'], ['Source', COL[1], 'src'], ['To do', COL[2], 'todo'], ['Decision', COL[3], 'dec'], ['Question', '#c4432b', 'lock']].map(function (a) { return { k: a[0] === 'Question' ? 'q' : 'r', w: a[0], c: a[1], i: a[2] }; }),
      clean: clean, plain: plain, word: word, key: function (rb) { return word(rb).toLowerCase(); },
      colour: function (rb) { return rb.k === 'q' ? '#c4432b' : rb.k === 'ai' ? '#6b645b' : colour(rb.c); }, on: function (c) { return darkC(c) || !/^#/.test(c) ? '#fff' : '#1b1b1f'; },
      of: function (ink) { var L = []; (ink || []).forEach(function (l) { if (l && Array.isArray(l._ab)) l._ab.forEach(function (a) { if (a && a.rb && /^(r|q|ai)$/.test(a.rb.k)) L.push({ id: a.id, tb: a.tb || null, rb: a.rb, a: a }); }); }); return L; }
    };
  })();
  window.QNPart = (function () {
    var LI = /^\s*(?:[-*+]|\d+[.)])\s/, END = /(\\| {2,})$/, memo = typeof WeakMap === 'function' ? new WeakMap() : null;
    function mark(s) { var h = 5381, t = s.replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+[.)])\s+/, '').replace(/[*_`~=\\]|<[^>]*>/g, '').replace(/\s+/g, ' ').trim(); for (var i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return 'm' + (h % 1679616).toString(36); }
    function lines(md) { // [{ s, g: empty lines before it }]
      var out = [], g = 0, L = String(md || '').split('\n'), i, f, tb = false;
      for (i = 0; i < L.length; i++) {
        var s = L[i]; if (!s.trim()) { g++; tb = false; continue; }
        if ((f = /^\s*(```+|~~~+)/.exec(s))) { var j = i + 1; while (j < L.length && L[j].trim().indexOf(f[1]) !== 0) j++; out.push({ s: L.slice(i, Math.min(j, L.length - 1) + 1).join('\n'), g: g }); g = 0; i = j; tb = false; continue; }
        if (/^\s*\|/.test(s)) { if (tb) { out[out.length - 1].s += '\n' + s; continue; } tb = true; } else tb = false;
        out.push({ s: s, g: g }); g = 0;
      }
      return out;
    }
    function join(R) { return R.map(function (q, i) { return (i ? new Array(q.g + 2).join('\n') : '') + q.s; }).join(''); }
    function where(T, pt) { // the numbers of the lines shown, in order
      var mk = T.map(function (q) { return mark(q.s); }), used = {}, rest = [];
      (pt || []).forEach(function (q) { if (!q[1]) return; var at = -1; mk.forEach(function (m, i) { if (m === q[1] && !used[i] && (at < 0 || Math.abs(i - q[0]) < Math.abs(at - q[0]))) at = i; }); if (at < 0) rest.push(q[0]); else used[at] = 1; });
      rest.forEach(function (n) { if (n < T.length) used[n] = 1; });
      return Object.keys(used).map(Number).sort(function (a, b) { return a - b; });
    }
    function pts(T, V, at) { return V.length ? V.map(function (i) { return [i, mark(T[i].s)]; }) : [[Math.max(0, Math.min(at || 0, T.length)), '']]; }
    function runs(T, V) { // for each line shown: does it go on from the one before, and how far its run is set in
      var o = V.map(function (i, k) { return { on: k > 0 && V[k - 1] === i - 1, ind: 0 }; }), k = 0;
      while (k < V.length) { var e = k, m = 1e9; do { m = Math.min(m, /^ */.exec(T[V[e]].s)[0].length); e++; } while (e < V.length && o[e].on); for (; k < e; k++) o[k].ind = m; }
      o.forEach(function (q, j) { q.end = j === o.length - 1 || !o[j + 1].on; }); return o;
    }
    function cut(s, n) { return n ? s.split('\n').map(function (l) { return l.slice(Math.min(n, /^ */.exec(l)[0].length)); }).join('\n') : s; }
    function add(s, n) { var p = new Array(n + 1).join(' '); return n ? s.split('\n').map(function (l) { return l ? p + l : l; }).join('\n') : s; }
    function shown(T, V) { var R = runs(T, V); return V.map(function (i, k) { var s = cut(T[i].s, R[k].ind); return { s: R[k].end ? s.replace(END, '') : s, g: R[k].on ? T[i].g : k && LI.test(T[i].s) && LI.test(T[V[k - 1]].s) ? 0 : 1 }; }); }
    function take(md, pt) { var T = lines(md); return join(shown(T, where(T, pt))); }
    // Which new line is which old one: the same ones first (the longest row of them), then, between two of those, one after the other.
    function pair(a, b) {
      var n = a.length, m = b.length, P = new Array(m), i, j, p = 0, q = 0; for (j = 0; j < m; j++) P[j] = -1;
      while (p < n && p < m && a[p] === b[p]) { P[p] = p; p++; } while (q < n - p && q < m - p && a[n - 1 - q] === b[m - 1 - q]) { P[m - 1 - q] = n - 1 - q; q++; }
      var A = n - q, B = m - q; if ((A - p) * (B - p) <= 4e6 && A > p && B > p) {
        var w = B - p + 1, D = new Int32Array((A - p + 1) * w); for (i = A - p - 1; i >= 0; i--) for (j = B - p - 1; j >= 0; j--) D[i * w + j] = a[p + i] === b[p + j] ? D[(i + 1) * w + j + 1] + 1 : Math.max(D[(i + 1) * w + j], D[i * w + j + 1]);
        for (i = j = 0; i < A - p && j < B - p;) { if (a[p + i] === b[p + j]) { P[p + j] = p + i; i++; j++; } else if (D[(i + 1) * w + j] >= D[i * w + j + 1]) i++; else j++; }
      }
      var la = -1; for (j = 0; j < m;) { if (P[j] >= 0) { la = P[j]; j++; continue; } var e = j; while (e < m && P[e] < 0) e++; var hi = e < m ? P[e] : n; for (i = la + 1; j < e && i < hi; j++, i++) P[j] = i; j = e; }
      return P; // for each new line its old one, or -1
    }
    function S(L) { return L.map(function (q) { return q.s; }); }
    function put(md, pt, now, was) { // was: what the editor wrote for these lines before anything was typed
      var T = lines(md), V = where(T, pt), R = runs(T, V), old = lines(was == null ? '' : was), neu = lines(now), out = [], vis = [], at = V.length ? V[0] : Math.min(T.length, pt && pt[0] ? pt[0][0] : 0), k = {}, home = {}, pre = [], j, last;
      if (old.length !== V.length) old = shown(T, V); var P = pair(S(old), S(neu));
      P.forEach(function (i, n) { if (i >= 0) { last = i; home[i] = { j: n, more: [] }; } else if (last == null) pre.push(n); else home[last].more.push(n); });
      V.forEach(function (i, n) { k[i] = n; });
      function line(n, ind, g) { vis.push(out.length); out.push({ s: add(neu[n].s, ind), g: g, v: n }); }
      function lead(ind, g) { pre.forEach(function (n, x) { line(n, ind, x ? neu[n].g : g); }); var any = pre.length; pre = []; return any; }
      T.forEach(function (q, i) {
        if (!V.length && i === at) lead(0, q.g); var n = k[i]; if (n == null) { var b = out[out.length - 1]; out.push({ s: q.s, g: b && b.x && !q.g && !(LI.test(b.s) && LI.test(q.s)) ? 1 : q.g }); return; }
        var h = home[n], r = R[n]; if (!h) return; var led = lead(r.ind, q.g), s = neu[h.j].s, prev = out[out.length - 1], g = led || n && r.on && prev && prev.v === h.j - 1 ? neu[h.j].g : q.g;
        if (s === old[n].s) s = q.s; else { s = add(s, r.ind); var t = r.end && END.exec(q.s); if (t && !END.test(s) && !h.more.length) s += t[0]; }
        vis.push(out.length); out.push({ s: s, g: g, v: h.j }); h.more.forEach(function (m) { line(m, r.ind, neu[m].g); out[out.length - 1].x = 1; });
      });
      lead(0, out.length ? 1 : 0); // (past the last line)
      out.forEach(function (q, i) { var n = out[i + 1]; if ((!n || n.g) && !/^\s*(```|~~~)/.test(q.s)) q.s = q.s.replace(/\\$/, ''); if (!i) q.g = 0; });
      return { md: join(out), pt: pts(out, vis, at) };
    }
    function follow(md, pt, now) { // null: none of these lines is there any more
      var A = lines(md), B = lines(now), V = where(A, pt), P = pair(S(A), S(B)), on = {}, vis = [], last = -1; V.forEach(function (i) { on[i] = 1; });
      if (!V.length) { var n0 = pt && pt[0] ? pt[0][0] : 0, j0 = P.findIndex(function (i) { return i >= n0; }); return [[j0 < 0 ? B.length : j0, '']]; }
      P.forEach(function (i, j) { if (i >= 0) { if (on[i]) vis.push(j); last = i; } else if (on[last]) { for (var e = j; e < P.length && P[e] < 0;) e++; if (e < P.length && P[e] === last + 1 && on[last + 1]) vis.push(j); } });
      return vis.length ? pts(B, vis) : null;
    }
    return {
      lines: lines, take: take, put: put, follow: follow, mark: mark,
      make: function (md, V) { return pts(lines(md), V); }, which: function (md, pt) { return where(lines(md), pt); },
      ok: function (v) { if (!Array.isArray(v)) return null; v = v.filter(function (q) { return Array.isArray(q) && q[0] >= 0; }).map(function (q) { return [q[0] | 0, String(q[1] || '')]; }); return v.length ? v : null; },
      of: function (b) { // the words a box shows
        if (!b || !b.pt) return b && b.md || ''; var m = memo && memo.get(b); if (m && m.md === b.md && m.pt === b.pt) return m.t; var t = take(b.md, b.pt); if (memo) memo.set(b, { md: b.md, pt: b.pt, t: t }); return t;
      }
    };
  })();

  var M = 16;                 // margin around the content
  var LIB = function () { return window.QNLib; };

  // Blank lines between paragraphs. Markdown treats several blank lines as one, so an empty paragraph is
  // saved as a line holding only &nbsp; (Obsidian and other apps show it as an empty line too).
  var NBSP = '\u00a0', SPACER = '&nbsp;';
  function getMd(ed, part) { // part (3.103): a piece of the text (a doc of the same kind)
    var doc = part || ed.state.doc, schema = ed.schema, kids = [], any = !!part;
    doc.forEach(function (node) {
      if (node.type.name === 'paragraph' && node.childCount === 0) { any = true; kids.push(schema.nodes.paragraph.create(node.attrs, schema.text(NBSP))); }
      else kids.push(node);
    });
    if (!any) return LIB().getMarkdown(ed);
    var md = ed.storage.markdown.serializer.serialize(doc.type.create(doc.attrs, kids));
    md = md.replace(/(^[ \t]*[-*] \[[ xX]\][^\n]*)\n\n(?=[ \t]*[-*] \[[ xX]\])/gm, '$1\n');
    md = md.replace(/^(\u00a0|&nbsp;|&#160;)$/gm, SPACER);
    return md.replace(/(\s*&nbsp;)+\s*$/, ''); // empty lines at the very end mean nothing
  }
  // Loading: each &nbsp; line becomes an empty paragraph again, so the caret starts on a truly empty line.
  function toEditor(md) { return String(md || '').replace(/^&nbsp;[ \t]*$/gm, '<p></p>'); }

  // (3.27.1) The editor had no tables or raw HTML blocks: it flattened a table into one run of words the moment a
  // note was opened and saved. Each block of HTML is set aside before the box loads, shown as one line like
  // ⟦html 1⟧, and put back exactly as written when the box is saved. Delete the line to delete it. (Tables until 3.72 too.)
  // (3.73) Tables are edited in the box now (Markdown pipe tables, and the HTML tables the editor writes for the ones a pipe
  // table can't hold): only other blocks of HTML are set aside.
  var HTMLB = /^\s{0,3}<(div|details|iframe|section|center|video|audio|pre|ul|ol|blockquote|figure|p)\b/i;
  function protect(md) {
    var lines = String(md || '').split('\n'), out = [], keep = [], i = 0, fence = null;
    function take(kind, from, to, label) {
      keep.push(lines.slice(from, to).join('\n'));
      out.push('', '\u27e6' + kind + ' ' + keep.length + (label ? ': ' + label : '') + '\u27e7', '');
    }
    while (i < lines.length) {
      var L = lines[i], f = /^\s*(```|~~~)/.exec(L);
      if (f) { fence = fence ? (L.indexOf(fence) >= 0 ? null : fence) : f[1]; out.push(L); i++; continue; }
      if (!fence && HTMLB.test(L)) {
        var k = i; while (k < lines.length && lines[k].trim() !== '') k++;
        take('html', i, k, ''); i = k; continue;
      }
      out.push(L); i++;
    }
    return { text: keep.length ? out.join('\n') : String(md || ''), keep: keep };
  }
  function unprotect(md, keep) {
    if (!keep || !keep.length) return md;
    return md.replace(/\u27e6(?:table|html) (\d+)[^\u27e7]*\u27e7/g, function (m, n) { return keep[+n - 1] != null ? keep[+n - 1] : m; });
  }

  // (3.92) How text is aligned: kept beside the Markdown (b.ta, see notes.js), read from the editor and put back into it.
  var TA = { center: 'c', right: 'r', justify: 'j' }, TAN = { c: 'center', r: 'right', j: 'justify' };
  function taBlocks(doc) { // the paragraphs and headings with something in them; none: all of them
    var all = [], L; doc.descendants(function (nd, pos) { if (nd.type.name === 'paragraph' || nd.type.name === 'heading') { var t = nd.textContent.replace(/\s+/g, ''); all.push({ pos: pos, a: TA[nd.attrs.textAlign] || '', t: t, any: !!t || nd.childCount > 0 }); return false; } });
    L = all.filter(function (q) { return q.any; }); return L.length ? L : all;
  }
  function taMark(t) { var h = 5381; for (var i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return (h % 1679616).toString(36); }
  function taOf(ed) {
    var any = false, L; ed.state.doc.descendants(function (nd) { if (nd.attrs && TA[nd.attrs.textAlign]) any = true; return !any; }); if (!any) return null;
    L = taBlocks(ed.state.doc); if (L.every(function (q) { return q.a === L[0].a; })) return L[0].a || null;
    var out = []; L.forEach(function (q, i) { if (q.a) out.push([i, q.a, taMark(q.t)]); }); return out.length ? out : null;
  }
  function taTo(ed, ta) { // as it was saved; a paragraph that moved (a merge, another app) is found by its words
    if (!ta) return; var tr = ed.state.tr, put = function (q, a) { var nd = tr.doc.nodeAt(q.pos); if (nd) tr.setNodeMarkup(q.pos, null, Object.assign({}, nd.attrs, { textAlign: TAN[a] })); }, L;
    if (typeof ta === 'string') tr.doc.descendants(function (nd, pos) { if (nd.type.name === 'paragraph' || nd.type.name === 'heading') { put({ pos: pos }, ta); return false; } });
    else {
      L = taBlocks(ed.state.doc); var mk = L.map(function (q) { return taMark(q.t); }), used = {}, rest = [];
      ta.forEach(function (q) { var at = -1; mk.forEach(function (m, i) { if (m === q[2] && !used[i] && (at < 0 || Math.abs(i - q[0]) < Math.abs(at - q[0]))) at = i; }); if (at < 0) rest.push(q); else { used[at] = 1; put(L[at], q[1]); } });
      rest.forEach(function (q) { if (L[q[0]] && !used[q[0]]) { used[q[0]] = 1; put(L[q[0]], q[1]); } });
    }
    if (tr.docChanged) ed.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true));
  }

  function el(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Drawing lives in ink.js (layers, brushes, erasers, lasso, nudge, fills).
  var INK = { pen: 1, curve: 1, vector: 1, erase: 1, lasso: 1, nudge: 1, fill: 1, guide: 1, artboard: 1 }; // (3.52, #145) artboard
  // (3.35) Paper on the page: its starting size (px). A sheet and cardboard go behind drawings, to draw and stick on.
  var PAPER_C = { sticky: '#ffe680', card: '#fffefa', sheet: '#fffdf7', kraft: '#c9a47a' }; // the colour a paper has by itself
  // (3.90, #299) The colour of a piece of paper, on any kind of it (till 3.89 only stickies showed theirs). On a dark one the ink is light.
  function darkC(c) { var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c || ''); return !!m && parseInt(m[1], 16) * 0.299 + parseInt(m[2], 16) * 0.587 + parseInt(m[3], 16) * 0.114 < 118; }
  function dress(e, c) { if (c) { e.style.setProperty('--qn-sc', c); var v = darkC(c) ? 'dk' : 'lt'; if (e.dataset.sc !== v) e.dataset.sc = v; } else if (e.dataset.sc) { delete e.dataset.sc; e.style.removeProperty('--qn-sc'); } }
  var PAPER = { sticky: { w: 200, h: 200 }, card: { w: 300, h: 180 }, sheet: { w: 520, h: 700 }, kraft: { w: 380, h: 280 } };

  // ---------- The canvas ----------
  function NoteCanvas(host, wrap, note, hooks) {
    var self = this;
    // Every listener on the shared page elements is removed again when the note closes. (Before 3.4 they stayed,
    // so each note opened in a session added another copy that handled every touch and pen movement again.)
    var offs = [];
    function on(t, type, fn, opt) { t.addEventListener(type, fn, opt); offs.push(function () { t.removeEventListener(type, fn, opt); }); }
    var lift = el('div', 'stage-lift', host), stage = el('div', 'stage', lift); // (3.97.6, #341) lift: carries the page while it moves, see liftView
    on(host, 'pointerdown', function (ev) { hostR = null; hostDown[ev.pointerId] = 1; hostRect(); }, true);
    on(host, 'pointerup', hostUp, true); on(host, 'pointercancel', hostUp, true);
    on(window, 'resize', function () { hostR = null; });
    // The page behind everything (3.19): plain, grid, dots or lines, on the theme's paper or a paper colour.
    var pageBg = el('div', 'page-bg', stage);
    // (3.23) Two background layers, drawn by bg.js: a grid over a texture (paper, cloth, wood, steel, boards…).
    function setPage(page) {
      var pc = getComputedStyle(stage).getPropertyValue('--paper').trim(), themeDark = window.QNBg && /^#[0-9a-f]{6}$/i.test(pc) ? window.QNBg.isDark(pc) : false;
      var C = window.QNBg ? window.QNBg.css(page, themeDark) : { any: false };
      stage.classList.toggle('on-paper', !!C.color);
      if (C.ink) { stage.style.setProperty('--ink', C.ink); } else stage.style.removeProperty('--ink');
      pageBg.style.display = C.any ? '' : 'none';
      pageBg.style.backgroundColor = C.color || 'var(--paper)';
      pageBg.style.backgroundImage = C.image || 'none';
      pageBg.style.backgroundSize = C.size || '';
      pageBg.style.setProperty('--qn-m', M + 'px');
    }
    setPage(note.page);
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ink-layer');
    stage.appendChild(svg);
    var selBox = el('div', 'sel hidden', stage);
    // (3.93.2, #320) A ••• at the top right of what is picked, on the screen (the same size at any zoom); Delete is the last thing in its list. It stood open beside it, and read as if it deleted the note.
    var selBar = el('div', 'selbar hidden', host), selMenu = null, selTop = 0;
    selBar.innerHTML = '<button type="button" data-act="more" aria-haspopup="menu" aria-expanded="false"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>';

    var boxes = note.boxes;
    var zPos = {}, zIdx = {}, zTie = {}; // each text box's depth and place in the stack (worked out by ink.js)
    if (!Array.isArray(note.ink) || !note.ink.length) note.ink = [window.QNInk.newLayer()];
    var ink = note.ink;
    if (!Array.isArray(note.links)) note.links = [];
    var links = note.links; // (3.35) connectors: { id, a, b (box ids), e: end marks '>' | '<>' | '', k: 'curve' | 'line', (3.95) c: colour, s: 'dash' | 'dot', w: thickness }
    var editors = {};          // box id -> { el, ed }
    var tool = 'type', penSeen = !!(hooks.penKnown && hooks.penKnown());
    // A finger draws, scrolls, or (auto) draws until a pen has been used on this device.
    function fingerDraws() { var m = hooks.finger ? hooks.finger() : 'auto'; return m === 'draw' || (m !== 'scroll' && !penSeen); }

    // The title, labels and "Edited" line sit on the page above the text, so they move and zoom with it.
    // (3.33, #90) The top buttons and tabs float over the page: this much of the top of the screen is under them.
    function topIn() { return hooks.topInset ? hooks.topInset() : 0; }
    var head = hooks.head ? hooks.head() : null, headH = 0, headRO = null;
    function placeHead() {
      if (!head) return;
      head.style.width = Math.max(240, host.clientWidth) + 'px';
      headH = head.offsetHeight;
      head.style.top = (-headH) + 'px';
    }
    if (head) {
      head.classList.add('in-page'); stage.appendChild(head); placeHead();
      if (window.ResizeObserver) headRO = new ResizeObserver(function () {
        var h = headH; placeHead();
        if (h === headH) return;
        if (!h && view) { view.y += headH; applyView(); } // measured for the first time: show it
        mapChanged();
      });
      if (headRO) headRO.observe(head);
    }

    // ---- The view: an endless page you can move, zoom and turn ----
    // A point on the page (stage coordinates) appears on screen at (x, y) + rotate(r) · z · point.
    var VKEY = 'qn-view:' + note.id;
    var view = { x: 0, y: headH + topIn(), z: 1, r: 0, h: 2 };
    try {
      var sv = JSON.parse(localStorage.getItem(VKEY) || 'null');
      if (sv && isFinite(sv.z)) { view = sv; if (!sv.h) { view.y += headH; view.h = 1; } if (view.h === 1) { view.y += topIn(); view.h = 2; } } // saved before the title moved onto the page (h 1) / before the top buttons floated over it (h 2)
    } catch (e) {}
    var ZMIN = 0.01, ZMAX = 12, viewTimer = null;
    function clampZ(z) { return Math.max(ZMIN, Math.min(ZMAX, z)); }
    function toWorld(sx, sy) { var dx = sx - view.x, dy = sy - view.y, c = Math.cos(-view.r), s = Math.sin(-view.r); return [(dx * c - dy * s) / view.z, (dx * s + dy * c) / view.z]; }
    function toScreen(wx, wy) { var c = Math.cos(view.r), s = Math.sin(view.r); return [view.x + (wx * c - wy * s) * view.z, view.y + (wx * s + wy * c) * view.z]; }
    // (3.48.0, #175) Where the page area is on screen. Asking the browser for it after the page has changed (a line rubbed
    // out, the view moved, the picture shown) makes it work out the whole page's style and layout there and then, inside
    // the pointer-move handler: on a busy page that was most of the 100 ms moves seen on the Tab S6 Lite while erasing,
    // slicing and panning. The page area doesn't move while a pen or finger is down, so it is measured once when one comes
    // down and kept until the last one lifts (otherwise kept for one frame).
    var hostR = null, hostDown = {}, hostRaf = 0;
    function hostRect() {
      if (hostR) return hostR;
      hostR = host.getBoundingClientRect();
      if (!Object.keys(hostDown).length && !hostRaf) hostRaf = requestAnimationFrame(function () { hostRaf = 0; if (!Object.keys(hostDown).length) hostR = null; });
      return hostR;
    }
    function hostUp(ev) { delete hostDown[ev.pointerId]; setTimeout(function () { if (!Object.keys(hostDown).length) hostR = null; }, 0); } // after this lift's own handlers
    function local(ev) { var r = hostRect(); return [ev.clientX - r.left, ev.clientY - r.top]; }
    // While typing, the line being typed stays in view, about a third of the way down the space the keyboard leaves
    // (3.23). The page moves only when the caret gets near the edges of that space.
    var caretRaf = 0;
    function keepCaret() {
      cancelAnimationFrame(caretRaf);
      caretRaf = requestAnimationFrame(function () {
        if (SP && SP.E) { spCaret(); return; } // (3.102, #361)
        if (LN) { lnCaret(); return; } // (3.87.2, #304) in Nest the page is hidden: its column scrolls
        var s = window.getSelection(); if (!s || !s.rangeCount || !active) return;
        // (3.32, #84) Only while a text box really has the caret. After a tap outside, the keyboard closes and this ran on
        // a leftover selection, moving the page so the text jumped away from where it was left.
        var fe = document.activeElement; if (!fe || !fe.closest || !fe.closest('.box') || !stage.contains(fe)) return;
        var r = s.getRangeAt(0).getBoundingClientRect(); if (!r || (!r.height && !r.top)) return;
        var vv = window.visualViewport, top = (vv ? vv.offsetTop : 0), hgt = vv ? vv.height : innerHeight, hr = host.getBoundingClientRect();
        var lo = Math.max(hr.top + topIn(), top) + 40, hi = Math.min(hr.bottom, top + hgt) - 60;
        var fb = document.querySelector('.tabcard.low') || document.getElementById('fmtBar'); if (fb && fb.offsetHeight) { var ft = fb.getBoundingClientRect().top; if (ft > top) hi = Math.min(hi, ft - 28); } // (3.61, #244) the formatting bar (two rows) is part of what covers the page
        if (hi - lo < 80) return;
        var want = null;
        if (r.bottom > hi) want = lo + (hi - lo) * 0.38; else if (r.top < lo) want = lo + (hi - lo) * 0.25;
        if (want == null) return;
        view.y += want - (r.top + r.bottom) / 2; applyView();
      });
    }
    if (window.visualViewport) on(window.visualViewport, 'resize', function () { if (active) keepCaret(); });
    // (3.45) Scroll mode, in place of Linear mode (3.23 to 3.44, kept in the branch archive/linear-mode): the free canvas
    // with all its zooming and turning, but one finger (and the mouse wheel) moves the page only straight up and down or
    // straight across the screen, whichever way the move starts. Two fingers still zoom, turn and move freely. A phone
    // held upright opens notes in Scroll mode (View › Scroll mode); the Scroll / Free button switches it for this note.
    // Saved with the note's view as before (view.mo 'lin' = Scroll mode, 'free'), so earlier versions read it as Linear mode.
    var modeOv = view.mo === 'lin' || view.mo === 'free' ? view.mo : null; // 'lin' | 'free' | null (follow View › Scroll mode)
    function phoneNow() { return Math.min(screen.width, screen.height) < 600; }
    function scrollMode() {
      if (modeOv) return modeOv === 'lin';
      var pref = (window.QNPageMode || 'auto');
      return pref === 'on' || (pref === 'auto' && phoneNow() && innerHeight > innerWidth);
    }
    self.scrollMode = scrollMode;
    // (3.97.6, #341) While the page moves or zooms, the browser keeps it as a picture and only moves and scales that. A picture
    // of a layer that will change is never painted smaller than full size (Chrome), so at 35% every pinch painted about eight
    // screens' worth, and again on every frame, because names and edges were kept at their size on screen all along. So the
    // page keeps the view it was last painted for (LF), at its size on screen, and the box around it (lift) does the moving.
    // It is painted anew once the zoom has changed by a good step, and when the page rests; names and edges follow then.
    var TC = null; // (3.98) choosing what Tidy may change (tcOpen)
    var LF = null, liftT = 0, liftAt = 0;
    function stageAt() { stage.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) rotate(' + view.r + 'rad) scale(' + view.z + ')'; }
    function liftBase() { LF = { x: view.x, y: view.y, z: view.z, r: view.r, at: performance.now() }; stageAt(); lift.style.transform = 'none'; }
    function liftView() {
      var now = performance.now(), run = !!gest || now - liftAt < 120; liftAt = now; // one jump to a place needs no picture
      clearTimeout(liftT);
      if (!LF) {
        if (!run || !shown) { stageAt(); shown = { x: view.x, y: view.y, z: view.z, r: view.r }; return; }
        LF = { x: shown.x, y: shown.y, z: shown.z, r: shown.r, at: now }; lift.style.willChange = 'transform';
      }
      var q = view.z / LF.z;
      var still = !gest && (q !== 1 || view.r !== LF.r) && view.z === shown.z && view.r === shown.r; // the zoom is done, the page only glides on: sharp again
      if ((q > 1.6 || q < 1 / 1.6 || still) && now - LF.at > 90) liftBase();
      else lift.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) rotate(' + (view.r - LF.r) + 'rad) scale(' + q + ') translate(' + -LF.x + 'px,' + -LF.y + 'px)';
      shown = { x: view.x, y: view.y, z: view.z, r: view.r };
      liftT = setTimeout(liftRest, 240); // as long as the drawing's own picture stays (PIC in ink.js)
    }
    function liftRest() { // the page rests: sharp at its zoom; with fingers still on it, it stays a picture
      clearTimeout(liftT); if (!LF) return;
      var z = LF.z; if (LF.z !== view.z || LF.r !== view.r || !gest) liftBase();
      if (!gest) { LF = null; lift.style.willChange = lift.style.transform = ''; }
      if (z !== view.z) eng.drawUi(); if (!gest && rbZ.length) rbZoom(); // (3.110) ribbons too
    }
    var shown = null;
    function applyView() {
      liftView();
      if (eng) eng.viewChanged();
      var sr = selected && itemRect(selected); if (sr) placeSelBar(sr); else if (active) markSize(); if (selLink) placeLinkBar(); if (ldTagEl) ldTagAt(); if (ldEl && !LN) ldShut();
      if (hooks.view && !LN) hooks.view({ z: view.z, r: view.r }); // (3.93) in Nest the button shows the size of Nest (lnZoomPut), not of the hidden page
      clearTimeout(viewTimer); viewTimer = setTimeout(function () { try { localStorage.setItem(VKEY, JSON.stringify(view)); } catch (e) {} }, 400);
      if (MP) { MP.vt = performance.now(); mapSoon(); }
      if (WD) wdSoon();
      if (TC) tcSoon(); if (rbZ.length) { clearTimeout(rbZT); rbZT = setTimeout(rbZoom, 260); }
    }
    var eng = null;
    eng = new window.QNInk.Engine({
      center: function () { var w = toWorld(host.clientWidth / 2, host.clientHeight / 2); return [w[0] - M, w[1] - M, -(view.r || 0)]; }, // the middle of the screen, and the page's turn
      uiHost: host, toScreen: function (x, y) { return toScreen(x + M, y + M); }, zoom: function () { return view.z; }, zoomUi: function () { return LF ? LF.z : view.z; }, // (3.97.6) the zoom that what is drawn on the page itself is sized for
      zoomTo: function (b) { fitRect(b, true); },
      noteId: function () { return note.id; }, dupOwn: function () { return ldPref().make !== 'ask'; }, toSpace: function (P) { spPicked(P, null); }, toNest: function (P) { lnOpenAt(P); }, toBring: hooks.bring ? function (P) { biPage(P); } : null, toAsk: hooks.ask ? function (P) { qPage(P); } : null, toSpark: hooks.spark ? function (P) { skAsk(P); } : null, toRib: hooks.rib ? function (P) { rbPage(P); } : null, ribUp: function (a) { return rbUp(a); }, ribAt: function (id, r) { if (rbA) rbAt2(rbA[id], r); }, cardOf: function (it) { return !!hooks.cardPut && !!lcOf(lnModel().N[it.id]); }, cardDo: function (id, k, r) { if (k === 'lctype') lcPage(id); else lcPlaces(id, r); }, dupAsk: function (b, go) { if (ldPref().make !== 'ask') return false; ldAsk(b.getBoundingClientRect(), go); return true; }, ldMove: function () { stage.classList.add('ld-mv'); }, // (3.101)
      linPicked: function (on) { if (ldHad || ldTagEl || Object.keys(ldI).length) ldTag(); if (lnMk && lnMk.classList.contains('hidden') === on) { lnMk.classList.toggle('hidden', !on); lnPillAt(); } }, // (3.84) on the page from Lineage, something picked: Make a card, by name, beside the way back
      layers: ink, svg: svg, stage: stage, margin: M, boxes: boxApi(),
      toPage: function (cx, cy) { var r = hostRect(), w = toWorld(cx - r.left, cy - r.top); return [w[0] - M, w[1] - M]; }, // (3.52, #145) a point on screen, on the page
      fingerScrolls: function () { return !fingerDraws(); },
      labelNow: function () { return !!(hooks.paperOn && hooks.paperOn()); }, // (3.77, #264) the Paper tool is in use (it works on the page as Text)
      labelDown: function (ev, a) { if (tool !== 'link' || !a) return false; linkStart(ev, a.tb || a.id); return true; }, // (3.63, #238) Connect from an artboard's name label
      artboard: function (k, a, b) { if (k === 'export') self.exportArtboard(a.id); else if (k === 'dup') ldAsk(b.getBoundingClientRect(), function (l) { ldPageDup(a.id, l); }); else { if (k === 'made') self.goArtboard(a.id); if (hooks.artboard) hooks.artboard(k, a, b); } },
      changed: function () { changed('ink'); },
      notice: function (t) { if (hooks.notice) hooks.notice(t); },
      textLook: function (t) { if (hooks.textLook) hooks.textLook(t); },
      curveInfo: function (st) { if (hooks.curveInfo) hooks.curveInfo(st); },
      vectorInfo: function (st) { if (hooks.vectorInfo) hooks.vectorInfo(st); }, // (3.64) the Vector tool's card follows the path being edited
      mirrorInfo: function () { if (hooks.mirrorInfo) hooks.mirrorInfo(); }, // (3.85) the mirror line was switched on or off
      vectorTpl: function (t, pen, live) { if (hooks.vectorTpl) hooks.vectorTpl(t, pen, live); }, // (3.66) the settings for new paths and shapes
      noteTitle: function () { return hooks.noteTitle ? hooks.noteTitle() : ''; }, // (3.69) an SVG file's name
      toTool: function (t) { if (hooks.autoTool) hooks.autoTool(t); else self.setTool(t); },
      toNewNote: hooks.toNewNote ? function (d, move) { return hooks.toNewNote(d, move); } : null,
      copyLink: hooks.copyLink ? function (b) { return hooks.copyLink(b); } : null,
      gradRow: hooks.gradRow ? function (g) { return hooks.gradRow(g); } : null, gradTap: hooks.gradTap ? function (b, w) { hooks.gradTap(b, w); } : null, look: hooks.look ? function (L) { return hooks.look(L); } : null, // (3.87) gradients that are kept; the look copied
      pickColour: hooks.pickColour ? function (btn, T) { hooks.pickColour(btn, T); } : null, // (3.79) the Colours card for a path's stroke or fill
      shelves: hooks.shelves || null, // (3.80) the selection bar as shelves
      newPattern: hooks.newPattern ? function () { hooks.newPattern(); } : null,
      imageUrl: function (src) { return hooks.imageUrl ? hooks.imageUrl(src) : null; },
      grid: function () { // (3.68) the page's grid, for snapping: one tile's size in page units (null: no grid shown)
        var B = window.QNBg; if (!B) return null; var g = B.parse(note.page); if (!g.g || g.gv === false) return null;
        var t = B.gridTile(g.g, '#000', g.gs || 1); return t ? { w: t.w, h: t.h } : null;
      },
      view: function () { // the part of the page on screen, as a box in page coordinates
        var W = host.clientWidth, H = host.clientHeight, pts = [toWorld(0, 0), toWorld(W, 0), toWorld(0, H), toWorld(W, H)];
        var xs = pts.map(function (q) { return q[0]; }), ys = pts.map(function (q) { return q[1]; });
        var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
        return { x: x0 - M, y: y0 - M, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 };
      }
    });
    var selected = null;       // { kind: 'box'|'ink', id }
    var hist = [], future = [], textTimer = null, mdTimer = null;
    var branches = [], pins = []; // (3.51, #141) side branches { from: the version they leave, steps: [versions, in order], at } and saved points { s: version, name }
    var active = null;         // the editor with the caret
    var LC = null, XS = null;  // (3.105) the card of another note being typed in; the last step that changed another note (each knows the one before it)

    // A version for undo: the text boxes as text, the drawing as its layers and the (unchanging) items in them.
    // Items are shared between versions, never copied: ink.js swaps in a copy before changing one.
    function copyLayers(ls) { return ls.map(function (l) { var c = {}; for (var k in l) c[k] = l[k]; c.items = l.items.slice(); return c; }); }
    function snapshot() { return { boxes: JSON.stringify(boxes.map(function (b) { var o = { id: b.id, x: b.x, y: b.y, w: b.w, md: b.md }; if (b.l) o.l = b.l; if (b.r) o.r = b.r; if (b.lk) o.lk = 1; if (b.hp) o.hp = 1; if (b.ld) o.ld = b.ld; if (b.lo) o.lo = b.lo; if (b.pt) o.pt = b.pt; if (b.gp) o.gp = b.gp; if (b.g) o.g = b.g; if (b.co) o.co = b.co; if (b.z != null) o.z = b.z; if (b.ls) o.ls = b.ls; if (b.ps != null) o.ps = b.ps; if (b.tk != null) o.tk = b.tk; if (b.ta) o.ta = b.ta; if (b.tb) o.tb = b.tb; if (b.hr) o.hr = b.hr; if (b.st) { o.st = b.st; o.sc = b.sc; o.h = b.h; } if (b.ab) o.ab = b.ab; if (b.au) { o.au = b.au; if (b.au2) o.au2 = b.au2; } return o; })), ink: copyLayers(ink), links: JSON.stringify(links), x: XS }; }
    function sameAs(a, b) {
      if (!b || a.boxes !== b.boxes || a.links !== b.links || a.ink.length !== b.ink.length) return false;
      for (var i = 0; i < a.ink.length; i++) {
        var x = a.ink[i], y = b.ink[i];
        if (x.id !== y.id || x.name !== y.name || x.gid !== y.gid || x.gname !== y.gname || x.vis !== y.vis || x.lock !== y.lock || x.op !== y.op || x.blend !== y.blend || x.clip !== y.clip || x._ab !== y._ab || x._xt !== y._xt || x.items.length !== y.items.length) return false; // (3.52) _ab: artboards (a new list on each change)
        for (var j = 0; j < x.items.length; j++) if (x.items[j] !== y.items[j]) return false;
      }
      return true;
    }
    hist.push(snapshot()); hist[0].at = Date.now();
    var lastRec = Date.now();
    // (3.51, #141) Each version also keeps the tool in use and the time (two small fields: the cost per stroke stays the
    // same). Its name in the History panel is worked out only when the panel shows it (stepLabel). Steps undone and then
    // replaced by a new one are kept as a side branch (by reference, nothing copied).
    function trimHist() {
      while (hist.length > 200) { var gone = hist.shift(); branches = branches.filter(function (b) { return b.from !== gone; }); }
    }
    function keepBranch(from, steps) { if (!steps.length) return; branches.push({ from: from, steps: steps, at: Date.now() }); if (branches.length > 12) branches.shift(); }
    var noRec = 0; // (3.90) several changes, one step for Undo: only the last one is recorded
    function record() {
      if (noRec) return;
      if (LC) lcPush(); // (3.105)
      if (ldAll()) return; // (3.101) every linked duplicate has the words of the one that changed; one just emptied, with new words perhaps to come: no step yet
      lastRec = Date.now();
      var s = snapshot();
      if (sameAs(s, hist[hist.length - 1])) return;
      s.at = lastRec; s.tl = hooks.histTag ? hooks.histTag() : eng.tool();
      if (future.length) keepBranch(hist[hist.length - 1], future.slice().reverse());
      hist.push(s); trimHist();
      future = [];
      hooks.history(hist.length > 1, false); spHist();
    }
    // Text boxes belong to a drawing layer (the bottom one unless placed on another): hidden, locked and faded
    // with it. (Since 3.18.2 text and drawings stack by what is in front: see the order in ink.js.)
    function layerOfBox(b) {
      for (var i = 0; i < ink.length; i++) if (ink[i].id === b.l) return ink[i];
      // Text without a layer (or whose layer was deleted) goes on the bottom one, and stays there once there are
      // several layers (so moving layers around doesn't move the text to another one).
      if (ink.length > 1) b.l = ink[0].id; else delete b.l;
      return ink[0];
    }
    function boxLocked(b) { var L = b && layerOfBox(b); if (b && b.lk) { if (hooks.notice) hooks.notice(LN ? 'This card is locked: tap the lock in its row to open it.' : 'This one is locked: tap its lock to open it.'); return true; } if (!L || !L.lock) return false; if (hooks.notice) hooks.notice('This text is on a locked layer: unlock the layer to type in it.'); return true; } // (3.83.1)
    function lkBoxAt(p) { for (var i = boxes.length - 1; i >= 0; i--) { var b = boxes[i], e = editors[b.id]; if (b.lk && e && p[0] >= b.x && p[0] <= b.x + e.el.offsetWidth && p[1] >= b.y && p[1] <= b.y + e.el.offsetHeight) return boxLocked(b); } return false; }
    function applyBoxLayers() {
      boxes.forEach(function (b) {
        var e = editors[b.id], L = layerOfBox(b); if (!e || !L) return;
        e.el.style.display = L.vis === false ? 'none' : '';
        var op = (L.op == null ? 1 : L.op) * (b.co || 1);
        e.el.style.opacity = op === 1 ? '' : op;
        var lk = !!(L.lock || b.lk); e.el.classList.toggle('locked', lk); // (3.90) b.lk: this one alone
        if (!e.pending && e.ed.setEditable && e.lockState !== lk) { e.lockState = lk; e.ed.setEditable(!lk, false); } // (#253) not typing: no undo step to save
      });
    }
    self.textCounts = function () {
      var out = {};
      boxes.forEach(function (b) { if (!String(b.md || '').trim()) return; var L = layerOfBox(b); if (L) out[L.id] = (out[L.id] || 0) + 1; });
      return out;
    };
    function textStep(id) { // (#253) never save a step halfway through a rub or a drag: wait for the pen to lift
      if (self.busy()) { textTimer = setTimeout(function () { textStep(id); }, 300); return; }
      if (id) flushText(id);
      record();
    }
    function changed(kind) {
      if (eng && eng.abSync) { // (3.63, #238) paper and artboards kept in step; new things join what they were put on
        eng.abSync();
        var lids = {}; boxes.forEach(function (b) { lids[b.id] = 1; }); eng.abIds().forEach(function (id) { lids[id] = 1; });
        for (var k = links.length - 1; k >= 0; k--) if (!lids[links[k].a] || !lids[links[k].b]) links.splice(k, 1); // a connector goes with the thing at either end
      }
      ldAll(); ldItems();
      applyBoxLayers();
      hooks.change(kind);
      if (kind === 'text') { clearTimeout(textTimer); textTimer = setTimeout(textStep, 700); }
      else record();
      layout();
    }

    // ---- Size: the stage is as big as the content plus room to grow; never smaller than the screen ----
    function contentRight() {
      var r = 0, b = 0;
      boxes.forEach(function (bx) {
        var e = editors[bx.id];
        r = Math.max(r, bx.x + (bx.w || 0)); b = Math.max(b, bx.y + (e ? e.el.offsetHeight : 40));
      });
      var q = eng.bounds(); r = Math.max(r, q.r); b = Math.max(b, q.b);
      return { r: r, b: b };
    }
    // (3.48.0, #175) The page area's size, kept up to date by a resize watcher: asking for it after each change made the
    // browser lay out the busy page in the middle of every layer tap, stroke and undo.
    var hostSz = null, hostRO = null;
    function hostWH() { if (!hostSz || !hostRO) hostSz = [host.clientWidth, host.clientHeight]; return hostSz; }
    if (window.ResizeObserver) {
      hostRO = new ResizeObserver(function () { var w = host.clientWidth, h = host.clientHeight; if (hostSz && hostSz[0] === w && hostSz[1] === h) return; hostSz = [w, h]; layout(); });
      hostRO.observe(host); offs.push(function () { hostRO.disconnect(); });
    }
    function autoWidth() { return Math.max(240, hostWH()[0] - 2 * M); }
    var TEXT_W = 620;
    function byDepth() { return boxes.map(function (b, i) { return [b, zIdx[b.id] == null ? 1e9 : zIdx[b.id], i]; }).sort(function (a, b) { return a[1] - b[1] || a[2] - b[2]; }).map(function (q) { return q[0]; }); } // (3.98.1, #365) from the back to the front, as on the page
    function layout() {
      boxes.forEach(function (b) {
        var e = editors[b.id];
        if (!e) return;
        e.el.style.left = (b.x + M) + 'px'; e.el.style.top = (b.y + M) + 'px';
        e.el.style.transform = b.r ? 'rotate(' + b.r + 'rad)' : ''; // text written on a turned page stays straight to how it was written
        if (b.ls) e.el.style.setProperty('--qn-lh', b.ls); else e.el.style.removeProperty('--qn-lh'); // (3.28) line and paragraph spacing
        if (b.ps != null) e.el.style.setProperty('--qn-ps', b.ps + 'em'); else e.el.style.removeProperty('--qn-ps');
        if (b.tk != null) e.el.style.setProperty('--qn-tk', b.tk + 'em'); else e.el.style.removeProperty('--qn-tk'); // (3.34) letter spacing
        // A text box without its own width: a comfortable reading width, not the whole screen (3.18.1), so in
        // landscape the rest of the page stays free for a quick scribble with the pen.
        e.el.style.width = (b.w || Math.max(160, Math.min(TEXT_W, autoWidth() - b.x))) + 'px';
        // (3.35) Paper: a sticky note, an index card, a sheet or cardboard, with its own size and colour.
        if (b.st) { e.el.dataset.st = b.st; e.el.style.setProperty('--qn-mh', (b.h || PAPER[b.st].h) + 'px'); dress(e.el, b.sc); }
        else if (e.el.dataset.st) { delete e.el.dataset.st; e.el.style.removeProperty('--qn-mh'); dress(e.el, null); }
      });
      drawLinks();
      var c = contentRight();
      var W = Math.max(hostWH()[0], c.r + 2 * M + 160);
      var H = Math.max(hostWH()[1], c.b + 2 * M + 200);
      stage.style.width = W + 'px'; stage.style.height = H + 'px';
      if (lnk && lnk.getAttribute('width') !== String(W)) { lnk.setAttribute('width', W); lnk.setAttribute('height', H); } // (3.84) drawn above before the page had its size: on opening the connectors were 0 px wide, so none showed
      placeHead();
      if (svg.getAttribute('width') !== String(W)) svg.setAttribute('width', W); if (svg.getAttribute('height') !== String(H)) svg.setAttribute('height', H); eng.size(W, H); // (3.48.0, #175) only when changed
      ldMarks(); lcMarks(); qMarks(); drawSelection(); mapChanged(); lnSoon(); spSoon(); if (WD) { wdCheck(); wdSoon(); }
    }

    // ---- Text boxes ----
    function backPaper(e) { // (3.35) a sheet or cardboard lies under the other notes when they are at the same depth
      var first = stage.querySelector('.box'); if (first && first !== e) stage.insertBefore(e, first);
    }
    // (3.58) A card's recording parts: au is the first, au2 the rest (a card added to later, or cards combined), played in order.
    function auList(b) { return b && b.au ? [b.au].concat(b.au2 || []) : []; }
    function setAu(b, au) { // au: one part, or the whole list
      var l = Array.isArray(au) ? au.filter(Boolean) : au ? [au] : [];
      if (!l.length) return;
      b.au = l[0]; if (l.length > 1) b.au2 = l.slice(1); else delete b.au2;
    }
    self.auList = auList;
    function auBtn(e, b) { // (3.53, voice notes) the small play button on a card that remembers its part of a recording
      var x = e.querySelector('.au-play');
      if (!auList(b).some(function (q) { return q.f; })) { if (x) x.remove(); return; }
      if (x) return;
      x = el('button', 'au-play', e); x.type = 'button'; x.title = 'Play this part of the recording'; x.setAttribute('aria-label', x.title); x.textContent = '▶';
      x.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
      x.addEventListener('click', function (ev) { ev.stopPropagation(); ev.preventDefault(); if (hooks.voicePlay) hooks.voicePlay(auList(b), x); });
    }
    // (3.103) the words a box shows: all of them, or only its part (ptAll: looked at whole for now, not saved)
    var ptAll = {}, ptH = {};
    function ptOn(b) { return !!(b && b.pt && !ptAll[b.id]); }
    function bw(b) { return ptOn(b) ? window.QNPart.of(b) : b && b.md || ''; }
    function mountBox(b, later) {
      var e = el('div', 'box', stage);
      if (b.st === 'sheet' || b.st === 'kraft') backPaper(e);
      e.dataset.id = b.id;
      if (zIdx[b.id] != null) e.style.zIndex = zIdx[b.id];
      var grip = el('div', 'grip', e); grip.title = 'Drag to move'; grip.innerHTML = '<svg viewBox="0 0 10 16" width="10" height="16"><circle cx="2" cy="3" r="1.4"/><circle cx="8" cy="3" r="1.4"/><circle cx="2" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="2" cy="13" r="1.4"/><circle cx="8" cy="13" r="1.4"/></svg>';
      var mount = el('div', 'ed', e);
      el('div', 'resize', e).title = 'Drag to change the width';
      auBtn(e, b); // (3.53) a card made from speech: plays its part of the recording
      var isFirst = boxes[0] === b;
      var pr = protect(bw(b)); e.addEventListener('pointerdown', function () { if (entry.ldOld) ldPut(b); }, true);
      var entry = editors[b.id] = { el: e, keep: pr.keep, pending: true };
      // (#266) Making an editor takes a while, and a busy board has dozens: `later` puts the plain words there for now.
      // makeWaiting() makes them a few at a time; anything that asks for .ed (or a press on the box) gets it at once.
      function make() {
      if (entry.ldOld) { pr = protect(bw(b)); entry.keep = pr.keep; entry.ldOld = false; } entry.part = ptOn(b); // (3.101) its words came from a linked duplicate meanwhile
      entry.pending = false; mount.textContent = '';
      var ed = LIB().makeEditor(mount, toEditor(pr.text), {
        placeholder: isFirst ? 'Note' : 'Text',
        onUpdate: function () {
          if (entry.quiet) return; // (3.101)
          entry.tabs = true; tabSoon(entry); // (3.95) sums are worked out a moment later
          clearTimeout(mdTimer);
          mdTimer = setTimeout(function () { flushText(b.id); }, 250);
          hooks.change('typing');
          clearTimeout(textTimer);
          // An undo step every pause in typing, and at least every 2 seconds while typing on.
          if (lcGuest(b) && !LC.on) { LC.on = true; lastRec = Date.now(); } // (3.105) not a step for the first letter alone: each one is saved in another note
          if (Date.now() - lastRec > 2000) { flushText(b.id); record(); }
          else textTimer = setTimeout(function () { textStep(b.id); }, 700);
          requestAnimationFrame(function () { fitBox(b); layout(); });
        },
        onFocus: function () { fitAgain(b); active = { box: b, ed: ed }; lastBoxId = b.id; focusAt = Date.now(); e.classList.add('focused'); hooks.focus(ed); },
        onBlur: function () {
          e.classList.remove('focused');
          flushText(b.id);
          // 3.27 (feedback 22 Nov): switching to another app takes the caret away. Remember where it was, so typing
          // carries on there on coming back, and keep a new empty box: it was not left, the app was.
          var sl = ed.state.selection;
          if (awayNow()) away = { id: b.id, from: sl.from, to: sl.to };
          setTimeout(function () {
            if (awayNow() || (away && away.id === b.id)) { away = away || { id: b.id, from: sl.from, to: sl.to }; return; }
            if (active && active.ed === ed && !e.contains(document.activeElement)) { hooks.blur(ed); }
            // A text box that was added and left empty goes away again.
            // (3.83.2, A5) Not while a card's number box has the focus (its Size, say): once that is left, look again.
            (function gone() {
              if (isFirst || b.st || boxes.indexOf(b) < 0 || bw(b).trim() || e.contains(document.activeElement)) return; // (paper stays, written on or not)
              var ui = document.activeElement && document.activeElement.closest && document.activeElement.closest('#pop, #tools, .shv');
              if (ui) { ui.addEventListener('focusout', function () { setTimeout(gone, 200); }, { once: true }); return; }
              removeBox(b.id);
            })();
            if (b.ld && boxes.indexOf(b) >= 0) { ldAll(true); record(); }
          }, 200);
        },
        onSelectionUpdate: function () { if (entry.quiet) return; if (entry.tabEq) tabSoon(entry); hooks.selection(ed); keepCaret(); },
        onTransaction: function () { if (!entry.quiet) hooks.selection(ed); }
      });
      Object.defineProperty(entry, 'ed', { value: ed, configurable: true, enumerable: true });
      // (3.30) What the editor makes of the text as it loads (its own way of writing the same Markdown). Saving that
      // back unchanged made opening a note count as an edit, which could collide with an edit on another device.
      if (!entry.part && (b.tb || b.hr)) try { window.QNTab.putIn(ed, b.tb, b.hr); entry.tab0 = JSON.stringify([window.QNTab.tbOf(ed), window.QNTab.hrOf(ed)]); } catch (x) {} // (3.95)
      try { entry.base = entry.last = unprotect(getMd(ed), pr.keep); } catch (x) {}
      if (b.ta && !entry.part) try { taTo(ed, b.ta); entry.ta0 = JSON.stringify(taOf(ed)); } catch (x) {} // (3.92)
      var L = layerOfBox(b); if (b.lk || L && L.lock) { entry.lockState = true; ed.setEditable(false, false); }
      }
      if (!later) { make(); return entry; }
      var wait = el('div', 'ProseMirror ed-wait', mount);
      String(pr.text || '').split(/\n+/).forEach(function (line) { line = line.replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+\.)\s+/, '').replace(/[*_`~=]{2}|<[^>]*>/g, ''); if (line) el('p', '', wait).textContent = line; }); if (typeof b.ta === 'string' && !ptOn(b)) wait.style.textAlign = TAN[b.ta];
      Object.defineProperty(entry, 'ed', { configurable: true, enumerable: true, get: function () { make(); return entry.ed; } });
      entry.make = make; entry.wait = wait;
      e.addEventListener('pointerdown', function () { if (entry.pending) make(); }, true);
      return entry;
    }
    var waitT = null;
    function makeWaiting() { // (#266) the nearest to the middle of the screen first, about a frame's worth at a time
      if (self.busy()) { waitT = setTimeout(makeWaiting, 200); return; } // never while a pen or finger is at work
      var c = toWorld(host.clientWidth / 2, host.clientHeight / 2);
      function far(b) { return Math.hypot(b.x + M - c[0], b.y + M - c[1]); }
      var list = boxes.filter(function (b) { return editors[b.id] && editors[b.id].pending; }).sort(function (a, b) { return far(a) - far(b); });
      var t0 = performance.now(), n = 0;
      while (n < list.length && (!n || performance.now() - t0 < 14)) editors[list[n++].id].make();
      layout();
      if (n < list.length) waitT = setTimeout(makeWaiting, 20);
    }
    function dropEditors() { clearTimeout(waitT); Object.keys(editors).forEach(function (id) { if (!editors[id].pending) editors[id].ed.destroy(); }); }
    // (3.95, #315) Sums in tables: worked out a moment after something changed, and always before the text is saved.
    var tabT = null;
    function tabWork(e, end) { if (!e.tabs && !e.tabEq || e.pending || !e.ed || e.ed.isDestroyed) return; e.tabs = false; e.tabbed = true; try { e.tabEq = window.QNTab.work(e.ed, { end: end, over: function () { if (hooks.tabOver) hooks.tabOver(); } }); } catch (x) { console.warn(x); } e.tabs = false; }
    function tabSoon(e) { clearTimeout(tabT); tabT = setTimeout(function () { tabWork(e); }, 140); }
    self.tabStep = function (ed) { boxes.forEach(function (b) { var e = editors[b.id]; if (e && !e.pending && e.ed === ed) { clearTimeout(textTimer); clearTimeout(mdTimer); e.tabbed = true; flushText(b.id); fitBox(b); layout(); record(); } }); }; // one step for Undo
    self.tabCaret = function () { keepCaret(); }; // the card came or grew: the cell stays in view above it
    self.tabTurned = function () { return !!(view.r && Math.abs(Math.sin(view.r)) > 0.01 || active && active.box.r); };
    function flushText(id) {
      var b = LC && id === LC_ID ? LC.b : boxes.filter(function (x) { return x.id === id; })[0], e = editors[id];
      if (!b || !e || e.pending) return; // not made yet: nothing can have been typed
      if (e.ldOld) { ldPut(b); return; } // (3.101) it still shows the old words: the new ones come from its linked duplicate
      tabWork(e);
      var md = unprotect(getMd(e.ed), e.keep);
      if (e.part) { // (3.103) it shows a part: what was typed goes back to its place in the whole
        if (!b.pt || md === e.last) return; var pq = window.QNPart.put(b.md, b.pt, md, e.last); e.last = md; e.base = null; if (pq.md === b.md) return; b.md = pq.md; b.pt = pq.pt; if (b.ld) ldSpread(b); hooks.change('text'); return;
      }
      var ch = md !== b.md && md !== e.base; if (ch) { if (b.pt) b.pt = window.QNPart.follow(b.md, b.pt, md) || b.pt; b.md = md; e.base = null; }
      var ta = taOf(e.ed), tj = JSON.stringify(ta); if (tj !== JSON.stringify(b.ta || null) && (ch || tj !== e.ta0)) { if (ta) b.ta = ta; else delete b.ta; e.ta0 = null; ch = true; } // (3.92)
      if (e.tabbed || b.tb || b.hr) { // (3.95) how its tables and lines look, and what the tables work out
        var tb = window.QNTab.tbOf(e.ed), hr = window.QNTab.hrOf(e.ed), t1 = JSON.stringify([tb, hr]);
        if (t1 !== JSON.stringify([b.tb || null, b.hr || null]) && (ch || t1 !== e.tab0)) { if (tb) b.tb = tb; else delete b.tb; if (hr) b.hr = hr; else delete b.hr; e.tab0 = null; ch = true; }
      }
      if (ch && b.ld) ldSpread(b);
      if (ch) hooks.change('text');
    }
    // ---- One card in several notes (3.105) ----
    // A card with words of another note (its home) is typed in here. LC: what is being typed in: the words sit in a text box of their own, b,
    // that is not in `boxes` (so it is never saved with this note), with a real editor, e, which sits in the card, in the space's window, in
    // a sheet, or stands on the page over the card (page). first, sent: the words when it began and as last saved. At each pause lcPush
    // saves them in the home note (hooks.cardPut, app.js) or, for a card with own words, in the item here (ow). XS: every change of another
    // note is a step that knows the one before it; a version for Undo remembers the step it belongs to (x), and lcCross takes back or does
    // again all steps between two versions.
    var LC_ID = 'lc~', lcHad = false;
    var LCI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7M6 10v10h12V10M10 20v-6h4v6"/></svg>';
    function lcP() { var p = hooks.cardPref ? hooks.cardPref() || {} : {}; return { type: p.type || 'card', scope: p.scope || 'all', sign: p.sign || 'name' }; }
    function lcOf(n) { var q = n && n.k === 'item' && lnNoteOf(n); return q && q.words ? q : null; }
    function lcMd(n) { if (n.b) return bw(n.b); var q = lcOf(n); return q ? q.md : ''; }
    function lcIn(bid) { return hooks.cardIn ? hooks.cardIn(bid) : 0; } // how many other notes show this text box
    function lcCount(q) { return hooks.cardCount ? hooks.cardCount(q.n, q.c) : 2; }
    function lcGuest(b) { return !!LC && LC.b === b; }
    function lcObj(b) { var o = { md: b.md }; ['ta', 'tb', 'hr'].forEach(function (k) { if (b[k]) o[k] = clone(b[k]); }); return o; }
    function lcSig(b) { return JSON.stringify([b.md, b.ta || null, b.tb || null, b.hr || null]); }
    function lcSay(t) { if (hooks.notice) hooks.notice(t); }
    function lcDress(c, n, q) { // a card in Nest or in the space: its paper, and the ribbon with the name of its note
      if (q.st) { c.dataset.st = q.st; dress(c, q.sc); } c.classList.add('lc', lcP().sign === 'mark' ? 'sg-mark' : 'sg-name');
      var r = el(SP && c.classList.contains('sp-c') ? 'div' : 'button', 'lc-rib', c); if (r.tagName === 'BUTTON') { r.type = 'button'; r.dataset.ln = 'note'; r.setAttribute('aria-label', q.left ? 'Its note isn\u2019t here any more' : 'Go to its note, ' + q.title); }
      r.innerHTML = LCI + '<span>' + (q.left ? 'Its note isn\u2019t here any more' : lnEsc(q.title)) + '</span>';
    }
    function lcFoot(n, q) { // at the foot of a card in Nest: the notes it is in
      var k = q ? q.left ? 0 : lcCount(q) : n.b ? lcIn(n.b.id) : 0; if (q && q.left) return '<button type="button" class="lin-b ld" data-ln="lcp"><span>The words stayed here</span></button>';
      if (!q && k) k++; return k ? '<button type="button" class="lin-b ld" data-ln="lcp" aria-label="In ' + k + ' notes: show them">' + LCI + '<span>In ' + k + '<span class="hw"> notes</span>' + (q && q.own ? ', own words' : '') + '</span></button>' : '';
    }
    function lcNew(id) { // the text box to type in; null: this one can't be changed from here
      var n = lnModel().N[id], q = lcOf(n), P = lcP(), own, b, e, pr; if (!q) return null;
      if (q.here) { var T = lnModel(), to = T.tb[q.c] || q.c; if (LN && T.N[to]) lnGo(lnPathTo(to)); else self.showBox(q.c); return null; }
      if (n.lock) { lcSay('This card is locked: tap its lock first.'); return null; } if (q.lock && !q.own && !q.left) { lcSay('This card is locked in \u201c' + q.title + '\u201d.'); return null; }
      lcEnd(); own = q.own || q.left; b = { id: LC_ID, x: n.it.x, y: n.it.y, w: Math.round(q.w || n.it.w), md: q.md }; if (q.st) { b.st = q.st; b.h = 40; if (q.sc) b.sc = q.sc; } ['ta', 'tb', 'hr'].forEach(function (k) { if (q[k]) b[k] = clone(q[k]); });
      e = mountBox(b); e.el.classList.add('lc-g'); e.el.style.left = (b.x + M) + 'px'; e.el.style.top = (b.y + M) + 'px'; e.el.style.width = b.w + 'px'; if (b.st) { e.el.dataset.st = b.st; e.el.style.setProperty('--qn-mh', '40px'); dress(e.el, b.sc); } [].forEach.call(e.el.querySelectorAll('.grip, .resize'), function (x) { if (x.className === 'grip') x.remove(); else x.style.display = 'none'; });
      LC = { id: id, it: n.it.id, src: n.it.src, b: b, e: e, r: n.r, q: q, own: own || P.scope === 'ask', ask: !own && P.scope === 'ask', first: lcObj(b), sent: lcObj(b), sheet: P.type === 'sheet', t: 0 }; if (lcGoing) { LC.first = lcGoing.first; LC.ask = lcGoing.ask && !q.left; LC.own = own || LC.ask; } return LC;
    }
    function lcPush() { // what was typed since the last time, to its place
      var q = LC, now, r; if (!q || q.busy) return; now = lcObj(q.b); if (lcSig(now) === lcSig(q.sent) || !String(now.md || '').trim()) return; q.busy = true; q.on = false; // (emptied: perhaps new words come)
      try {
        if (!q.own) { r = hooks.cardPut(q.src, now, q.sent); if (r) { XS = { p: XS, k: 'w', src: q.src, a: q.sent, b: now, t: q.q.title }; eng.cardSet(q.it, { lw: lcLast(r.md, q.q) }); q.t++; } else { q.own = true; q.ask = false; lcSay('Its note isn\u2019t here any more: these words stay in this one.'); lcActsPut(); } }
        if (q.own) eng.cardSet(q.it, { ow: now.md, lw: lcLast(q.first.md, q.q) }); q.sent = now; if (LN) LN.M = null; hooks.change('text');
      } finally { q.busy = false; }
    }
    function lcLast(md, q) { var o = { m: md }; if (q.st) o.s = q.st; if (q.sc) o.c = q.sc; return o; }
    function lcKill(q) { // the guest goes
      if (q.out) document.removeEventListener('pointerdown', q.out, true); if (q.el) q.el.remove(); if (q.hid) q.hid.style.visibility = ''; if (active && active.box === q.b) active = null; if (!q.e.pending) try { var ed = q.e.ed; if (hooks.blur) hooks.blur(ed); ed.destroy(); } catch (x) {} q.e.el.remove(); if (editors[LC_ID] === q.e) delete editors[LC_ID]; stage.classList.remove('lc-on');
    }
    function lcDrop() { var q = LC; if (!q) return; clearTimeout(mdTimer); clearTimeout(textTimer); LC = null; lcKill(q); } // without saving: everything was saved just before (Undo)
    function lcEnd(quiet) { // typing ends, wherever it is
      if (!LC) return; if (LN && LN.E && lcGuest(LN.E.b)) { lnEditEnd(!quiet); return; } if (SP && SP.E && lcGuest(SP.E.b)) { spEditEnd(); return; } lcShut(quiet);
    }
    function lcShut(quiet) {
      var q = LC, blank, ch, h, z, it; if (!q) return; clearTimeout(mdTimer); clearTimeout(textTimer); if (q.e.el.contains(document.activeElement) || q.el && q.el.contains(document.activeElement)) document.activeElement.blur();
      flushText(LC_ID); blank = !String(q.b.md || '').trim(); lcPush(); ch = lcSig(q.sent) !== lcSig(q.first);
      if (ch) { // the card on the page gets long enough for its words
        var m = q.e.el.querySelector('.ed') || q.el && q.el.querySelector('.ed'); if (m && m.parentNode !== q.e.el) q.e.el.appendChild(m); [].forEach.call(q.e.el.querySelectorAll('.lc-act'), function (x) { x.remove(); }); q.e.el.style.transform = ''; q.e.el.style.setProperty('--qn-mh', '0px'); h = m ? m.offsetHeight : 0;
      }
      LC = null; lcKill(q); it = ch && lnModel().N[q.id]; if (it) { z = Math.max(0.4, Math.min(2, it.it.w / q.b.w)); h = Math.ceil(h * z + 36); if (h > it.it.h + 1) { spIn(function () { eng.cardSet(q.it, { h: h }); LN.M = null; if (!it.it.r) lnFits(q.id, q.r); }); layout(); } }
      if (ch) { var s = hist[hist.length - 1]; if (q.t && s.x === XS && !future.length) { var s1 = snapshot(); s1.at = s.at; s1.tl = s.tl; hist[hist.length - 1] = s1; } else record(); hooks.change('text'); } // (the new size belongs to the same step)
      if (quiet) return; lcShow(); if (blank) { lcSay('A card of another note can\u2019t be left empty from here: it keeps its words. Delete it to take it out of this note.'); return; }
      if (!ch) return; if (q.ask && q.own) { lcAsk(q); return; } if (!q.own) lcSay('Changed in ' + lcCount(q.q) + ' notes. Undo takes it back in all of them.');
    }
    function lcShow() { if (LN) { LN.M = null; LN.old = true; lnSoon(); } if (SP) spDraw(true); lcMarks(); } // shown afresh
    function lcAt() { return { left: innerWidth / 2 - 165, right: innerWidth / 2 + 165, top: innerHeight * 0.34, bottom: innerHeight * 0.34 }; }
    function lcAsk(q) { // (Settings: It asks after) the words are this card's own until the answer; no answer: they stay so
      ldCard('<b class="tt">Where should this change go?</b><div class="ld-two"><button type="button" data-v="all"><b>In all ' + lcCount(q.q) + ' notes</b><small>its own note and wherever it shows</small></button><button type="button" data-v="own"><b>Only here</b><small>this note keeps words of its own</small></button></div>', lcAt(), function (v) { if (v === 'own') { lcSay('Only here: the other notes keep theirs.'); return; } lcEvery(q.id, q.sent, q.first); });
    }
    function lcEvery(id, now, was) { // own words go to the home, and the card follows it again
      var n = lnModel().N[id], q = lcOf(n), r; if (!q || q.left) return; r = hooks.cardPut(n.it.src, now, was); if (!r) return; XS = { p: XS, k: 'w', src: n.it.src, a: was, b: now, t: q.title }; eng.cardSet(n.it.id, { ow: null, lw: lcLast(r.md, q) }); lcDone(); lcSay('Changed in ' + lcCount(q) + ' notes.');
    }
    function lcDone() { if (LN) LN.M = null; hooks.change('text'); record(); layout(); lcShow(); }
    function lcOnly() { // while typing: what is being written stays here; the other notes get back the words from before
      var q = LC; if (!q || q.own && !q.ask) return; clearTimeout(mdTimer); clearTimeout(textTimer); flushText(LC_ID); lcPush(); if (!q.own && lcSig(q.sent) !== lcSig(q.first) && hooks.cardPut(q.src, q.first, q.sent)) XS = { p: XS, k: 'w', src: q.src, a: q.sent, b: q.first, t: q.q.title };
      q.own = true; q.ask = false; q.sent = lcObj(q.b); q.busy = true; eng.cardSet(q.it, { ow: q.b.md, lw: lcLast(q.first.md, q.q) }); q.busy = false; if (LN) LN.M = null; hooks.change('text'); record(); lcActsPut(); if (SP) spFoot(); lcSay('Only here now. The other notes have the words they had.');
    }
    function lcOwn(id) { var n = lnModel().N[id], q = lcOf(n); if (!q || q.own) return; eng.cardSet(n.it.id, { ow: q.md, lw: lcLast(q.md, q) }); lcDone(); lcSay('It has its own words here now. It is still tied to its note.'); }
    function lcWhich(id, r) { // back to the same words: whose?
      var n = lnModel().N[id], q = lcOf(n), l; if (!q || !q.own) return; if (q.left) { lcSay('Its note isn\u2019t here any more.'); return; } l = hooks.cardLast(n.it.src); function back() { eng.cardSet(n.it.id, { ow: null, lw: l }); lcDone(); lcSay('It follows its note again.'); } if (!l || l.m.trim() === q.md.trim()) { back(); return; }
      ldCard('<b class="tt">Which words stay?</b><p>Undo brings the others back.</p><div class="ld-two"><button type="button" data-v="o"><b>Those of its note</b><small>this one gets them back</small></button><button type="button" data-v="m"><b>These</b><small>all its notes get them too</small></button></div>', r, function (v) { if (v === 'o') back(); else lcEvery(id, { md: q.md }, { md: l.m }); });
    }
    var lcGoing = null; // what the typing that goes on began with
    function lcAgain(t) { lcGoing = t.lc; try { lcAgain1(t); } finally { lcGoing = null; } }
    function lcAgain1(t) { // typing goes on after Undo or Redo
      var sel = { from: t.from, to: t.to }; if (t.sp && SP) { spDraw(true); if (SP.els[t.nid]) spEdit(t.nid, null, sel); return; }
      if (LN) { LN.M = null; if (!lnModel().N[t.nid]) return; LN.old = true; lnRender(); if (lnCur() === t.nid) lnEdit(t.nid, null, sel); return; } if (lnModel().N[t.nid]) lcPage(t.nid, null, sel);
    }
    function lcCross(to) { // from the step we are at to this one: taken back, or done again, in the other notes
      var A = [], B = [], x, said = ''; for (x = XS; x; x = x.p) A.push(x); for (x = to; x; x = x.p) B.push(x); while (A.length && B.length && A[A.length - 1] === B[B.length - 1]) { A.pop(); B.pop(); } XS = to; if (!A.length && !B.length) return;
      function go(s, back) { var ok; if (s.k === 'w') ok = hooks.cardPut(s.src, back ? s.a : s.b, back ? s.b : s.a); else if (back) ok = hooks.cardUnmove(s.rec); else { var r = hooks.cardMove(s.rec.src, s.rec.to, s.rec); if (r) s.rec = r; ok = r; } said = ok ? said || s.t : 'no'; }
      A.forEach(function (s) { go(s, true); }); B.reverse().forEach(function (s) { go(s, false); }); if (said === 'no') lcSay('The other note isn\u2019t here any more: only this one went back.'); else lcSay((A.length ? 'Taken back' : 'Done again') + ' in \u201c' + said + '\u201d too.');
    }
    // Only here and Done, by the words while they are typed in.
    function lcActs(c, after) {
      var d = el('div', 'lc-act'); after.after(d); ['pointerdown', 'mousedown'].forEach(function (k) { d.addEventListener(k, function (e) { e.preventDefault(); e.stopPropagation(); }); });
      d.addEventListener('click', function (e) { e.stopPropagation(); var b = e.target.closest('[data-lc]'); if (!b) return; if (b.dataset.lc === 'only') lcOnly(); else lcEnd(); }); LC.acts = d; lcActsPut();
    }
    function lcActsPut() { if (LC && LC.acts) LC.acts.innerHTML = (LC.own && !LC.ask ? '<span>Only here</span>' : LC.ask ? '' : '<button type="button" data-lc="only">Only here</button>') + '<button type="button" class="p" data-lc="done">Done</button>'; }
    function lcFocus(ev, sel) { var ed = LC.e.ed, at = null; if (ev) try { at = ed.view.posAtCoords({ left: ev.clientX, top: ev.clientY }); } catch (x) {} try { ed.view.dom.focus({ preventScroll: true }); if (sel) ed.commands.setTextSelection({ from: sel.from, to: sel.to }); else if (at) ed.commands.setTextSelection(at.pos); else ed.commands.focus('end'); } catch (x) {} keepCaret(); setTimeout(keepCaret, 350); }
    function lcSheet(sel) { // (Settings: In a sheet) the card comes forward
      var q = LC, W = document.getElementById('editorView') || document.body, B = el('div', 'lc-back', W), S = el('div', 'lc-sheet', B), m = q.e.ed && q.e.el.querySelector('.ed'); q.el = B; if (q.q.st) { S.dataset.st = q.q.st; dress(S, q.q.sc); } S.setAttribute('role', 'dialog'); S.setAttribute('aria-label', 'Change this card');
      el('div', 'lc-rib', S).innerHTML = LCI + '<span>' + (q.q.left ? 'Its note isn\u2019t here any more' : q.q.own ? 'Own words of this note' : 'A card of ' + lnEsc(q.q.title)) + '</span>'; var t = el('div', 'lc-tx', S); t.appendChild(m); lcActs(S, t);
      ['pointerdown', 'mousedown', 'touchstart', 'touchmove', 'dblclick', 'wheel'].forEach(function (k) { B.addEventListener(k, function (e) { e.stopPropagation(); }, { passive: true }); }); B.addEventListener('click', function (e) { if (e.target === B) lcEnd(); }); B.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); lcEnd(); } }); lcFocus(null, sel);
    }
    function lcHit(p) { // the card of another note at this place of the page
      if (!hooks.cardPut) return null; var T = lnModel(), L = Object.keys(T.N).filter(function (id) { var n = T.N[id], r = n.r; return n.k === 'item' && p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h && lcOf(n); }); return L.length ? L[L.length - 1] : null;
    }
    function lcPage(id, ev, sel) { // on the page: the words stand over the card, as large as they show there
      if (LN) return; var q = lcNew(id), n, z, E; if (!q) return; if (document.activeElement && stage.contains(document.activeElement)) document.activeElement.blur(); select(null); eng.linDone(); if (q.sheet) { lcSheet(sel); return; }
      n = lnModel().N[id]; z = Math.max(0.4, Math.min(2, n.it.w / q.b.w)); E = q.e.el; E.classList.add('lc-page'); E.style.transformOrigin = '0 0'; E.style.transform = (n.it.r ? 'rotate(' + n.it.r + 'rad) ' : '') + 'scale(' + z + ')'; E.style.zIndex = 2147482000; E.style.setProperty('--qn-mh', Math.max(40, n.it.h / z - 30) + 'px'); E.style.minHeight = n.it.h / z + 'px';
      var rb = el('div', 'lc-rib'); rb.innerHTML = LCI + '<span>' + lnEsc(q.q.left ? 'Its note isn\u2019t here any more' : q.q.title) + '</span>'; E.insertBefore(rb, E.firstChild); lcActs(E, E.querySelector('.ed')); q.page = true; q.hid = stage.querySelector('[data-i="' + q.it + '"]'); if (q.hid) q.hid.style.visibility = 'hidden';
      ['pointerdown', 'mousedown', 'touchstart', 'dblclick'].forEach(function (k) { E.addEventListener(k, function (e) { e.stopPropagation(); }, { passive: true }); });
      q.out = function (e) { if (LC !== q || E.contains(e.target) || e.target.closest && e.target.closest('#fmtBar, #pop, #tools, .tlx, .tl-colpop, .tabui, .tabcard, .hrbar, .shelf, .shpop, .pal-pop, .txt-menu, #undoBtn, #redoBtn, [data-tb=undo], [data-tb=redo]')) return; lcEnd(); }; setTimeout(function () { if (LC === q) document.addEventListener('pointerdown', q.out, true); }, 0); lcFocus(ev, sel);
    }
    function lcMarks() { // on the page: the mark of a text or paper that other notes show
      if (!hooks.cardIn) return; var any = false; boxes.forEach(function (b) { var e = editors[b.id], k = e ? lcIn(b.id) : 0; if (k) any = true; if (!e || (e.lcN || 0) === k) return; e.lcN = k; if (!k) { if (e.lcM) e.lcM.remove(); e.lcM = null; return; } if (!e.lcM) { e.lcM = el('div', 'ld-mk nt-mk', e.el); e.lcM.dataset.id = b.id; } e.lcM.innerHTML = LCI + (k + 1); e.lcM.title = 'In ' + (k + 1) + ' notes'; }); lcHad = any;
    }
    // Where it is: every note, and what can be done with it.
    function lcPlaces(id, r) {
      flushAll(); if (LN) LN.M = null; var T = lnModel(), n = T.N[T.tb[id] || id], q = lcOf(n), b = n && n.b, h, L; if (!n || !q && !b) return; L = hooks.cardPlaces(q ? q.n : note.id, q ? q.c : b.id);
      h = '<b class="tt">' + (q && q.left ? 'Its note isn\u2019t here any more' : 'In ' + L.length + ' notes') + '</b><p>' + (q && q.left ? 'Deleted, or not synced yet. These are the last words it had here.' : q && q.own ? 'This one has its own words. The others don\u2019t change with it.' : 'One card. Change it in any of them and it changes in all.') + '</p>';
      if (!(q && q.left)) L.forEach(function (p, i) { h += '<div class="ld-r"><i class="no lc-i">' + (p.home ? LCI : '') + '</i><span>' + lnEsc(p.title) + '<small>' + (p.home ? 'its home: the words are kept there' : 'shown there') + (p.own ? ', own words' : '') + (p.here ? ', this note' : '') + '</small></span>' + (p.here ? '' : '<button type="button" data-v="g:' + i + '">Go there</button>') + '</div>'; });
      if (q && !q.left) h += '<b class="ld-h">When you write in it here</b><div class="ld-two"><button type="button" data-v="w:same" aria-pressed="' + !q.own + '"><b>All change</b><small>the same words in every note</small></button><button type="button" data-v="w:own" aria-pressed="' + q.own + '"><b>Only this one</b><small>words of its own</small></button></div>';
      if (q) h += '<div class="ld-f">' + (q.can && !q.own && !q.here ? '<button type="button" data-v="home">Make this note its home</button>' : '') + '<button type="button" data-v="plain">Make it an ordinary card</button></div>';
      ldCard(h, r, function (v) {
        if (v.slice(0, 2) === 'g:') { var p = L[+v.slice(2)]; hooks.cardGo(p.n, p.home ? (q ? q.c : b.id) : p.i, p.r || null); return; }
        if (v === 'w:own') lcOwn(id); else if (v === 'w:same') lcWhich(id, r); else if (v === 'home') lcHome(id); else if (v === 'plain') lcPlain(id);
      });
    }
    self.cardShow = function (id, r) { var T = lnModel(), x = T.tb[id] || id; if (LN) { if (T.N[x]) lnGo(lnPathTo(x)); return; } if (!self.showBox(id) && r) centerOn(r.x + M + r.w / 2, r.y + M + r.h / 2); };
    function lcReal(id) { // (in spIn) the shown card becomes a card of this note, in its place; its new id
      var n = lnModel().N[id], q = lcOf(n), r = n.r, g = n.gp, c = n.c, d = { md: q.md }, nid, x; if (q.sc) d.sc = q.sc; if (!q.own) ['ta', 'tb', 'hr'].forEach(function (k) { if (q[k]) d[k] = clone(q[k]); }); if (!q.st) d.w = Math.round(r.w);
      nid = lnBorn(q.st || 'text', r.x, r.y, c, d); x = lnModel().N[nid]; if (q.st && Math.abs(x.r.w - r.w) > 1) { lnSize(nid, r.w, x.r.h); vFit(x.b); lnSize(nid, r.w, x.b.h); } if (g) lnGpPut(nid, g); eng.linDel([n.it]); LN.M = null; if (n.it.hp) spHand(nid); lnFits(nid, r); return nid;
    }
    function lcPut(f) { var keep = LN && LN.path.slice(), q = f(); if (!q) return null; if (LN) lnDone(null, keep.map(function (x) { return x === q[0] ? q[1] : x; })); else { layout(); eng.linDone(); } if (SP) { SP.pick = []; spDraw(true); } hooks.change('text'); return q[1]; }
    function lcPlain(id) { lcEnd(true); if (lnModel().N[id].lock) { lcSay('This card is locked: tap its lock first.'); return; } lcPut(function () { return [id, spIn(function () { return lcReal(id); })]; }); lcSay('An ordinary card now, with the same words.'); }
    function lcHome(id) { // the words move here
      lcEnd(true); var n = lnModel().N[id], q = lcOf(n), src = n && n.it.src; if (!q || !q.can) return; if (n.lock) { lcSay('This card is locked: tap its lock first.'); return; }
      lcPut(function () {
        var nid = spIn(function () { return lcReal(id); }), m = lnModel().N[nid], to = spHref(note.id, m.r, m.b.id), rec = hooks.cardMove(src, to); if (!rec) return [id, nid];
        XS = { p: XS, k: 'h', rec: rec, t: q.title }; eng.linItems().forEach(function (x) { if (x.it.mk === 'note' && x.it.src.indexOf('qn://note/' + encodeURIComponent(q.n) + '#') === 0 && /[#&]c=([\w-]+)/.test(x.it.src) && RegExp.$1 === q.c) eng.cardSet(x.it.id, { src: to }); }); return [id, nid];
      }); lcSay('It lives in this note now. \u201c' + q.title + '\u201d and the others go on showing it.');
    }
    self.cards = function () { if (self.busy()) { setTimeout(function () { if (!spDead) self.cards(); }, 400); return; } if (!LC) eng.cardsFresh(); lcShow(); }; // something changed in other notes
    self.cardKeep = function (id) { eng.linItems().forEach(function (x) { if (x.it.mk !== 'note' || x.it.src.indexOf('qn://note/' + encodeURIComponent(id)) !== 0) return; var l = hooks.cardLast(x.it.src); if (l) eng.cardSet(x.it.id, { lw: l }); }); };

    // ---- Linked duplicates (3.101, #362) ----
    // Boxes with the same mark (ld) have the same words; place, size, colour and kind stay each one's own. Every copy keeps its words whole
    // in the note file. ldW: the words of each copy as last seen, so it is known which one changed (a version Undo brings back is left as it is). The other copies get
    // the words at once (so a save is always right); what their editors show follows when the typing rests (ldOld until then).
    var ldW = {}, ldT = null, ldHad = false, LDK = ['md', 'ta', 'tb', 'hr', 'au', 'au2'];
    function ldSig(b) { return JSON.stringify(LDK.map(function (k) { return b[k] == null ? null : b[k]; })); }
    function ldFam() { var F = null; for (var i = 0; i < boxes.length; i++) { var b = boxes[i]; if (b.ld) ((F = F || {})[b.ld] = F[b.ld] || []).push(b); } return F; }
    // (3.103) `lo` in place of `ld`: linked still (the mark, Go there), but with its own words; nothing typed elsewhere comes in, nothing goes out.
    function ldKin(k) { return boxes.filter(function (b) { return b.ld === k || b.lo === k; }); }
    function ldTie(b) { return !b ? null : b.ld && (!b.lo || ldKin(b.ld).length > 1) ? b.ld : b.lo || null; }
    function ldOwn(b) { return !!(b && b.lo && ldTie(b) === b.lo); }
    function ldTyping(b) { return !!(active && active.box === b && editors[b.id] && editors[b.id].el.contains(document.activeElement)) || !!(LN && LN.E && LN.E.b === b) || !!(SP && SP.E && SP.E.b === b); }
    function ldSeen(L) { L.forEach(function (b) { ldW[b.id] = ldSig(b); }); }
    function ldSpread(w, left) { // w changed: its words go to the other copies. left: the typing in it has ended
      var L = boxes.filter(function (b) { return b.ld === w.ld; }), none = !String(w.md || '').trim(); if (L.length < 2) { ldSeen(L); return; }
      if (none && !left && ldTyping(w)) return true; // everything deleted: perhaps new words come next
      if (none && !w.st) { delete w.ld; return; } // plain text without words goes away: only this copy
      var s = ldSig(w);
      L.forEach(function (b) {
        if (b === w || ldSig(b) === s) return; if (none && !b.st) { delete b.ld; return; }
        if (b.pt && b.md !== w.md) { var np = window.QNPart.follow(b.md, b.pt, w.md); if (!np) { ldKeep(b); return; } b.pt = np; } // (3.103)
        LDK.forEach(function (k) { if (w[k] == null) delete b[k]; else b[k] = clone(w[k]); }); var e = editors[b.id]; if (e) e.ldOld = true;
      });
      ldSeen(L); clearTimeout(ldT); ldT = setTimeout(ldShow, 350);
    }
    function ldKeep(b) { // (3.103) a part whose lines are gone from the card, or that gets its own words: it keeps what it shows, still linked (lo)
      var k = ldTie(b); if (b.pt) { b.md = window.QNPart.of(b); delete b.pt; delete ptAll[b.id]; ['ta', 'tb', 'hr'].forEach(function (f) { delete b[f]; }); } delete b.ld; delete ldW[b.id]; if (k) b.lo = k; var e = editors[b.id]; if (e) e.ldOld = true;
    }
    function ldAll(left) { // true: one is empty while it is typed in
      var F = ldFam(), wait = false; if (!F) return false;
      Object.keys(F).forEach(function (k) {
        var L = F[k], ch = L.filter(function (b) { if (ldW[b.id] === undefined) ldW[b.id] = ldSig(b); return ldW[b.id] !== ldSig(b); }), w, was, seen = {}; if (!ch.length) return;
        w = ch.filter(ldTyping)[0] || ch[0]; was = JSON.parse(ldW[w.id])[0]; seen[ldSig(w)] = 1;
        if (window.QNMerge) ch.forEach(function (b) { var s = ldSig(b); if (seen[s]) return; seen[s] = 1; var m0 = w.md; w.md = window.QNMerge.mergeText(was, w.md, b.md, 'here', 'here'); if (w.pt) w.pt = window.QNPart.follow(m0, w.pt, w.md) || w.pt; if (editors[w.id]) editors[w.id].ldOld = true; }); // two copies changed differently in one go: both changes
        if (ldSpread(w, left)) wait = true;
      });
      return wait;
    }
    function ldFirst() { // on opening: copies that differ (it should not happen) go their own ways; no words are changed
      var F = ldFam(); if (F) Object.keys(F).forEach(function (k) {
        var L = F[k], n = {}, best = null; L.forEach(function (b) { var s = ldSig(b); n[s] = (n[s] || 0) + 1; }); L.forEach(function (b) { var s = ldSig(b); if (best === null || n[s] > n[best]) best = s; });
        L.forEach(function (b) { if (ldSig(b) !== best) delete b.ld; }); ldSeen(L);
      });
    }
    function ldPut(b) { // the words it got, in its editor (or in the plain words that stand there for now)
      var e = editors[b.id]; if (!e || !e.ldOld) return; auBtn(e.el, b);
      if (e.pending) { if (e.wait) { e.wait.textContent = ''; String(bw(b)).split(/\n+/).forEach(function (l) { l = l.replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+\.)\s+/, '').replace(/[*_`~=]{2}|<[^>]*>/g, ''); if (l) el('p', '', e.wait).textContent = l; }); } return; } // (make() reads them afresh)
      e.ldOld = false; e.part = ptOn(b); var pr = protect(bw(b)); e.keep = pr.keep; e.quiet = true;
      try {
        e.ed.commands.setContent(toEditor(pr.text), false);
        if (!e.part && (b.tb || b.hr)) { window.QNTab.putIn(e.ed, b.tb, b.hr); e.tab0 = JSON.stringify([window.QNTab.tbOf(e.ed), window.QNTab.hrOf(e.ed)]); }
        e.base = e.last = unprotect(getMd(e.ed), pr.keep); if (b.ta && !e.part) { taTo(e.ed, b.ta); e.ta0 = JSON.stringify(taOf(e.ed)); } else e.ta0 = JSON.stringify(taOf(e.ed));
      } catch (x) { console.warn(x); } finally { e.quiet = false; }
      e.tabs = false; e.tabbed = false; fitBox(b);
    }
    function ldShow() {
      if (self.busy()) { ldT = setTimeout(ldShow, 250); return; } // never under a pen or finger
      var n = 0; boxes.forEach(function (b) { var e = editors[b.id]; if (e && e.ldOld && !ldTyping(b)) { ldPut(b); n++; } }); if (n) layout();
    }
    // The mark: on each copy (ldMarks for texts and paper, ldItems for what is drawn), or by the picked one (ldTag).
    var LDI = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 14h4"/><circle cx="11.800" cy="14" r="1.200"/><circle cx="16.200" cy="14" r="1.200"/></svg>';
    var ldOv = {}, ldI = {}, ldTagEl = null, ldTagQ = null, ldEl = null;
    function ldPref() { var p = hooks.ldPref ? hooks.ldPref() || {} : {}; return { make: p.make || 'own', mark: p.mark || 'on' }; }
    function ldMarks() {
      var F = null, add = function (k) { if (k) (F = F || {})[k] = (F[k] || 0) + 1; }; boxes.forEach(function (b) { add(b.ld); add(b.lo); if (b.pt) F = F || {}; }); if (!F && !ldHad && !Object.keys(ldOv).length) return; ldHad = !!F; stage.classList.toggle('ld-pick', ldPref().mark === 'pick');
      boxes.forEach(function (b) {
        var e = editors[b.id], k = F && (b.ld && F[b.ld] > 1 ? b.ld : b.lo && F[b.lo] > 1 ? b.lo : null), n = k ? F[k] : 0, own = n && k === b.lo, pn = b.pt ? ptAll[b.id] ? 2 : 1 : 0, s = [n, own, pn, k].join(); if (!e || (e.ldS || '0,0,0,') === s) return; e.ldS = s; e.ldN = n;
        if (e.ldP && !pn) { e.ldP.remove(); e.ldP = null; } if (pn) { if (!e.ldP) { e.ldP = el('div', 'ld-mk pt-mk', e.el); e.ldP.dataset.id = b.id; } e.ldP.textContent = pn === 2 ? 'Only the part' : 'Part \u00b7 show all'; e.ldP.title = pn === 2 ? 'Show only the part again' : 'Only some lines of this card show here: show all of it'; } // (3.103)
        if (!n) { if (e.ldM) e.ldM.remove(); e.ldM = null; return; } if (!e.ldM) e.ldM = el('div', 'ld-mk', e.el); e.ldM.dataset.k = k; e.ldM.dataset.id = b.id; e.ldM.classList.toggle('own', !!own); e.ldM.innerHTML = LDI + n + (own ? ' \u00b7 own words' : ''); e.ldM.title = 'In ' + n + ' places' + (own ? ', with its own words here' : '');
      });
    }
    function ldItems() {
      ldI = eng && eng.ldList ? eng.ldList() : {}; var seen = {}; stage.classList.remove('ld-mv');
      Object.keys(ldI).forEach(function (k) { ldI[k].forEach(function (q) {
        if (q.kind === 'src' || !q.box) return; var d = ldOv[q.id] || (ldOv[q.id] = el('div', 'ld-mk it', stage)), n = String(ldI[k].length); seen[q.id] = 1; d.dataset.k = k; d.dataset.id = q.id; if (d._n !== n) { d._n = n; d.innerHTML = LDI + n; d.title = 'In ' + n + ' places'; }
        d.style.left = q.box.x + q.box.w + M + 'px'; d.style.top = q.box.y + q.box.h + M + 'px';
      }); });
      Object.keys(ldOv).forEach(function (id) { if (!seen[id]) { ldOv[id].remove(); delete ldOv[id]; } }); if (Object.keys(seen).length) stage.classList.toggle('ld-pick', ldPref().mark === 'pick'); ldTag();
    }
    function ldOf(k, id) { // { k, n, items: true for what is drawn }
      if (ldI[k]) return { k: k, id: id, it: true, n: ldI[k].length }; var L = ldKin(k), n = L.length, me = L.filter(function (b) { return b.id === id; })[0]; return n > 1 ? { k: k, id: id, n: n, own: ldOwn(me) } : null;
    }
    function ldPicked() { // the one linked thing that is picked
      if (LN) return null; var s = eng.picked && eng.picked(), id, b, out = null;
      if (s && (s.items.length || s.boxes.length)) {
        if (s.boxes.length && (s.boxes.length === 1 && !s.items.length || boxApi().isPaper(s.boxes[0]))) id = s.boxes[0];
        else if (!s.boxes.length) Object.keys(ldI).forEach(function (k) { ldI[k].forEach(function (q) { if (!out && q.items.length === s.items.length && q.items.every(function (it) { return s.items.some(function (x) { return x.id === it.id; }); })) out = Object.assign(ldOf(k, q.id), { r: q.box, src: q.kind === 'src' }); }); });
      } else if (selected && selected.kind === 'box') id = selected.id;
      if (id) { b = boxes.filter(function (x) { return x.id === id; })[0]; out = b && ldTie(b) && ldOf(ldTie(b), id); if (out) out.b = true; } return out;
    }
    function ldTag() {
      ldTagQ = ldPicked(); if (ldTagQ && !ldTagQ.src && ldPref().mark !== 'pick') ldTagQ = null; // (the original of a drawing has no corner of its own: always by it)
      if (!ldTagQ) { if (ldTagEl) { ldTagEl.remove(); ldTagEl = null; } return; }
      if (!ldTagEl) { ldTagEl = el('button', 'ld-tag', host); ldTagEl.type = 'button'; ldTagEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); ldTagEl.addEventListener('click', function (e) { e.stopPropagation(); if (ldTagQ) ldPlaces(ldTagQ.k, ldTagQ.id, ldTagEl.getBoundingClientRect()); }); }
      ldTagEl.innerHTML = LDI + 'in ' + ldTagQ.n + ' places'; ldTagAt();
    }
    function ldTagAt() {
      if (!ldTagEl || !ldTagQ) return; var r = ldTagQ.b ? itemRect({ kind: 'box', id: ldTagQ.id }) : ldTagQ.r; if (!r) return;
      var P = [[0, 0], [1, 0], [0, 1], [1, 1]].map(function (c) { return toScreen(r.x + M + c[0] * r.w, r.y + M + c[1] * r.h); }), x0 = Math.min.apply(null, P.map(function (p) { return p[0]; })), y0 = Math.min.apply(null, P.map(function (p) { return p[1]; })), W = host.clientWidth, H = host.clientHeight;
      ldTagEl.style.visibility = x0 > W || y0 > H || y0 < 0 ? 'hidden' : ''; ldTagEl.style.left = Math.round(Math.max(8, Math.min(W - ldTagEl.offsetWidth - 8, x0 - 6))) + 'px'; ldTagEl.style.top = Math.round(Math.max(topIn() + 4, y0 - (selected && selected.kind === 'box' ? 62 : 58))) + 'px';
    }
    // A tap on a mark, with any tool that doesn't draw (the drawing lies over the texts, so it is looked for under the finger).
    var ldDown = null;
    on(document, 'pointerdown', function (e) {
      ldDown = null; if (LN || !ldHad && !lcHad && !Object.keys(ldOv).length || !host.contains(e.target) || !/^(hand|type|text|lasso|paper|link|artboard)$/.test(tool)) return;
      if (e.target.closest('button, .selmenu, .shelf, .inkbar, .abbar') && !e.target.closest('.ld-mk')) return;
      var m = document.elementsFromPoint(e.clientX, e.clientY).filter(function (x) { return x.closest && x.closest(stage.classList.contains('ld-pick') ? '.pt-mk' : '.ld-mk'); })[0]; if (!m) return;
      ldDown = { m: m.closest('.ld-mk'), x: e.clientX, y: e.clientY }; e.stopPropagation(); e.preventDefault();
    }, true);
    on(document, 'pointerup', function (e) { var d = ldDown; ldDown = null; if (!d) return; e.stopPropagation(); if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 12) setTimeout(function () { if (d.m.isConnected && d.m.classList.contains('pt-mk')) ptShow(d.m.dataset.id); else if (d.m.isConnected && d.m.classList.contains('nt-mk')) lcPlaces(d.m.dataset.id, d.m.getBoundingClientRect()); else if (d.m.isConnected) ldPlaces(d.m.dataset.k, d.m.dataset.id, d.m.getBoundingClientRect()); }, 0); }, true);
    function ldShut() { if (!ldEl) return false; document.removeEventListener('pointerdown', ldAway, true); document.removeEventListener('keydown', ldKey, true); ldEl.remove(); ldEl = null; return true; }
    function ldAway(e) { if (ldEl && !ldEl.contains(e.target)) ldShut(); }
    function ldKey(e) { if (e.key === 'Escape') { e.stopPropagation(); ldShut(); } }
    offs.push(function () { ldShut(); clearTimeout(ldT); if (ldTagEl) ldTagEl.remove(); });
    function ldCard(html, r, pick) { // a small card by r (on the screen)
      ldShut(); var c = ldEl = el('div', 'ldcard', document.body), W = window.innerWidth, H = window.visualViewport ? window.visualViewport.height : window.innerHeight; c.setAttribute('role', 'dialog'); c.innerHTML = html;
      var w = c.offsetWidth, h = c.offsetHeight, x = Math.max(8, Math.min(W - w - 8, r.left)), y = r.bottom + 8 + h <= H - 8 ? r.bottom + 8 : r.top - 8 - h >= 8 ? r.top - 8 - h : Math.max(8, H - h - 8); c.style.left = x + 'px'; c.style.top = y + 'px';
      c.addEventListener('click', function (e) { var b = e.target.closest('[data-v]'); if (!b) return; ldShut(); pick(b.dataset.v); });
      setTimeout(function () { if (ldEl === c) { document.addEventListener('pointerdown', ldAway, true); document.addEventListener('keydown', ldKey, true); } }, 0);
    }
    function ldAsk(r, go) { // Plain or Linked
      ldCard('<b class="tt">Duplicate</b><div class="ld-two"><button type="button" data-v="p"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg><b>Plain</b><small>a copy of its own</small></button><button type="button" data-v="l">' + LDI + '<b>Linked</b><small>change one, and the other changes</small></button></div>', r, function (v) { go(v === 'l'); });
    }
    function ldRedraw() { ldTag(); if (LN) { LN.M = null; LN.old = true; lnRender(); } if (SP) spDraw(true); }
    function ptShow(id) { // (3.103) a part: the whole card, or only the part again (for now; the note file keeps the part)
      var b = vBox(id), e = editors[id]; if (!b || !b.pt || !e) return; if (LN) lnEditEnd(true); if (SP) spEditEnd(); if (document.activeElement && e.el.contains(document.activeElement)) document.activeElement.blur(); flushText(id); var n = lnModel(), o = n.N[n.tb[id] || id], r0 = o && o.r;
var all = !ptAll[id]; if (all) { ptAll[id] = 1; ptH[id] = r0 && r0.h; } else delete ptAll[id]; e.ldOld = true; ldPut(b); ldMarks(); layout();
      if (r0) spIn(function () { if (all) lnFits(o.id, r0); else if (b.st && ptH[id]) lnSize(o.id, r0.w, ptH[id]); }); changed('layout'); ldRedraw();
    }
    function ldOwnOn(id) { var b = vBox(id); if (!b) return; flushAll(); ldKeep(b); if (editors[id]) ldPut(b); changed('layout'); ldRedraw(); if (hooks.notice) hooks.notice('It has its own words now. What you write in it stays here, and it is still linked.'); }
    function ldSame(id, mine) { // the same words again; mine: those of this one, else those of the others
      var b = vBox(id), k = ldTie(b), L = k && ldKin(k).filter(function (q) { return q !== b; }), s = L && (L.filter(function (q) { return q.ld === k; })[0] || L[0]); if (!s) return; flushAll();
      if (!s.ld || s.ld !== k) { s.ld = k; delete s.lo; } if (s.pt && mine) { delete s.pt; delete ptAll[s.id]; } ldW[s.id] = ldSig(s); b.ld = k; delete b.lo;
      if (mine) { ldW[b.id] = ldSig(b); ldSpread(b); } else { LDK.forEach(function (f) { if (s[f] == null) delete b[f]; else b[f] = clone(s[f]); }); ldW[b.id] = ldSig(b); var e = editors[b.id]; if (e) { e.ldOld = true; ldPut(b); } }
      boxes.forEach(function (q) { if (editors[q.id] && editors[q.id].ldOld) ldPut(q); }); layout(); changed('layout'); ldRedraw(); if (hooks.notice) hooks.notice('The same words again: change one and the other changes.');
    }
    function ldNode(q) { // its card in Nest
      if (q.kind !== 'src') { if (q.kind) return q.id; var T = lnModel(); return Object.keys(T.N).filter(function (x) { var b = T.N[x].b; return b && b.id === q.id; })[0]; } return q.ab || LN_DRAW;
    }
    function ldPlaces(k, me, r) { // where it is: Go there, Unlink, Pick all
      flushAll(); ldItems(); var it = ldI[k], T, L = it || ldKin(k); if (L.length < 2) return; if (LN) LN.M = null; T = lnModel(); var n = L.length, mb = it ? null : vBox(me), own = ldOwn(mb), some = !it && L.some(function (b) { return b.lo === k; });
      var h = '<b class="tt">In ' + n + ' places</b><p>' + (it ? it[0].kind === 'pic' ? 'The same picture. Replace it in one place and it changes in the others.' : 'Change the original and the others change.' : own ? 'This one has its own words. The others don\u2019t change with it.' : some ? 'Change this one and those with the same words change.' : 'The same words. Change one and the other' + (n > 2 ? 's change' : ' changes') + '.') + '</p>';
      L.forEach(function (q, i) {
        var N = T.N[ldNode(q)], c = N && N.c && T.N[N.c]; if (q.kind === 'src') c = q.ab && T.N[q.ab]; var on = q.id === me, sub = (q.kind === 'src' ? 'the original' : q.kind ? '' : { sticky: 'sticky', card: 'card', sheet: 'sheet', kraft: 'cardboard' }[q.st] || 'text') + (!q.kind && ldOwn(q) ? ', own words' : '') + (!q.kind && q.pt ? ', a part' : '') + (on ? (q.kind && q.kind !== 'src' ? '' : ', ') + 'this one' : '');
        h += '<div class="ld-r"><i' + (q.st ? ' style="background:' + lnEsc(q.sc || PAPER_C[q.st] || '#fffdf7') + '"' : ' class="no"') + '></i><span>' + lnEsc(c ? lnCut(c, 34) : 'On the page') + '<small>' + (sub || 'copy') + '</small></span>' + (on ? '' : '<button type="button" data-v="g:' + i + '">Go there</button>') + '</div>';
      });
      if (mb) h += '<b class="ld-h">When you write in this one</b><div class="ld-two"><button type="button" data-v="w:same" aria-pressed="' + !own + '"><b>All change</b><small>the same words everywhere</small></button><button type="button" data-v="w:own" aria-pressed="' + own + '"><b>Only this one</b><small>its own words; changes elsewhere don\u2019t come in</small></button></div>'; // (3.103)
      ldCard(h + '<div class="ld-f"><button type="button" data-v="off">Unlink this one</button><button type="button" data-v="all">Pick ' + (n > 2 ? 'all' : 'both') + '</button></div>', r, function (v) {
        if (v === 'off') { ldUnlink(k, me); return; }
        if (v === 'w:own') { if (!own) ldOwnOn(me); return; } if (v === 'w:same') { if (own) ldWhich(me, r); return; }
        if (v === 'all') {
          if (LN) { var P = L.map(ldNode).filter(function (x) { return x && x !== LN_DRAW && lnModel().N[x]; }).map(lnPathTo); if (!P.length) return; lnSelOn(P[0]); P.forEach(function (p) { LN.sel[lnKey(p)] = p; }); lnRender(); return; }
          if (hooks.autoTool) hooks.autoTool('lasso'); select(null); if (it) eng.ldPick([].concat.apply([], L.map(function (q) { return q.items; }))); else eng.ldPick([], L.map(function (b) { return b.id; })); return;
        }
        var q = L[+v.slice(2)], x = ldNode(q); if (LN) { if (x && lnModel().N[x]) lnGo(lnPathTo(x)); return; }
        if (it) { centerOn(q.box.x + M + q.box.w / 2, q.box.y + M + q.box.h / 2); if (tool === 'lasso') eng.ldPick(q.items); } else { if (tool === 'lasso') eng.selectBoxes([q.id]); else if (selected) select({ kind: 'box', id: q.id }); self.showBox(q.id); }
      });
    }
    function ldWhich(id, r) { // (3.103) back to the same words: whose?
      var b = vBox(id), L = b && ldKin(ldTie(b)).filter(function (q) { return q !== b; }); if (!b || !L.length) return; if (bw(b).trim() === String(L[0].md || '').trim()) { ldSame(id, false); return; }
      ldCard('<b class="tt">Which words stay?</b><p>Undo brings the others back.</p><div class="ld-two"><button type="button" data-v="o"><b>The others\u2019</b><small>this one gets them back</small></button><button type="button" data-v="m"><b>These</b><small>the others get them too</small></button></div>', r, function (v) { ldSame(id, v === 'm'); });
    }
    function ldUnlink(k, me) {
      if (ldI[k]) { var q = ldI[k].filter(function (x) { return x.id === me; })[0]; if (q) eng.ldOff(k, q); }
      else { flushAll(); boxes.forEach(function (b) { if (b.id !== me) return; if (b.pt) { ldKeep(b); ldPut(b); } delete b.ld; delete b.lo; }); var L = ldKin(k); if (L.length === 1) { delete L[0].ld; delete L[0].lo; } changed('layout'); }
      ldTag(); if (LN) { LN.M = null; LN.old = true; lnRender(); } if (hooks.notice) hooks.notice('Unlinked: this one goes its own way now.');
    }
    function ldNest(n) { // the mark of a card in Nest: { k, id, n }
      if (n.b) {
        var b = n.b; if (!b.ld && !b.lo) return null; var T = LN && LN.M, K = T && T.kin; if (!K) { K = {}; boxes.forEach(function (q) { if (q.ld) K[q.ld] = (K[q.ld] || 0) + 1; if (q.lo) K[q.lo] = (K[q.lo] || 0) + 1; }); if (T) T.kin = K; } // (3.103) counted once for each drawing of Nest
        var k = b.ld && (!b.lo || K[b.ld] > 1) ? b.ld : b.lo; return K[k] > 1 ? { k: k, id: b.id, n: K[k], own: k !== b.ld } : null;
      } if (n.k !== 'item') return null; var out = null; Object.keys(ldI).forEach(function (k) { ldI[k].forEach(function (q) { if (q.kind !== 'src' && q.id === n.id) out = ldOf(k, q.id); }); }); return out;
    }
    function flushAll() { if (eng && eng.finishText) eng.finishText(); clearTimeout(mdTimer); boxes.forEach(function (b) { flushText(b.id); }); if (LC) { flushText(LC_ID); lcPush(); } }
    // What the Lasso needs from the text boxes: find them, move them, copy, delete, change layer.
    function boxApi() {
      function byId(id) { return boxes.filter(function (x) { return x.id === id; })[0]; }
      function usable(b) {
        var e = editors[b.id], L = layerOfBox(b);
        return e && !b.lk && (String(b.md || '').trim() || b.st) && (!L || (L.vis !== false && !L.lock)); // (3.60, #231, #232) paper can be picked empty
      }
      function lid(b) { var L = layerOfBox(b); return L ? L.id : null; }
      function rect(b) { var e = editors[b.id], r = { x: b.x, y: b.y, w: e ? e.el.offsetWidth : (b.w || 160), h: e ? e.el.offsetHeight : 32 }; if (b.r) r.r = b.r; return r; }
      function unturn(r, x, y) { // (3.63, #239) a point on the page as seen by a turned box (turned about its middle)
        if (!r.r) return [x, y];
        var cx = r.x + r.w / 2, cy = r.y + r.h / 2, c = Math.cos(-r.r), s = Math.sin(-r.r), dx = x - cx, dy = y - cy;
        return [cx + dx * c - dy * s, cy + dx * s + dy * c];
      }
      function corners(r) {
        var cs = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]; if (!r.r) return cs;
        var cx = r.x + r.w / 2, cy = r.y + r.h / 2, c = Math.cos(r.r), s = Math.sin(r.r);
        return cs.map(function (q) { var dx = q[0] - cx, dy = q[1] - cy; return [cx + dx * c - dy * s, cy + dx * s + dy * c]; });
      }
      return {
        // What is in front (3.18.2): each box sits just above one drawing item (z), at a depth (zp) kept for when
        // that item goes; the engine works out the order and gives each box its place in the stack (zIndex).
        list: function () { return boxes.map(function (b) { return { id: b.id, l: b.l || null, z: b.z, zp: zPos[b.id], zt: zTie[b.id], ab: b.ab || null, g: b.g || null }; }); },
        // (3.63, #238) Paper on the page (each is an artboard with a paper look), and which artboard a text box belongs to.
        papers: function () { return boxes.filter(function (b) { return b.st; }).map(function (b) { var e = editors[b.id]; return { id: b.id, x: b.x, y: b.y, w: b.w || (e ? e.el.offsetWidth : PAPER[b.st].w), h: b.h || PAPER[b.st].h, st: b.st, sc: b.sc || '', hs: !!b.hsNew }; }); },
        dark: function (ids) { boxes.forEach(function (b) { var e = editors[b.id]; if (e) e.el.classList.toggle('on-bg', ids.indexOf(b.id) > -1); }); }, // (3.87) on an artboard with its own background: dark ink in the grey look too
        hand: function (id) { var b = byId(id); if (b && !b.st) b.hp = 1; }, // (3.98)
        picked: function (id) { return !!(selected && selected.id === id); },
        setAb: function (id, ab) { var b = byId(id); if (!b) return; if (ab && !b.st) b.ab = ab; else delete b.ab; },
        // (3.63, #239) Turning a text box (paper stays straight: it is an artboard).
        turn: function (id, r) { var b = byId(id), e = editors[id]; if (!b || b.st) return; r = Math.atan2(Math.sin(r), Math.cos(r)); if (Math.abs(r) < 0.002) delete b.r; else b.r = Math.round(r * 1000) / 1000; if (e) e.el.style.transform = b.r ? 'rotate(' + b.r + 'rad)' : ''; },
        setTie: function (id, t) { zTie[id] = t; },
        setAnchor: function (id, z) { var b = byId(id); if (b) b.z = z || ''; },
        setPos: function (id, pos) { zPos[id] = pos; },
        setZ: function (id, z) { zIdx[id] = z; var e = editors[id]; if (e) e.el.style.zIndex = z; },
        rect: function (id) { var b = byId(id); return b ? rect(b) : null; },
        at: function (x, y, okL) {
          for (var bz = byDepth(), i = bz.length - 1; i >= 0; i--) { var b = bz[i]; if (!usable(b) || okL && !okL(lid(b))) continue; var r = rect(b), q = unturn(r, x, y); if (q[0] >= r.x && q[0] <= r.x + r.w && q[1] >= r.y && q[1] <= r.y + r.h) return b.id; }
          return null;
        },
        pick: function (poly, inPoly, m, okL) {
          // Circling the start of the text, or its middle, is enough (a text box is often much wider than its text);
          // Fully needs the whole box, Partly any corner of it.
          return boxes.filter(usable).filter(function (b) {
            if (okL && !okL(lid(b))) return false;
            var r = rect(b), cs = corners(r);
            if (m === 'full' || b.st) return cs.every(function (q) { return inPoly(q[0], q[1], poly); });
            if (m === 'part' && cs.some(function (q) { return inPoly(q[0], q[1], poly); })) return true;
            var p0 = unturn({ x: r.x, y: r.y, w: r.w, h: r.h, r: -(r.r || 0) }, r.x + 12, r.y + Math.min(r.h / 2, 20)); // the start of the text, turned with the box (paper: only a loop all the way round it, #238)
            return inPoly(p0[0], p0[1], poly) || inPoly(r.x + r.w / 2, r.y + r.h / 2, poly);
          }).map(function (b) { return b.id; });
        },
        place: function (id, x, y, w, h) {
          var b = byId(id), e = editors[id]; if (!b || !e) return;
          b.x = Math.max(0, x); b.y = y; if (w) { b.w = Math.round(w); delete fitW[b.id]; } // (3.60, #237) up is free: a card can go above the title (the page's top edge was a wall here, though the box's own grip never had it)
          e.el.style.left = (b.x + M) + 'px'; e.el.style.top = (b.y + M) + 'px'; if (w) e.el.style.width = b.w + 'px';
          if (h && b.st) { b.h = Math.max(60, Math.round(h)); e.el.style.setProperty('--qn-mh', b.h + 'px'); } // (3.60, #230, #233) paper: the frame's bottom and corner handles change its height (its minimum height)
          follow(id);
        },
        follow: function (id) { follow(id); }, // an artboard being moved: its connectors
        isPaper: function (id) { var b = byId(id); return !!(b && b.st); },
        empty: function (id) { var b = byId(id); return !b || (!b.st && !String(b.md || '').trim()); }, // (3.94) nothing to line up with
        // (3.91, #297) words picked in the texts: see "Words picked with the lasso"
        wdLoop: function (poly, inPoly, c) { return wdLoop(poly, inPoly, c); }, wdTap: function (p, op, okL) { return wdTap(p, op, okL); }, wdOn: function () { return !!WD; }, wdAt: function (p) { return !!WD && !!wdAt(p); }, wdOff: function () { wdOff(); },
        wdGrab: function (p) { return wdGrab(p); }, wdMove: function (p) { wdMove(p); }, wdDrop: function (p) { wdDrop(p); }, wdDragOff: function () { wdDragOff(); },
        remove: function (ids) {
          ids.forEach(function (id) {
            var i = boxes.findIndex(function (x) { return x.id === id; }); if (i < 0) return;
            if (boxes.length === 1) { var e1 = editors[id]; if (e1) e1.ed.commands.clearContent(); boxes[0].md = ''; return; }
            var e = editors[id]; if (e) { e.ed.destroy(); e.el.remove(); delete editors[id]; }
            boxes.splice(i, 1);
            if (selected && selected.id === id) select(null);
          });
        },
        dup: function (ids, dx, dy, linked) { // linked (3.101): the same words from now on
          return ids.map(function (id) {
            var b = byId(id); if (!b) return null; if (linked) flushText(id);
            var c = { id: 'b' + window.Notes.shortId(), x: b.x + dx, y: b.y + dy, w: b.w, md: linked ? b.md : bw(b), z: eng.topAnchor() };
            if (b.l) c.l = b.l;
            if (b.r) c.r = b.r;
            if (b.co) c.co = b.co;
            if (b.ls) c.ls = b.ls; if (b.ps != null) c.ps = b.ps; if (b.tk != null) c.tk = b.tk; if (b.ta) c.ta = clone(b.ta); if (b.tb) c.tb = clone(b.tb); if (b.hr) c.hr = clone(b.hr); // (3.60, #234) the whole box: text spacing,
            if (linked) { if (!b.ld) b.ld = 'w' + window.Notes.shortId(); c.ld = b.ld; LDK.forEach(function (k) { if (b[k] != null) c[k] = clone(b[k]); }); if (b.pt) c.pt = clone(b.pt); ldW[b.id] = ldW[c.id] = ldSig(b); } else if (ptOn(b)) ['ta', 'tb', 'hr'].forEach(function (k) { delete c[k]; });
            if (b.st) { c.st = b.st; if (b.sc) c.sc = b.sc; c.h = b.h; if (eng.paperHs(b.id)) c.hsNew = 1; } // and the paper (kind, colour, height); connectors stay with the first
            boxes.push(c); mountBox(c); return c.id;
          }).filter(Boolean);
        },
        locked: function (id) { var b = byId(id); return !!(b && b.lk); }, // (3.90, #299)
        setLock: function (ids, on) { ids.forEach(function (id) { var b = byId(id); if (!b) return; if (on) b.lk = 1; else delete b.lk; }); applyBoxLayers(); },
        lockList: function () { return boxes.filter(function (b) { var L = layerOfBox(b); return b.lk && editors[b.id] && !(L && L.vis === false); }).map(function (b) { var r = rect(b); return { id: b.id, x: r.x, y: r.y, w: r.w }; }); },
        setLayer: function (ids, lid) { ids.forEach(function (id) { var b = byId(id); if (b) b.l = lid; }); },
        turned: function (ids) { return ids.some(function (id) { var b = byId(id); return b && b.r; }); },
        // Collectives: text boxes can belong to one with drawings (g), and fade with it (co).
        groupOf: function (id) { var b = byId(id); return b && b.g || null; },
        inGroups: function (gs) { return boxes.filter(function (b) { return b.g && gs[b.g] && usable(b); }).map(function (b) { return b.id; }); },
        setGroup: function (ids, g, co) {
          ids.forEach(function (id) { var b = byId(id); if (!b) return; if (g) b.g = g; else { delete b.g; delete b.co; } if (co != null) { if (co >= 1) delete b.co; else b.co = co; } });
          applyBoxLayers();
        },
        // (3.58) Several cards picked: their text in reading order (each column top to bottom, then the next column),
        // copied as one piece, or combined into one new card (with all their recording parts, in the same order).
        readOrder: function (ids) { return cardOrder(ids); },
        // (3.61, #240) The whole text of a picked box in one colour, with no keyboard and the caret kept where it was.
        recolour: function (id, hx) {
          var e = editors[id]; if (!e || !e.ed) return false; var ed = e.ed;
          try { var sl = ed.state.selection, f = sl.from, t = sl.to, n = ed.state.doc.content.size; ed.chain().selectAll().setColor(hx).setTextSelection({ from: Math.min(f, n), to: Math.min(t, n) }).run(); return true; } catch (x) { return false; }
        },
        copyText: function (ids) {
          var t = cardOrder(ids).map(function (b) { flushText(b.id); return bw(b).trim(); }).filter(Boolean).join('\n\n');
          if (!t) { if (hooks.notice) hooks.notice('These have no text.'); return; }
          var ok = function () { if (hooks.notice) hooks.notice('Copied the text of ' + ids.length + (ids.length === 1 ? ' card.' : ' cards, in reading order.')); };
          try { navigator.clipboard.writeText(t).then(ok, function () { fallbackCopy(t); ok(); }); } catch (e) { fallbackCopy(t); ok(); }
          self.copiedText = t;
        },
        combine: function (ids, keep) {
          var list = cardOrder(ids); if (list.length < 2) return null;
          list.forEach(function (b) { flushText(b.id); });
          var md = list.map(function (b) { return bw(b).trim(); }).filter(Boolean).join('\n\n'), parts = [];
          list.forEach(function (b) { auList(b).forEach(function (q) { if (!parts.some(function (r) { return r.f === q.f && r.s === q.s && r.e === q.e; })) parts.push({ f: q.f, s: q.s, e: q.e }); }); });
          var x0 = Math.min.apply(null, list.map(function (b) { return b.x; })), y0 = Math.min.apply(null, list.map(function (b) { return b.y; }));
          var right = Math.max.apply(null, list.map(function (b) { return b.x + (editors[b.id] ? editors[b.id].el.offsetWidth : (b.w || 300)); }));
          var c = { id: 'b' + window.Notes.shortId(), x: keep ? Math.round(right + 40) : x0, y: y0, w: Math.max(300, list[0].w || 300), md: md, st: 'card', h: PAPER.card.h };
          if (parts.length) setAu(c, parts);
          if (eng && eng.topAnchor) c.z = eng.topAnchor();
          if (list[0].l) c.l = list[0].l;
          if (!keep) { // the cards go first (one undo step); connectors to them now join the new card
            var gone = {}; list.forEach(function (b) { gone[b.id] = 1; });
            links.forEach(function (l) { if (gone[l.a]) l.a = c.id; if (gone[l.b]) l.b = c.id; });
            for (var k = links.length - 1; k >= 0; k--) { var l = links[k]; if (l.a === l.b || links.some(function (m, j) { return j < k && (m.a === l.a && m.b === l.b || m.a === l.b && m.b === l.a); })) links.splice(k, 1); }
            list.forEach(function (b) { var e = editors[b.id]; if (e) { e.ed.destroy(); e.el.remove(); delete editors[b.id]; } var i = boxes.indexOf(b); if (i > -1) boxes.splice(i, 1); });
            if (selected && gone[selected.id]) select(null);
          }
          lastRec = Date.now(); boxes.push(c); mountBox(c); applyBoxLayers(); // (a new editor's first update waits, so this stays one undo step)
          vFit(c); flushText(c.id); layout(); changed('layout'); clearTimeout(textTimer); record();
          return c.id;
        },
        exportBoxes: function (ids) { return ids.map(function (id) { flushText(id); var b = byId(id), c = b && JSON.parse(JSON.stringify(b)); if (c) { if (c.pt) { c.md = window.QNPart.of(b); ['ta', 'tb', 'hr', 'pt'].forEach(function (k) { delete c[k]; }); } delete c.lo; } return c; }).filter(Boolean); }, // (3.103)
        hasImages: function (ids) { return ids.some(function (id) { var e = editors[id]; return e && e.el.querySelector('.ProseMirror img:not(.ProseMirror-separator)'); }); },
        // Images in text boxes → their sources, sizes and places on the page; they leave the text.
        takeImages: function (ids) {
          var out = [];
          ids.forEach(function (id) {
            var b = byId(id), e = editors[id]; if (!b || !e) return;
            var imgs = e.el.querySelectorAll('.ProseMirror img:not(.ProseMirror-separator)'), k = 0, a = b.r || 0, found = [];
            e.ed.state.doc.descendants(function (node, pos) {
              if (node.type.name !== 'image') return;
              var im = imgs[k++]; if (!im) return;
              var dx = 0, dy = 0;
              for (var n = im; n && n !== e.el; n = n.offsetParent) { dx += n.offsetLeft; dy += n.offsetTop; }
              var iw = im.offsetWidth, ih = im.offsetHeight;
              if (!iw || !ih) { iw = Math.min(e.el.offsetWidth || 300, im.naturalWidth || 300); ih = im.naturalWidth ? iw * im.naturalHeight / im.naturalWidth : iw * 0.75; }
              found.push({ pos: pos, size: node.nodeSize, src: node.attrs.src, w: iw, h: ih,
                x: b.x + dx * Math.cos(a) - dy * Math.sin(a), y: b.y + dx * Math.sin(a) + dy * Math.cos(a), r: a, lid: lid(b) });
            });
            if (!found.length) return;
            var tr = e.ed.state.tr;
            found.slice().reverse().forEach(function (f) { tr.delete(f.pos, f.pos + f.size); });
            e.ed.view.dispatch(tr);
            flushText(id);
            if (!String(b.md || '').trim() && boxes[0] !== b) this.remove([id]);
            out = out.concat(found);
          }, this);
          return out;
        },
        // Text box → Text art: its words, font, size and place (the box goes).
        toArt: function (ids) {
          return ids.map(function (id) {
            var b = byId(id), e = editors[id]; if (!b || !e) return null;
            var txt = e.ed.getText({ blockSeparator: '\n' }).replace(/\s+$/, ''); if (!txt) return null;
            var pm = e.el.querySelector('.ProseMirror'), first = pm && pm.firstElementChild || pm;
            var leaf = first; while (leaf && leaf.firstElementChild) leaf = leaf.firstElementChild;
            var cs = getComputedStyle(leaf || first), dx = 0, dy = 0;
            for (var n = first; n && n !== e.el; n = n.offsetParent) { dx += n.offsetLeft; dy += n.offsetTop; }
            var fs = parseFloat(cs.fontSize) || 16, a = b.r || 0;
            return { id: id, txt: txt, fs: fs, font: cs.fontFamily, r: a, lid: lid(b), co: b.co,
              x: b.x + dx * Math.cos(a) - dy * Math.sin(a), y: b.y + dx * Math.sin(a) + dy * Math.cos(a) };
          }).filter(Boolean);
        },
        // Text art → a text box with the same words, font and size.
        fromArt: function (s, bottomId) {
          var md = String(s.txt).split('\n').map(function (l) { return l.replace(/^(\s*)([#>*+-]|\d+[.)])/, '$1\\$2'); }).join('\n\n');
          var b = { id: 'b' + window.Notes.shortId(), x: Math.max(0, s.x), y: Math.max(0, s.y - s.fs * 0.2), w: null, md: md };
          if (s.lid && s.lid !== bottomId) b.l = s.lid;
          if (s.r) b.r = s.r;
          if (s.z != null) b.z = s.z; // where the Text art was in the order
          boxes.push(b);
          var e = mountBox(b); layout();
          var ch = e.ed.chain().selectAll();
          if (s.font && !/Google Sans/.test(s.font)) ch = ch.setFontFamily(s.font);
          if (Math.abs(s.fs - 16) > 0.5) ch = ch.setFontSize(Math.round(s.fs) + 'px');
          ch.run(); e.ed.commands.setTextSelection(0);
          flushText(b.id); applyBoxLayers();
          return b.id;
        },
        straighten: function (ids) { ids.forEach(function (id) { var b = byId(id); if (b && b.r) { delete b.r; if (editors[id]) editors[id].el.style.transform = ''; } }); }
      };
    }
    function cardOrder(ids) { // (3.58) reading order for picked cards: columns (left to right, by overlapping sides), each top to bottom
      var list = ids.map(function (id) { return boxes.filter(function (x) { return x.id === id; })[0]; }).filter(Boolean);
      var W = function (b) { return editors[b.id] ? editors[b.id].el.offsetWidth : (b.w || 300); }, cols = [];
      list.slice().sort(function (a, b) { return a.x - b.x; }).forEach(function (b) {
        var mid = b.x + W(b) / 2, c = cols.filter(function (k) { return mid >= k.x0 && mid <= k.x1 || b.x <= k.mid && b.x + W(b) >= k.mid; })[0];
        if (!c) cols.push(c = { x0: b.x, x1: b.x + W(b), mid: mid, list: [] });
        c.list.push(b);
      });
      return cols.reduce(function (out, k) { return out.concat(k.list.sort(function (a, b) { return a.y - b.y; })); }, []);
    }
    function fallbackCopy(t) { try { var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); } catch (e) {} }
    function removeBox(id) {
      var i = boxes.findIndex(function (x) { return x.id === id; });
      if (i < 0 || i === 0 && boxes.length === 1) return;
      var e = editors[id];
      if (e) { e.ed.destroy(); e.el.remove(); delete editors[id]; }
      boxes.splice(i, 1);
      for (var k = links.length - 1; k >= 0; k--) if (links[k].a === id || links[k].b === id) links.splice(k, 1); // its connectors go with it
      if (selected && selected.id === id) select(null);
      changed('layout');
    }
    // (3.85) New text is as wide as its words, up to 320, then it wraps as before. Only its width is kept (b.w, as always);
    // that a box still follows its words is known while the note is open (fitW). On coming back to one, it goes on doing so
    // if its width is still what its words ask for; a width set by hand, and older boxes, stay as they are.
    var fitW = {};
    function wordW(b) { // the width its words ask for; a little to spare, as another device's letters can be wider
      var st = editors[b.id].el.style, was = st.width, cap = Math.max(160, Math.min(320, autoWidth() - b.x));
      st.width = 'max-content'; st.maxWidth = cap + 'px'; var n = parseFloat(getComputedStyle(editors[b.id].el).width) || 0; st.width = was; st.maxWidth = '';
      return Math.round(Math.max(56, Math.min(cap, n * 1.04 + 8)));
    }
    function fitBox(b) { if (fitW[b.id] && !b.st && editors[b.id] && !editors[b.id].pending) b.w = wordW(b); }
    function fitAgain(b) { if (fitW[b.id] || b.st || !b.w || b.w >= 318 || b === boxes[0] || !String(b.md || '').trim()) return; if (Math.abs(wordW(b) - b.w) <= 3 + b.w * 0.03) fitW[b.id] = true; }
    function addBox(x, y, o) {
      var w = Math.max(160, Math.min(320, autoWidth() - x));
      var b = { id: 'b' + window.Notes.shortId(), x: Math.max(0, x), y: Math.max(0, y), w: w, md: '' };
      if (o && o.st) { b.st = o.st; b.w = PAPER[o.st].w; b.h = PAPER[o.st].h; if (o.sc) b.sc = o.sc; }
      if (o && o.st === 'sheet' || o && o.st === 'kraft') b.z = ''; // a sheet goes to the back of its layer: draw and stick things on it
      else if (eng && eng.topAnchor) b.z = eng.topAnchor(); // new text goes in front
      var al = eng && eng.activeLayer ? eng.activeLayer() : null;
      if (al && al !== ink[0].id) b.l = al; // new text goes on the layer being worked on
      // On a turned page, new text starts straight to the screen; after that it belongs to the page and turns with it.
      var tr = -(view.r || 0); tr = Math.atan2(Math.sin(tr), Math.cos(tr));
      if (Math.abs(tr) > 0.01) b.r = Math.round(tr * 1000) / 1000;
      boxes.push(b);
      var e = mountBox(b);
      if (o && o.fit) { fitW[b.id] = true; fitBox(b); }
      if (!(o && o.st) && eng && eng.zBox) eng.zBox(b.id);
      layout();
      setTimeout(function () { e.ed.commands.focus('end'); }, 30);
      return b;
    }
    function renderAll(opening) {
      dropEditors();
      Object.keys(editors).forEach(function (id) { editors[id].el.remove(); });
      editors = {};
      var later = opening && boxes.filter(function (b) { return b.st; }).length > 8; // (#266) a few papers: made at once, as before
      boxes.forEach(function (b, i) { mountBox(b, later && i > 0 && !!b.st); });
      if (later) waitT = setTimeout(makeWaiting, 30);
      eng.render();
      applyBoxLayers();
      layout();
    }

    // How far the pen leans: 0 upright, 1 lying flat (from the angle the pen reports, if it reports one).
    function penTilt(ev) {
      if (ev.altitudeAngle != null && ev.altitudeAngle < Math.PI / 2 - 0.001) return Math.max(0, Math.min(1, 1 - ev.altitudeAngle / (Math.PI / 2)));
      var tx = ev.tiltX || 0, ty = ev.tiltY || 0;
      if (!tx && !ty) return 0;
      var a = Math.atan(Math.sqrt(Math.pow(Math.tan(tx * Math.PI / 180), 2) + Math.pow(Math.tan(ty * Math.PI / 180), 2)));
      return Math.max(0, Math.min(1, a / (Math.PI / 2)));
    }
    // (3.40, #113) A pen reports pressure 0 as it lifts (and on some events in between): that reading keeps the last
    // real pressure. Before, 0 became 0.5, so a lightly drawn line ended in a fat dot.
    var lastPr = null;
    function point(ev) {
      var l = local(ev), w = toWorld(l[0], l[1]);
      if (ev.pointerType !== 'pen') return [w[0] - M, w[1] - M, 0.5];
      if (ev.type === 'pointerdown') lastPr = null;
      var pr = ev.pressure;
      if (pr > 0) lastPr = pr; else pr = lastPr != null ? lastPr : 0.5;
      return [w[0] - M, w[1] - M, pr, penTilt(ev)];
    }

    // ---- Coming back from another app (3.27, feedback 22 Nov): typing carries on where it was ----
    // Phones take the focus away when another app comes to the front. A text box gets its caret back at the same
    // place, and Text art that was being written opens again for writing.
    var away = null;
    function awayNow() { return document.visibilityState === 'hidden' || !document.hasFocus(); }
    function comeBack() {
      if (document.visibilityState !== 'visible' || !host.isConnected) return;
      setTimeout(function () {
        var ae = document.activeElement;
        if (ae && ae !== document.body && !stage.contains(ae)) { away = null; return; } // something else has the focus now
        if (away && tool === 'type') {
          var e = editors[away.id], a = away; away = null;
          if (e && !e.el.contains(ae)) {
            var max = e.ed.state.doc.content.size;
            try { e.ed.chain().focus().setTextSelection({ from: Math.min(a.from, max), to: Math.min(a.to, max) }).run(); } catch (x) { e.ed.commands.focus('end'); }
          }
          return;
        }
        away = null;
        if (tool === 'text' && eng.resumeText) eng.resumeText();
      }, 60);
    }
    on(document, 'visibilitychange', comeBack);
    on(window, 'focus', comeBack);
    on(host, 'pointerdown', function () { away = null; if (eng.forgetText) eng.forgetText(); }, true); // a tap says where to go next

    // ---- Selection (Move tool) ----
    function itemRect(sel) {
      if (!sel) return null;
      var b = boxes.filter(function (x) { return x.id === sel.id; })[0], e = editors[sel.id];
      return b && e ? { x: b.x, y: b.y, w: e.el.offsetWidth, h: e.el.offsetHeight } : null;
    }
    function drawSelection() {
      var r = itemRect(selected);
      selBox.classList.toggle('hidden', !r); selBar.classList.toggle('hidden', !r);
      Object.keys(editors).forEach(function (id) { editors[id].el.classList.toggle('selected', !!selected && selected.kind === 'box' && selected.id === id); });
      if (selMenu && (!r || selMenu.dataset.id !== selected.id)) selMenuOff();
      if (ldHad || ldTagEl) ldTag();
      if (!r) return;
      if (boxes.length === 1 && !boxes[0].st && !String(boxes[0].md || '').trim()) selBar.classList.add('hidden'); // the note's only text, still empty: nothing to do with it
      selBox.style.left = (r.x + M - 6) + 'px'; selBox.style.top = (r.y + M - 6) + 'px';
      selBox.style.width = (r.w + 12) + 'px'; selBox.style.height = (r.h + 12) + 'px';
      selTop = topIn(); placeSelBar(r);
      selBar.firstChild.title = 'More for this ' + selName(); selBar.firstChild.setAttribute('aria-label', selBar.firstChild.title);
    }
    // (3.92.1, #320) What is being moved takes its frame and its connectors along, once a frame; before, they stayed at the old place until it was let go.
    var folRaf = 0, folIds = {};
    function follow(id) {
      folIds[id] = 1; if (folRaf) return;
      folRaf = requestAnimationFrame(function () {
        folRaf = 0; var ids = folIds; folIds = {}; if (!stage.isConnected) return;
        if (selected && selected.kind === 'box' && ids[selected.id]) { var r = itemRect(selected); if (r) { selBox.style.left = (r.x + M - 6) + 'px'; selBox.style.top = (r.y + M - 6) + 'px'; selBox.style.width = (r.w + 12) + 'px'; selBox.style.height = (r.h + 12) + 'px'; placeSelBar(r); } }
        links.forEach(function (l) {
          if (!ids[l.a] && !ids[l.b]) return; var h = lkG.querySelector('.lhit[data-lid="' + CSS.escape(l.id) + '"]'), d = h && lineOf(l); if (!d) return;
          h.setAttribute('d', d.d); h.previousElementSibling.setAttribute('d', d.d);
          if (l.id === selLink) { var sl = lkG.querySelector('.lsel'); if (sl) sl.setAttribute('d', d.d); placeLinkBar(); }
        });
      });
    }
    function placeSelBar(r) { // (3.93.2) above the top right corner, kept on the screen; gone when the thing itself is off it
      var W = host.clientWidth, H = host.clientHeight, P = [[0, 0], [1, 0], [0, 1], [1, 1]].map(function (c) { return toScreen(r.x + M + c[0] * r.w, r.y + M + c[1] * r.h); });
      var xs = P.map(function (p) { return p[0]; }), ys = P.map(function (p) { return p[1]; }), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var off = x1 < 0 || Math.min.apply(null, xs) > W || y1 < selTop || y0 > H; selBar.style.visibility = off ? 'hidden' : '';
      if (off && selMenu) selMenuOff();
      selBar.style.left = Math.round(Math.max(8, Math.min(W - 52, x1 - 38))) + 'px'; selBar.style.top = Math.round(Math.max(selTop + 4, Math.min(H - 52, y0 - 54))) + 'px';
      if (selMenu) selMenuAt();
      markSize();
    }
    // (3.93.2, #319, #320) The corner curve that shows a text or paper can be resized keeps its size on the screen (--sk on the box itself).
    function markSize() {
      var k = String(Math.round(Math.min(4, 1 / Math.max(0.05, LF ? LF.z : view.z)) * 100) / 100);
      [selected && selected.id, active && active.box.id].forEach(function (id) { var e = id && editors[id]; if (e && e.sk !== k) { e.sk = k; e.el.style.setProperty('--sk', k); } });
    }
    function selName() { var b = selected && boxes.filter(function (x) { return x.id === selected.id; })[0]; return b && { sticky: 'sticky', card: 'card', sheet: 'sheet', kraft: 'cardboard' }[b.st] || 'text'; }
    function selMenuOff() { if (!selMenu) return; selMenu.remove(); selMenu = null; selBar.firstChild.setAttribute('aria-expanded', 'false'); }
    function selMenuAt() { // under the button, or over it where there is no room
      var x = parseFloat(selBar.style.left), y = parseFloat(selBar.style.top), w = selMenu.offsetWidth, h = selMenu.offsetHeight, H = host.clientHeight;
      selMenu.style.left = Math.max(8, Math.min(host.clientWidth - w - 8, x + 44 - w)) + 'px';
      selMenu.style.top = (y + 50 + h <= H - 8 ? y + 50 : y - h - 6 >= selTop ? y - h - 6 : Math.max(selTop + 4, H - h - 8)) + 'px';
    }
    function selMenuOn() {
      var nm = selName(), b = boxes.filter(function (x) { return x.id === selected.id; })[0]; if (!b) return;
      selMenu = el('div', 'selmenu', host); selMenu.dataset.id = b.id; selMenu.setAttribute('role', 'menu'); selMenu.setAttribute('aria-label', 'This ' + nm);
      var full = b.st || String(b.md || '').trim(), it = function (a, t, c) { return '<button type="button" role="menuitem" data-act="' + a + '"' + (c ? ' class="danger"' : '') + '>' + t + '</button>'; };
      selMenu.innerHTML = (full ? it('dup', 'Duplicate') + (ldPref().make !== 'ask' ? it('lkdup', 'Linked duplicate') : '') + it('space', 'To the space') + (b.st && hooks.rib ? it('rib', 'Ribbon') : '') + it('lock', 'Lock') + it('front', 'Bring to the front') : '') + (boxes.length > 1 ? it('delete', 'Delete this ' + nm, 1) : '');
      selMenu.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      selMenu.addEventListener('click', selMenuDo);
      selBar.firstChild.setAttribute('aria-expanded', 'true'); selMenuAt();
    }
    function selMenuDo(e) {
      var t = e.target.closest('[data-act]'), id = selected && selected.id, a = t && t.dataset.act; if (!t || !id) return;
      selMenuOff(); flushAll();
      if (a === 'delete') { removeBox(id); return; }
      if (a === 'dup' || a === 'lkdup') { // (3.101, #362) plain or linked
        var go = function (l) { var n = boxApi().dup([id], 24, 24, l)[0]; changed('layout'); if (n) select({ kind: 'box', id: n }); if (l && hooks.notice) hooks.notice('A linked duplicate: change the words in one and the other changes.'); };
        if (a === 'dup' && ldPref().make === 'ask') ldAsk(selBar.getBoundingClientRect(), go); else go(a === 'lkdup'); return;
      }
      if (a === 'space') { spPicked({ items: [], boxes: [id] }, null); return; } // (3.102, #361)
      if (a === 'rib') { rbPage({ items: [], boxes: [id] }); return; } // (3.110)
      if (a === 'lock') { select(null); boxApi().setLock([id], true); eng.linDone(); if (hooks.notice) hooks.notice('Locked. Tap its lock to open it.'); return; }
      if (a === 'front') { eng.linClick([], [id], { arr: 'front' }); select({ kind: 'box', id: id }); }
    }
    on(document, 'pointerdown', function (e) { if (selMenu && !(e.target.closest && e.target.closest('.selmenu, .selbar'))) selMenuOff(); }, true);
    on(document, 'keydown', function (e) { if (selMenu && e.key === 'Escape') { e.stopPropagation(); selMenuOff(); selBar.firstChild.focus(); } }, true);
    function select(sel) { var was = selected && selected.kind === 'box' ? selected.id : null; selected = sel; if (sel && sel.kind === 'box') { pickAt = Date.now(); if (active && active.box.id !== sel.id && editors[active.box.id] && editors[active.box.id].el.contains(document.activeElement)) try { active.ed.commands.blur(); } catch (x) {} } /* (3.83.2, A4) picking another box ends typing in this one */ drawSelection(); if (sel && sel.kind === 'box' && sel.id !== was && hooks.boxPicked) setTimeout(hooks.boxPicked, 0); }
    var pickAt = 0, focusAt = 0; // (3.83.2, A4) which came last: picking a text box or typing in one

    // ---- Connectors (3.35): lines between text boxes and paper that follow them when they move ----
    // With the Connect tool, drag from one thing to another; drag out to empty space for a new note there, already
    // joined (for brain maps). Tap a line (Connect, Text or Hand) for its bar: arrow ends, curved/straight, delete.
    var SVGNS = 'http://www.w3.org/2000/svg';
    var lnk = document.createElementNS(SVGNS, 'svg'); lnk.setAttribute('class', 'qn-links'); stage.appendChild(lnk);
    lnk.innerHTML = '<defs><marker id="qnArr-' + note.id + '" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker></defs><g class="lk"></g><path class="ltemp hidden"/>';
    var lkG = lnk.querySelector('.lk'), lkTemp = lnk.querySelector('.ltemp'), selLink = null, ARR = 'url(#qnArr-' + note.id + ')';
    // (3.95) A connector's own look: c colour, s 'dash' or 'dot', w thickness (2 when not said). Its bar stands on the screen, not on the page.
    var linkBar = el('div', 'linkbar hidden', host), LKC = ['', '#c8452d', '#2f8f57', '#2f6fd0'];
    function lkKind(s) { return '<button type="button" data-ls="' + s + '" title="' + { '': 'Solid', dash: 'Dashed', dot: 'Dotted' }[s] + '" aria-label="' + { '': 'Solid', dash: 'Dashed', dot: 'Dotted' }[s] + '"><svg width="32" height="12" viewBox="0 0 32 12" fill="none" stroke="currentColor" stroke-width="' + (s === 'dot' ? 3.4 : 2.4) + '" stroke-linecap="round"' + (s ? ' stroke-dasharray="' + (s === 'dot' ? '.1 6.4' : '6 6') + '"' : '') + '><path d="M3 6h27"/></svg></button>'; }
    linkBar.innerHTML = '<div><button type="button" data-le=">" title="Arrow at the end">→</button><button type="button" data-le="<>" title="Arrows at both ends">↔</button><button type="button" data-le="" title="No arrows">—</button>' +
      '<i></i><button type="button" data-lk title="Curved or straight">Curve</button><i></i>' + lkKind('') + lkKind('dash') + lkKind('dot') + '</div>' +
      '<div>' + LKC.map(function (x) { return '<button type="button" class="dot" data-lc="' + x + '" aria-label="' + (x ? 'Colour ' + x : 'The usual colour') + '" title="' + (x ? 'This colour' : 'The usual colour') + '"><b style="background:' + (x || 'var(--ink)') + '"></b></button>'; }).join('') +
      '<button type="button" class="dot" data-lany aria-label="Any colour" title="Any colour"><b class="any"></b></button><i></i><button type="button" data-lw="-1" aria-label="Thinner" title="Thinner">−</button><span class="lw">2</span><button type="button" data-lw="1" aria-label="Thicker" title="Thicker">+</button><i></i><button type="button" data-ldel>Delete</button></div>' +
      '<div><button type="button" class="new" data-lnew>Use this look for new connectors</button></div>';
    linkBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    linkBar.addEventListener('click', function (e) {
      var bt = e.target.closest('button'), l = selLink && links.filter(function (x) { return x.id === selLink; })[0]; if (!bt || !l) return;
      function put(k, v) { if (v) l[k] = v; else delete l[k]; drawLinks(); changed('layout'); record(); }
      if (bt.hasAttribute('data-lany')) { var id = l.id; if (hooks.pickColour) hooks.pickColour(bt, { k: 'lnk', get: function () { return l.c || '#888888'; }, set: function (x, done) { l = links.filter(function (q) { return q.id === id; })[0]; if (!l) return; if (done) put('c', x === 'ink' ? '' : x); else { l.c = x; drawLinks(); } } }); return; }
      if (bt.hasAttribute('data-lnew')) { if (hooks.linkLook) hooks.linkLook({ c: l.c || '', s: l.s || '', w: l.w || 0, e: l.e == null ? '>' : l.e, k: l.k || 'curve' }); drawLinks(); return; }
      if (bt.hasAttribute('data-lc')) return put('c', bt.dataset.lc);
      if (bt.hasAttribute('data-ls')) return put('s', bt.dataset.ls);
      if (bt.hasAttribute('data-lw')) { var w = Math.max(1, Math.min(12, lkW(l) + +bt.dataset.lw)); return put('w', w === 2 ? 0 : w); }
      if (bt.hasAttribute('data-ldel')) { links.splice(links.indexOf(l), 1); selLink = null; }
      else if (bt.hasAttribute('data-lk')) l.k = l.k === 'line' ? 'curve' : 'line';
      else l.e = bt.dataset.le;
      drawLinks(); changed('layout'); record();
    });
    function lkW(l) { return Math.max(1, Math.min(12, +l.w || 2)); }
    function lkC(l) { return /^#[0-9a-f]{3,8}$/i.test(l.c || '') ? l.c : ''; }
    function lkNew(o, st) { if (st.c) o.c = st.c; if (st.s) o.s = st.s; if (st.w) o.w = st.w; return o; } // a new connector in the look chosen for new ones
    function placeLinkBar() {
      var l = selLink && links.filter(function (x) { return x.id === selLink; })[0], d = l && lineOf(l); if (!d || linkBar.classList.contains('hidden')) return;
      var a = toScreen(d.p1[0], d.p1[1]), b = toScreen(d.p2[0], d.p2[1]), w = linkBar.offsetWidth, h = linkBar.offsetHeight, W = host.clientWidth, H = host.clientHeight, t = topIn() + 6, y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      var y = y0 - h - 22 >= t ? y0 - h - 22 : y1 + 22 + h <= H - 90 ? y1 + 22 : Math.max(t, Math.min(H - h - 90, (y0 + y1) / 2 - h - 24));
      linkBar.style.left = Math.round(Math.max(8, Math.min(W - w - 8, (a[0] + b[0]) / 2 - w / 2))) + 'px'; linkBar.style.top = Math.round(y) + 'px';
    }
    function boxRect(id) {
      var b = boxes.filter(function (x) { return x.id === id; })[0], e = editors[id];
      if (!b) { var a = eng && eng.abRect ? eng.abRect(id) : null; return a ? { x: a.x + M, y: a.y + M, w: a.w, h: a.h } : null; } // (3.63, #238) an artboard
      if (!e) return null;
      var L = layerOfBox(b); if (L && L.vis === false) return null;
      return { x: b.x + M, y: b.y + M, w: e.el.offsetWidth, h: e.el.offsetHeight };
    }
    function edgeTo(r, px, py, gap) { // where a line from the middle of r towards (px, py) leaves r, a little outside
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = px - cx, dy = py - cy;
      if (!dx && !dy) return [cx, cy];
      var t = Math.min(dx ? (r.w / 2 + gap) / Math.abs(dx) : Infinity, dy ? (r.h / 2 + gap) / Math.abs(dy) : Infinity);
      return [cx + dx * t, cy + dy * t];
    }
    function linkPath(p1, p2, curve) {
      if (!curve) return 'M' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + 'L' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
      var dx = p2[0] - p1[0], dy = p2[1] - p1[1], hz = Math.abs(dx) >= Math.abs(dy), k = 0.45;
      var c1 = hz ? [p1[0] + dx * k, p1[1]] : [p1[0], p1[1] + dy * k], c2 = hz ? [p2[0] - dx * k, p2[1]] : [p2[0], p2[1] - dy * k];
      return 'M' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + 'C' + c1.map(function (v) { return v.toFixed(1); }).join(' ') + ' ' + c2.map(function (v) { return v.toFixed(1); }).join(' ') + ' ' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
    }
    function lineOf(l) { // where a connector runs now
      var a = boxRect(l.a), b = boxRect(l.b); if (!a || !b) return null;
      var p1 = edgeTo(a, b.x + b.w / 2, b.y + b.h / 2, 6), p2 = edgeTo(b, a.x + a.w / 2, a.y + a.h / 2, 6); return { p1: p1, p2: p2, d: linkPath(p1, p2, l.k !== 'line') };
    }
    function drawLinks() {
      if (!lkG) return; // (layout before this part of the canvas is set up)
      var W = stage.offsetWidth, H = stage.offsetHeight; lnk.setAttribute('width', W); lnk.setAttribute('height', H);
      var h = '', bar = null, arrs = {};
      links.forEach(function (l) {
        var ln = lineOf(l); if (!ln) return; var p1 = ln.p1, p2 = ln.p2, d = ln.d;
        var on = l.id === selLink, e = l.e == null ? '>' : l.e, w = lkW(l), lc = lkC(l), mk = 'url(#qnArr-' + note.id + '-' + w + ')'; if (e) arrs[w] = 1;
        var st = (lc ? 'stroke:' + lc + ';stroke-opacity:1;' : '') + (w !== 2 ? 'stroke-width:' + w + ';' : '') + (l.s === 'dash' ? 'stroke-dasharray:' + (w * 3 + 2) + ' ' + (w * 2.4 + 2) + ';' : l.s === 'dot' ? 'stroke-dasharray:.1 ' + (w * 2 + 2) + ';' : '');
        if (on) h += '<path class="lsel" style="stroke-width:' + (w + 9) + '" d="' + d + '"/>';
        h += '<path class="lline" fill="none" stroke="var(--ink)" stroke-opacity=".62" stroke-width="2" stroke-linecap="round" data-lk="' + l.id + '" d="' + d + '"' + (st ? ' style="' + st + '"' : '') + (e ? ' marker-end="' + mk + '"' : '') + (e === '<>' ? ' marker-start="' + mk + '"' : '') + '/>' +
          '<path class="lhit" fill="none" data-lid="' + l.id + '" d="' + d + '"/>'; // (3.106) fill: a picture of the page (Export, the PDF, feedback) doesn't get it from the style sheet, and drew a black wedge
        if (on) bar = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, l];
      });
      lkG.innerHTML = (Object.keys(arrs).length ? '<defs>' + Object.keys(arrs).map(function (w) { var z = +(5 + 2 * w + 5 / w).toFixed(1); return '<marker id="qnArr-' + note.id + '-' + w + '" viewBox="0 0 10 10" refX="8.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="' + z + '" markerHeight="' + z + '" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker>'; }).join('') + '</defs>' : '') + h;
      linkBar.classList.toggle('hidden', !bar);
      if (bar) {
        var q = bar[2], e2 = q.e == null ? '>' : q.e, on2 = function (s, fn) { [].forEach.call(linkBar.querySelectorAll(s), function (bt) { bt.setAttribute('aria-pressed', fn(bt.dataset) ? 'true' : 'false'); }); };
        on2('[data-le]', function (x) { return x.le === e2; }); on2('[data-ls]', function (x) { return x.ls === (q.s || ''); }); on2('[data-lc]', function (x) { return x.lc === (q.c || ''); });
        on2('[data-lany]', function () { return !!q.c && LKC.indexOf(q.c) < 0; }); linkBar.querySelector('.lw').textContent = lkW(q);
        var ls = hooks.linkStyle ? hooks.linkStyle() : {}; linkBar.querySelector('[data-lnew]').setAttribute('aria-pressed', (ls.c || '') === (q.c || '') && (ls.s || '') === (q.s || '') && (ls.w || 2) === lkW(q) && ls.e === e2 && ls.k === (q.k || 'curve') ? 'true' : 'false');
        linkBar.querySelector('[data-lk]').textContent = q.k === 'line' ? 'Straight' : 'Curve'; placeLinkBar();
      }
    }
    function pickLink(id) { selLink = id; select(null); drawLinks(); }
    on(host, 'pointerdown', function (ev) { if (selLink && !(ev.target.closest && (ev.target.closest('.linkbar') || ev.target.closest('.lhit')))) { selLink = null; drawLinks(); } }, true);
    // (3.63, #238) What a connector is over: a text box or paper, or an artboard's outline or name label.
    function linkTarget(ev) {
      var over = document.elementFromPoint(ev.clientX, ev.clientY), ob = over && over.closest && over.closest('.box');
      if (ob && stage.contains(ob)) return ob.dataset.id;
      var lb = over && over.closest && over.closest('.ab-label');
      if (lb && stage.contains(lb)) { var A = eng.abRect(lb.dataset.ab); return A ? A.tb || lb.dataset.ab : null; }
      var ae = eng.abEdge ? eng.abEdge(point(ev)) : null; return ae ? ae.tb || ae.id : null;
    }
    function linkStart(ev, fromId) {
      ev.preventDefault();
      if (document.activeElement && stage.contains(document.activeElement)) document.activeElement.blur();
      drag = { type: 'link', from: fromId, id: ev.pointerId, sx: ev.clientX, sy: ev.clientY };
      host.setPointerCapture(ev.pointerId);
    }
    function linkMove(ev) {
      var a = boxRect(drag.from); if (!a) return;
      var p = point(ev), px = p[0] + M, py = p[1] + M;
      var to = linkTarget(ev), r = to && to !== drag.from ? boxRect(to) : null;
      var p2 = r ? edgeTo(r, a.x + a.w / 2, a.y + a.h / 2, 6) : [px, py], p1 = edgeTo(a, p2[0], p2[1], 6);
      lkTemp.setAttribute('d', linkPath(p1, p2, true)); lkTemp.classList.remove('hidden');
      lkTemp.setAttribute('marker-end', ARR);
      drag.moved = drag.moved || Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 12;
    }
    function paperDrag(d, ev) { var a = d.item && d.item.st && eng.abOfBox ? eng.abOfBox(d.item.id) : null; if (a) { d.ab = a; d.p0 = point(ev); } }
    function linkEnd(d, ev) {
      lkTemp.classList.add('hidden');
      if (ev.type !== 'pointerup' || !d.moved) return;
      var st = hooks.linkStyle ? hooks.linkStyle() : { e: '>', k: 'curve' };
      var to = linkTarget(ev);
      if (to === d.from) return;
      if (!to) { // out to empty space: a new note there, on the same kind of paper, already joined
        var fb = boxes.filter(function (x) { return x.id === d.from; })[0], p = point(ev), k = fb && fb.st && fb.st !== 'sheet' && fb.st !== 'kraft' ? fb.st : null;
        var w = k ? PAPER[k].w : 220, hh = k ? PAPER[k].h : 40;
        var nb = addBox(p[0] - w / 2, p[1] - hh / 2, k ? { st: k, sc: fb.sc } : null);
        if (!k) nb.w = 220;
        to = nb.id;
      }
      if (links.some(function (l) { return l.a === d.from && l.b === to || l.a === to && l.b === d.from; })) return;
      links.push(lkNew({ id: 'k' + window.Notes.shortId(), a: d.from, b: to, e: st.e, k: st.k }, st));
      layout(); changed('layout'); record();
    }
    selBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    selBar.addEventListener('click', function (e) {
      if (!e.target.closest('[data-act=more]') || !selected) return;
      if (selMenu) selMenuOff(); else selMenuOn();
    });

    // ---- Pointer handling ----
    var drag = null, taps = [], typeTaps = [], panV = null, panMoved = false;
    // (3.60, #234) A long press on a card with a finger (Text, Paper and Hand tools) starts typing there; a double tap still does too.
    // In Select a hold keeps its job (add or take out of the pick). Moving more than 10 px, lifting or a second finger cancels it.
    var hold = null;
    function clearHold() { if (hold) { clearTimeout(hold.t); hold = null; } }
    function armHold(ev, id) {
      clearHold();
      hold = { id: ev.pointerId, box: id, x: ev.clientX, y: ev.clientY, t: setTimeout(function () {
        var h = hold; hold = null;
        if (!h || !drag || drag.id !== h.id || drag.moved || drag.type === 'ink') return;
        if (drag && drag.mvd) eng.boxMoveEnd(); drag = null; typeTaps = []; handTaps = []; taps = []; clearTimeout(handTimer);
        try { host.releasePointerCapture(h.id); } catch (x) {}
        if (tool === 'hand') { handType({ box: h.box, cx: h.x, cy: h.y, p: point({ clientX: h.x, clientY: h.y }) }); return; }
        if (selected) select(null);
        var te = editors[h.box]; if (!te) return;
        var tp = null; try { tp = te.ed.view.posAtCoords({ left: h.x, top: h.y }); } catch (x) {}
        te.ed.commands.focus(tp ? tp.pos : 'end');
      }, 450) };
    }
    on(host, 'pointerdown', function (ev) {
      var rh = !viewOnly && !TC && !ev.button && !drag && (RS || tool === 'hand' || tool === 'type') && ev.target.closest && !ev.target.closest('.ProseMirror') ? rbHitEl(ev) : null; // (3.110) a ribbon under the finger, or stamping: a tap is for it, a pull moves the page
      if (RS || rh) { ev.preventDefault(); if (drag) { if (drag.type === 'pan') drag.fingers[ev.pointerId] = [ev.clientX, ev.clientY]; return; } if (ev.button && ev.pointerType === 'mouse') return; startPan(ev, true); drag.rib = { h: rh, p: point(ev) }; try { host.setPointerCapture(ev.pointerId); } catch (x) {} return; }
      if (viewOnly || TC) { // (3.98: also while choosing what Tidy may change) (3.81, #290) View only: whatever is under it, a finger, the pen or the mouse moves the page and nothing else
        if (ev.button && ev.pointerType === 'mouse') return;
        ev.preventDefault(); if (drag) return;
        startPan(ev, true); try { host.setPointerCapture(ev.pointerId); } catch (x) {}
        return;
      }
      if (hold && ev.pointerId !== hold.id) clearHold();
      // With the Hand, a video's buttons, a sound's player, a link and a live page work as themselves.
      if ((tool === 'type' || tool === 'hand') && ev.target.closest && ev.target.closest('.emb-live')) return;
      // The title and labels work as usual, except with a drawing tool: the title's strip runs right across the top of
      // the page, and before 3.18 nothing could be drawn over any of it.
      if (head && head.contains(ev.target)) {
        var drawsHere = INK[tool] ? !ev.target.closest('button, .chip, a') : (tool === 'type' || tool === 'hand') && ev.pointerType === 'pen' && !ev.target.closest('input, button, .chip, a');
        if (drawsHere && (tool === 'vector' || tool === 'curve') && ev.target.closest('input') && !(eng.building && eng.building())) drawsHere = false; // (3.83.1) a tap puts a node: on the title (with no path being placed) it goes to the title's cursor instead
        if (!drawsHere) return;
      }
      if (ev.pointerType === 'pen' && !penSeen) { penSeen = true; hooks.penSeen(); }
      if (ev.button && ev.button !== 0 && ev.pointerType === 'mouse') return;
      var p = point(ev);
      var onBox = ev.target.closest('.box');
      var onGrip = ev.target.closest('.grip'), onResize = ev.target.closest('.resize');
      var isFinger = ev.pointerType === 'touch';
      // (3.45.2, #210) A key held, a pen button or the pen's eraser end changes what this stroke does: move the page, erase, or undo.
      var pa = !isFinger && !drag && hooks.penAction ? hooks.penAction(ev) : null;
      if (pa === 'undo') { ev.preventDefault(); self.undo(); return; }
      if (pa === 'pan') { ev.preventDefault(); startPan(ev, true); try { host.setPointerCapture(ev.pointerId); } catch (x) {} return; }

      // A second finger while drawing with a finger: stop drawing, scroll instead.
      if (drag && drag.type === 'ink' && isFinger && drag.finger) { eng.cancel(); drag = null; }
      if (drag && drag.type === 'pan' && isFinger) { drag.fingers[ev.pointerId] = [ev.clientX, ev.clientY]; return; }

      // (3.35) A connector: tap it for its bar.
      var onLk = ev.target.closest && ev.target.closest('.lhit');
      if (onLk && (tool === 'link' || tool === 'type' || tool === 'hand' || tool === 'select')) { ev.preventDefault(); pickLink(onLk.dataset.lid); return; }
      if (tool === 'link') {
        var ae = !onBox && !onGrip && !onResize && eng.abEdge ? eng.abEdge(p) : null; // (3.63, #238) from an artboard's outline
        if (onBox && !onGrip && !onResize) linkStart(ev, onBox.dataset.id); else if (ae) linkStart(ev, ae.tb || ae.id); else if (!onGrip && !onResize) { startPan(ev); if (hooks.notice && !self._linkHinted) { self._linkHinted = true; hooks.notice('Connect links cards and text: start from a card, a text box or an artboard. Here the page just moves.'); } }
        if (!onGrip && !onResize) return;
      }
      // Moving or resizing a text box by its handles (any tool).
      if (onGrip || onResize || (tool === 'select' && onBox)) {
        var id = onBox.dataset.id, b = boxes.filter(function (x) { return x.id === id; })[0];
        select({ kind: 'box', id: id });
        if (tool === 'select' || onGrip || onResize) {
          ev.preventDefault();
          if (onResize && !b.w) b.w = editors[id].el.offsetWidth;
          drag = { type: onResize ? 'resize' : 'move', item: b, sx: ev.clientX, sy: ev.clientY, ox: b.x, oy: b.y, ow: b.w, oh: b.h, id: ev.pointerId };
          if (!onResize) paperDrag(drag, ev);
          host.setPointerCapture(ev.pointerId);
          return;
        }
      }
      if (tool === 'select') { select(null); startPan(ev); return; }
      if (tool === 'text') { // artistic text: a tap writes there (or edits the text tapped), a drag scrolls
        if (ev.pointerType === 'mouse') { ev.preventDefault(); eng.textAt(p, -(view.r || 0)); return; }
        startPan(ev); if (drag) drag.textTap = p;
        return;
      }
      // Drawing tools. A pen draws even in Type mode; once a pen has been used, a finger scrolls instead.
      var inkTool = INK[tool] ? tool : ((tool === 'type' && !onBox || tool === 'hand') && ev.pointerType === 'pen' ? 'pen' : null);
      if (pa === 'erase' && !onGrip && !onResize) inkTool = 'erase';
      if (inkTool && !(isFinger && !fingerDraws() && inkTool !== 'guide' && inkTool !== 'artboard' && !(eng.mirrorAt && eng.mirrorAt(p)))) { // (a finger can always move a guide; with the Artboard tool the engine decides: outlines and handles yes, empty space moves the page)
        // The pen writing in Type mode switches the tools to Pen, so the toolbar shows what is happening.
        if ((tool === 'type' || tool === 'hand') && inkTool === 'pen' && hooks.autoTool) { hooks.autoTool('pen'); tool = 'pen'; }
        var prevEng = eng.tool();
        if (eng.tool() !== inkTool) eng.setTool(inkTool);
        if (eng.down(p, ev)) {
          ev.preventDefault();
          if (document.activeElement && stage.contains(document.activeElement)) document.activeElement.blur();
          drag = { type: 'ink', id: ev.pointerId, finger: isFinger, t: ev.timeStamp, restore: pa === 'erase' ? prevEng : null };
          // (3.32, #85) Tap-to-pick: a finger that starts on empty space and moves is panning (only the Lasso needs two fingers).
          if (isFinger && tool === 'lasso' && eng.pickPending && eng.pickPending()) drag.pickPan = { x: ev.clientX, y: ev.clientY };
          host.setPointerCapture(ev.pointerId);
          return;
        }
      }
      if (tool === 'hand') { handDown(ev, p, onBox); return; }
      if (onBox) { // typing, selecting text: leave it to the editor, but a finger drag over the text still scrolls
        if (isFinger && tool === 'type') {
          // (3.27.1, #79) With a finger, a double tap starts typing in a text box, as it does for a new box on empty
          // space. One tap only scrolls or does nothing, so the keyboard doesn't jump up while moving around.
          var tb = editors[onBox.dataset.id];
          if (tb && tb.el.contains(document.activeElement)) { startPan(ev); return; } // already typing here: the caret moves
          ev.preventDefault();
          var nw = Date.now(), lt = typeTaps[typeTaps.length - 1];
          if (!lt || nw - lt.t > 400 || Math.hypot(lt.cx - ev.clientX, lt.cy - ev.clientY) > 32) typeTaps = [];
          typeTaps.push({ t: nw, cx: ev.clientX, cy: ev.clientY });
          var tTap = { n: typeTaps.length, box: onBox.dataset.id, cx: ev.clientX, cy: ev.clientY };
          // (3.33, #88) One tap picks the text box; a picked box moves with one finger. A swipe that starts on a box
          // that isn't picked still scrolls, and a double tap still types.
          if (selected && selected.kind === 'box' && selected.id === tTap.box) {
            var sb = boxes.filter(function (x) { return x.id === tTap.box; })[0];
            drag = { type: 'move', item: sb, sx: ev.clientX, sy: ev.clientY, ox: sb.x, oy: sb.y, ow: sb.w, oh: sb.h, id: ev.pointerId, typeTap: tTap };
            paperDrag(drag, ev);
            host.setPointerCapture(ev.pointerId); armHold(ev, tTap.box);
            return;
          }
          startPan(ev);
          if (drag) drag.typeTap = tTap;
          if (drag) armHold(ev, tTap.box);
        }
        return;
      }
      // Empty space, finger (or mouse), any tool: a double-tap starts writing there (a new text box, Type tool);
      // in Type mode a single tap just below the text carries on at its end, like Keep. A drag scrolls.
      var now = Date.now();
      taps = taps.filter(function (t) { return now - t.t < 350; });
      var last = taps[taps.length - 1];
      if (last && Math.abs(last.x - p[0]) < 40 / view.z && Math.abs(last.y - p[1]) < 40 / view.z) {
        taps = []; clearTimeout(self._tapTimer); ev.preventDefault();
        var pk = hooks.paperTap && hooks.paperTap(boxes); // (3.77, #263) the Paper tool: paper, its top left corner where you tapped, ready to type on
        if (pk) { addBox(Math.round(p[0]), Math.round(p[1]), { st: pk.st, sc: pk.sc }); layout(); changed('layout'); record(); return; }
        var lci = lcHit(p); if (lci) { lcPage(lci, { clientX: ev.clientX, clientY: ev.clientY }); return; } // (3.105)
        if (lkBoxAt(p)) return; // (3.90) on a locked card: it says so, nothing new is put over it
        if (tool !== 'type' && hooks.autoTool) { hooks.autoTool('type'); tool = 'type'; }
        // Just below the first text, a double tap carries on at its end (like Keep); elsewhere it starts new text.
        // (3.85) With an artboard on the page it starts new text there too: the first text isn't what the page is about.
        var f0 = editors[boxes[0].id], b0 = boxes[0], abPage = eng.artboards && eng.artboards().some(function (a) { return !a.paper; });
        if (f0 && !abPage && p[1] > b0.y + f0.el.offsetHeight - 10 && p[1] < b0.y + f0.el.offsetHeight + 90 && p[0] > b0.x - 20 && p[0] < b0.x + f0.el.offsetWidth) { if (boxLocked(b0)) return; f0.ed.commands.focus('end'); return; } // (3.83.1) on a locked layer it takes no text: it now says so
        addBox(p[0] - 4, p[1] - 14, { fit: 1 }); changed('layout');
        return;
      }
      taps.push({ t: now, x: p[0], y: p[1] });
      if (tool === 'type' && !isFinger) { // a mouse: one click below the text carries on (a finger double taps)
        var wasTyping = !!(document.activeElement && stage.contains(document.activeElement) && document.activeElement.closest('.box'));
        panMoved = false;
        var pDown = p;
        clearTimeout(self._tapTimer);
        self._tapTimer = setTimeout(function () {
          if (drag && drag.type === 'pan' || panMoved || wasTyping || taps.length !== 1) return; // held, dragged, typing, or a double-tap
          var first = editors[boxes[0].id], fb = boxes[0];
          var below = first && pDown[1] > fb.y + first.el.offsetHeight - 10 && pDown[1] < fb.y + first.el.offsetHeight + 90 &&
            pDown[0] > fb.x - 20 && pDown[0] < fb.x + first.el.offsetWidth;
          if (first && (below || !String(fb.md || '').trim() && pDown[1] < fb.y + 140 && pDown[0] < fb.x + 400)) first.ed.commands.focus('end');
        }, 360);
      }
      startPan(ev);
      if (drag && drag.type === 'pan') drag.emptyTap = point(ev);
    });
    // ---- The Hand (3.27, feedback 21 Nov): it only moves the page. A tap does nothing; a double tap on a thing
    // picks it and switches to Select; a triple tap switches to Text and types there (in the text tapped, or new
    // text on empty space). A pen still writes. Two fingers move, zoom and turn the page with every tool. ----
    var handTaps = [], handTimer = 0;
    function handDown(ev, p, onBox) {
      ev.preventDefault(); // no caret and no keyboard: the Hand doesn't type
      if (document.activeElement && stage.contains(document.activeElement)) document.activeElement.blur();
      var now = Date.now(), lt = handTaps[handTaps.length - 1];
      if (!lt || now - lt.t > 400 || Math.hypot(lt.cx - ev.clientX, lt.cy - ev.clientY) > 32) handTaps = [];
      handTaps.push({ t: now, cx: ev.clientX, cy: ev.clientY });
      clearTimeout(handTimer);
      startPan(ev, true);
      if (drag) drag.hand = { n: handTaps.length, p: p, box: onBox ? onBox.dataset.id : null, cx: ev.clientX, cy: ev.clientY };
      if (drag && onBox && ev.pointerType === 'touch') armHold(ev, onBox.dataset.id); // (3.60, #234)
    }
    function handUp(h) { // a tap that didn't move: count it
      if (h.n === 2) { handTimer = setTimeout(function () { if (handTaps.length === 2) { handTaps = []; handPick(h.p); } }, 320); return; }
      if (h.n >= 3) { handTaps = []; handType(h); }
    }
    function handPick(p) {
      if (!eng.pickAt || !eng.pickAt(p)) return;
      if (hooks.autoTool) hooks.autoTool('lasso'); else self.setTool('lasso');
      tool = 'lasso'; eng.selectAt(p);
    }
    function handType(h) {
      var lci = !h.box && lcHit(h.p); if (lci) { lcPage(lci, { clientX: h.cx, clientY: h.cy }); return; } // (3.105)
      if (hooks.autoTool) hooks.autoTool('type'); else self.setTool('type');
      tool = 'type';
      var e = h.box && editors[h.box];
      if (e) {
        if (boxLocked(boxes.filter(function (x) { return x.id === h.box; })[0])) return;
        var pos = null; try { pos = e.ed.view.posAtCoords({ left: h.cx, top: h.cy }); } catch (x) {}
        e.ed.commands.focus(pos ? pos.pos : 'end');
        return;
      }
      addBox(h.p[0] - 4, h.p[1] - 14, { fit: 1 }); changed('layout');
    }
    function startPan(ev, mouseToo) {
      if (ev.pointerType === 'mouse' && !mouseToo) return; // a mouse scrolls with its wheel
      drag = { type: 'pan', id: ev.pointerId, fingers: {}, lx: ev.clientX, ly: ev.clientY, moved: false, t: Date.now() };
      drag.fingers[ev.pointerId] = [ev.clientX, ev.clientY];
      // (3.54.1, #212) On a phone, a finger that starts in the system's edge strip is Android's back swipe: the page stays put.
      if (ev.pointerType === 'touch' && Math.min(screen.width, screen.height) < 600 && (ev.clientX < 24 || ev.clientX > window.innerWidth - 24)) drag.edge = true;
      if (panV) { cancelAnimationFrame(panV.raf); panV = null; }
    }
    // Pen and finger movement while drawing: every in-between point (coalesced events), as early as the browser
    // gives them (pointerrawupdate), plus where the pen is about to be (predicted events) for the live stroke.
    function inkMove(ev) {
      if (ev.pointerId !== drag.id) return;
      var list = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      if (!list.length) list = [ev];
      list = list.filter(function (e) { return e.timeStamp > drag.t; });
      if (!list.length) return;
      if (ev.pointerType === 'pen' && window.QNPerf && QNPerf.add) { // (3.45.2, #210) what the pen tablet really delivers
        list.forEach(function (e) {
          QNPerf.add('penEv', 1); if (e.clientX % 1 || e.clientY % 1) QNPerf.add('penFrac', 1);
          if (drag.tg != null && e.timeStamp > drag.tg && e.timeStamp - drag.tg < 200) { QNPerf.add('penGapMs', e.timeStamp - drag.tg); QNPerf.add('penGapN', 1); }
          drag.tg = e.timeStamp;
        });
      }
      drag.t = list[list.length - 1].timeStamp;
      var pr = ev.getPredictedEvents ? ev.getPredictedEvents() : [];
      eng.move(point(list[list.length - 1]), ev, list.map(point), pr.map(point));
      // (3.44.1) the speed log: from the pen's own time stamp to the move being handled; only the worst of the stroke is kept
      var lag = performance.now() - list[list.length - 1].timeStamp; if (lag > (drag.lag || 0)) drag.lag = lag;
    }
    if ('onpointerrawupdate' in window) on(host, 'pointerrawupdate', function (ev) { if (drag && drag.type === 'ink') inkMove(ev); });
    on(host, 'pointermove', function (ev) {
      if (hold && ev.pointerId === hold.id && Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y) > 10) clearHold();
      if (!drag) { if (INK[tool] && !viewOnly) eng.move(point(ev), ev); return; } // the eraser/nudge circle follows a hovering pen
      // (3.33, #90) Drawing or moving something under a button: that button steps aside until you lift.
      if (hooks.dodge && ev.pointerId === drag.id && (drag.type === 'ink' && !drag.pickPan || drag.type === 'move' || drag.type === 'resize' || drag.type === 'link')) hooks.dodge(ev.clientX, ev.clientY);
      if (drag.type === 'link') { if (ev.pointerId === drag.id) linkMove(ev); return; }
      if (drag.type === 'ink' && drag.pickPan && ev.pointerId === drag.id && !(eng.wordsHeld && eng.wordsHeld())) {
        if (Math.hypot(ev.clientX - drag.pickPan.x, ev.clientY - drag.pickPan.y) > 8) {
          var pp = drag.pickPan; eng.cancel(); drag = null;
          startPan({ pointerId: ev.pointerId, pointerType: 'touch', clientX: pp.x, clientY: pp.y });
          drag.moved = true; taps = []; // from here on it is the same as any one-finger pan
        } else return;
      }
      if (drag.type === 'ink') { inkMove(ev); return; }
      if (drag.type === 'pan') {
        if (!(ev.pointerId in drag.fingers)) return;
        var prev = drag.fingers[ev.pointerId];
        var n = Object.keys(drag.fingers).length;
        if (drag.edge && n === 1) { drag.moved = drag.moved || Math.abs(ev.clientX - drag.lx) + Math.abs(ev.clientY - drag.ly) > 8; return; } // (#212) the back swipe
        var dx = (ev.clientX - prev[0]) / n, dy = (ev.clientY - prev[1]) / n;
        drag.fingers[ev.pointerId] = [ev.clientX, ev.clientY];
        if (n === 1 && scrollMode()) { // (3.45) Scroll mode: straight up and down or straight across the screen, as the move starts
          if (!drag.sax) {
            var mx = ev.clientX - drag.lx, my = ev.clientY - drag.ly;
            if (Math.abs(mx) + Math.abs(my) < 10) { dx = 0; dy = 0; } // not yet clear which way: the page waits
            else { drag.sax = Math.abs(mx) >= Math.abs(my) ? 'x' : 'y'; dx = mx; dy = my; } // then catches up along that way
          }
          if (drag.sax === 'x') dy = 0; else if (drag.sax === 'y') dx = 0;
        } else if (view.lk) { var ld = axisLock(dx, dy, drag, ev.clientX - drag.lx, ev.clientY - drag.ly); dx = ld[0]; dy = ld[1]; }
        if (Math.abs(dx) + Math.abs(dy) > 0) {
          drag.moved = drag.moved || Math.abs(ev.clientX - drag.lx) + Math.abs(ev.clientY - drag.ly) > 8;
          view.x += dx; view.y += dy; applyView();
          var t = Date.now(); drag.vx = dx / Math.max(1, t - drag.t) * 16; drag.vy = dy / Math.max(1, t - drag.t) * 16; drag.t = t;
        }
        return;
      }
      if (ev.pointerId !== drag.id) return;
      var dd = pageDelta(ev.clientX - drag.sx, ev.clientY - drag.sy);
      if (drag.type === 'move') {
        if (drag.ab) { // (3.63, #238) paper moves as an artboard: everything on it comes along
          if (!drag.abd) { if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < 4) return; drag.abd = eng.abDragStart(drag.ab, drag.p0); }
          eng.abDragTo(drag.abd, point(ev)); return;
        }
        if (!drag.mvd && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) > 6 && eng.boxMoveStart) drag.mvd = eng.boxMoveStart(drag.item.id, drag.item.x - drag.ox, drag.item.y - drag.oy); // (3.94) it catches, and shows its distances
        if (drag.mvd) dd = eng.boxMoveTo(drag.mvd, dd);
        drag.item.x = drag.ox + dd[0];
        drag.item.y = drag.oy + dd[1];
        layout();
      } else if (drag.type === 'resize') {
        delete fitW[drag.item.id]; drag.item.w = Math.max(56, (drag.ow || 200) + dd[0]);
        if (drag.item.st) drag.item.h = Math.max(60, (drag.oh || PAPER[drag.item.st].h) + dd[1]); // paper: width and height
        layout();
      }
    });
    function typeTapUp(t) { // a finger tap on a text box with the Text tool: one picks it, two type there
      if (t.n >= 2) {
        typeTaps = []; if (selected) select(null);
        var te = editors[t.box]; if (te) { var tp = null; try { tp = te.ed.view.posAtCoords({ left: t.cx, top: t.cy }); } catch (x) {} te.ed.commands.focus(tp ? tp.pos : 'end'); }
        return;
      }
      select({ kind: 'box', id: t.box });
    }
    function endPointer(ev) {
      clearHold();
      if (hooks.dodge) hooks.dodge(null);
      if (!drag) return;
      if (drag.type === 'pan') {
        delete drag.fingers[ev.pointerId];
        if (Object.keys(drag.fingers).length) return;
        var vx = drag.vx || 0, vy = drag.vy || 0;
        if (drag.moved) { taps = []; clearTimeout(self._tapTimer); panMoved = true; handTaps = []; clearTimeout(handTimer); }
        var ribTap = !drag.moved && ev.type === 'pointerup' && drag.rib && !(gest && gest.max > 1) ? drag.rib : null; if (drag.rib && !drag.moved) { drag = null; if (ribTap) rbTap(ribTap.h, ribTap.p); return; } // (3.110)
        var tapAt = !drag.moved && drag.textTap, handTap = !drag.moved && drag.hand, typeTap = !drag.moved && drag.typeTap, emptyTap = !drag.moved && drag.emptyTap;
        if (drag.moved) typeTaps = [];
        drag = null;
        if (tapAt && tool === 'text') { eng.textAt(tapAt, -(view.r || 0)); return; }
        if (handTap && tool === 'hand') { handUp(handTap); return; }
        if (typeTap && tool === 'type') { typeTapUp(typeTap); return; }
        if (emptyTap && tool === 'type' && eng.pictureAt && eng.pictureAt(emptyTap)) { if (selected) select(null); handPick(emptyTap); return; } // (3.39, #108) a tap on a picture picks it, to move, resize, turn or crop
        if (emptyTap && tool === 'type' && selected) select(null); // (3.33, #88) a tap outside lets go of the picked box
        if (Math.abs(vx) + Math.abs(vy) > 1) { // glide a little, like normal scrolling
          panV = { vx: vx, vy: vy };
          var step = function () {
            if (!panV) return;
            view.x += panV.vx; view.y += panV.vy; applyView();
            panV.vx *= 0.94; panV.vy *= 0.94;
            if (Math.abs(panV.vx) + Math.abs(panV.vy) < 0.4) { panV = null; return; }
            panV.raf = requestAnimationFrame(step);
          };
          panV.raf = requestAnimationFrame(step);
        }
        return;
      }
      if (ev.pointerId !== drag.id) return;
      var d = drag; drag = null; if (d.mvd) eng.boxMoveEnd(); if (spFromPage(ev, d)) return; if (d.sp) { spTake(false); spGhost(); }
      if (d.type === 'link') { linkEnd(d, ev); return; }
      if (d.type === 'ink') { drag = d; inkMove(ev); drag = null; eng.up(point(ev)); if (d.restore) eng.setTool(d.restore); if (d.lag != null && window.QNPerf) QNPerf.rec(1, d.lag); return; }
      if (d.type === 'move' || d.type === 'resize') {
        if (d.abd) { // (3.63) paper moved as an artboard (one undo step, recorded by the engine)
          var amv = ev.type === 'pointercancel' ? (eng.abDragCancel(d.abd), false) : eng.abDragEnd(d.abd);
          if (d.typeTap) { if (amv) typeTaps = []; else typeTapUp(d.typeTap); }
          return;
        }
        var mv = d.item.x !== d.ox || d.item.y !== d.oy || d.item.w !== d.ow || d.item.h !== d.oh;
        if (mv && d.type === 'move' && !d.item.st && eng.abPlace) { eng.abPlace([], [d.item.id]); d.item.hp = 1; } // (3.63) dragged in or out of an artboard; (3.98) placed by hand
        if (d.type === 'resize' && d.item.st && (d.item.h !== d.oh || d.item.w !== d.ow)) eng.paperHand(d.item.id); // (3.97.2) sized by hand: Tidy leaves it
        if (mv) changed('layout');
        if (d.typeTap) { if (mv) typeTaps = []; else typeTapUp(d.typeTap); }
      }
    }
    on(host, 'pointerup', endPointer);
    // (3.43, #166) Holding the pen or a finger still on the page makes Android open its long-press menu, which takes the
    // pointer away and drops the stroke half way. Not on text (where it selects words) and not on the navigator map.
    on(host, 'contextmenu', function (ev) { if (!ev.target.closest || !ev.target.closest('.box, .ProseMirror, input, textarea')) ev.preventDefault(); }, true);
    on(host, 'pointercancel', function (ev) { if (drag && drag.type === 'ink') { eng.cancel(); drag = null; } else endPointer(ev); });
    on(host, 'pointerleave', function () { eng.leave(); });

    // ---- Fingers: two to move, zoom and turn the page; a quick two-finger double tap undoes, three-finger double tap redoes ----
    var viewOnly = false; // (3.81, #290)
    var touches = {}, gest = null, rotateOn = true, areaMode = false, penAt = 0;
    function tcount() { return Object.keys(touches).length; }
    function pairNow() {
      var ids = Object.keys(touches).slice(0, 2), r = hostRect();
      return ids.map(function (k) { return [touches[k].x - r.left, touches[k].y - r.top]; });
    }
    function startPair() {
      var p = pairNow();
      gest.v0 = { x: view.x, y: view.y, z: view.z, r: view.r };
      gest.c0 = [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
      gest.d0 = Math.max(1, Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]));
      gest.a0 = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]);
      gest.rotOn = false; gest.rotOff = 0;
    }
    function startGesture() {
      // A second finger: whatever the first finger started (a stroke, scrolling, moving a box) gives way.
      if (drag && drag.type === 'ink') eng.cancel();
      if (panV) { cancelAnimationFrame(panV.raf); panV = null; }
      if (drag && drag.mvd) eng.boxMoveEnd(); drag = null; taps = []; clearTimeout(self._tapTimer); cancelAnimationFrame(anim); handTaps = []; clearTimeout(handTimer);
      var t1 = Date.now(), t0 = t1; for (var tk in touches) t0 = Math.min(t0, touches[tk].t0 || t1);
      // first / last: when the first and the latest finger came down (for the tap test); pen: a pen stroke is going on
      gest = { t: t1, first: t0, last: t1, max: tcount(), moved: false, transformed: false, pen: !!(drag && drag.type === 'ink' && !drag.finger) };
      startPair();
    }
    function moveGesture() {
      if (tcount() < 2) return;
      if (!gest.moved) {
        for (var k in touches) if (Math.hypot(touches[k].x - touches[k].x0, touches[k].y - touches[k].y0) > 12) gest.moved = true;
        if (!gest.moved) return; // still could be a tap
        // (3.77, #254) measured from where the two fingers came down, not from here: the page catches up with the short wait at
        // once, and what was under each finger stays under it
      }
      var p = pairNow(), v0 = gest.v0;
      var c1 = [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
      var d1 = Math.max(1, Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]));
      var dA = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) - gest.a0;
      dA = Math.atan2(Math.sin(dA), Math.cos(dA));
      // Turning only starts after a clear twist, so zooming and moving never turn the page by accident.
      if (rotateOn && !view.lk && !gest.rotOn && Math.abs(dA) > 0.3) { gest.rotOn = true; gest.rotOff = dA; gest.rotAt = Date.now(); }
      var late = gest.rotOff ? Math.max(0, 1 - (Date.now() - gest.rotAt) / 120) : 0; // (3.77, #254) then it turns as far as the fingers have, over the next tenth of a second
      if (gest.rotOff && late) { var gg = gest; requestAnimationFrame(function () { if (gest === gg && tcount() >= 2) moveGesture(); }); } else gest.rotOff = 0;
      if (view.lk) { // locked: two fingers only move, along the page's lines or columns
        var lt = axisLock(c1[0] - gest.c0[0], c1[1] - gest.c0[1], gest, c1[0] - gest.c0[0], c1[1] - gest.c0[1]);
        view.x = v0.x + lt[0]; view.y = v0.y + lt[1]; gest.transformed = false; applyView(); return;
      }
      var r = v0.r + (gest.rotOn ? dA - gest.rotOff * late * late : 0), z = clampZ(v0.z * d1 / gest.d0);
      // Keep the page point that was under the fingers under the fingers.
      var dx = gest.c0[0] - v0.x, dy = gest.c0[1] - v0.y, c = Math.cos(-v0.r), sn = Math.sin(-v0.r);
      var wx = (dx * c - dy * sn) / v0.z, wy = (dx * sn + dy * c) / v0.z;
      var cr = Math.cos(r), sr = Math.sin(r);
      view.z = z; view.r = r; view.x = c1[0] - (wx * cr - wy * sr) * z; view.y = c1[1] - (wx * sr + wy * cr) * z;
      gest.transformed = true; applyView();
    }
    function endGesture() {
      var g = gest; gest = null; cancelAnimationFrame(g.raf);
      if (LF) { if (LF.z !== view.z || LF.r !== view.r) { liftBase(); eng.drawUi(); } clearTimeout(liftT); liftT = setTimeout(liftRest, 240); } // sharp at once
      // (3.44.1, #185) One tap: two fingers undo, three redo (a double tap, from 3.18, was not what was asked for). It is a
      // tap only if every finger came down together (within 200 ms), nothing moved or zoomed, all lifted within 400 ms,
      // no pen stroke is going on or ended just now (a hand resting by the pen), and the system did not cancel the touches.
      // (Drawing with a finger and then adding another one is slower than 200 ms, so it is no tap either.)
      if (!g.moved && !g.transformed) {
        var now = Date.now(), n = Math.min(3, g.max);
        if (n >= 2 && !viewOnly && !TC && !RS && !g.pen && !g.bad && g.last - g.first < 200 && now - g.first < 400 && now - penAt > 600) {
          if (n === 2) { self.undo(); if (hooks.gesture) hooks.gesture('undo'); }
          else { self.redo(); if (hooks.gesture) hooks.gesture('redo'); }
        }
        return;
      }
      if (g.transformed) {
        var r = Math.atan2(Math.sin(view.r), Math.cos(view.r));
        // Close to straight, or to a quarter turn: settle there.
        var q = Math.round(r / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(r - q) < 0.07) animateView(view.z, q, toWorld(host.clientWidth / 2, host.clientHeight / 2));
      }
    }
    // (3.85) While the pen draws a shape, a finger put on the page makes it round, a second one draws it from the middle as well.
    // A hand resting by the pen is no finger: what is near the pen, or a broad contact, doesn't count (and does nothing else).
    var mods = {};
    function modCount() { var n = 0; for (var k in mods) if (mods[k]) n++; eng.shapeMods(Math.min(2, n)); }
    function modUp(ev) { if (!(ev.pointerId in mods)) return; delete mods[ev.pointerId]; ev.stopImmediatePropagation(); modCount(); }
    on(host, 'pointerup', modUp, true); on(host, 'pointercancel', modUp, true);
    on(host, 'pointermove', function (ev) { if (ev.pointerId in mods) ev.stopImmediatePropagation(); else if (drag && drag.type === 'ink' && ev.pointerId === drag.id) { drag.px = ev.clientX; drag.py = ev.clientY; } }, true);
    on(host, 'pointerdown', function (ev) {
      if (ev.pointerType === 'touch' && drag && drag.type === 'ink' && !drag.finger && eng.shapeDrag && eng.shapeDrag()) {
        mods[ev.pointerId] = !(drag.px != null && Math.hypot(ev.clientX - drag.px, ev.clientY - drag.py) < 110) && Math.max(ev.width || 0, ev.height || 0) < 60;
        ev.stopImmediatePropagation(); ev.preventDefault(); modCount(); return;
      }
      if (ev.pointerType === 'pen') penAt = Date.now(); // (3.44.1) a hand resting by the pen is not a tap
      if (LF && !gest && ev.pointerType !== 'touch') liftRest(); // (3.97.6) before a stroke starts, not in the middle of it
      if (ev.pointerType !== 'touch' || ev.target.closest('.inkbar, .pkbar, .selbar, .selmenu, .qn-scrollbtn, .qn-modebtn')) return;
      touches[ev.pointerId] = { x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, t0: Date.now() };
      if (tcount() >= 2) {
        if (!gest) startGesture(); else { gest.max = Math.max(gest.max, tcount()); gest.last = Date.now(); if (!gest.moved) startPair(); }
        try { host.setPointerCapture(ev.pointerId); } catch (e) {}
        ev.stopImmediatePropagation(); ev.preventDefault();
      }
    }, true);
    on(host, 'pointermove', function (ev) {
      if (ev.pointerType !== 'touch' || !touches[ev.pointerId]) return;
      touches[ev.pointerId].x = ev.clientX; touches[ev.pointerId].y = ev.clientY;
      if (gest) { moveSoon(); ev.stopImmediatePropagation(); ev.preventDefault(); }
    }, true);
    // (3.97.6, #341) each finger sends its own event: the page moves once a frame, not once for each
    function moveSoon() { var g = gest; if (!g.raf) g.raf = requestAnimationFrame(function () { g.raf = 0; if (gest === g) moveGesture(); }); }
    function touchUp(ev) {
      if (ev.pointerType !== 'touch' || !touches[ev.pointerId]) return;
      if (gest && gest.raf) { cancelAnimationFrame(gest.raf); gest.raf = 0; moveGesture(); }
      delete touches[ev.pointerId];
      if (gest) {
        if (ev.type === 'pointercancel') gest.bad = true; // the system took the touch (a system gesture): never a tap
        ev.stopImmediatePropagation();
        if (!tcount()) endGesture();
        else if (gest.moved && tcount() >= 2) startPair();
      }
    }
    on(host, 'pointerup', touchUp, true);
    on(host, 'pointercancel', touchUp, true);

    // ---- Mouse and trackpad: the wheel moves the page; Ctrl + wheel (or a trackpad pinch) zooms ----
    on(host, 'wheel', function (e) {
      e.preventDefault();
      var l = local(e), k = e.deltaMode === 1 ? 30 : 1;
      if (e.ctrlKey || e.metaKey) { if (!view.lk) zoomAt(l[0], l[1], Math.exp(-e.deltaY * k * 0.004)); }
      else { var wx = e.deltaX * k, wy = e.deltaY * k; if (scrollMode()) { if (Math.abs(wx) > Math.abs(wy)) wy = 0; else wx = 0; } view.x -= wx; view.y -= wy; applyView(); } // (3.45) Scroll mode: one way at a time
    }, { passive: false });
    // The browser scrolls to show the text cursor; turn that into moving the page instead.
    [host, wrap].forEach(function (el) {
      on(el, 'scroll', function () {
        if (!el.scrollTop && !el.scrollLeft) return;
        if (el === host) { view.x -= el.scrollLeft; view.y -= el.scrollTop; }
        el.scrollTop = 0; el.scrollLeft = 0; applyView();
      });
    });

    function zoomAt(sx, sy, f) {
      var w = toWorld(sx, sy);
      view.z = clampZ(view.z * f);
      var s2 = toScreen(w[0], w[1]); view.x += sx - s2[0]; view.y += sy - s2[1];
      applyView();
    }
    function pageDelta(dx, dy) { var c = Math.cos(-view.r), s = Math.sin(-view.r); return [(dx * c - dy * s) / view.z, (dx * s + dy * c) / view.z]; }
    var anim = 0;
    // Glide to a zoom and turn, with page point `wc` (stage coordinates) in the middle of the screen.
    // (3.44) at: the screen point where wc ends up (default: the middle).
    function animateView(tz, tr, wc, at) {
      cancelAnimationFrame(anim);
      var W = at ? at[0] : host.clientWidth / 2, H = at ? at[1] : host.clientHeight / 2, c0 = toWorld(W, H), z0 = view.z, r0 = view.r, t0 = performance.now();
      var dr = Math.atan2(Math.sin(tr - r0), Math.cos(tr - r0));
      tz = clampZ(tz);
      function step(now) {
        var k = Math.min(1, (now - t0) / 280), e = 1 - Math.pow(1 - k, 3);
        view.z = z0 * Math.pow(tz / z0, e); view.r = r0 + dr * e;
        var cx = c0[0] + (wc[0] - c0[0]) * e, cy = c0[1] + (wc[1] - c0[1]) * e, c = Math.cos(view.r), s = Math.sin(view.r);
        view.x = W - (cx * c - cy * s) * view.z; view.y = H - (cx * s + cy * c) * view.z;
        if (k >= 1) view.r = Math.atan2(Math.sin(view.r), Math.cos(view.r));
        applyView();
        if (k < 1) anim = requestAnimationFrame(step);
      }
      anim = requestAnimationFrame(step);
    }
    function contentBox() { // everything on the page, in stage coordinates
      // (3.44, #191) Paper (sticky notes, cards, sheets) counts even with nothing written on it yet: before, empty
      // cards were left out, so Fit everything could leave them off screen.
      var list = boxes.filter(function (b) { return b.md && b.md.trim() || b.st || boxes.length === 1; }).map(function (b) {
        var e = editors[b.id]; return { x: b.x + M, y: b.y + M, w: e ? e.el.offsetWidth : 200, h: e ? e.el.offsetHeight : 40 };
      });
      var ib = eng.box(); if (ib) list.push({ x: ib.x + M, y: ib.y + M, w: ib.w, h: ib.h });
      if (head && headH) list.push({ x: 0, y: -headH, w: Math.min(head.offsetWidth, 480), h: headH });
      if (!list.length) return null;
      var x0 = Math.min.apply(null, list.map(function (b) { return b.x; })), y0 = Math.min.apply(null, list.map(function (b) { return b.y; }));
      var x1 = Math.max.apply(null, list.map(function (b) { return b.x + b.w; })), y1 = Math.max.apply(null, list.map(function (b) { return b.y + b.h; }));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    // Fit a box (stage coordinates) on screen.
    // (3.44, #191) Into the part of the screen the buttons leave free: below the top bar and tabs, clear of the tool
    // rail (whichever side it is on) and of the navigator button at the bottom.
    function freeArea() {
      var W = host.clientWidth, H = host.clientHeight, L = 0, R = 0, hr = host.getBoundingClientRect(), t = document.getElementById('tools');
      var tr = t && !t.classList.contains('hidden') ? t.getBoundingClientRect() : null;
      if (tr && tr.width && tr.width < W / 2) { if (tr.left + tr.width / 2 < hr.left + W / 2) L = Math.max(0, tr.right - hr.left); else R = Math.max(0, hr.right - tr.left); }
      return { x: L, y: topIn(), w: Math.max(80, W - L - R), h: Math.max(80, H - topIn() - 56) };
    }
    function fitStage(b, r) {
      var F = freeArea(), c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
      var bw = Math.max(20, b.w * c + b.h * s), bh = Math.max(20, b.w * s + b.h * c);
      animateView(Math.min(4, (F.w - 24) / bw, (F.h - 24) / bh), r, [b.x + b.w / 2, b.y + b.h / 2], [F.x + F.w / 2, F.y + F.h / 2]);
    }
    function fitRect(b, keepR) { fitStage({ x: b.x + M, y: b.y + M, w: b.w, h: b.h }, keepR ? view.r : 0); }
    // (3.92.1, #313) A note that opens where none of its content is on the screen goes to what lies nearest, the zoom kept.
    function seeSome() {
      var W = host.clientWidth, H = host.clientHeight, best = null, bd = Infinity; if (!W || !H) return;
      var a = [[0, 0], [W, 0], [0, H], [W, H]].map(function (q) { return toWorld(q[0], q[1]); }), xs = a.map(function (q) { return q[0]; }), ys = a.map(function (q) { return q[1]; });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      function see(r) { // true: some of it is on the screen
        if (!r) return false; var dx = Math.max(r.x - x1, x0 - r.x - r.w, 0), dy = Math.max(r.y - y1, y0 - r.y - r.h, 0), d = Math.hypot(dx, dy); if (!d) return true; if (d < bd) { bd = d; best = r; } return false;
      }
      if (boxes.some(function (b) { return (b.st || b.md && b.md.trim()) && see(boxRect(b.id)); })) return;
      if (eng.linAll().some(function (q) { return q.vis && q.r && see({ x: q.r.x + M, y: q.r.y + M, w: q.r.w, h: q.r.h }); })) return;
      if (eng.artboards().some(function (q) { return !q.tb && see({ x: q.x + M, y: q.y + M, w: q.w, h: q.h }); }) || !best) return;
      centerOn(best.x + Math.min(best.w / 2, W / 2 / view.z), best.y + Math.min(best.h / 2, H / 2 / view.z)); // something bigger than the screen: its top left corner
    }
    function showPoint(x, y) { // page coordinates
      var sp = toScreen(x + M, y + M), W = host.clientWidth, H = host.clientHeight;
      if (sp[0] < 30 || sp[1] < 30 || sp[0] > W - 30 || sp[1] > H - 30) animateView(view.z, view.r, [x + M, y + M]);
    }

    // ---- Zoom into an area: drag a box across it ----
    var areaEl = null;
    on(host, 'pointerdown', function (ev) {
      if (!areaMode || ev.target.closest('.qn-modebtn, .qn-scrollbtn, .selbar, .selmenu')) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      var l = local(ev);
      areaEl = el('div', 'qn-area', host);
      drag = { type: 'area', id: ev.pointerId, s: l };
      host.setPointerCapture(ev.pointerId);
      areaEl.style.left = l[0] + 'px'; areaEl.style.top = l[1] + 'px';
    }, true);
    on(host, 'pointermove', function (ev) {
      if (!drag || drag.type !== 'area') return;
      ev.stopImmediatePropagation();
      var l = local(ev), s0 = drag.s;
      areaEl.style.left = Math.min(l[0], s0[0]) + 'px'; areaEl.style.top = Math.min(l[1], s0[1]) + 'px';
      areaEl.style.width = Math.abs(l[0] - s0[0]) + 'px'; areaEl.style.height = Math.abs(l[1] - s0[1]) + 'px';
    }, true);
    on(host, 'pointerup', function (ev) {
      if (!drag || drag.type !== 'area') return;
      ev.stopImmediatePropagation();
      var l = local(ev), s0 = drag.s; drag = null; areaMode = false;
      if (areaEl) { areaEl.remove(); areaEl = null; }
      host.classList.remove('picking');
      var w = Math.abs(l[0] - s0[0]), h = Math.abs(l[1] - s0[1]);
      if (w < 12 || h < 12) return;
      var W = host.clientWidth, H = host.clientHeight;
      animateView(view.z * Math.min(W / w, H / h) * 0.95, view.r, toWorld((l[0] + s0[0]) / 2, (l[1] + s0[1]) / 2));
    }, true);

    // ---- Lock zoom and turn (3.25, #54): read a long note zoomed and turned as you like; fingers then only scroll,
    // along the page's lines or down its columns (whichever way the move starts). Saved with the note's view. ----
    function axisLock(dx, dy, st, tx, ty) {
      var c = Math.cos(-view.r), s = Math.sin(-view.r);
      if (!st.ax) { if (Math.abs(tx) + Math.abs(ty) < 10) return [0, 0]; var px = tx * c - ty * s, py = tx * s + ty * c; st.ax = Math.abs(px) > Math.abs(py) ? 'x' : 'y'; }
      var qx = dx * c - dy * s, qy = dx * s + dy * c;
      if (st.ax === 'x') qy = 0; else qx = 0;
      var c2 = Math.cos(view.r), s2 = Math.sin(view.r);
      return [qx * c2 - qy * s2, qx * s2 + qy * c2];
    }

    // ---- The map (3.82, #290; it replaces the navigator of 3.27 to 3.81): a small live map of the whole page, and the same map
    // filling the screen. The frame is the screen: drag it and the page moves with it; a tap anywhere goes there, the zoom kept;
    // one finger beside the frame moves the map, two fingers (or the wheel) zoom and move it. The page is painted on a canvas,
    // a few ms at a time and never while a pen or finger is on the page; moving only shifts that picture and the frame.
    function centerOn(px, py) { // bring this point of the page to the middle of the screen (zoom and turn kept)
      var W = host.clientWidth / 2, H = host.clientHeight / 2, c = Math.cos(view.r), sn = Math.sin(view.r);
      view.x = W - (px * c - py * sn) * view.z; view.y = H - (px * sn + py * c) * view.z; applyView();
    }
    var MP = null, MHEAD = 44, navOpen = false;
    function mapIcon(d) { return '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; }
    function mapParts() { // what is on the page, in stage coordinates; worked out again only after a change
      if (MP.parts) return MP.parts;
      var out = { box: contentBox(), boxes: [], abs: [], links: [], places: [], title: null };
      byDepth().forEach(function (b) {
        var e = editors[b.id]; if (!e || !(b.st || b.md && b.md.trim())) return;
        var L = layerOfBox(b); if (L && L.vis === false) return;
        var q = { x: b.x + M, y: b.y + M, w: e.el.offsetWidth, h: e.el.offsetHeight, st: b.st || '', col: b.st ? (b.sc || PAPER_C[b.st] || '#fffefa') : '', t: [], im: [] };
        function at(n) { var x = 0, y = 0, c = n; while (c && c !== e.el && e.el.contains(c)) { x += c.offsetLeft; y += c.offsetTop; c = c.offsetParent; } return [x, y]; }
        var ls = e.el.querySelectorAll('.ProseMirror :is(h1,h2,h3,h4,h5,h6,p,pre)');
        for (var i = 0; i < ls.length && i < 400; i++) {
          var n = ls[i], s = n.textContent.replace(/\s+/g, ' ').trim(); if (!s || !n.offsetHeight) continue;
          var p = at(n), hd = /^H/.test(n.tagName), o = { x: p[0], y: p[1], w: n.offsetWidth, h: n.offsetHeight, s: s.slice(0, 600), hd: hd };
          q.t.push(o); if (hd) out.places.push({ n: s.slice(0, 40), x: q.x + o.x, y: q.y + o.y, w: o.w, h: o.h });
        }
        [].forEach.call(e.el.querySelectorAll('.ProseMirror img'), function (n) { var p = at(n); if (n.offsetWidth) q.im.push({ el: n, x: p[0], y: p[1], w: n.offsetWidth, h: n.offsetHeight }); });
        out.boxes.push(q);
      });
      eng.artboards().forEach(function (a) { if (!a.paper || a.named) out.abs.push({ id: a.id, n: a.n, x: a.x + M, y: a.y + M, w: a.w, h: a.h, paper: a.paper }); });
      out.abs.forEach(function (a) { out.box = lnBoth(out.box, a); }); // (3.87.1) an artboard's empty part counts too
      [].forEach.call(lkG.querySelectorAll('.lline'), function (l) { out.links.push({ d: l.getAttribute('d'), c: l.style.stroke, w: +l.style.strokeWidth || 2 }); });
      var t = String(note.title || '').trim(); if (t && head && headH) out.title = { s: t, x: 12, y: -headH + 4, w: Math.min(head.offsetWidth, 480) };
      return (MP.parts = out);
    }
    // (3.99, #343) How the map is used, on the device (PREF.mapUse). way: 'look' a tap or a pull moves only the frame and the page waits,
    // a tap on that frame goes there; 'drag' only pulling the frame moves the page; 'tap' only a tap does, a pull always moves the map;
    // 'both' as before. When the frame fills most of the map ('big'), 'look' lets a pull move the map and a tap put the frame inside it. sw: the switch in the map's top bar ('head') or as a row under it ('row'). fr: while the frame waits, a dashed
    // line shows where the screen is ('ghost') or not ('one'). In Nest the small map follows them too, card by card; its full screen has
    // its own way (a first tap picks, a second opens). MP.wait: the frame that waits { k: mapKey() then, x, y } or in Nest { k, id }.
    var MWAYS = [
      ['look', 'Look first', 'A tap moves the frame, the page waits. Tap the frame to go there.', '<rect x="3" y="4" width="11" height="9" rx="1.500" stroke-dasharray="2.500 2.800"/><rect x="10" y="11" width="11" height="9" rx="1.500"/>'],
      ['drag', 'Drag', 'Pull the frame and the page moves along. A tap does nothing.', '<rect x="6.500" y="7.500" width="11" height="9" rx="1.500"/><path d="M12 1.500v3M12 19.500v3M1.500 12h2.500M20 12h2.500"/>'],
      ['tap', 'Tap', 'A tap goes there at once. A pull only moves the map.', '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.500"/>'],
      ['both', 'Both', 'As before: tap to go there, or pull the frame.', '<rect x="3.500" y="5" width="17" height="14" rx="2"/><circle cx="12" cy="12" r="2.500"/>']], mwEl = null;
    function mapUse(v) { return Object.assign({ way: 'both', sw: 'head', fr: 'ghost' }, hooks.mapUse ? hooks.mapUse(v) : null); }
    function mapWay() { return mapNest() ? 'both' : mapUse().way; }
    function mapKey() { return LN ? 'n' + (LN.over || lnCur()) : [view.x, view.y, view.z, view.r].join(); } // another place on the page, or another card in hand: the frame waits no longer
    function mapFrame(S) { // where the frame is: on the screen, or waiting
      var w = MP.wait; if (!w) return S; if (w.k !== mapKey() || mapNest()) { MP.wait = null; return S; }
      if (!LN) return Object.assign({}, S, { x: w.x, y: w.y });
      var n = lnModel().N[w.id]; if (!n) { MP.wait = null; return S; } return { x: n.r.x + M + n.r.w / 2, y: n.r.y + M + n.r.h / 2, w: n.r.w, h: n.r.h, bw: n.r.w, bh: n.r.h, r: 0 };
    }
    function mapWait(x, y) { // the frame goes there, the page stays
      if (!LN) { var B = mapParts().box; if (B) { x = Math.max(B.x, Math.min(B.x + B.w, x)); y = Math.max(B.y, Math.min(B.y + B.h, y)); } MP.wait = { k: mapKey(), x: x, y: y }; return; }
      var id = lnNearest(x - M, y - M, 30 / MP.s, MP.wait && MP.wait.id); if (id) MP.wait = id === lnCur() ? null : { k: mapKey(), id: id };
    }
    function mapHd() { return MHEAD + (MP && !MP.full && mapUse().sw === 'row' ? 56 : 0); } // what the small map has beside the page's picture
    function mapWays() { // the switch, in the one place or the other
      if (!MP) return; var u = mapUse(), nest = MP.full && !!LN, w = MWAYS.filter(function (q) { return q[0] === u.way; })[0] || MWAYS[3];
      MP.wayBtn.classList.toggle('hidden', nest || u.sw === 'row'); MP.ways.classList.toggle('hidden', nest || u.sw !== 'row'); MP.el.classList.toggle('wh', !nest && u.sw !== 'row');
      if (MP.wayBtn.dataset.v !== w[0]) { MP.wayBtn.dataset.v = w[0]; MP.wayBtn.innerHTML = mapIcon(w[3]); MP.wayBtn.title = 'How the map works: ' + w[1]; MP.wayBtn.setAttribute('aria-label', MP.wayBtn.title); }
      [].forEach.call(MP.ways.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.mway === w[0])); });
    }
    function mapUseSet(v) { mapUse(v); if (!MP) return; MP.wait = null; mapWays(); mapPlace(); mapSoon(); }
    function mwOff() { if (!mwEl) return false; document.removeEventListener('pointerdown', mwAway, true); mwEl.remove(); mwEl = null; if (MP) MP.wayBtn.setAttribute('aria-expanded', 'false'); return true; }
    function mwAway(ev) { if (mwEl && !mwEl.contains(ev.target) && !(MP && MP.wayBtn.contains(ev.target))) mwOff(); }
    function mwOpen() { // the list of the four ways
      if (mwOff()) return; var u = mapUse(), r = MP.wayBtn.getBoundingClientRect(), m = mwEl = el('div', 'qn-mapways', document.body); m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'How the map works');
      m.innerHTML = MWAYS.map(function (q) { return '<button type="button" role="menuitemradio" data-mway="' + q[0] + '" aria-checked="' + (q[0] === u.way) + '">' + mapIcon(q[3]) + '<span>' + q[1] + '<small>' + q[2] + '</small></span></button>'; }).join('');
      var w = m.offsetWidth, h = m.offsetHeight; m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px'; m.style.top = (r.bottom + 4 + h < innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + 'px';
      m.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); }); m.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      m.addEventListener('click', function (ev) { var b = ev.target.closest('[data-mway]'); if (!b) return; mwOff(); mapUseSet({ way: b.dataset.mway }); });
      m.addEventListener('keydown', function (ev) { var L = [].slice.call(m.children), i = L.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[ev.key]; if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); mwOff(); if (MP) MP.wayBtn.focus(); } else if (d) { ev.preventDefault(); L[(i + d + L.length) % L.length].focus(); } });
      MP.wayBtn.setAttribute('aria-expanded', 'true'); document.addEventListener('pointerdown', mwAway, true);
    }
    function mapScreen() { // the screen on the page: its middle, size and the box around it when the page is turned. In Nest (3.87.1, #301): the card in hand
      if (LN) { var T = lnModel(), n = T.N[mapNest() ? mapCard() : LN.over] || T.N[lnCur()], B = mapParts().box, q = n ? n.r : null; if (q) return { x: q.x + M + q.w / 2, y: q.y + M + q.h / 2, w: q.w, h: q.h, bw: q.w, bh: q.h, r: 0 }; return { x: B ? B.x + B.w / 2 : 0, y: B ? B.y + B.h / 2 : 0, w: 0, h: 0, bw: B ? 0 : 400, bh: B ? 0 : 400, r: 0, none: true }; }
      var W = MP.W / view.z, H = MP.H / view.z, c = toWorld(MP.W / 2, MP.H / 2), a = Math.abs(Math.cos(view.r)), b = Math.abs(Math.sin(view.r));
      return { x: c[0], y: c[1], w: W, h: H, bw: W * a + H * b, bh: W * b + H * a, r: view.r };
    }
    function mapFit() { // the whole page and the screen, as big as they go
      var S = mapScreen(), B = mapParts().box, x0 = S.x - S.bw / 2, y0 = S.y - S.bh / 2, x1 = S.x + S.bw / 2, y1 = S.y + S.bh / 2;
      if (B) { x0 = Math.min(x0, B.x); y0 = Math.min(y0, B.y); x1 = Math.max(x1, B.x + B.w); y1 = Math.max(y1, B.y + B.h); }
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.max(0.0005, Math.min(0.6, MP.w * 0.94 / (x1 - x0), MP.h * 0.94 / (y1 - y0))) };
    }
    function mapSoon() { if (MP && !MP.raf) MP.raf = requestAnimationFrame(function () { if (MP) { MP.raf = 0; mapShow(); } }); }
    function mapSet(e, k, v) { var o = e._mp || (e._mp = {}); if (o[k] !== v) { o[k] = v; e.style[k] = v; } } // only what changed
    function mapMoved(S) { // has the screen moved on the page since the last time? On its way to a place tapped (MP.to) the map waits for it
      var on = MP.sx !== S.x || MP.sy !== S.y; if (!on) return false; var t = MP.to; if (t && performance.now() < t[2] && Math.hypot(S.x - t[0], S.y - t[1]) * MP.s > 3) return false;
      MP.to = null; MP.sx = S.x; MP.sy = S.y; return true;
    }
    function mapShow() { // the picture and the frame where they belong now; nothing is painted or measured here
      if (MP.aside || MP.off) return;
      var S = mapScreen();
      if (MP.auto && !MP.act) { var f = mapFit(); MP.x = f.x; MP.y = f.y; MP.s = f.s; }
      else if (!MP.act && mapMoved(S)) { // zoomed in: the map goes along with the screen when it leaves. (3.97.3, #343) Only when the screen moves: moved by hand, the map stays
        var hx = MP.w / MP.s * 0.35, hy = MP.h / MP.s * 0.35;
        MP.x = Math.max(S.x - hx, Math.min(S.x + hx, MP.x)); MP.y = Math.max(S.y - hy, Math.min(S.y + hy, MP.y));
      }
      var s = MP.s, P = MP.pic, ox = MP.w / 2 - MP.x * s, oy = MP.h / 2 - MP.y * s, S0 = S; S = mapFrame(S);
      if (P) mapSet(P.el, 'transform', 'translate(' + (ox + P.x * s).toFixed(2) + 'px,' + (oy + P.y * s).toFixed(2) + 'px) scale(' + (s / P.s).toFixed(5) + ')');
      var fw = Math.max(12, S.w * s), fh = Math.max(12, S.h * s);
      mapSet(MP.fr, 'width', fw.toFixed(1) + 'px'); mapSet(MP.fr, 'height', fh.toFixed(1) + 'px'); mapSet(MP.fr, 'transform', 'translate(' + (ox + S.x * s - fw / 2).toFixed(2) + 'px,' + (oy + S.y * s - fh / 2).toFixed(2) + 'px) rotate(' + (-S.r) + 'rad)'); mapSet(MP.fr, 'visibility', S.none ? 'hidden' : 'visible'); MP.fr.classList.toggle('nest', !!LN);
      MP.fr.classList.toggle('big', Math.min(fw, MP.w) * Math.min(fh, MP.h) > MP.w * MP.h * 0.55); // it covers most of the map: only its edge
      var wt = !!MP.wait; MP.fr.classList.toggle('wait', wt); mapSet(MP.go, 'visibility', wt ? 'visible' : 'hidden'); var gh = wt && !S0.none && mapUse().fr === 'ghost'; mapSet(MP.gh, 'visibility', gh ? 'visible' : 'hidden'); // (3.99, #343)
      if (wt) { // the words under the frame, or in its foot when it is a big one
        var bh = Math.max(12, S.bh * s), gx = Math.max(4, Math.min(MP.w - 98, ox + S.x * s - 47)), gy = Math.max(4, Math.min(MP.h - 32, oy + S.y * s + bh / 2 + (bh > 110 ? -36 : 5))); MP.gp = [gx, gy]; mapSet(MP.go, 'transform', 'translate(' + gx.toFixed(1) + 'px,' + gy.toFixed(1) + 'px)');
        if (gh) { var gw = Math.max(12, S0.w * s), g2 = Math.max(12, S0.h * s); mapSet(MP.gh, 'width', gw.toFixed(1) + 'px'); mapSet(MP.gh, 'height', g2.toFixed(1) + 'px'); mapSet(MP.gh, 'transform', 'translate(' + (ox + S0.x * s - gw / 2).toFixed(2) + 'px,' + (oy + S0.y * s - g2 / 2).toFixed(2) + 'px) rotate(' + (-S0.r) + 'rad)'); }
      }
      MP.fitBtn.classList.toggle('hidden', MP.auto);
      if (!P || Math.abs(s / P.s - 1) > 0.02 || MP.x - MP.w / 2 / s < P.x || MP.y - MP.h / 2 / s < P.y || MP.x + MP.w / 2 / s > P.x + P.w || MP.y + MP.h / 2 / s > P.y + P.h) mapPaintSoon(MP.act ? 90 : 60);
    }
    function mapChanged() { tdSoon(); if (!MP) return; MP.dirty = true; mapPaintSoon(900); } // the page itself changed
    function mapPaintSoon(ms) { if (MP && !(MP.pt && MP.ptAt <= performance.now() + ms && !MP.dirty)) { clearTimeout(MP.pt); MP.ptAt = performance.now() + ms; MP.pt = setTimeout(function () { if (MP) { MP.pt = 0; mapPaint(); } }, ms); } }
    function mapBusy() { return Object.keys(hostDown).length > 0 || !!drag || !!gest || !MP.act && performance.now() - (MP.vt || 0) < 220; } // a pen or finger is at work on the page, or it is still moving
    function mapPaint(now) { // paints the page afresh, beside the picture that shows, and then takes its place
      if (MP.off && MP.dirty) { MP.parts = null; MP.dirty = false; mapNestDraw(); } if (MP.aside || MP.off) return; if (!now && mapBusy()) { mapPaintSoon(250); return; }
      if (MP.dirty) { MP.parts = null; MP.dirty = false; mapRow(); mapNestDraw(); if (MP.auto && !MP.act) { var f = mapFit(); MP.x = f.x; MP.y = f.y; MP.s = f.s; } }
      var job = MP.job = {}, D = mapParts(), s = MP.s, mg = MP.auto ? 0.04 : 0.4, dpr = Math.min(2, window.devicePixelRatio || 1), st = { miss: 0 };
      var pw = Math.round(MP.w * (1 + 2 * mg)), ph = Math.round(MP.h * (1 + 2 * mg)), R = { x: MP.x - pw / 2 / s, y: MP.y - ph / 2 / s, w: pw / s, h: ph / s };
      var cv = document.createElement('canvas'); cv.width = Math.round(pw * dpr); cv.height = Math.round(ph * dpr); cv.style.width = pw + 'px'; cv.style.height = ph + 'px';
      var c = cv.getContext('2d'), k = s * dpr, css = getComputedStyle(stage), v = function (n) { return css.getPropertyValue(n).trim(); };
      var C = { ink: v('--ink') || '#222', rule: v('--rule') || '#ccc', surf: v('--surface') || '#fff', acc: v('--accent') || '#c0392b', font: getComputedStyle(document.body).fontFamily, own: stage.classList.contains('on-paper'), own0: getComputedStyle(MP.el).color };
      c.setTransform(k, 0, 0, k, -R.x * k, -R.y * k);
      if (tdP().shade) { c.fillStyle = v('--ab-shade') || 'transparent'; eng.abShaded().forEach(function (a) { c.fillRect(a.x + M, a.y + M, a.w, a.h); }); } // (3.88)
      D.boxes.forEach(function (q) { if (q.x < R.x + R.w && q.y < R.y + R.h && q.x + q.w > R.x && q.y + q.h > R.y) mapBox(c, q, s, C); });
      c.globalAlpha = 0.7; c.strokeStyle = C.ink; D.links.forEach(function (l) { c.strokeStyle = l.c || C.ink; c.lineWidth = Math.max(1 / s, l.w); c.stroke(new Path2D(l.d)); }); c.globalAlpha = 1;
      var step = eng.mapPaint(c, [k, 0, 0, k, (M - R.x) * k, (M - R.y) * k], { x: R.x - M, y: R.y - M, w: R.w, h: R.h }, st);
      function go() {
        if (!MP || MP.job !== job) return;
        if (mapBusy() && MP.pic) { job.t = setTimeout(go, 200); return; }
        if (!step(7)) { job.t = setTimeout(go, 4); return; }
        c.setTransform(dpr, 0, 0, dpr, 0, 0); mapNames(c, D, R, s, C, pw, ph);
        if (MP.pic) MP.pic.el.remove();
        cv.className = 'mp-pic'; MP.view.insertBefore(cv, MP.gh); MP.pic = { el: cv, x: R.x, y: R.y, w: R.w, h: R.h, s: s }; MP.job = null; mapShow();
        if (st.miss && (MP.tries = (MP.tries || 0) + 1) < 12) mapPaintSoon(1200); else if (!st.miss) MP.tries = 0; // pictures still on their way
      }
      go();
    }
    function mapBox(c, q, s, C) { // a text box or paper: its colour, its words, or a bar for each line when they would be too small
      var ink = q.st ? '#2b2723' : C.ink;
      c.globalAlpha = q.st || !C.own ? 1 : 0.06; c.fillStyle = q.st ? q.col : C.own ? C.ink : C.surf; c.beginPath(); if (c.roundRect) c.roundRect(q.x, q.y, q.w, q.h, q.st ? 4 : 12); else c.rect(q.x, q.y, q.w, q.h); c.fill();
      c.globalAlpha = q.st ? 0.22 : 0.16; c.strokeStyle = ink; c.lineWidth = 1 / s; c.stroke();
      q.im.forEach(function (m) { var u = m.el.currentSrc || m.el.src || ''; c.globalAlpha = 1; if (m.el.complete && m.el.naturalWidth && (/^(blob|data):/.test(u) || u.indexOf(location.origin + '/') === 0)) c.drawImage(m.el, q.x + m.x, q.y + m.y, m.w, m.h); else { c.globalAlpha = 0.12; c.fillStyle = ink; c.fillRect(q.x + m.x, q.y + m.y, m.w, m.h); } });
      c.fillStyle = ink;
      q.t.forEach(function (t) {
        var n = Math.max(1, Math.round(t.h / (t.hd ? 34 : 25))), lh = t.h / n, i, x = q.x + t.x, y = q.y + t.y;
        if (16 * s >= 6) { // big enough to read
          var fs = Math.min(lh * 0.72, t.hd ? 30 : 17); c.font = (t.hd ? '700 ' : '') + fs + 'px ' + C.font; c.globalAlpha = 1;
          var ws = t.s.split(' '), l = '', j = 0; for (i = 0; i <= ws.length && j < n; i++) { var w2 = l ? l + ' ' + ws[i] : ws[i]; if (i === ws.length || l && c.measureText(w2).width > t.w) { c.fillText(l, x, y + lh * (j + 0.74), t.w); l = ws[i]; j++; } else l = w2; }
          return;
        }
        c.globalAlpha = t.hd ? 0.75 : 0.22; // bars, never closer than 3 px on the screen
        var len = Math.min(t.w, t.s.length * (t.hd ? 11 : 8)), gap = Math.max(lh, 3 / s);
        if (n === 1) { c.fillRect(x, y + t.h * 0.25, len, Math.max(1.2 / s, t.h * (t.hd ? 0.5 : 0.36))); return; }
        for (i = 0; i * gap < t.h - gap * 0.3; i++) c.fillRect(x, y + i * gap + gap * 0.25, t.w * [0.96, 0.88, 0.98, 0.91][i & 3], Math.max(1.1 / s, gap * 0.36));
      });
      c.globalAlpha = 1;
    }
    function mapNames(c, D, R, s, C, pw, ph) { // headings, artboards' names and a sticky's words, at a size that can be read
      var used = [], fs = MP.full ? 13 : 11, real = 16 * s >= 6;
      var fits = function (x, y, w, h) { if (used.some(function (u) { return x < u[0] + u[2] && x + w > u[0] && y < u[1] + u[3] && y + h > u[1]; })) return false; used.push([x, y, w, h]); return true; };
      function name(t, X, Y, room, col) {
        if (X > pw || Y > ph || X < -200 || Y < -30) return;
        c.font = '700 ' + fs + 'px ' + C.font; var max = Math.max(MP.full ? 170 : 64, room), l = t;
        if (c.measureText(l).width > max) { while (l.length > 3 && c.measureText(l + '…').width > max) l = l.slice(0, -1); l = l.trim() + '…'; }
        var w = c.measureText(l).width + 8, h = fs + 6; if (!fits(X, Y, w, h)) return;
        c.globalAlpha = 0.92; c.fillStyle = C.surf; c.beginPath(); if (c.roundRect) c.roundRect(X, Y, w, h, 4); else c.rect(X, Y, w, h); c.fill();
        c.globalAlpha = 1; c.fillStyle = col || C.own0; c.fillText(l, X + 4, Y + fs);
      }
      c.strokeStyle = C.acc; c.lineWidth = 1.5;
      D.abs.forEach(function (a) { var X = (a.x - R.x) * s, Y = (a.y - R.y) * s; if (!a.paper) c.strokeRect(X, Y, a.w * s, a.h * s); if (MP.full || a.w * s > 50) name(a.n, X, a.paper ? Y + 1 : Y - fs - 7, a.w * s, C.acc); });
      if (D.title && MP.full && !D.places.some(function (p) { return p.n === D.title.s.slice(0, 40); })) name(D.title.s, (D.title.x - R.x) * s, (D.title.y - R.y) * s, 150);
      if (!real) D.places.forEach(function (p) { if (MP.full || p.w * s > 60) name(p.n, (p.x - R.x) * s - 3, (p.y - R.y) * s - 2, p.w * s + (MP.full ? 24 : 0)); });
      if (!real) D.boxes.forEach(function (q) {
        var w = q.w * s, h = q.h * s, X = (q.x - R.x) * s, Y = (q.y - R.y) * s, f = fs - 2; if (!q.st || !q.t.length || q.t[0].hd || w < 40 || h < f * 1.4 || X > pw || Y > ph || X + w < 0 || Y + h < 0) return;
        c.save(); c.beginPath(); c.rect(X + 1, Y + 1, w - 2, h - 2); c.clip(); c.fillStyle = q.col; c.fillRect(X + 1, Y + 1, w - 2, h - 2); c.fillStyle = '#2b2723'; c.font = '600 ' + f + 'px ' + C.font;
        var ws = q.t.map(function (t) { return t.s; }).join(' ').split(' '), l = '', j = 0, n = Math.max(1, Math.floor((h - 3) / (f * 1.2)));
        for (var i = 0; i <= ws.length && j < n; i++) { var w2 = l ? l + ' ' + ws[i] : ws[i]; if (i === ws.length || l && c.measureText(w2).width > w - 8) { c.fillText(l, X + 4, Y + 2 + f * (1.2 * j + 0.95)); l = ws[i]; j++; } else l = w2; }
        c.restore();
      });
    }
    function mapRow() { // full screen: the headings and artboards to jump to
      var r = MP.row, D = MP.full ? mapParts() : null, list = D ? D.abs.concat(D.places).slice(0, 80) : []; MP.list = list;
      var h = list.map(function (p, i) { return '<button type="button" data-go="' + i + '"' + (p.id ? ' class="ab"' : '') + '></button>'; }).join(''); r.innerHTML = h;
      [].forEach.call(r.children, function (b, i) { b.textContent = list[i].n; }); r.classList.toggle('hidden', !list.length);
    }
    // ---- (3.88, #301) The full-screen map in Nest: where a card is and what it says, while the finger moves. Two ways, with a switch at the
    // top (lnP().map): Page, the page itself with the frame round the card picked; Columns, one list for each level (Miller's columns).
    // The parents on top, the card itself below (beside it on a wide screen), Open goes there. MP.sel: the way to the card picked.
    function mapNest() { return !!(MP && MP.full && LN && MP.sel); }
    function mapCard() { return MP.sel[MP.sel.length - 1] || null; }
    function mapNestSet() { // the parts for the way picked
      var on = !!(MP.full && LN), way = lnP().map === 'cols' ? 'cols' : 'page', e = MP.el; if (on && !MP.sel) MP.sel = LN.path.slice(); if (!on) MP.sel = null;
      e.classList.toggle('nest', on); e.classList.toggle('cols', on && way === 'cols'); e.classList.toggle('wide', on && innerWidth >= 700);
      MP.seg.classList.toggle('hidden', !on); [].forEach.call(MP.seg.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.way === way)); });
      MP.off = on && way === 'cols' && innerWidth < 700; // no page to see there
      if (on) { MP.nm.textContent = 'Map'; mapNestDraw(true); } else { MP.trail.textContent = ''; MP.cols.textContent = ''; MP.card.textContent = ''; }
    }
    function mapPick(path, go) { if (!path || !path.length) return; if (go) { mapFull(false, true); lnGo(path); return; } var same = lnKey(path) === lnKey(MP.sel); MP.sel = path.slice(); if (!same) mapNestDraw(); mapSoon(); }
    function mapKind(n) { // a small picture of what kind of card it is
      var k = n.k === 'ab' ? 'ab' : n.k === 'text' ? 'text' : n.k === 'paper' ? n.b && n.b.st || 'card' : null, c = n.k === 'paper' && n.b && n.b.sc;
      return '<svg class="kd" viewBox="0 0 32 32" fill="none" aria-hidden="true">' + (k ? c ? LNK[k].replace(PAPER_C[k], c) : LNK[k] : n.k === 'draw' ? '<path d="M5 23c6-16 9 6 14-4 3-6 5-7 8-9" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/>' : '<rect x="4" y="6" width="24" height="20" rx="3" stroke="currentColor" stroke-width="2.200"/><path d="M5 23l7-8 6 6 4-4 6 6" stroke="currentColor" stroke-width="2.200"/>') + '</svg>';
    }
    function mapNestDraw(first) {
      if (!mapNest()) return; clearTimeout(MP.nt); MP.nt = 0; MP.nat = performance.now();
      var T = lnModel(), p = MP.sel, ok = [], par = LN_TOP; p.some(function (id) { if (!(T.kids[par] || []).some(function (k) { return k.id === id; })) return true; ok.push(id); par = id; return false; });
      if (ok.length < p.length) { var z = p[p.length - 1]; ok = T.N[z] && T.ups[z].length ? lnPathTo(z) : ok.length ? ok : LN.path.slice(); } p = MP.sel = ok; // gone, or moved meanwhile (Undo, another device)
      var id = mapCard(), n = id && T.N[id], pk = p.length > 1 ? p[p.length - 2] : LN_TOP, sibs = T.kids[pk] || [], i = sibs.map(function (k) { return k.id; }).indexOf(id);
      MP.trail.innerHTML = [null].concat(p).map(function (x, j, all) { return (j ? '<i aria-hidden="true">\u203a</i>' : '') + '<button type="button" data-tr="' + (j - 1) + '"' + (j === all.length - 1 ? ' aria-current="true"' : '') + '>' + lnEsc(lnCut(x ? T.N[x] : null, 34)) + '</button>'; }).join(''); MP.trail.scrollLeft = MP.trail.scrollWidth;
      if (MP.el.classList.contains('cols')) {
        var old = {}, sl = MP.cols.scrollLeft; [].forEach.call(MP.cols.children, function (c) { old[c.dataset.of] = c.scrollTop; });
        var paths = [], h = ''; [LN_TOP].concat(p).forEach(function (of, lv) { // each level: the cards under the one picked before it
          var ks = T.kids[of] || []; if (!ks.length || lv && p.indexOf(of) !== lv - 1) return;
          h += '<div class="mp-col" data-of="' + lnEsc(of) + '" style="--mp-lv:' + Math.min(lv, 4) + '" role="group" aria-label="' + lnEsc(lv ? 'Under ' + lnTitle(T.N[of]) : 'Top of the note') + '"><small>' + lnEsc(lv ? lnCut(T.N[of], 40) : 'Top of the note') + '</small>' + ks.slice(0, 600).map(function (k) {
            var q = T.N[k.id], up = p.slice(0, lv), loop = up.indexOf(k.id), m = loop >= 0 ? 0 : (T.kids[k.id] || []).length, on = p[lv] === k.id; paths.push(loop >= 0 ? up.slice(0, loop + 1) : up.concat(k.id));
            return '<button type="button" data-pt="' + (paths.length - 1) + '" class="' + (on ? 'on' + (lv === p.length - 1 ? ' last' : '') : '') + '"' + (on ? ' aria-current="true"' : '') + '>' + mapKind(q) + '<span>' + lnEsc(lnCut(q, 90)) + '</span>' + (m ? '<em>' + m + ' \u203a</em>' : '') + '</button>';
          }).join('') + '</div>';
        });
        MP.cols.innerHTML = h || '<p class="mp-none">Nothing on this page yet.</p>'; MP.paths = paths;
        [].forEach.call(MP.cols.children, function (c) { if (old[c.dataset.of]) c.scrollTop = old[c.dataset.of]; var b = c.querySelector('.on'); if (b) { if (b.offsetTop < c.scrollTop + 34) c.scrollTop = b.offsetTop - 34; else if (b.offsetTop + b.offsetHeight > c.scrollTop + c.clientHeight) c.scrollTop = b.offsetTop + b.offsetHeight - c.clientHeight + 10; } });
        MP.cols.scrollLeft = sl; var to = MP.cols.scrollWidth - MP.cols.clientWidth; if (Math.abs(to - sl) > 2) { if (first || document.documentElement.dataset.motion === 'off') MP.cols.scrollLeft = to; else MP.cols.scrollTo({ left: to, behavior: 'smooth' }); } // the last level in view
      }
      var c = MP.card, d = el('div', 'mp-c'), nt = n && lnNoteOf(n), ks = n ? T.kids[id] : []; c.textContent = ''; if (!n) return;
      c.insertAdjacentHTML('beforeend', '<div class="mp-ch">' + mapKind(n) + '<span>Card ' + (i + 1) + ' of ' + sibs.length + (pk === LN_TOP ? ' at the top' : ' in ' + lnEsc(lnCut(T.N[pk], 30))) + '</span><button type="button" class="primary" data-open>Open</button></div>');
      if (n.b && n.b.st) { d.dataset.st = n.b.st; dress(d, n.b.sc); } d.classList.add('k-' + n.k);
      if (n.k === 'ab' || n.k === 'draw' || n.k === 'item' && (n.it.mk || n.it.ttl)) el('div', 'lin-nm', d).textContent = lnTitle(n);
      if (n.b) { if (bw(n.b).trim()) d.appendChild(lnWords(n)); else el('div', 'lin-tx', d).textContent = 'Nothing written yet'; }
      if (nt && nt.html) el('div', 'lin-note' + (nt.words ? ' ed' : ''), d).innerHTML = nt.html;
      else if (n.pic.length) { var ps = n.k === 'item' ? n.pic : n.pic.filter(function (it) { return !/^qn:/.test(it.src || '') || eng.linLive(it); }), pc = ps.length && lnPic({ id: n.id + '|m', pic: ps }, Math.min(300, c.clientWidth - 60 || 300), 150); if (pc) el('div', 'lin-pic', d).appendChild(pc); }
      if (ks.length) el('div', 'mp-un', d).innerHTML = '<small>Under it</small>' + ks.slice(0, 40).map(function (k) { return '<button type="button" data-un="' + lnEsc(k.id) + '">' + mapKind(T.N[k.id]) + '<span>' + lnEsc(lnCut(T.N[k.id], 40)) + '</span></button>'; }).join('') + (ks.length > 40 ? '<small>and ' + (ks.length - 40) + ' more</small>' : '');
      c.appendChild(d);
    }
    function mapHover(x, y) { // the finger is here on the page: its card, at once in the frame, a moment later in words
      var id = lnNearest(x, y, 30 / MP.s, mapCard()); if (!id || id === mapCard()) return; MP.sel = lnPathTo(id);
      if (!MP.nt) MP.nt = setTimeout(mapNestDraw, Math.max(0, 90 - (performance.now() - (MP.nat || 0))));
    }
    function mapStep(k) { // the arrow keys
      var T = lnModel(), p = MP.sel, id = mapCard(), L = T.kids[p.length > 1 ? p[p.length - 2] : LN_TOP] || [], i = L.map(function (q) { return q.id; }).indexOf(id);
      if (k === 'up') { if (p.length > 1) mapPick(p.slice(0, -1)); } else if (k === 'down') { var q = (T.kids[id] || [])[0]; if (q && p.indexOf(q.id) < 0) mapPick(p.concat(q.id)); } else if (L[i + k]) mapPick(p.slice(0, -1).concat(L[i + k].id));
    }
    function mapStop() { if (MP) MP.to = null; panV = null; cancelAnimationFrame(anim); }
    function mapGo(x, y) { if (mapNest()) { var hit = lnNearest(x - M, y - M, 30 / MP.s, null); if (hit) mapPick(hit === mapCard() ? MP.sel : lnPathTo(hit), hit === mapCard()); return; } if (LN) { mapStop(); lnAt(x - M, y - M); if (MP.full) mapFull(false, true); return; } mapStop(); MP.to = [x, y, performance.now() + 900]; animateView(view.z, view.r, [x, y]); if (MP.full) mapFull(false, true); }
    function mapTap(a, w) { // (3.99, #343) a tap on the map, in the way chosen
      if (a.way === 'drag') return; if (a.way !== 'look') { MP.wait = null; mapGo(w[0], w[1]); return; }
      mapFrame(mapScreen()); var q = MP.wait, pill = q && MP.gp && a.p0[0] >= MP.gp[0] - 4 && a.p0[0] <= MP.gp[0] + 98 && a.p0[1] >= MP.gp[1] - 6 && a.p0[1] <= MP.gp[1] + 36; // (a frame that no longer waits is let go; its words are a button too)
      if (LN) { var id = pill ? q.id : lnNearest(w[0] - M, w[1] - M, 30 / MP.s, q && q.id); if (q && id === q.id) { MP.wait = null; mapStop(); lnGo(lnPathTo(id)); } else mapWait(w[0], w[1]); mapSoon(); return; }
      if (!a.fr && !pill) { mapWait(w[0], w[1]); mapSoon(); return; }
      MP.wait = null; if (q) mapGo(q.x, q.y); else if (MP.full) mapFull(false, true); // on the frame: the page goes there; it is there already: only the full map goes
    }
    function mapPlace() { // the small map: where it was put, or the bottom right corner clear of the bars and buttons
      if (!MP) return;
      var W = innerWidth, H = innerHeight, sv = hooks.mapBox && hooks.mapBox() || {}, el0 = MP.el, vc = document.getElementById('viewCtl'), vr = vc && vc.getBoundingClientRect(), base = vr && vr.height ? vr.top - 8 : H - 80;
      MP.W = host.clientWidth; MP.H = host.clientHeight; // (asking for them on every frame of a move would make the browser lay the page out each time)
      if (MP.kw !== W) { MP.kw = W; MP.kh = 0; } MP.kh = Math.max(MP.kh, H);
      var aside = !MP.full && MP.kh - H > 120; // the keyboard is up: the small map steps aside
      if (aside !== MP.aside) { MP.aside = aside; el0.classList.toggle('aside', aside); }
      if (MP.full) { el0.style.cssText = ''; if (LN && MP.sel && el0.classList.contains('wide') !== innerWidth >= 700) mapNestSet(); mapSize(); return; }
      var hd = mapHd(), w = Math.max(188, Math.min(W - 16, sv.w || (W < 700 ? Math.min(206, Math.round(W * 0.44)) : 270))), h = Math.max(120, Math.min(H - 170 - hd, sv.h || (W < 700 ? 206 : 190))), fullH = h + hd, x, y;
      if (sv.x != null) { x = 8 + Math.max(0, Math.min(1, sv.x)) * Math.max(0, W - 16 - w); y = 8 + Math.max(0, Math.min(1, sv.y)) * Math.max(0, H - 16 - fullH); }
      else {
        var obs = [].map.call(document.querySelectorAll('#tools .tool-row, .tl-wscol, .tl-wslayers, .tl-wstop, .tl-pal, .tl-pucks-l, .tl-pucks-r, .tl-wheel, .tl-corner, #menuFab, .qn-tidybtn, .qn-modebtn, .qn-scrollbtn, .qn-spacebtn, .sp-win:not(.aside), .qn-linpill, .lin-side'), function (e) { return e.getBoundingClientRect(); }).filter(function (r) { return r.width && r.height; });
        var clear = function (a, b) { return !obs.some(function (r) { return a < r.right + 4 && a + w > r.left - 4 && b < r.bottom + 4 && b + fullH > r.top - 4; }); };
        var found = [h, Math.min(h, 160), 120].some(function (hh) { // less high when a low screen has no room for it
          h = hh; fullH = h + hd; y = Math.max(8, base - fullH);
          for (var dy = 0; y - dy > 56 || !dy; dy += 12) for (x = W - 12 - w; x >= 8; x -= 8) if (clear(x, y - dy)) { y -= dy; return true; }
          return false;
        });
        if (!found) { x = W - 12 - w; y = Math.max(8, base - fullH); }
      }
      el0.style.left = Math.round(x) + 'px'; el0.style.top = Math.round(y) + 'px'; el0.style.width = w + 'px'; el0.style.height = fullH + 'px';
      mapSize();
    }
    function mapSize() { var w = MP.view.clientWidth, h = MP.view.clientHeight; if (w === MP.w && h === MP.h) { mapSoon(); return; } MP.w = w; MP.h = h; mapSoon(); if (MP.pic) mapPaintSoon(120); }
    function mapFull(on, landed) { // the map fills the screen, or goes back to its corner
      if (!MP || MP.full === !!on) return false;
      if (landed) { // a second tap out of habit must not reach the page under the map (#87): it stays there, unseen, for a moment
        var sh = el('div', 'qn-map-shield', document.body); sh.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); }); setTimeout(function () { sh.remove(); }, 450);
      }
      MP.full = !!on; MP.act = null; MP.auto = true; MP.el.classList.toggle('full', MP.full); MP.sizeBtn.innerHTML = MP.full ? MP.icS : MP.icF; MP.sizeBtn.setAttribute('aria-label', MP.full ? 'Back to the small map' : 'Map on the full screen'); MP.sizeBtn.title = MP.sizeBtn.getAttribute('aria-label');
      MP.nm.textContent = MP.full && String(note.title || '').trim() ? 'Map · ' + String(note.title).trim() : 'Map';
      if (MP.full && document.activeElement && document.activeElement.blur) document.activeElement.blur(); // the keyboard goes
      if (MP.pic) { MP.pic.el.remove(); MP.pic = null; }
      mwOff(); mapRow(); mapNestSet(); mapWays(); MP.w = MP.h = 0; mapPlace(); mapShow(); mapPaint(true);
      return true;
    }
    function mapClose() {
      mwOff(); if (!MP) return;
      clearTimeout(MP.pt); clearTimeout(MP.nt); if (MP.job) clearTimeout(MP.job.t); cancelAnimationFrame(MP.raf); if (MP.mo) MP.mo.disconnect(); clearTimeout(MP.mt); MP.el.remove(); MP = null;
    }
    function mapOpen() {
      mapClose();
      var e = el('div', 'qn-map', document.body), icF = mapIcon('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), icS = mapIcon('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>');
      e.setAttribute('role', 'region'); e.setAttribute('aria-label', 'Map of the page');
      e.innerHTML = '<div class="mp-head"><b>Map</b><div class="mp-seg hidden" role="group" aria-label="What the map shows"><button type="button" data-way="page">Page</button><button type="button" data-way="cols">Columns</button></div><button type="button" class="mp-fit hidden" aria-label="Show the whole page" title="Show the whole page">' + mapIcon('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M7.5 12h9M9.5 10l-2 2 2 2M14.5 10l2 2-2 2"/>') + '</button><button type="button" class="mp-way" aria-haspopup="menu" aria-expanded="false"></button>' +
        '<button type="button" class="mp-size" aria-label="Map on the full screen" title="Map on the full screen">' + icF + '</button><button type="button" class="mp-x" aria-label="Close the map" title="Close the map">' + mapIcon('<path d="M6 6l12 12M18 6L6 18"/>') + '</button></div>' +
        '<div class="mp-trail" role="navigation" aria-label="Where this card is"></div><div class="mp-cols"></div><div class="mp-view"><div class="mp-ghost"></div><div class="mp-frame"><i class="mp-grip"></i></div><div class="mp-go">Tap to go</div></div><div class="mp-card"></div><div class="mp-row hidden"></div><div class="mp-ways hidden" role="group" aria-label="How the map works">' + MWAYS.map(function (q) { return '<button type="button" data-mway="' + q[0] + '" title="' + q[2] + '">' + mapIcon(q[3]) + '<span>' + q[1] + '</span></button>'; }).join('') + '</div>';
      MP = { el: e, nm: e.querySelector('b'), view: e.querySelector('.mp-view'), fr: e.querySelector('.mp-frame'), gh: e.querySelector('.mp-ghost'), go: e.querySelector('.mp-go'), wayBtn: e.querySelector('.mp-way'), ways: e.querySelector('.mp-ways'), wait: null, row: e.querySelector('.mp-row'), seg: e.querySelector('.mp-seg'), trail: e.querySelector('.mp-trail'), cols: e.querySelector('.mp-cols'), card: e.querySelector('.mp-card'), sel: null, off: false, fitBtn: e.querySelector('.mp-fit'), sizeBtn: e.querySelector('.mp-size'), icF: icF, icS: icS, full: false, auto: true, w: 0, h: 0, x: 0, y: 0, s: 0.1, act: null, aside: false };
      e.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
      e.addEventListener('mousedown', function (ev) { if (!ev.target.closest('button')) ev.preventDefault(); }); // what is being typed keeps the caret
      e.querySelector('.mp-x').addEventListener('click', function () { setNav(false); });
      MP.sizeBtn.addEventListener('click', function () { mapFull(!MP.full); });
      MP.wayBtn.addEventListener('click', mwOpen); MP.ways.addEventListener('click', function (ev) { var b = ev.target.closest('[data-mway]'); if (b) mapUseSet({ way: b.dataset.mway }); });
      MP.fitBtn.addEventListener('click', function () { MP.auto = true; mapSoon(); });
      MP.seg.addEventListener('click', function (ev) { var b = ev.target.closest('[data-way]'); if (!b || !LN) return; lnP({ map: b.dataset.way }); if (MP.pic) { MP.pic.el.remove(); MP.pic = null; } MP.auto = true; mapNestSet(); MP.w = MP.h = 0; mapPlace(); if (!MP.off) mapPaint(true); });
      MP.trail.addEventListener('click', function (ev) { var b = ev.target.closest('[data-tr]'); if (b && MP.sel) mapPick(MP.sel.slice(0, Math.max(0, +b.dataset.tr) + 1)); });
      MP.cols.addEventListener('click', function (ev) { var b = ev.target.closest('[data-pt]'), q = b && MP.paths[+b.dataset.pt]; if (q) mapPick(q, lnKey(q) === lnKey(MP.sel)); }); // a second tap on the same card opens it
      MP.card.addEventListener('click', function (ev) { if (ev.target.closest('a, input')) ev.preventDefault(); if (ev.target.closest('[data-open]')) { mapPick(MP.sel, true); return; } var b = ev.target.closest('[data-un]'); if (b && MP.sel.indexOf(b.dataset.un) < 0) mapPick(MP.sel.concat(b.dataset.un)); });
      MP.row.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-go]'), p = b && MP.list[+b.dataset.go]; if (!p) return;
        if (mapNest()) { var at = p.id && lnModel().N[p.id] ? p.id : lnNearest(p.x - M + 4, p.y - M + 4, 30, null); if (at) mapPick(lnPathTo(at)); return; }
        mapStop(); mapFull(false, true);
        if (LN) { if (p.id && lnModel().N[p.id]) lnGo(lnPathTo(p.id)); else lnAt(p.x - M + 4, p.y - M + 4); return; }
        if (p.id) { self.goArtboard(p.id); return; }
        var F = freeArea(), z = view.z, over = p.w * z > F.w - 24; // the heading near the top, from its start when it is wider than the screen
        animateView(z, view.r, over && !view.r ? [p.x + (F.w / 2 - 12) / z, p.y] : [p.x + p.w / 2, p.y], [F.x + F.w / 2, F.y + F.h * 0.22]);
      });
      mapTouch(MP.view); mapMove(e.querySelector('.mp-head'));
      // The bars may move (another workspace or layout, the voice bar) and the colours change while it is open.
      if (window.MutationObserver) { MP.mo = new MutationObserver(function () { clearTimeout(MP.mt); MP.mt = setTimeout(function again() { if (!MP) return; if (mapBusy() || MP.act) { MP.mt = setTimeout(again, 300); return; } mapPlace(); var sig = getComputedStyle(stage).getPropertyValue('--ink') + getComputedStyle(stage).getPropertyValue('--paper'); if (sig !== MP.sig) { MP.sig = sig; mapPaintSoon(10); } }, 220); }); MP.mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-tl', 'data-dev', 'data-skin', 'data-shade', 'data-ws'] }); }
      MP.sig = getComputedStyle(stage).getPropertyValue('--ink') + getComputedStyle(stage).getPropertyValue('--paper');
      mapWays(); mapPlace(); mapShow();
      var me = MP; [260, 900].forEach(function (ms) { setTimeout(function () { if (MP === me && !MP.act && MP.el.className.indexOf('dragging') < 0) mapPlace(); }, ms); }); // a note that opens is still rising for a moment, its buttons with it
    }
    function mapTouch(vw) { // fingers, pen, mouse and wheel on the map
      var pt = {}, n = function () { return Object.keys(pt).length; }, raf = 0;
      function at(ev) { var r = MP.rect; return [ev.clientX - r.left, ev.clientY - r.top]; }
      function world(p) { return [MP.x + (p[0] - MP.w / 2) / MP.s, MP.y + (p[1] - MP.h / 2) / MP.s]; }
      function onFrame(p) { // the frame, at least as big as a fingertip
        var S = mapFrame(mapScreen()), w = world(p), dx = w[0] - S.x, dy = w[1] - S.y, c = Math.cos(S.r), s = Math.sin(S.r), x = dx * c - dy * s, y = dx * s + dy * c, g = 22 / MP.s;
        return Math.abs(x) <= Math.max(g, S.w / 2) && Math.abs(y) <= Math.max(g, S.h / 2);
      }
      // (3.107.1, #380) the corner of the frame: pulled out, more of the page is on the screen; pushed in, less
      function mid() { var S = mapScreen(); return [(S.x - MP.x) * MP.s + MP.w / 2, (S.y - MP.y) * MP.s + MP.h / 2]; }
      function hyp(p) { var q = mid(); return Math.hypot(p[0] - q[0], p[1] - q[1]); }
      function half() { var S = mapScreen(); return Math.hypot(S.w, S.h) / 2 * MP.s; }
      function onGrip(p) {
        if (LN || mapNest() || MP.wait) return false; var S = mapScreen(), q = mid(), c = Math.cos(-S.r), s = Math.sin(-S.r), x = Math.max(6, S.w * MP.s / 2), y = Math.max(6, S.h * MP.s / 2), gx = q[0] + x * c - y * s, gy = q[1] + x * s + y * c;
        return Math.hypot(p[0] - gx, p[1] - gy) < 20 && (x > 24 || y > 24 || hyp(p) > Math.hypot(x, y));
      }
      function pair() { var k = Object.keys(pt), a = pt[k[0]], b = pt[k[1]]; return { d: Math.max(10, Math.hypot(a[0] - b[0], a[1] - b[1])), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }
      function start2() { var q = pair(); MP.act = { k: 'pinch', d: q.d, s: MP.s, w: world(q.m) }; }
      function zoomTo(s, p, w) { // the page point w stays under p
        var f = mapFit(); MP.s = Math.max(f.s * 0.8, Math.min(2, s)); MP.auto = false; MP.x = w[0] - (p[0] - MP.w / 2) / MP.s; MP.y = w[1] - (p[1] - MP.h / 2) / MP.s;
      }
      function keep() { var B = mapParts().box, S = mapScreen(); if (!B) return; MP.x = Math.max(Math.min(B.x, S.x), Math.min(Math.max(B.x + B.w, S.x), MP.x)); MP.y = Math.max(Math.min(B.y, S.y), Math.min(Math.max(B.y + B.h, S.y), MP.y)); }
      function dragFrame() { // the page goes where the frame goes; near the edge of a zoomed map the map goes along
        var a = MP && MP.act; raf = 0; if (!a || a.k !== 'frame' || !a.on) return;
        var p = a.p, e = 22, ex = p[0] < e ? p[0] - e : p[0] > MP.w - e ? p[0] - MP.w + e : 0, ey = p[1] < e ? p[1] - e : p[1] > MP.h - e ? p[1] - MP.h + e : 0;
        if (!MP.auto && (ex || ey)) { MP.x += Math.max(-9, Math.min(9, ex / 2)) / MP.s; MP.y += Math.max(-9, Math.min(9, ey / 2)) / MP.s; raf = requestAnimationFrame(dragFrame); }
        var w = world(p); if (a.way === 'look') mapWait(LN ? w[0] : w[0] - a.o[0], LN ? w[1] : w[1] - a.o[1]); else if (mapNest()) mapHover(w[0] - M, w[1] - M); else if (LN) lnHover(w[0] - M, w[1] - M, 30 / MP.s); else centerOn(w[0] - a.o[0], w[1] - a.o[1]); cancelAnimationFrame(MP.raf); MP.raf = 0; mapShow();
      }
      vw.addEventListener('pointerdown', function (ev) {
        if (ev.button > 0 || n() >= 2) return; ev.preventDefault();
        MP.rect = vw.getBoundingClientRect(); var p = at(ev); pt[ev.pointerId] = p; try { vw.setPointerCapture(ev.pointerId); } catch (x) {}
        mapStop();
        if (n() === 2) { start2(); return; }
        if (onGrip(p)) { MP.act = { k: 'size', off: hyp(p) - half(), p0: p, p: p }; return; } // (3.107.1, #380)
        var S = mapFrame(mapScreen()), w = world(p), way = mapWay(), fr = onFrame(p); if (way === 'look' && !(LN && MP.auto) && MP.fr.classList.contains('big')) way = 'lookbig'; MP.act = { k: way !== 'tap' && way !== 'lookbig' && (fr || LN && MP.auto) ? 'frame' : 'pan', way: way === 'lookbig' ? 'look' : way, fr: fr && (way !== 'lookbig' || !!MP.wait), p0: p, p: p, o: [w[0] - S.x, w[1] - S.y], x: MP.x, y: MP.y, on: false };
      });
      vw.addEventListener('pointermove', function (ev) {
        if (!pt[ev.pointerId] || !MP.act) return; ev.preventDefault(); var p = at(ev), a = MP.act; pt[ev.pointerId] = p;
        if (a.k === 'pinch') { if (n() < 2) return; var q = pair(); zoomTo(a.s * q.d / a.d, q.m, a.w); mapSoon(); return; }
        if (a.k === 'size') { var want = Math.max(8, hyp(p) - a.off), f = Math.max(0.8, Math.min(1.25, half() / want)); if (Math.abs(f - 1) > 0.004) { zoomAt(host.clientWidth / 2, host.clientHeight / 2, f); mapSoon(); } return; }
        a.p = p; if (!a.on) { if (Math.hypot(p[0] - a.p0[0], p[1] - a.p0[1]) < 7) return; a.on = true; }
        if (a.k === 'frame') { if (!raf) raf = requestAnimationFrame(dragFrame); return; }
        if (MP.auto) return; // the whole page shows: nothing to move
        MP.x = a.x - (p[0] - a.p0[0]) / MP.s; MP.y = a.y - (p[1] - a.p0[1]) / MP.s; keep(); mapSoon();
      });
      function up(ev) {
        if (!pt[ev.pointerId]) return; delete pt[ev.pointerId]; var a = MP.act; if (!a) return;
        if (a.k === 'pinch') { if (n()) return; if (MP.s <= mapFit().s * 1.06) MP.auto = true; else keep(); MP.act = null; mapSoon(); return; }
        if (n()) return; MP.act = null;
        if (a.k === 'size') { mapSoon(); return; }
        if (!a.on && ev.type === 'pointerup') { mapTap(a, world(a.p0)); return; }
        if (a.way === 'look') { if (a.k === 'frame' && a.on) { cancelAnimationFrame(raf); raf = 0; var q = world(a.p); mapWait(LN ? q[0] : q[0] - a.o[0], LN ? q[1] : q[1] - a.o[1]); } mapSoon(); return; }
        if (a.k === 'frame' && a.on && mapNest()) { cancelAnimationFrame(raf); raf = 0; var v = world(a.p); mapHover(v[0] - M, v[1] - M); }
        else if (a.k === 'frame' && a.on && LN) { cancelAnimationFrame(raf); raf = 0; var u = world(a.p); lnHover(u[0] - M, u[1] - M, 30 / MP.s); lnPeekEnd(); }
        else if (a.k === 'frame' && a.on) { cancelAnimationFrame(raf); raf = 0; var e = world(a.p); centerOn(e[0] - a.o[0], e[1] - a.o[1]); }
        mapSoon();
      }
      vw.addEventListener('pointerup', up); vw.addEventListener('pointercancel', up);
      vw.addEventListener('wheel', function (ev) { ev.preventDefault(); ev.stopPropagation(); MP.rect = vw.getBoundingClientRect(); var p = at(ev); zoomTo(MP.s * Math.exp(-Math.max(-60, Math.min(60, ev.deltaY)) * (ev.ctrlKey ? 0.01 : 0.004)), p, world(p)); if (MP.s <= mapFit().s * 1.02) MP.auto = true; else keep(); mapSoon(); }, { passive: false });
    }
    function mapMove(hd) { // the small map: dragged by its name, pulled bigger or smaller by the curve at its top left corner
      var d = null;
      hd.addEventListener('pointerdown', function (ev) {
        if (MP.full || ev.button > 0 || ev.target.closest('button')) return; ev.preventDefault(); var r = MP.el.getBoundingClientRect();
        d = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, l: r.left, t: r.top, w: r.width, h: r.height, size: ev.clientX - r.left < 30, on: false }; try { hd.setPointerCapture(ev.pointerId); } catch (x) {}
      });
      hd.addEventListener('pointermove', function (ev) {
        if (!d || ev.pointerId !== d.id) return; var dx = ev.clientX - d.x, dy = ev.clientY - d.y, st = MP.el.style; if (!d.on && Math.hypot(dx, dy) < 5) return; d.on = true;
        if (d.size) {
          var w = Math.max(188, Math.min(d.l + d.w - 8, d.w - dx)), h = Math.max(120 + mapHd(), Math.min(d.t + d.h - 8, innerHeight - 126, d.h - dy));
          st.left = (d.l + d.w - w) + 'px'; st.top = (d.t + d.h - h) + 'px'; st.width = w + 'px'; st.height = h + 'px'; MP.w = MP.view.clientWidth; MP.h = MP.view.clientHeight; mapSoon();
        } else { st.left = Math.max(8, Math.min(innerWidth - 8 - d.w, d.l + dx)) + 'px'; st.top = Math.max(8, Math.min(innerHeight - 8 - d.h, d.t + dy)) + 'px'; }
      });
      function up(ev) {
        if (!d || ev.pointerId !== d.id) return; var on = d.on, sz = d.size; d = null; if (!on) return;
        var r = MP.el.getBoundingClientRect(), W = innerWidth - 16 - r.width, H = innerHeight - 16 - r.height, v = { x: W > 0 ? (r.left - 8) / W : 0, y: H > 0 ? (r.top - 8) / H : 0 };
        if (sz) { v.w = Math.round(r.width); v.h = Math.round(r.height - mapHd()); }
        if (hooks.mapBox) hooks.mapBox(v); mapPlace();
      }
      hd.addEventListener('pointerup', up); hd.addEventListener('pointercancel', up);
    }
    // ---- The Map button, and the Scroll / Free button beside it (3.45), bottom right ----
    var scrollBtn = el('button', 'qn-scrollbtn hidden', host);
    scrollBtn.type = 'button';
    scrollBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    scrollBtn.addEventListener('click', function () { lnMenu(); }); // (3.84) Free, Scroll or Lineage
    var modeBtn = el('button', 'qn-modebtn hidden', host);
    var spBtn = el('button', 'qn-spacebtn hidden', host); // (3.102, #361) the space: opens and puts away its window
    spBtn.type = 'button'; spBtn.title = 'The space: a small window to bring cards together'; spBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    spBtn.addEventListener('click', function () { if (spBig && !SP && lnBack && !LN) { spBig = false; lnReturn(); } spBig = false; if (SP) spAway(); else spBring(); });
    // (3.39, #100) One button, bottom right, always there: it opens and closes the map.
    modeBtn.type = 'button'; modeBtn.title = 'Map of the page';
    modeBtn.setAttribute('aria-label', 'Map of the page');
    modeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg><span>Map</span>';
    modeBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    modeBtn.addEventListener('click', function () { setNav(!navOpen); });
    function drawBtnsSoon() { requestAnimationFrame(drawBtns); }
    function drawBtns() { // the Scroll / Free button says which one this note is in
      modeBtn.classList.remove('hidden'); scrollBtn.classList.remove('hidden'); spBtn.classList.remove('hidden'); spBtnDraw(); if (!spBtn._o) { spBtn._o = 1; if (view.spo && !SP && spList().length && !spFollows()) spOpen(true); } tdSee();
      var sm = LN ? 'lin' : scrollMode() ? 'scroll' : 'free'; if (scrollBtn.dataset.sm === sm) return;
      scrollBtn.dataset.sm = sm; scrollBtn.setAttribute('aria-pressed', sm === 'free' ? 'false' : 'true'); scrollBtn.setAttribute('aria-haspopup', 'menu');
      scrollBtn.title = 'How the page moves: ' + { lin: 'Nest, the note as cards under cards', scroll: 'Scroll, one finger moves it straight up and down or straight across', free: 'Free, any way you like' }[sm] + '. Tap to change.';
      scrollBtn.innerHTML = lnSvg(LNI[sm], 18) + '<span>' + { lin: 'Nest', scroll: 'Scroll', free: 'Free' }[sm] + '</span>';
    }
    function setNav(on) {
      navOpen = !!on; if (navOpen) mapOpen(); else mapClose();
      modeBtn.setAttribute('aria-pressed', navOpen ? 'true' : 'false');
      if (hooks.navPref) hooks.navPref(navOpen);
    }
    function toggleMode() { // (3.45) Scroll mode or the free canvas, for this note; the view itself stays where it is
      modeOv = scrollMode() ? 'free' : 'lin'; view.mo = modeOv;
      applyView(); drawBtns();
      if (hooks.notice) hooks.notice(scrollMode() ? 'Scroll mode: one finger moves the page straight up and down or straight across. Pinch to zoom.' : 'Free canvas: move, zoom and turn as you like.');
    }
    // ---- Lineage (3.84; called Nest on screen since 3.86): a third way of seeing a note, beside Free and Scroll ----
    // The card in hand in the middle, its parent to the left (a strip on top on a phone), its siblings above and below, what is
    // under it to the right. The tree is read from the page each time, nothing is saved for it: things in an artboard or on
    // paper are under it (Inside), and a connector A to B puts B under A (Linked). Two cards of the same artboard joined by a
    // connector: the second shows under the first only. Every edit here is an edit of the page: cards move on it, change
    // artboard or connector, and Undo works across both. Order = reading order of the places on the page (inside cards first,
    // then linked ones), so putting a card before another moves them on the page.
    // (3.86) A connector without an arrow is no parent or child: the two are Related (T.rel).
    // LN: { el, nav, body, path: card ids from the top of the note to the card in hand, E: the text being typed in, M: the tree,
    // sel: the cards picked { path key: path }, flash: the card something was just put under }. lnH: the cards visited, for back and forward.
    var LN = null, lnBack = null, lnRaf = 0, lnMenuEl = null, lnPill = null, lnMk = null, lnH = { l: [], i: -1 }, lnCW = null, LN_TOP = '~', LN_DRAW = '~draw';
    var LN_KIND = [['sticky', 'Sticky'], ['card', 'Card'], ['sheet', 'Sheet'], ['kraft', 'Cardboard'], ['ab', 'Artboard'], ['text', 'Text'], ['voice', 'Voice']];
    function lnP(v) { if (v && hooks.linPref) hooks.linPref(v); var o = Object.assign({ look: 'cards', ask: 'ask', how: 'in', kind: 'sticky', nav: 'top', cols: '2', follow: 'tap', row: 'card', set: 'row', lines: 8, z: 1, mw: 'one', mm: 0, mb: 1, ma: 1, msh: null, stop: 0, pl: 60, fa: 58, bk: 0, fc: 1, ff: 0, fl: 0, ffv: 40, flv: 3, hn: 'right', abp: 'space', spk: 'show' }, hooks.linPref ? hooks.linPref() : null); if (o.look !== 'line' && o.look !== 'mid') o.look = 'cards'; o.row = 'card'; return o; } // (3.87.2, #303) Slide is hidden; its code stays for now. (3.89) look 'line': Lineage; cols, follow: its two switches. (3.96) look 'mid': Middle; mw, mm, mb, ma, msh: its widths; stop, pl: the stop at the end of a group; fa, bk: other branches. (3.100) fc, ff, fl: the card in focus gets corners, the others of its group are fainter (ffv %), it is lifted (flv %); hn: where back and forward stand, 'right', 'left' or 'thumb'
    function lnSay(t) { if (hooks.notice) hooks.notice(t); }
    function lnEsc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function lnSvg(d, w) { return '<svg viewBox="0 0 24 24" width="' + (w || 20) + '" height="' + (w || 20) + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; }
    var LNI = {
      trail: '<rect x="8" y="5" width="8" height="14" rx="1.500"/><path d="M4 8v8M20 8v8"/>',
      set: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>',
      free: '<path d="M5 19L19 5M5 5l14 14M12 3v18M3 12h18"/>', scroll: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
      lin: '<rect x="2.500" y="8.500" width="6" height="7" rx="1.500"/><rect x="14.500" y="3" width="7" height="5" rx="1.500"/><rect x="14.500" y="9.500" width="7" height="5" rx="1.500"/><rect x="14.500" y="16" width="7" height="5" rx="1.500"/><path d="M8.500 12h6M11.500 5.500v13M11.500 5.500h3M11.500 18.500h3"/>',
      'in': '<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="8" y="9" width="8" height="7" rx="1.500" fill="currentColor"/>', ln: '<rect x="2.500" y="3.500" width="7" height="7" rx="1.500"/><rect x="14.500" y="13.500" width="7" height="7" rx="1.500"/><path d="M9.500 7h4c3 0 4.500 1.500 4.500 4.500M15.500 9.500l2.500 2.500 2.500-2.500"/>',
      back: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2"/>', up: '<path d="M15 5l-7 7 7 7"/>', pen: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>',
      fw: '<path d="M9 5l7 7-7 7"/>', tree: '<path d="M4 5h5M4 5v14M4 12h5M4 19h5M12 5h8M12 12h8M12 19h8"/>', under: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>', rel: '<rect x="2.500" y="8" width="6.500" height="8" rx="1.500"/><rect x="15" y="8" width="6.500" height="8" rx="1.500"/><path d="M9 12h6"/>',
      del: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', find: '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>', ok: '<path d="M5 12l5 5 9-10"/>', nt: '<path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5"/>'
    };
    var LNK = { // the pictures of the kinds
      sticky: '<rect x="4" y="4" width="24" height="24" fill="#ffe680" stroke="#c9b24a"/>', card: '<rect x="3" y="7" width="26" height="18" fill="#fffefa" stroke="#b9b2a5"/><path d="M3 8h26" stroke="#ef9a90" stroke-width="3"/>',
      sheet: '<rect x="7" y="3" width="18" height="26" fill="#fffdf7" stroke="#b9b2a5"/>', kraft: '<rect x="3" y="6" width="26" height="20" fill="#c9a47a" stroke="#9c7a52"/>',
      ab: '<path d="M8 3v26M24 3v26M3 8h26M3 24h26" stroke="currentColor" stroke-width="2.200"/>', text: '<path d="M7 8h18M16 8v18" stroke="currentColor" stroke-width="2.800"/>',
      voice: '<rect x="12" y="4" width="8" height="14" rx="4" stroke="currentColor" stroke-width="2.200" fill="none"/><path d="M8 15a8 8 0 0 0 16 0M16 23v5" stroke="currentColor" stroke-width="2.200" fill="none"/>'
    };
    function lnPicB(k) { // the pictures of Inside, Linked and the three ways for plain text
      var acc = 'fill="var(--accent)"', ln = 'stroke="currentColor" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"';
      return '<svg viewBox="0 0 86 52" fill="none" aria-hidden="true">' + {
        'in': '<rect x="8" y="4" width="70" height="44" rx="4" ' + ln + '/><rect x="34" y="17" width="26" height="20" rx="3" ' + acc + '/>',
        ln: '<rect x="4" y="12" width="32" height="28" rx="4" ' + ln + '/><path d="M38 26h13M46 21l5 5-5 5" ' + ln + '/><rect x="55" y="16" width="26" height="20" rx="3" ' + acc + '/>',
        paper: '<rect x="14" y="4" width="58" height="44" fill="#fffefa" stroke="#b9b2a5" stroke-width="1.500"/><path d="M14 5h58" stroke="#ef9a90" stroke-width="3"/><path d="M22 16h36M22 23h28" stroke="#6b655c" stroke-width="2.500"/><rect x="42" y="30" width="22" height="13" rx="2" fill="#c4432b"/>',
        frame: '<rect x="10" y="3" width="66" height="46" ' + ln + '/><path d="M18 14h36M18 21h28" ' + ln + '/><rect x="44" y="29" width="24" height="14" rx="2" ' + acc + '/>',
        link: '<path d="M4 20h28M4 28h22" ' + ln + '/><path d="M36 25h14M45 20l5 5-5 5" ' + ln + '/><rect x="55" y="15" width="26" height="20" rx="3" ' + acc + '/>'
      }[k] + '</svg>';
    }

    // The tree. N: every card { id, k: 'ab' | 'paper' | 'text' | 'item' | 'draw', c: the artboard it is in, r: where it is on the page, b: its text box, it: its picture,
    // pic: what is drawn in it }, kids[id] = [{ id, how: 'in' | 'ln' | '', lid }] in order ('~': the top of the note), ups[id]: where it shows.
    function lnOrder(ids, R) { // top to bottom, things side by side from left to right
      var s = ids.slice().sort(function (a, b) { return R[a].y - R[b].y || R[a].x - R[b].x || (a < b ? -1 : 1); }), out = [];
      while (s.length) {
        var f = R[s[0]], row = s.filter(function (id, i) { return !i || R[id].y < f.y + Math.min(f.h, R[id].h) * 0.5; });
        s = s.filter(function (id) { return row.indexOf(id) < 0; });
        out = out.concat(row.sort(function (a, b) { return R[a].x - R[b].x || R[a].y - R[b].y; }));
      }
      return out;
    }
    function lnModel() {
      if (LN && LN.M) return LN.M;
      var N = {}, tb = {}, loose = [], R = {}, by = {}, up = {}, kids = {}, ups = {}, rel = {};
      var keep = LN && LN.keep, now = LN && LN.E && LN.E.b.id;
      eng.linAbs().forEach(function (a) { N[a.id] = { id: a.id, k: a.tb ? 'paper' : 'ab', c: a.p, tb: a.tb, st: a.st, r: a.r, nm: a.nm, named: a.n, lock: a.lk, hp: a.hp, hs: a.hs, sp: a.sp, sn: a.sn, gp: a.gp, rb: a.rb, pic: [] }; if (a.tb) tb[a.tb] = a.id; });
      boxes.forEach(function (b) {
        if (tb[b.id]) { N[tb[b.id]].b = b; return; }
        var e = editors[b.id], L = layerOfBox(b); if (!e || L && L.vis === false) return;
        if (!String(b.md || '').trim() && b.id !== keep && b.id !== now) return;
        N[b.id] = { id: b.id, k: 'text', c: b.ab && N[b.ab] ? b.ab : null, b: b, lock: !!b.lk, hp: !!b.hp, gp: +b.gp || 0, r: { x: b.x, y: b.y, w: e.el.offsetWidth, h: e.el.offsetHeight }, pic: [] };
      });
      eng.linItems().forEach(function (q) {
        if (q.card) N[q.id] = { id: q.id, k: 'item', c: q.ab, it: q.it, lock: q.lock, hp: !!q.it.hp, gp: +q.it.gp || 0, r: q.r, pic: [q.it] };
        else if (!q.ab) loose.push(q.it);
        for (var x = q.ab, n = 0; x && N[x] && n++ < 60; x = N[x].c) N[x].pic.push(q.it);
      });
      Object.keys(N).forEach(function (id) { R[id] = N[id].r; var c = N[id].c || LN_TOP; (by[c] = by[c] || []).push(id); kids[id] = []; ups[id] = []; });
      kids[LN_TOP] = [];
      function holds(a, id) { for (var x = N[id].c, n = 0; x && n++ < 60; x = N[x] && N[x].c) if (x === a) return true; return false; }
      links.forEach(function (l) {
        var a = tb[l.a] || l.a, b = tb[l.b] || l.b; if (!N[a] || !N[b] || a === b) return;
        if (l.e === '') { [[a, b], [b, a]].forEach(function (q) { var L = rel[q[0]] = rel[q[0]] || []; if (!L.some(function (z) { return z.id === q[1]; })) L.push({ id: q[1], lid: l.id }); }); return; } // (3.86) no arrow: Related
        if (holds(a, b)) return;
        if ((up[b] || []).some(function (u) { return u.id === a; })) return;
        (up[b] = up[b] || []).push({ id: a, lid: l.id });
      });
      function near(id) { return (up[id] || []).filter(function (u) { return N[u.id].c === N[id].c; }); } // linked from a card of the same artboard (or both loose)
      Object.keys(by).forEach(function (c) {
        var list = lnOrder(by[c], R), dn = {}, seen = {}, top = [];
        list.forEach(function (id) { near(id).forEach(function (u) { (dn[u.id] = dn[u.id] || []).push(id); }); });
        function flood(id) { var st = [id]; while (st.length) { var x = st.pop(); if (seen[x]) continue; seen[x] = 1; (dn[x] || []).forEach(function (y) { st.push(y); }); } }
        list.forEach(function (id) { if (!near(id).length) { top.push(id); flood(id); } });
        list.forEach(function (id) { if (!seen[id]) { top.push(id); flood(id); } }); // a ring of connectors: it starts at its first card
        lnOrder(top, R).forEach(function (id) { kids[c].push({ id: id, how: c === LN_TOP ? '' : 'in' }); ups[id].push({ id: c, how: c === LN_TOP ? '' : 'in' }); });
      });
      var lk = {}; Object.keys(up).forEach(function (id) { up[id].forEach(function (u) { (lk[u.id] = lk[u.id] || {})[id] = u.lid; ups[id].push({ id: u.id, how: 'ln', lid: u.lid }); }); });
      Object.keys(lk).forEach(function (a) { lnOrder(Object.keys(lk[a]), R).forEach(function (id) { kids[a].push({ id: id, how: 'ln', lid: lk[a][id] }); }); });
      if (loose.length) { N[LN_DRAW] = { id: LN_DRAW, k: 'draw', c: null, pic: loose, r: eng.linBounds(loose) }; kids[LN_DRAW] = []; ups[LN_DRAW] = [{ id: LN_TOP, how: '' }]; kids[LN_TOP].push({ id: LN_DRAW, how: '' }); }
      var M1 = { N: N, kids: kids, ups: ups, R: R, by: by, tb: tb, rel: rel, loose: loose }; if (LN) LN.M = M1; return M1;
    }
    function lnTitle(n) {
      if (!n) return String(note.title || '').trim() || 'This note';
      if (n.k === 'draw') return 'Drawings';
      if (n.k === 'ab') return n.nm;
      if (n.k === 'item') { var lq = lcOf(n); if (lq) { var lt = lnTitle({ k: 'text', b: { md: lq.md } }); if (lt !== 'Empty text') return lt; } }
      if (n.k === 'item') return n.it.ttl || (n.it.mk ? { video: 'Video', audio: 'Sound', pdf: 'PDF' }[n.it.mk] || 'Link' : 'Picture');
      var t = String(bw(n.b)).split('\n').map(function (l) { return l.replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+\.)\s+/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, 'Picture').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~=]{2}|<[^>]*>/g, '').replace(/&(lt|gt|quot|nbsp|#39);/g, function (m, k) { return { lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }[k]; }).replace(/&amp;/g, '&').replace(/\\([!-\/:-@\[-`{-~])/g, '$1').trim(); }).filter(Boolean)[0]; // (3.92.1, #314) signs as they are read, not as they are stored
      return t || (n.k === 'paper' ? n.nm : 'Empty text');
    }
    function lnCut(n, k) { var t = lnTitle(n); if (t.length <= k) return t; t = t.slice(0, k - 1); return (t.lastIndexOf(' ') > k * 0.6 ? t.slice(0, t.lastIndexOf(' ')) : t) + '\u2026'; }
    function lnCur() { return LN.path[LN.path.length - 1] || null; }
    function lnPar(path) { path = path || LN.path; return path.length > 1 ? path[path.length - 2] : LN_TOP; }
    function lnRel(path) { path = path || LN.path; var id = path[path.length - 1]; return (lnModel().kids[lnPar(path)] || []).filter(function (k) { return k.id === id; })[0] || null; }
    function lnPathTo(id) { // one way from the top to this card
      var T = lnModel(), out = [id], x = id, n = 0;
      while (n++ < 60) { var u = (T.ups[x] || []).filter(function (q) { return out.indexOf(q.id) < 0; }); if (!u.length || u[0].id === LN_TOP) break; x = u[0].id; out.unshift(x); }
      return out;
    }
    function lnFix() { // the way to the card in hand after a change (or an Undo) on the page
      var T = lnModel(), p = LN.path.filter(function (id) { return !!id; }), ok = [], par = LN_TOP, i;
      for (i = 0; i < p.length; i++) { if (!(T.kids[par] || []).some(function (k) { return k.id === p[i]; })) break; ok.push(p[i]); par = p[i]; }
      if (ok.length < p.length) {
        var last = p[p.length - 1];
        if (T.N[last] && T.ups[last].length) ok = lnPathTo(last);
        else { var sib = T.kids[par] || []; if (sib.length && ok.length === p.length - 1) ok.push(sib[Math.min(LN.at || 0, sib.length - 1)].id); }
      }
      if (!ok.length && T.kids[LN_TOP].length) ok = [T.kids[LN_TOP][0].id];
      ok.forEach(function (x, i) { var q = T.N[x]; if (q.sp && i < ok.length - 1 && spkOff(q) && (T.kids[x] || []).some(function (k) { return k.id === ok[i + 1] && k.how === 'in'; })) { (LN.spo = LN.spo || {})[x] = 1; LN.old = true; } }); // (3.106.1) the card in hand is in it: it opens
      LN.path = ok; if (ok.length) LN.at = T.kids[lnPar(ok)].map(function (k) { return k.id; }).indexOf(ok[ok.length - 1]);
      view.lg = ok.length ? ok.slice() : true;
    }
    function lnUnder(id, top) { // is this card somewhere under that one?
      var T = lnModel(), seen = {}, st = [top]; while (st.length) { var x = st.pop(); if (seen[x]) continue; seen[x] = 1; if (x === id && x !== top) return true; (T.kids[x] || []).forEach(function (k) { if (k.id === id) seen.hit = 1; st.push(k.id); }); if (seen.hit) return true; }
      return false;
    }

    // ---- Lineage: what a card looks like ----
    function lnClean(pm) { pm.removeAttribute('contenteditable'); pm.removeAttribute('tabindex'); pm.removeAttribute('role'); [].forEach.call(pm.querySelectorAll('.ProseMirror-trailingBreak, .ProseMirror-separator'), function (x) { if (x.tagName !== 'BR') x.remove(); }); return pm; }
    // (3.97.5, #358) While a note opens, a box shows plain stand-in words until its editor is made (mountBox, later). Copied into a card
    // they stayed: no headings, "&nbsp;" as words. So headings, paragraphs, bold and italic are written here as the editor would write
    // them (making every editor at once took too long); a card with anything else in it gets its editor now.
    function lnQuick(b) {
      var e = editors[b.id], md = String(bw(b)); if (!ptOn(b) && (b.ta || b.tb || b.hr) || /[<|`~=^\[\u27e6]|:\/\/|www\.|^ {0,3}(?:[-*+>]|\d+[.)])(?:\s|$)|^ {4}|^\s*(?:[-*_] *){3,}$|&(?!nbsp;)/m.test(md)) { e.make(); return null; }
      var w = el('div', 'ProseMirror'); w.innerHTML = LIB().md.render(md); [].forEach.call(w.querySelectorAll('p'), function (p) { if (p.textContent === NBSP) p.innerHTML = '<br>'; }); return w;
    }
    // (3.103, #361) A part of a card for the space, by ticking its lines. LN.tick: { id, on: { number of a line } }.
    function lnPlain(l) { return lnTitle({ k: 'text', b: { md: l } }); }
    function lnPartOk(n) { return !!(n && n.b && window.QNPart.lines(bw(n.b)).filter(function (q) { return /\S/.test(q.s.replace(/&nbsp;/g, '')); }).length > 1); }
    function lnTicks(n) {
      var d = el('div', 'lin-tx tk'), h = ''; window.QNPart.lines(bw(n.b)).forEach(function (q, i) {
        var t = q.s.split('\n').map(function (l) { return /^\s*(?:\||```)/.test(l) ? l.replace(/^\s*```.*/, '').replace(/\|/g, ' ').replace(/^[\s:-]+$/, '').trim() : lnPlain(l); }).filter(function (x) { return x && x !== 'Empty text'; }).join(' / '); if (!t) return;
        h += '<button type="button" class="tk-l' + (/^\s*#/.test(q.s) ? ' h' : /^\s*(?:[-*+]|\d+[.)])\s/.test(q.s) ? ' li' : '') + '" role="checkbox" data-ln="tk" data-i="' + i + '" aria-checked="' + !!LN.tick.on[i] + '"><i></i><span>' + lnEsc(t.length > 240 ? t.slice(0, 239) + '\u2026' : t) + '</span></button>';
      });
      d.innerHTML = '<div class="tk-b"><button type="button" class="p" data-ln="tkgo"' + (Object.keys(LN.tick.on).length ? '' : ' disabled') + '>' + lnSvg(SPIC.space, 18) + 'To the space</button><button type="button" data-ln="tkoff" aria-label="Leave it">' + lnSvg(SPIC.out, 18) + '</button></div>' + h; return d;
    }
    function lnTickOff() { if (!LN || !LN.tick) return; LN.tick = null; LN.old = true; lnRender(); }
    function lnWords(n) { // the words as they stand on the page (a copy; the real text box moves in only while it is typed in)
      if (LN && LN.tick && LN.tick.id === n.id && lnCur() === n.id && !LN.idle) return lnTicks(n);
      var d = el('div', 'lin-tx ed'), e = editors[n.b.id], q = e && e.pending && lnQuick(n.b), pm = q || e && (e.el.querySelector('.ProseMirror') || SP && SP.E && SP.E.e === e && SP.E.mount.querySelector('.ProseMirror')); // (3.102) or typed in the space
      if (pm) d.appendChild(q || lnClean(pm.cloneNode(true)));
      if (!bw(n.b).trim()) { d.classList.add('empty'); d.innerHTML = '<div class="ProseMirror"><p>Tap to write</p></div>'; }
      return d;
    }
    // Pictures of what is drawn: painted by the map's painter on a canvas, a few milliseconds at a time, kept while nothing in them changes.
    var lnPics = {}, lnQ = [], lnQT = 0;
    function lnPic(n, w, h, region) {
      var box = region || eng.linBounds(n.pic); if (!box || !n.pic.length && !region) return null;
      var sh = !region && n.k === 'item' && n.it.fx && n.it.fx.s; if (sh) { var pd = 1.4 * (+sh.b || 0), sx = +sh.x || 0, sy = +sh.y || 0; box = lnBoth(box, { x: box.x + sx - pd, y: box.y + sy - pd, w: box.w + 2 * pd, h: box.h + 2 * pd }); } // (3.90) with its shadow
      var s = Math.min(w / Math.max(1, box.w), h / Math.max(1, box.h), region ? 3 : 1.6), pw = Math.max(2, Math.ceil(box.w * s)), ph = Math.max(2, Math.ceil(box.h * s)), key = n.id + (region ? '|r' : '') + '|' + pw + 'x' + ph;
      var c0 = getComputedStyle(LN.el).getPropertyValue('--ink').trim() + eng.artboards().map(function (a) { return a.bg ? a.id + JSON.stringify(a.bg) : ''; }).join(''), old = lnPics[key];
      if (old && !old.cv.isConnected && old.ink === c0 && old.n === n.pic.length && old.bx === [box.x, box.y].join() && n.pic.every(function (it, i) { return old.items[i] === it; })) return old.cv;
      var cv = document.createElement('canvas'), d = Math.min(3, Math.min(2, window.devicePixelRatio || 1) * Math.max(1, lnZ())), k = s * d, st = { only: new Set(n.pic) };
      cv.width = Math.ceil(pw * d); cv.height = Math.ceil(ph * d); cv.style.width = pw + 'px'; cv.style.height = ph + 'px'; cv.className = 'lin-cv';
      function job() { st.miss = 0; cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); return eng.mapPaint(cv.getContext('2d'), [k, 0, 0, k, -box.x * k, -box.y * k], box, st); }
      lnQ.push({ cv: cv, job: job, st: st, tries: 0 }); if (!lnQT) lnQT = setTimeout(lnPaint, 0);
      if (Object.keys(lnPics).length > 160) lnPics = {};
      lnPics[key] = { cv: cv, items: n.pic, n: n.pic.length, bx: [box.x, box.y].join(), ink: c0 };
      return cv;
    }
    function lnPaint() {
      lnQT = 0; if (!LN) { lnQ = []; return; }
      if (LN.D) { lnQT = setTimeout(lnPaint, 120); return; } // never while a card is dragged
      var t0 = performance.now();
      while (lnQ.length && performance.now() - t0 < 8) {
        var q = lnQ[0]; if (!q.step) q.step = q.job();
        if (!q.step(8)) break;
        lnQ.shift(); if (q.st.miss && q.tries++ < 8) { q.step = null; setTimeout(function (z) { return function () { if (LN) { lnQ.push(z); if (!lnQT) lnQT = setTimeout(lnPaint, 0); } }; }(q), 1200); } // pictures still on their way
      }
      if (lnQ.length) lnQT = setTimeout(lnPaint, 4);
    }
    function lnPage(n, w, h) { // the artboard itself as a slide: its paper and words copied small, its drawing between them
      var R = n.r, s = Math.min(w / R.w, h / R.h, 2), T = lnModel(), d = el('div', 'lin-page'), p = el('div', 'lin-pg', d), abs = [], txt = [];
      d.style.width = Math.floor(R.w * s) + 'px'; d.style.height = Math.floor(R.h * s) + 'px'; p.style.cssText = 'width:' + R.w + 'px;height:' + R.h + 'px;transform:scale(' + s + ')';
      (function walk(id, dep) { (T.by[id] || []).forEach(function (x) { var q = T.N[x]; if (q.k === 'text') txt.push(q); else if (q.k !== 'item') { abs.push(q); if (dep < 12) walk(x, dep + 1); } }); })(n.id, 0);
      function put(q) {
        var e = editors[q.b.id]; if (!e) return; var c = e.el.cloneNode(true);
        [].forEach.call(c.querySelectorAll('.grip, .resize, .au-play'), function (x) { x.remove(); }); var pm = c.querySelector('.ProseMirror'); if (pm) lnClean(pm);
        c.removeAttribute('data-id'); c.classList.remove('selected', 'focused'); c.style.zIndex = ''; c.style.left = (q.r.x - R.x) + 'px'; c.style.top = (q.r.y - R.y) + 'px'; c.style.width = q.r.w + 'px'; p.appendChild(c);
      }
      var bgs = {}; eng.artboards().forEach(function (a) { if (a.bg) bgs[a.id] = window.QNInk.bgCss(a.bg); }); if (bgs[n.id]) d.style.background = bgs[n.id]; // (3.87)
      abs.forEach(function (q) { if (q.tb) { if (q.b) put(q); return; } var f = el('div', 'lin-fr', p); f.style.cssText = 'left:' + (q.r.x - R.x) + 'px;top:' + (q.r.y - R.y) + 'px;width:' + q.r.w + 'px;height:' + q.r.h + 'px' + (bgs[q.id] ? ';background:' + bgs[q.id] : ''); f.dataset.nm = q.nm; });
      var cv = n.pic.length && lnPic(n, R.w * s, R.h * s, R); if (cv) { cv.classList.add('over'); d.appendChild(cv); }
      if (txt.length) { var p2 = p; p = el('div', 'lin-pg', d); p.style.cssText = p2.style.cssText; txt.forEach(put); }
      return d;
    }
    function lnCount(id) { return lnModel().kids[id].length; }
    function lnKey(path) { return path.join('/'); }
    function lnOnly(n) { // (3.107) an artboard that holds one card of another note and nothing else (the frame such a card gets to be linked): { title, html, … } of that card, shown on it
      var it = n.k === 'ab' && !pmOn(n) && n.pic.length === 1 && n.pic[0]; if (!it || !/^qn:/.test(it.src || '') || (lnModel().by[n.id] || []).length !== 1) return null; var q = lnNoteOf({ k: 'item', it: it }); return q && q.html && !q.gone ? q : null;
    }
    function lnNoteOf(n) { return n.k === 'item' && !eng.linLive(n.it) && /^qn:/.test(n.it.src || '') && hooks.linNote ? hooks.linNote(n.it.src, n.it) : null; } // (3.86) a card that is another note, or a part of one: { title, html, gone }
    // (3.100, #351) The kind of a card, a small picture and the word at its foot.
    var LNW = { live: ['Drawing', '<path d="M4 17c3-9 6-9 7-4s3 5 9-6"/>'], sticky: ['Sticky', '<path d="M4 4h16v11l-5 5H4zM20 15h-5v5"/>'], card: ['Card', '<rect x="3" y="6" width="18" height="12"/><path d="M3 10h18"/>'], sheet: ['Sheet', '<path d="M6 3h12v18H6z"/>'], kraft: ['Cardboard', '<rect x="3" y="5" width="18" height="14"/><path d="M12 5v6"/>'], ab: ['Artboard', '<path d="M7 3v18M17 3v18M3 7h18M3 17h18"/>'], text: ['Text', '<path d="M5 6h14M12 6v13"/>'],
      voice: ['Voice', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'], pic: ['Picture', '<rect x="3" y="5" width="18" height="14" rx="1.500"/><path d="M4 17l5-5 4 4 3-3 4 4"/>'], video: ['Video', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>'], audio: ['Sound', '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4"/>'], pdf: ['PDF', '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>'], note: ['Note', '<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h5"/>'], link: ['Link', '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>'] };
    function lnWhatK(n) { if (qIs(n) && qP().look !== 'rib') return qOpen(n.id) ? ['Question', QIC.lock] : ['Answered', QIC.key]; if (n.k === 'ab' && n.sp) return ['Space', SPIC.space]; var lq = lcOf(n); if (lq) return LNW[lq.st || 'text']; return LNW[n.b && auList(n.b).length ? 'voice' : n.k === 'paper' ? n.st || 'card' : n.k === 'item' ? eng.linLive(n.it) ? 'live' : /^qn:/.test(n.it.src || '') ? 'note' : n.it.mk ? LNW[n.it.mk] ? n.it.mk : 'link' : 'pic' : n.k]; }
    function lnKindMk(n) { var w = lnWhatK(n); return w ? '<span class="lin-mk kd">' + lnSvg(w[1], 16) + w[0] + '</span>' : ''; }
    function lnCard(path, o) { // o: hand (the card in hand), dim, slide (large), w (room for its picture)
      o = o || {};
      var T = lnModel(), id = path[path.length - 1], n = T.N[id], rel = (T.kids[lnPar(path)] || []).filter(function (k) { return k.id === id; })[0] || { how: '' };
      var c = el('div', 'lin-c k-' + n.k + (o.hand ? ' hand' : '') + (o.dim ? ' dim' : '') + (o.slide ? ' big' : '') + (LN.fresh === id ? ' fresh' : '') + (LN.flash && LN.flash.id === id && Date.now() - LN.flash.t < 1700 ? ' flash' : '')); c._p = path; c.dataset.n = id; lnGpDress(c, path);
      if (path.slice(0, -1).indexOf(id) >= 0) { c.classList.add('loop'); c._to = path.slice(0, path.indexOf(id) + 1); c.innerHTML = '<div class="lin-nm">' + lnEsc(lnTitle(n)) + '</div><div class="lin-ft"><span class="lin-mk">Shown above already: tap to go there</span></div>'; return c; }
      if (n.b && n.b.st) { c.dataset.st = n.b.st; dress(c, n.b.sc); }
      if (n.rb) qDress(c, n, id); // (3.109)
      var nt = lnNoteOf(n), lq = nt && nt.words ? nt : null; if (lq) lcDress(c, n, lq); // (3.105)
      var ol = lnOnly(n); if (ol) { el('div', 'lc-rib', c).innerHTML = LCI + '<span>' + lnEsc(ol.title) + '</span>'; c.classList.add('lc'); } if (RF) rbFocus(c, n); // (3.110)
      if (n.k === 'ab' && !(ol && ol.words && String(n.pic[0].ttl || '').slice(0, 48) === n.nm) || n.k === 'draw' || n.k === 'item' && (n.it.mk || n.it.ttl) && !(nt && nt.words && nt.html)) { var nm = el('div', 'lin-nm', c); nm.textContent = lnTitle(n); }
      if (n.b) c.appendChild(lnWords(n)); if (n.rb) qFoot(c, n, id);
      if (ol) el('div', 'lin-note ed', c).innerHTML = ol.html;
      if (lq) { var lw = el('div', 'lin-tx ed', c); lw.innerHTML = '<div class="ProseMirror">' + (nt.html || '<p>Tap to write</p>') + '</div>'; }
      else if (nt) { if (nt.html) { var nq = el('div', 'lin-note' + (nt.words ? ' ed' : ''), c); nq.innerHTML = nt.html; } }
      else if (o.slide && n.k === 'ab') { el('div', 'lin-pic', c).appendChild(lnPage(n, o.w, o.h)); }
      else if (pmOn(n)) c.appendChild(pmMake(n, path, o.w || 260)); // (3.106.1, #370)
      else if (n.pic.length) { var pics = n.k === 'item' ? n.pic : n.pic.filter(function (it) { return !/^qn:/.test(it.src || '') || eng.linLive(it); }), pc = pics.length && lnPic(pics.length === n.pic.length ? n : { id: n.id + '|n', pic: pics }, o.slide ? o.w : Math.min(o.w || 260, 300), o.slide ? o.h : n.k === 'item' ? 190 : 120); if (pc && n.k === 'ab') { var abg = eng.artboards().filter(function (a) { return a.id === n.id; })[0]; pc.style.background = abg && abg.bg ? window.QNInk.bgCss(abg.bg) : ''; } if (pc) el('div', 'lin-pic', c).appendChild(pc); }
      var ft = '', cnt = lnCount(id), also = T.ups[id].filter(function (u) { return u.id !== lnPar(path); });
      ft += lnKindMk(n); if (rel.how) ft += '<span class="lin-mk how-' + rel.how + '" title="' + (rel.how === 'in' ? 'Inside' : 'Linked') + '">' + lnSvg(LNI[rel.how], 15) + '<span class="hw">' + (rel.how === 'in' ? 'Inside' : 'Linked') + '</span></span>';
      if (LN.fresh === id) ft += '<span class="lin-mk new">New</span>';
      if (n.b && auList(n.b).some(function (q) { return q.f; })) ft += '<button type="button" class="lin-b" data-ln="play" aria-label="Play its recording">\u25b6</button>';
      also.forEach(function (u) { ft += '<button type="button" class="lin-b also" data-ln="also" data-to="' + lnEsc(u.id) + '">also ' + (u.id === LN_TOP ? 'at the top' : 'under ' + lnEsc(lnCut(T.N[u.id], 26))) + ' \u203a</button>'; });
      if (n.k === 'draw') ft += '<span class="lin-mk">Loose lines on the page</span>' + (o.hand ? '<button type="button" class="lin-b cv" data-ln="canvas">' + lnSvg(LNI.pen, 16) + 'Edit on canvas</button>' : '');
      ft += lcFoot(n, lq); // (3.105)
      if (nt && !lq) ft += nt.gone ? '<span class="lin-mk">That note isn\u2019t here (deleted, or not synced yet)</span>' : '<button type="button" class="lin-b" data-ln="note">From ' + lnEsc(nt.title.length > 26 ? nt.title.slice(0, 25) + '\u2026' : nt.title) + ' \u203a</button>';
      var ldq = ldNest(n); if (ldq) ft += '<button type="button" class="lin-b ld" data-ln="places">' + LDI + '<span>In ' + ldq.n + '<span class="hw"> places</span>' + (ldq.own ? ', own words' : '') + '</span></button>'; // (3.101, #362)
      if (n.b && n.b.pt) ft += '<button type="button" class="lin-b ld" data-ln="ptsh">' + (ptAll[n.b.id] ? 'Only the part' : 'Part \u00b7 show all') + '</button>'; // (3.103)
      var ask = n.sp && lnP().spk === 'ask', cin = ask && (T.by[id] || []).length; if (n.k === 'ab' && n.sp) ft += '<button type="button" class="lin-b spo" data-ln="spopen">' + lnSvg(SPIC.big, 15) + 'Open</button>'; // (3.106.1)
      if (cin) ft += '<button type="button" class="lin-b cnt" data-ln="spk" aria-expanded="' + !spkOff(n) + '">' + (spkOff(n) ? 'Show its cards\u00a0\u203a' : 'Hide its cards') + '</button>';
      else if (cnt) ft += '<button type="button" class="lin-b cnt" data-ln="down" aria-label="' + cnt + ' under it">' + cnt + '<span class="hw"> under it</span><span>\u00a0\u203a</span></button>';
      if (n.k !== 'draw') ft += '<span class="lin-end"><button type="button" class="lin-b more" data-ln="more" aria-label="More for this card" aria-haspopup="menu">\u2022\u2022\u2022</button></span>'; // (3.92.1) with its settings button (lnAdds) always at the right, on one line
      if ((T.rel[id] || []).length) el('div', 'lin-rl', c).innerHTML = 'Related ' + T.rel[id].slice(0, 8).map(function (q) { return '<button type="button" class="lin-b" data-ln="rel" data-to="' + lnEsc(q.id) + '">' + lnEsc(lnCut(T.N[q.id], 30)) + '</button>'; }).join('');
      el('div', 'lin-ft', c).innerHTML = ft;
      if (LN.sel && n.k !== 'draw') { var pk0 = !!LN.sel[lnKey(path)]; if (pk0) c.classList.add('picked'); c.setAttribute('role', 'checkbox'); c.setAttribute('aria-checked', String(pk0)); el('span', 'lin-ck' + (pk0 ? ' on' : ''), c).innerHTML = pk0 ? lnSvg(LNI.ok, 18) : ''; return c; }
      if (o.hand && n.k !== 'draw') lnAdds(c);
      return c;
    }
    var LN_PLUS = '<svg class="pl" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.500v13M5.500 12h13"/></svg>';
    function lnAdds(c) { // the four + of the card in hand, and the button for its settings (3.92)
        var rn = lnModel().N[c.dataset.n]; if (rbCan(rn) && !rn.rb && rbP().how !== 'stamp') { var rw = (LN.lg ? LN.lg.mid ? LN.lg.ws[LN.lg.m] : LN.lg.cw : 400) * lnZ(); c.insertAdjacentHTML('beforeend', '<button type="button" class="rb-add' + (rw < 150 ? ' nr ni' : rw < 215 ? ' nr' : '') + '" aria-label="Ribbon" data-ln="rib" title="Ribbon: say what this card is for">' + lnSvg(rw < 150 ? RIC.rib : SPIC.plus, 15) + '<span>Ribbon</span></button>'); } // (3.110)
        var mb = c.querySelector('.lin-ft .more'); var qo = qOpen(c.dataset.n); if (mb) mb.insertAdjacentHTML('beforebegin', (hooks.ask && !qo ? '<button type="button" class="lin-b tosp bri" data-ln="ask" aria-label="Ask" title="Ask: a question about this card">' + lnSvg(QIC.ask, 20) + '<span>Ask</span></button>' : '') + (hooks.bring && !qo ? '<button type="button" class="lin-b tosp bri" data-ln="bring" aria-label="Bring in" title="Bring in: cards of other notes that fit, or a new one">' + lnSvg(BIC, 20) + '<span>Bring in</span></button>' : '') + ((SP || spLast()) && !(SP && !SP.g && (spIsIn(c.dataset.n, SP.ab) || c.dataset.n === SP.ab)) ? '<button type="button" class="lin-b tosp" data-ln="tosp" aria-label="To the space" title="To the space: a linked duplicate, this one stays">' + lnSvg(SPIC.space, 20) + '</button>' + (spP().how === 'ticks' && lnPartOk(lnModel().N[c.dataset.n]) ? '<button type="button" class="lin-b tosp" data-ln="part" aria-label="A part of it to the space" title="A part of it to the space: tick the lines">' + lnSvg(SPIC.part, 20) + '</button>' : '') : '') + '<button type="button" class="lin-b set" data-ln="set" aria-label="Settings of this card" title="Settings of this card" aria-pressed="' + !!LN.cs + '">' + lnSvg(LNI.set, 21) + '</button>');
        var P = lnP(), k = P.ask === 'def' ? '<svg class="kd" viewBox="0 0 32 32" fill="none">' + LNK[P.kind] + '</svg>' : '', b = function (cls, a, t, x) { return '<button type="button" class="lin-add ' + cls + '" data-ln="' + a + '" aria-label="' + t + '" title="' + t + '">' + LN_PLUS + (x || '') + '</button>'; };
        // (3.93, #322) one on each side, all alike: a parent at the left, a card under it at the right; on a card longer than the screen those two stay on it
        c.insertAdjacentHTML('beforeend', '<span class="lin-sd l">' + b('l', 'parent', 'Add a parent') + '</span><span class="lin-sd r">' + b('r' + (k ? ' w' : ''), 'child', 'Add a card under this one', k) + '</span>' + b('t', 'above', 'Add a card above') + b('b', 'below', 'Add a card below'));
    }
    function lnStrip(small) { // the parent, as a strip on top
      var T = lnModel(), par = LN.path.slice(0, -1), p = par[par.length - 1], n = p && T.N[p], up = par.slice(0, -1).map(function (id) { return lnTitle(T.N[id]).slice(0, 24); });
      var s = el('button', 'lin-strip'); s.type = 'button'; s.dataset.ln = 'up'; s.disabled = !n; if (n) s._strip = par.slice();
      s.innerHTML = (n ? lnSvg(LNI.up) : '') + '<span class="tt"><small>' + (n ? lnEsc([lnTitle(null)].concat(up).join(' \u203a ')) + ' \u203a' : 'Top of the note') + '</small><b>' + lnEsc(lnTitle(n || null)) + '</b></span><span class="n">' + ((LN.at || 0) + 1) + ' of ' + T.kids[p || LN_TOP].length + '</span>';
      return s;
    }
    function lnWide() { return lnWw() >= 700; }
    function lnSoon() { // the page changed: draw Lineage again (not while a text is typed in: it shows itself)
      if (!LN) return;
      if (LN.E && boxes.indexOf(LN.E.b) < 0 && !lcGuest(LN.E.b)) { if (LN.E.ro) LN.E.ro.disconnect(); LN.E = null; } // left empty, or undone: gone
      LN.M = null; LN.soon = true; if (LN.E || LN.D || LN.nm || LN.live || LN.pz) { LN.dirty = true; return; } // (3.90) live: a slider of the row under the finger
      cancelAnimationFrame(lnRaf); lnRaf = requestAnimationFrame(function () { if (LN && LN.pz) LN.dirty = true; else if (LN && !LN.E && !LN.D && !LN.live) { if (!lgSame()) lnRender(); else if (LN.seenH !== LN.body.clientHeight && !LN.lg.run) { LN.seenH = LN.body.clientHeight; lgSeen(); } } }); // (3.97.4) the keyboard went: cards for the room it leaves. (3.93) not under two fingers: they would lose what they hold
    }
    function lnRender(moved) {
      cancelAnimationFrame(lnRaf); if (!LN || LN.E) return;
      LN.M = null; LN.dirty = LN.live = false; var T = lnModel(); lnFix(); var bif = biDraft() && BI.el.contains(document.activeElement);
      var P = lnP(), wide = lnWide(), slide = P.look === 'slide', cur = lnCur(), line = !!cur && (P.look === 'line' || P.look === 'mid'), par = LN.path.slice(0, -1), pk = lnPar(), W = lnW(), H = wrap.clientHeight - lnTop(), tops = {}, left = LN.body.scrollLeft, lg0 = LN.lg;
      lgFree(); [].forEach.call(LN.body.querySelectorAll('[data-col]'), function (c) { tops[c.dataset.col] = c.scrollTop; });
      var still = null, sc = !line && !slide && !moved && LN.shown === LN.path.join('/') && LN.body.querySelector('.lin-c.hand'), sq = sc && sc.closest('.lin-col'); // (3.97.4, #347) Cards drawn again, nothing else in hand: that card keeps its place
      if (sq && lnKey(sc._p) === LN.shown && sc.offsetTop < sq.scrollTop + sq.clientHeight && sc.offsetTop + sc.offsetHeight > sq.scrollTop) still = lnStayOf(sc);
      if (sq && LN.held && LN.held.k === LN.shown && !LN.hand1) still = LN.held; // where it was before the browser itself moved the column (the screen got taller), if no finger came since
      LN.el.dataset.look = P.look; LN.el.classList.toggle('wide', wide); LN.el.style.top = lnTop() + 'px'; LN.el.style.right = lnPr() + 'px'; LN.el.style.setProperty('--lin-top', lnTop() + 'px');
      LN.el.classList.toggle('sided', W < lnWw()); LN.el.style.setProperty('--lin-side', lnWw() - W + 'px'); LN.el.style.setProperty('--qn-fs', '17px'); LN.el.style.setProperty('--lin-ln', lnLines() || 1); lgFaint(P); if (!LN.z) lnZoomPut(P.z);
      var pg = pageBg.style.display !== 'none' && stage.classList.contains('on-paper'); LN.el.style.background = pg ? pageBg.style.backgroundColor : ''; if (pg) { LN.el.style.setProperty('--ink', stage.style.getPropertyValue('--ink')); LN.el.style.setProperty('--lin-card', pageBg.style.backgroundColor); LN.el.style.setProperty('--lin-pg', pageBg.style.backgroundColor); } else { LN.el.style.removeProperty('--ink'); LN.el.style.removeProperty('--lin-card'); LN.el.style.removeProperty('--lin-pg'); }
      var f = document.createDocumentFragment();
      function col(key, cls) { var c = el('div', 'lin-col ' + (cls || ''), f); c.dataset.col = key; return c; }
      function sibs(c, o) { (T.kids[pk] || []).forEach(function (k) { if (o.skip && k.id === cur) return; c.appendChild(lnCard(par.concat(k.id), { hand: k.id === cur, dim: o.dim && k.id !== cur, w: o.w })); }); }
      if (!cur) { var e0 = el('div', 'lin-none', f); e0.innerHTML = '<p>Nothing on this page yet.</p><button type="button" class="primary" data-ln="first">+ Add a card</button>'; }
      else if (line) lgBuild(f);
      else if (wide && !slide) { // three columns: the parent's level, this level, what is under the card in hand
        var cw = Math.min(460, (W - 32) / 3 - 26);
        var a = col('p:' + (par.length > 1 ? par[par.length - 2] : LN_TOP), 'par');
        if (par.length) (T.kids[lnPar(par)] || []).forEach(function (k) { a.appendChild(lnCard(par.slice(0, -1).concat(k.id), { dim: k.id !== pk, w: cw - 30 })); });
        else a.appendChild(lnStrip());
        sibs(col('s:' + pk), { w: cw - 30 });
        var b = col('k:' + cur, 'kid'); lnKids(cur).forEach(function (k) { b.appendChild(lnCard(LN.path.concat(k.id), { w: cw - 30 })); });
        if (!lnKids(cur).length) b.innerHTML = '<p class="lin-hint">' + (T.kids[cur].length ? 'Its cards are in the picture. Show its cards, at its foot, lists them here.' : 'Nothing under this card yet: + on its right side adds one.') + '</p>';
      } else if (wide) { // a slide, its siblings to the left, what is under it to the right
        var l = col('s:' + pk, 'side'); sibs(l, { dim: true, skip: true, w: 200 });
        var m = col('h:' + cur, 'mid'), mw = W - 2 * 300 - 90; m.appendChild(lnCard(LN.path, { hand: true, slide: true, w: mw, h: Math.max(180, H - 260) }));
        var r = col('k:' + cur, 'side kid'); lnKids(cur).forEach(function (k) { r.appendChild(lnCard(LN.path.concat(k.id), { w: 200 })); });
      } else if (!slide) { // the phone: one column, the parent on top
        var s1 = col('s:' + pk, 'one'); sibs(s1, { w: W - 70 });
      } else {
        var s2 = col('h:' + cur, 'one'), L = T.kids[pk], i = LN.at;
        var peek = function (q, cls) { if (!q) return; var x = el('button', 'lin-peek ' + cls, s2); x.type = 'button'; x._p = par.concat(q.id); x.dataset.ln = 'go'; x.textContent = lnTitle(T.N[q.id]); };
        peek(L[i - 1], 'pre'); s2.appendChild(lnCard(LN.path, { hand: true, slide: true, w: W - 70, h: Math.max(160, H * 0.46) })); peek(L[i + 1], 'nxt');
        if (lnKids(cur).length) { el('div', 'lin-lab', s2).textContent = 'Under this card'; var rw = el('div', 'lin-row', s2); lnKids(cur).forEach(function (k) { rw.appendChild(lnCard(LN.path.concat(k.id), { w: 150 })); }); }
      }
      if (moved || LN.shown !== LN.path.join('/')) LN.idle = false;
      LN.el.classList.toggle('idle', !!LN.idle);
      if (!line) { LN.lg = null; LN.body.classList.remove('lg', 'md'); }
      LN.body.textContent = ''; LN.body.appendChild(f); pmMark(); if (!line) lnShort(LN.body.querySelectorAll('.lin-c')); lnNav(); lnBar(); if (!line) lnRowPut();
      if (line) { lgShow(moved || LN.shown !== LN.path.join('/'), lg0, tops, left); LN.shown = LN.path.join('/'); }
      else [].forEach.call(LN.body.querySelectorAll('[data-col]'), function (c) { if (tops[c.dataset.col]) c.scrollTop = tops[c.dataset.col]; });
      var key = LN.path.join('/'); if (!line && (moved || still || LN.shown !== key)) {
        LN.shown = key;
        var stay = LN.held = still || LN.stay, see = function () { [].forEach.call(LN.body.querySelectorAll('.lin-c.hand, .par .lin-c:not(.dim)'), function (c) { var q = c.closest('.lin-col'), y = c.offsetTop, h = c.offsetHeight; if (!q) return; if (stay && lnKey(c._p) === stay.k) { lnHold(q, y - stay.y); return; } if (still) return; if (LN.row && c.nextSibling === LN.row) h += Math.min(70, LN.row.offsetHeight + 8) / lnZ(); if (y - 40 < q.scrollTop || h > q.clientHeight - 130 / lnZ()) q.scrollTop = Math.max(0, y - 90); else if (y + h > q.scrollTop + q.clientHeight - 110 / lnZ()) q.scrollTop = Math.min(y - 90, y + h - q.clientHeight + 110 / lnZ()); }); }; see(); var fr = 0, more = function () { if (LN && LN.shown === key && !LN.E && !LN.D && !LN.hand1 && !biDraft()) { see(); if (++fr < 4) requestAnimationFrame(more); } }; LN.hand1 = false; requestAnimationFrame(function () { requestAnimationFrame(more); }); // (3.90) again when the cards above have their true heights: a card far down was left below the screen
      }
      biPut(); if (bif && BI) try { BI.ta.focus({ preventScroll: true }); } catch (x) {} // (3.107)
      clearTimeout(viewTimer); viewTimer = setTimeout(lnSave, 400); lnWatch(); if (MP) mapSoon();
    }

    function lnHold(q, y) { // (3.97.4, #347) Cards: the column scrolled to y; where it has nothing left to scroll, it gets that much room at its end
      q.scrollTop = y; var d = y - q.scrollTop, k = d > 0 ? 'Bottom' : 'Top', v; if (Math.abs(d) < 1) return;
      v = parseFloat(getComputedStyle(q)['padding' + k]) + Math.abs(d) + (d > 0 ? 1 : 0); q.style['padding' + k] = v + 'px'; q.style.setProperty(d > 0 ? '--col-pb' : '--col-pt', v + 'px'); if (d > 0) q.scrollTop = y;
    }

    // ---- Nest: the Lineage look (3.89, #303). One column for each level of the note, every card of that level in it, grouped under
    // its parent's name. The card in hand, its parents and the first card under it (or the one last visited) stand on one line;
    // cards of other branches are faint. A tap moves only what is needed: the columns up or down, and the row of columns sideways.
    // LN.lg: { el: card path -> its element, hs: path -> height, cols, cw, n: columns on the screen, peek, line, pb, an: the movement
    // that runs }. A card is built when it comes near the screen; before that it is an empty box (.lz) of about its height.
    // LN.old: the page changed since the columns were built. _u on a column or the row: it is moved by hand, not by us.
    var LG_MAX = 1500;
    function lgOn() { return !!(LN && LN.lg); }
    function lnKids(id) { var T = lnModel(), K = T.kids[id] || [], n = T.N[id]; return n && n.sp && spkOff(n) ? K.filter(function (k) { return k.how !== 'in'; }) : K; } // (3.106.1) what the columns show under a card: of a space only on request, if so chosen
    function spkOff(n) { return lnP().spk === 'ask' && !(LN && LN.spo && LN.spo[n.id]); }
    function lgWhat() { // everything the columns show, as one flat list: the same list again, nothing to build
      var T = lnModel(), g = lgSize(LN.lg ? LN.lg.cols.length : 1), a = [g.cw, g.H, g.z, g.n, JSON.stringify(lnP()), stage.classList.contains('on-paper') && pageBg.style.backgroundColor, stage.style.getPropertyValue('--ink'), lnTitle(null)];
      eng.artboards().forEach(function (q) { if (q.bg) a.push(q.id, JSON.stringify(q.bg)); });
      Object.keys(T.kids).forEach(function (id) { var n = T.N[id]; a.push(id); T.kids[id].forEach(function (k) { a.push(k.id, k.how); }); (T.rel[id] || []).forEach(function (q) { a.push(q.id, q.lid); }); if (!n) return; a.push(n.k, n.nm, n.st, n.lock, n.gp); if (n.rb) a.push(JSON.stringify(n.rb), qOpen(id) ? 1 : 0); var lq = ldNest(n); a.push(lq ? lq.n : 0); a.push(lq ? lq.own : 0, LN.tick && LN.tick.id === id ? 1 : 0); if (n.b) a.push(bw(n.b), n.b.pt ? ptAll[n.b.id] ? 2 : 1 : 0, n.b.st, n.b.sc, auList(n.b).length, n.b.tb ? JSON.stringify(n.b.tb) : '', n.b.hr ? JSON.stringify(n.b.hr) : ''); n.pic.forEach(function (it) { a.push(it); }); var nt = n.k === 'item' ? lnNoteOf(n) : null, ol = lnOnly(n); if (ol) a.push(ol.html, ol.title); if (nt) a.push(nt.html, nt.title, nt.gone, nt.own ? 1 : 0, nt.left ? 1 : 0, nt.st, nt.sc); a.push(nt && nt.words ? lcCount(nt) : n.b ? lcIn(n.b.id) : 0); });
      a.push(RF ? RF.key : '', lcP().sign, LN.spo ? Object.keys(LN.spo).join() : ''); Object.keys(T.N).forEach(function (id) { var n = T.N[id]; if (pmOn(n)) a.push(pmSig(n)); }); return a; // (3.106.1) pictures: where things stand in them
    }
    function lgSame() {
      if (!lgOn() || LN.old || LN.sel || !LN.lg.what || LN.lg.cols[0] && !LN.lg.cols[0].isConnected) return false; if (!LN.soon) return true;
      var a = lgWhat(), b = LN.lg.what; if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; LN.soon = false; return true;
    }
    function lgTop(H, line) { return Math.max(line - 27, Math.round(H / 2) - 27); } // (3.97.3, #340) the room above the first card, so that it too can be read in the middle of the screen (pb: the same below the last)
    function lgRest(c) { if (!c.scrollTop) c.scrollTop = LN.lg.pt - LN.lg.line + 27; } // a column nothing was brought to: its first card on the line, not below all that room
    // (3.97.4, #347) The keyboard makes the screen shorter, and taller again when it goes. Laid out anew each time, every card moved. So
    // from the moment something is typed in until the keyboard has gone, the columns count with the height from before (LN.hz).
    function lnTall() {
      var H = LN.body.clientHeight, q = LN.hz, z = lnZ(); if (!q) return H;
      if (q.w !== lnWw() || !q.on && H * z > q.h - 80) { LN.hz = null; return H; } return Math.max(H, q.h / z);
    }
    function lnTallOn(on) { if (!LN) return; if (on && (!LN.hz || LN.hz.w !== lnWw())) LN.hz = { w: lnWw(), h: LN.body.clientHeight * lnZ() }; if (LN.hz) LN.hz.on = on; }
    function lgSize(nl) {
      if (lnP().look === 'mid') return lgMidSize(nl);
      var W0 = lnWw(), W = lnW(), sd = W < W0, z = lnZ(), H = lnTall(), wide = lnWide(), full = wide ? (W0 < 1000 ? 2 : W0 < 1700 ? 3 : 4) : nl < 2 || sd || lnP().cols === '1' ? 1 : 2, n = Math.min(nl, full); // (3.92) beside the settings a phone has one column
      var cw = wide ? Math.min(460, Math.floor((W - 28) / full)) : sd ? W - 16 : full === 1 ? W - 70 : Math.floor((W - 16) / 2), line = Math.round(Math.max(56, Math.min(170, H * 0.16)));
      if (z !== 1) { W = W / z; cw = Math.min(cw, Math.floor(W - 16)); n = Math.max(1, Math.min(nl, Math.floor((W - 8) / cw))); } // (3.93, #311) smaller: more columns; the words stay on their lines
      var hp = wide || nl < 2 || z !== 1 && n === nl ? Math.max(8, Math.floor((W - n * cw) / 2)) : 8, pad = Math.max(hp, Math.ceil((W - cw) / 2)); // hp: where the first column rests ((3.97.4, #349) 8 and not 6: the + stand on the frame's line, further out). (3.97.1) pad: the room beside the first and the last column, so that each can be moved to the middle of the screen and stay there
      return { cw: cw, n: n, peek: !wide && !sd && n === 1 && nl > 1 ? 24 : 0, pad: pad, off: pad - hp, mx: Math.max(0, nl * cw + 2 * hp - W), line: line, pt: lgTop(H, line), H: H, pb: Math.max(Math.round(220 / z), H - line - 40), z: z };
    }
    function lgBuild(f) { // the columns, with an empty box for each card
      var T = lnModel(), old = LN.lg, L = [], on = {}, count = 0, last = LN.last = LN.last || {};
      LN.path.forEach(function (id, i) { on[lnKey(LN.path.slice(0, i + 1))] = 1; last[i ? LN.path[i - 1] : LN_TOP] = id; });
      (function walk(k, path) { lnKids(k).forEach(function (q) {
        var p = path.concat(q.id), d = path.length; if (++count > LG_MAX && !on[lnKey(p)]) return; (L[d] = L[d] || []).push(p); if (path.indexOf(q.id) < 0 && d < 60) walk(q.id, p);
      }); })(LN_TOP, []);
      if (old) old.cols.forEach(function (c, d) { // the card that keeps its place in each column: the one on the line, or in the way to the card in hand, else the first one that shows
        var y = c.scrollTop, end = y + c.clientHeight, sees = function (q) { return q && q.isConnected && q.offsetTop < end && q.offsetTop + q.offsetHeight > y + 8; }, q = c._q && old.el[c._q.k], p = old.el[lnKey(LN.path.slice(0, d + 1))], x = LN.path.length > d && sees(p) ? p : sees(q) ? q : [].filter.call(c.querySelectorAll('.lin-c'), sees)[0];
        if (x) (old.at = old.at || [])[d] = { k: lnKey(x._p), y: x.offsetTop - y };
      });
      var g = LN.lg = lgSize(L.length); g.el = {}; g.hs = {}; g.cols = []; g.an = 0;
      if (old && old.cw === g.cw && old.z === g.z && String(old.ws) === String(g.ws)) { g.hs = old.hs; Object.keys(old.el).forEach(function (k) { var c = old.el[k]; if (!c.classList.contains('lz')) g.hs[k] = c.offsetHeight; }); }
      LN.body.classList.add('lg'); lgVars(g);
      el('div', 'lg-pad', f);
      L.forEach(function (ps, d) {
        var c = el('div', 'lin-col', f), cw = el('div', 'lg-w', c), box = null, was = null; c.dataset.col = 'l:' + d; g.cols.push(c);
        ps.forEach(function (p) {
          var up = lnKey(p.slice(0, -1)), n = T.N[p[d]], key = lnKey(p); if (up !== was) { was = up; box = el('div', 'lin-g', cw); el('div', 'lin-gh', box).textContent = lnCut(d ? T.N[p[d - 1]] : null, 60); }
          var x = el('div', 'lin-c lz k-' + n.k, box); x._p = p; x.dataset.n = n.id; lnGpDress(x, p); g.el[key] = x;
          x.style.height = (g.hs[key] || lgEst(g, n, d)) + 'px';
        });
      });
      if (old) old.cols.forEach(function (c, d) { var x = c._g && c._g.querySelector('.lin-c'), up = x && lnKey(x._p.slice(0, -1)), n = g.cols[d]; if (x && n) n._g = [].filter.call(n.querySelectorAll('.lin-g'), function (q) { return lnKey(q.querySelector('.lin-c')._p.slice(0, -1)) === up; })[0]; }); // (3.97.5, #357) the active groups stay so
      el('div', 'lg-pad', f); LN.body.classList.toggle('md', !!g.mid); if (g.mid) lgCols(g);
    }
    function lgEst(g, n, d) { // about how high a card of this column will be, before it is built
      if (g.mid && d !== g.m) { var fs = lgFs(g.ws[d]); return 26 + (n.b ? Math.min(7, Math.ceil(bw(n.b).length * fs * 0.5 / Math.max(40, g.ws[d] - 24))) * fs * 1.5 : n.pic.length ? 60 : 20); }
      if (pmOn(n)) { var pb = pmBox(n); return 110 + (pb ? (g.cw - 60) / pmRatio(pb) : 0); }
      return Math.min(lnLines() && n.b && !lnOp[n.id] ? 64 + lnLines() * 26 : 1600, 64 + (n.b ? Math.ceil(bw(n.b).length * 8.2 / Math.max(80, g.cw - 48)) * 23 : n.pic.length ? 120 : 20));
    }
    function lgX(a) { var g = LN.lg; return g.off + Math.max(0, Math.min(g.mx, a * g.cw - g.peek)); } // (3.97.1) how far the row of columns is scrolled when column a is the first one and all stand in their places
    function lgVars(g) { [['cw', g.cw], ['line', g.line], ['pt', g.pt], ['pb', g.pb], ['pad', g.pad], ['sp', 8 + g.peek]].forEach(function (q) { LN.body.style.setProperty('--lg-' + q[0], q[1] + 'px'); }); }
    function lgFill(c, many) { // the real card in place of its empty box (many: one of several, the caller makes them short)
      var key = lnKey(c._p), n = lnCard(c._p, { hand: key === lnKey(LN.path), w: LN.lg.cw - 60 }); if (c.classList.contains('off')) n.classList.add('off'); c.replaceWith(n); LN.lg.el[key] = n; if (many !== true) lnShort([n]); return n;
    }
    function lgNear(c, y, more) { // more: how far beyond the screen (400)
      // builds the cards on the screen and a little beyond (or those round the place the column goes to)
      for (var turn = 0; turn < 4; turn++) {
        var z = c.querySelectorAll('.lin-c.lz'), mr = more === undefined ? 400 : more, top = (y === undefined ? c.scrollTop : y) - mr, end = top + 2 * mr + c.clientHeight, L = [];
        for (var i = 0; i < z.length; i++) { var a = z[i].offsetTop; if (a > end) break; if (a + z[i].offsetHeight >= top) L.push(z[i]); }
        if (!L.length) break; lnShort(L.map(function (x) { return lgFill(x, true); }));
        var q = !LN.lg.run && !c._u && c._q; if (q && LN.lg.el[q.k] && LN.lg.el[q.k].closest('.lin-col') === c) c.scrollTop = lgTo(q); // their true heights: the card on the line stays there (under a finger the browser sees to that)
      }
    }
    function lgSeen() { var B = LN.body, x = B.scrollLeft, md = !!LN.lg.mid; B.classList.toggle('at0', md || x < 2); B.classList.toggle('at1', md || x > B.scrollWidth - B.clientWidth - 2); LN.lg.cols.forEach(function (c) { if (c.offsetLeft < x + 2 * B.clientWidth && c.offsetLeft + c.offsetWidth > x - B.clientWidth) lgNear(c); }); }
    function lgHand() { // the frame and the three + go to the card in hand; what is not in its line gets faint
      var g = LN.lg, key = lnKey(LN.path), up = lnKey(LN.path.slice(0, -1)), last = LN.last = LN.last || {}; lgHere(null);
      LN.path.forEach(function (id, i) { last[i ? LN.path[i - 1] : LN_TOP] = id; });
      [].forEach.call(LN.body.querySelectorAll('.lin-c.hand'), function (c) { if (lnKey(c._p) === key) return; if (c.dataset.n === LN_DRAW) { lgFill(c).classList.remove('hand'); return; } c.classList.remove('hand'); [].forEach.call(c.querySelectorAll('.lin-sd, .lin-add, .lin-b.set, .lin-b.tosp'), function (b) { b.remove(); }); });
      var h = g.el[key]; var hc = h && h.closest('.lin-col'); g.cols.forEach(function (c) { c.classList.toggle('hc', c === hc); }); if (h) hc._g = h.parentNode; [].forEach.call(LN.body.querySelectorAll('.lin-g.fg'), function (q) { q.classList.remove('fg'); }); if (h) h.parentNode.classList.add('fg'); /* (3.100, #355) the group of the card in focus */ if (h && !h.classList.contains('hand')) { if (h.classList.contains('lz') || h.dataset.n === LN_DRAW) lgFill(h); else { h.classList.add('hand'); lnAdds(h); } }
      Object.keys(g.el).forEach(function (k) { var c = g.el[k]; c.classList.toggle('off', !(k === key || key.indexOf(k + '/') === 0 || k.indexOf(key + '/') === 0 || lnKey(c._p.slice(0, -1)) === up)); });
      [].forEach.call(LN.body.querySelectorAll('.lin-g'), function (q) { q.classList.toggle('off', !q.querySelector('.lin-c:not(.off)')); });
      lnRowPut(); biEnds(); pmMark();
    }
    function lgGoals(skip) { // which card of each column stands on the line
      var g = LN.lg, T = lnModel(), p = LN.path.slice(), out = [];
      while (p.length < g.cols.length) { var id = p[p.length - 1], K = lnKids(id), w = LN.last && LN.last[id], q = K.filter(function (k) { return k.id === w; })[0] || K[0]; if (!q || p.indexOf(id) < p.length - 1) break; p.push(q.id); }
      p.forEach(function (id, d) { var k = lnKey(p.slice(0, d + 1)); if (g.cols[d] && g.cols[d] !== skip && g.el[k]) out.push({ c: g.cols[d], k: k }); }); return out;
    }
    function lgTo(q) { var c = LN.lg.up === q.k && q.c, L = c && c.querySelectorAll('.lin-g'); if (c && L.length) return lgRange(c, LN.lg.el[q.k].parentNode, { gs: L, bot: (lnFoot() + (LN.el.classList.contains('low') ? 66 : 4)) / lnZ() })[3]; // (3.97) pulled back over the end: the last card of the group before
      return Math.max(0, LN.lg.el[q.k].offsetTop - (LN.lg.stayY == null ? LN.lg.line : LN.lg.stayY)); }
    // (3.92.1, #318) A tapped card stays where it is: the next tap, to type, lands where it was aimed. Its column doesn't move; its
    // parent and what is under it come beside it, and the columns move sideways only when the card or what is under it isn't on the screen.
    function lnStayOf(c) { var q = c.closest('.lin-col'); return q ? { k: lnKey(c._p), y: c.offsetTop - q.scrollTop } : null; }
    function lgStay() { var g = LN.lg, s = LN.stay, c = s && g.el[s.k]; return c ? c.closest('.lin-col') : null; }
    function lgStaySide(q) {
      if (LN.lg.mid) return 0; // (3.96) Middle: the card tapped comes to the middle (lgRun), at the height where it is
      var g = LN.lg, B = LN.body, x = B.scrollLeft, i = g.cols.indexOf(q), on = function (c) { var e = c && c.classList.contains('hc') ? (c.offsetWidth - g.cw) / 2 : 0; return !!c && c.offsetLeft + e >= x - 4 && c.offsetLeft + c.offsetWidth - e <= x + B.clientWidth + 4; }; // (.hc is a little wider: room for its + at the sides)
      // (3.93.3, #333) columns left between their places were put there by hand: a tap on a card in full view leaves them there
      var byHand = Math.abs(x - lgX(lgAt(x))) > 6;
      return on(q) && (byHand || g.n === 1 || !lnKids(lnCur()).length || on(g.cols[i + 1])) ? null : lgSideTo();
    }
    function lgSideTo() { // only the card in hand, and what is under it beside it; with nothing under it, its parent beside it
      if (LN.lg.mid) return 0;
      var g = LN.lg, d = LN.path.length - 1, B = LN.body, a = g.n === 1 ? d : lnKids(lnCur()).length && LN.path.indexOf(lnCur()) === d ? d - g.n + 2 : d - g.n + 1;
      a = Math.max(0, Math.min(g.cols.length - g.n, a)); return Math.max(0, Math.min(B.scrollWidth - B.clientWidth, lgX(a)));
    }
    function lnStill() { return document.documentElement.dataset.motion === 'off' || !!window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }
    function lgRun(qs, side, ms) { // moves the columns (and the row of columns, side) to their places
      var g = LN.lg, B = LN.body, dx = 0; cancelAnimationFrame(g.an); if (lnStill()) ms = 0; lgFree();
      if (g.mid) { if (side !== null) lgMidTo(LN.idle ? g.m : LN.path.length - 1, ms); side = null; } else if (side !== null) { dx = side - B.scrollLeft; g.a = lgAt(side); }
      var t0 = performance.now();
      g.stayY = LN.stay && lgStay() ? Math.max(g.line, Math.min(LN.stay.y, g.H * 0.5)) : null; if (g.stayY != null) lgStay()._q = null; // (3.97.4) its column keeps its place, whatever was on the line before
      B._u = false; g.cols.forEach(function (c) { c._u = false; }); g.run = true;
      qs.forEach(function (q) { q.c._g = LN.lg.el[q.k].parentNode; lgNear(q.c, lgTo(q)); var far = q.c.clientHeight * 1.4; q.d = Math.max(-far, Math.min(far, lgTo(q) - q.c.scrollTop)); }); // from far away only the last part is shown
      if (Math.abs(dx) > 1) B.style.scrollSnapType = 'none'; else dx = 0;
      g.end = function () { ms = 0; cancelAnimationFrame(g.an); step(t0); };
      function step(t) {
        if (!LN || LN.lg !== g) return; var k = ms ? Math.max(0, Math.min(1, (t - t0) / ms)) : 1, e = Math.pow(1 - k, 3);
        qs.forEach(function (q) { if (q.c._u) return; q.y = lgTo(q) - q.d * e; }); qs.forEach(function (q) { if (!q.c._u) q.c.scrollTop = q.y; });
        if (dx && !B._u) B.scrollLeft = side - dx * e;
        if (k < 1) { g.an = requestAnimationFrame(step); return; }
        g.an = 0; g.run = false; g.end = null; B.style.scrollSnapType = ''; qs.forEach(function (q) { if (!q.c._u) { q.c._q = q; q.c.scrollTop = lgTo(q); } }); lgSeen();
      }
      step(t0);
    }
    function lgEnd() { if (lgOn() && LN.lg.end) LN.lg.end(); }
    function lgShow(moved, old, tops, left) { // after the columns were built again
      LN.lg.what = lgWhat(); LN.soon = false; LN.lg.cols.forEach(lgRest);
      var g = LN.lg, same = old && old.cw === g.cw && old.z === g.z && !old.mid === !g.mid && (!g.mid || old.m === g.m) && (LN.idle || Math.abs(old.H - g.H) < 80); lgHand(); // nothing in hand: the columns stay, also when the keyboard goes
      if (same) { g.cols.forEach(function (c, d) { var w = old.at && old.at[d], y = function () { return w && g.el[w.k] ? Math.max(0, g.el[w.k].offsetTop - w.y) : tops[c.dataset.col] || c.scrollTop; }; lgNear(c, y()); c.scrollTop = y(); lgNear(c); c.scrollTop = y(); }); LN.body.style.scrollSnapType = 'none'; LN.body.scrollLeft = left = g.mid ? lgLeft(g) : left; g.a = lgAt(left); if (!moved && (!old.run || LN.idle)) { LN.body.style.scrollSnapType = ''; LN.old = false; return; } }
      LN.old = false; var st = same && LN.stay && lgStay(); if (!st) LN.stay = null; else st.scrollTop = Math.max(0, g.el[LN.stay.k].offsetTop - LN.stay.y); lgRun(lgGoals(st), st ? lgStaySide(st) : lgSideTo(), same ? 320 : 0);
    }
    function lgGo(o) { // to the card in hand without building anything again; false if that is needed
      if (!lgOn() || LN.old || LN.E || LN.soon && !LN.sel && !lgSame() || !!LN.lg.mid !== (lnP().look === 'mid') || lnP().look === 'cards' || !LN.lg.el[lnKey(LN.path)]) return false; o = o || {}; if (!o.up) LN.lg.up = null;
      if (!o.keep) { LN.idle = false; LN.el.classList.remove('idle'); } lnFix(); lgHand(); LN.shown = lnKey(LN.path); lnNav();
      var st = LN.stay && lgStay(); if (st) st.scrollTop = Math.max(0, LN.lg.el[LN.stay.k].offsetTop - LN.stay.y); if (!o.wait) lgRun(lgGoals(o.skip || st), o.side === false ? null : st ? lgStaySide(st) : lgSideTo(), LN.peek ? 160 : 320);
      clearTimeout(viewTimer); viewTimer = setTimeout(lnSave, 400); lnWatch(); if (MP) mapSoon(); return true;
    }
    // (3.97.5, #357) The group that is the active one in this column, with the stop on: the one moved last, while any of it shows. The
    // card on the line, the group at full strength and the elastic all go by it, so a group next to it comes only by a pull.
    function lgShows(c, q) { return !!q && c.contains(q) && q.offsetTop + q.offsetHeight > c.scrollTop + 24 && q.firstChild.offsetTop < c.scrollTop + c.clientHeight - 24; }
    function lgGroup(c) { return +lnP().stop && lgShows(c, c._g) ? c._g : null; }
    function lgOnLine(c, own) { // the card of this column that stands on the line now (own: among those of the active group)
      var y = c.scrollTop + LN.lg.line + 26, best = null, bd = Infinity; [].forEach.call((own && lgGroup(c) || c).querySelectorAll('.lin-c'), function (x) { if (x.classList.contains('loop')) return; var a = x.offsetTop, d = Math.max(a - y, 0, y - a - x.offsetHeight); if (d < bd) { bd = d; best = x; } }); return best;
    }
    function lgBusy() { return !LN || !LN.lg || LN.E || biDraft() || LN.D || LN.sel || LN.pop || LN.nm; }
    // (3.97.3, #344 to #346) A finger that only taps moves nothing, but the stop at the end (lgArm) cuts the column under it, and that
    // comes as a scroll too: it took the card on the line in hand, and the + under the finger was gone. c._y0: where the column was
    // when the finger came down (null: a wheel, every scroll counts).
    function lgPos(c) { return c.scrollTop + (c._a ? c._a.off : 0); }
    function lgMoved(c) { return !c._u || c._y0 == null || Math.abs(lgPos(c) - c._y0) > 2 ? (c._y0 = null, true) : false; }
    function lgScrolled(c) { // a column moved by hand: near cards get built; with "While I scroll" the card on the line is taken in hand
      if (!lgOn()) return; var by = lgMoved(c); if (c._a) lgKeep(c); else if (!LN.lg.run) lgNear(c); if (!by) { c._y0 = lgPos(c); return; } lgPull(c); if (!c._u || lnP().follow !== 'scroll' || lgBusy() || LN.old || LN.pz || LN.pzT > Date.now()) return;
      var x = lgOnLine(c, true); if (x && lnKey(x._p) !== lnKey(LN.path)) { LN.path = x._p.slice(); lnIdle(); LN.peek = true; c._f = true; if (!lgGo({ keep: true, wait: true })) { LN.peek = false; lnRender(); return; } }
      clearTimeout(LN.lgT); LN.lgT = setTimeout(function () { if (!c._f || lgBusy() || !c.isConnected) return; c._f = false; LN.peek = false; if (!lgGo({ keep: true, skip: c, side: false })) lnRender(); }, 140); // it stands still: the other columns follow
    }
    function lgAt(x) { var g = LN.lg; return g.mid ? g.m : Math.max(0, Math.min(g.cols.length - g.n, Math.round((x - g.off + g.peek) / g.cw))); } // the first column on the screen
    // (3.91.1, #305) Only a tap picks a card. Swiped to other columns: nothing in hand, and everything stays where it is.
    function lgSwiped() {
      var g = LN && LN.lg, B = LN && LN.body; if (!g || !B._u || LN.D || LN.sel || LN.pop || LN.nm || LN.old && !LN.E) return; B._u = false;
      var a = lgAt(B.scrollLeft); if (a === g.a) return; g.a = a; // back on the same columns: nothing changes
      if (LN.E) { var q = LN.E.e.ed.state.selection; LN.resume = { id: LN.E.id, from: q.from, to: q.to }; lnEditEnd(true); } // the words are saved, the keyboard goes
      lnIdle(); LN.fresh = null;
    }
    function lnIdle() { LN.idle = true; LN.el.classList.add('idle'); }
    function lgWatch(B) {
      B.parentNode.addEventListener('focusin', function (e) { if (e.target.closest('input:not([type=checkbox]):not([type=range]), textarea, [contenteditable=true]')) lnTallOn(true); }); B.parentNode.addEventListener('focusout', function () { lnTallOn(false); });
      var raf = 0, L = [], sw = 0;
      ['pointerdown', 'wheel'].forEach(function (k) { B.addEventListener(k, function (e) { if (LN) LN.hand1 = true; if (!lgOn()) return; var c = e.target.closest('.lin-col'); if (c) { c._u = true; c._y0 = k === 'wheel' ? null : lgPos(c); } B._u = true; }, { capture: true, passive: true }); });
      B.addEventListener('scroll', function (e) {
        if (!lgOn() || e.target._pic) return; var t = e.target; if (t === B && // (_pic: a feedback picture is being made, bug.js)
          !('onscrollend' in window)) { clearTimeout(sw); sw = setTimeout(lgSwiped, 160); }
        if (L.indexOf(t) < 0) L.push(t); if (!raf) raf = requestAnimationFrame(function () { raf = 0; var q = L; L = []; if (lgOn()) q.forEach(function (c) { if (c === B) { if (!LN.lg.run) lgSeen(); } else if (c.isConnected && c.classList.contains('lin-col')) lgScrolled(c); }); });
      }, { capture: true, passive: true });
      B.addEventListener('scrollend', function (e) { if (e.target === B && !B._pic) lgSwiped(); });
      B.addEventListener('touchstart', function (e) { var c = lgOn() && e.target.closest('.lin-col'); if (!c) return; c._gv = false; if (e.touches.length > 1) { lgFree(); return; } lgArm(c, e.touches[0]); c._f1 = true; }, { capture: true, passive: true });
      ['touchend', 'touchcancel'].forEach(function (k) { B.addEventListener(k, function (e) { var c = lgOn() && e.target.closest('.lin-col'); if (!c || e.touches.length) return; c._f1 = c._gv = false; if (c._a && c._a.pull) lgBack(c); else if (c._a && !c._a.mv) lgFree(c); else lgLater(c); }, { capture: true, passive: true }); });
      B.addEventListener('touchmove', lgTug, { passive: false });
      var wx = 0, wq = 0; B.addEventListener('wheel', function (e) {
        if (!lgOn() || e.ctrlKey) return; var t = Date.now(); if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) { lgFree(); var wc = e.target.closest('.lin-col'); if (wc) wc._g = null; return; } // (the stop is for fingers and the pen: a wheel's steps would never get past it)
        if (!LN.lg.mid || t < wq) return; wx += e.deltaX; if (Math.abs(wx) > 60) { lgMidSwipe(wx > 0 ? 1 : -1); wx = 0; wq = t + 500; } // a trackpad's swipe sideways: one level
      }, { capture: true, passive: true });
    }

    // ---- Nest: the Middle look (3.96, #327). The Lineage look's columns, with one wide column in the middle and the levels before and
    // after it small at the edges. The columns on the screen fill it exactly; g.m is the one in the middle (LN.mid keeps it while the
    // columns are built again), g.ws the width of each. Nothing scrolls sideways by itself: a swipe, or a card taken in hand, brings
    // another column to the middle (lgMidTo): laid out at once in the new widths, then slid there from the old places.
    // lnP(): mw 'one' (mm: the main column's percent, one level at each side) or 'each' (mb, ma: levels before and after; msh: the
    // share of each, { '-1': 22, '0': 52, '1': 22 }).
    var LG_MINW = 62;
    function lgMain() { var v = +lnP().mm; return v ? Math.max(40, Math.min(86, v)) : lnWide() ? 46 : 58; }
    function lgShare(k, P) { var v = P.msh && +P.msh[k]; return v > 0 ? v : k === 0 ? 52 : Math.abs(k) === 1 ? 22 : 14; }
    function lgLevs(P) { var o = []; for (var k = -Math.max(0, Math.min(3, +P.mb || 0)); k <= Math.max(0, Math.min(3, +P.ma || 0)); k++) o.push(k); return o; }
    function lgFs(w) { return w >= 300 ? 15 : w >= 210 ? 14 : w >= 140 ? 13 : w >= 105 ? 12 : 11; } // the letters of a side column
    function lgMidSize(nl) {
      var P = lnP(), z = lnZ(), W = lnW() / z, H = lnTall(), m = Math.max(0, Math.min(nl - 1, LN.mid == null ? LN.path.length - 1 : LN.mid)), s = {}, sum = 0, line = Math.round(Math.max(56, Math.min(170, H * 0.16)));
      if (nl < 2 || lnW() < lnWw() && !lnWide()) s[m] = 1; // beside the settings a phone has one column
      else if (P.mw === 'each') lgLevs(P).forEach(function (k) { if (m + k >= 0 && m + k < nl) s[m + k] = lgShare(k, P); });
      else { var a = lgMain() / 100, sd = (m > 0) + (m < nl - 1); s[m] = a; if (m > 0) s[m - 1] = (1 - a) / sd; if (m < nl - 1) s[m + 1] = (1 - a) / sd; }
      var ds = Object.keys(s).map(Number).sort(function (p, q) { return p - q; }), a0 = ds[0], a1 = ds[ds.length - 1], ws = [], x = 0; ds.forEach(function (d) { sum += s[d]; });
      ds.forEach(function (d) { ws[d] = Math.floor(W * s[d] / sum); x += ws[d]; }); ws[m] += Math.floor(W - x);
      for (var i = 0; i < nl; i++) if (ws[i] === undefined) ws[i] = Math.min(ws[i < a0 ? a0 : a1], Math.round(W * 0.4)); // off the screen
      return { mid: true, m: m, ws: ws, a0: a0, cw: ws[m], n: ds.length, peek: 0, pad: nl < 2 ? 0 : Math.ceil(W / 2), tot: ws.reduce(function (a, b) { return a + b; }, 0), w: W, line: line, pt: lgTop(H, line), H: H, pb: Math.max(Math.round(220 / z), H - line - 40), z: z };
    }
    function lgLeft(g) { return g.pad + g.ws.slice(0, g.a0).reduce(function (a, b) { return a + b; }, 0) - lgShift(g); }
    // (3.97.1) The first level's column stands at the left edge, the last one's at the right. Moved by hand, each goes as far as the
    // middle of the screen and stays there (LN.sh: how far to the right, for which column) until another column is the wide one.
    function lgShift(g, v) {
      var R = Math.max(0, (g.w - g.ws[g.m]) / 2), lo = g.m === g.cols.length - 1 && g.m ? -R : 0, hi = g.m === 0 && g.cols.length > 1 ? R : 0; if (v !== undefined) LN.sh = { m: g.m, v: v };
      return LN.sh && LN.sh.m === g.m ? Math.max(lo, Math.min(hi, LN.sh.v)) : 0;
    }
    function lgCols(g) { // each column its width and its letters
      var N = lnModel().N; g.cols.forEach(function (c, d) {
        var on = d === g.m, w = g.ws[d]; c.classList.toggle('e0', on && d === g.a0); c.classList.toggle('e1', on && d === g.a0 + g.n - 1); if (c._w === w && c._on === on) return; c._w = w; c._on = on; c.style.flexBasis = w + 'px'; c.classList.toggle('mm', on); c.classList.toggle('sd', !on);
        if (on) { c.style.removeProperty('--qn-fs'); c.style.fontSize = ''; } else { c.style.setProperty('--qn-fs', lgFs(w) + 'px'); c.style.fontSize = lgFs(w) + 'px'; }
        if (c.isConnected) [].forEach.call(c.querySelectorAll('.lin-c.lz'), function (x) { var n = N[x.dataset.n]; if (n) x.style.height = lgEst(g, n, d) + 'px'; });
      });
    }
    function lgLay(m) { // the columns in new widths; in each one the card on the line (or the one just tapped) keeps its place
      var g = LN.lg, B = LN.body, S = LN.stay && g.el[LN.stay.k];
      var an = g.cols.map(function (c) { var x = S && c.contains(S) ? S : lgOnLine(c); return x && { k: lnKey(x._p), y: x === S ? LN.stay.y : x.offsetTop - c.scrollTop, h: x.offsetHeight, s: x === S }; });
      LN.mid = m; var q = lgSize(g.cols.length); Object.keys(q).forEach(function (k) { g[k] = q[k]; }); g.hs = {}; g.a = g.m; lgVars(g); lgCols(g); B.scrollLeft = lgLeft(g);
      var mc = g.cols[g.m], L = mc.querySelectorAll('.lin-c:not(.lz)'); if (L.length) lnShort(L);
      g.cols.forEach(function (c, d) {
        var a = an[d]; if (!a) return; c._q = null; c._u = false; var see = d >= g.a0 && d < g.a0 + g.n, y = function () { var e = g.el[a.k]; return Math.max(0, e.offsetTop - (a.s || a.y > g.line - 40 ? a.y : g.line - (g.line - a.y) * Math.min(1, e.offsetHeight / Math.max(1, a.h)))); }; // read halfway: still halfway
        if (see) lgNear(c, y(), 60); c.scrollTop = y();
      });
      if (!LN.old && !LN.soon && g.what) g.what = lgWhat();
    }
    function lgMidTo(m, ms) { // this column to the middle
      var g = LN.lg, B = LN.body, x = B.scrollLeft; m = Math.max(0, Math.min(g.cols.length - 1, m)); if (m === g.m && Math.abs(x - lgLeft(g)) < 1) { LN.mid = m; return; }
      var W = B.clientWidth, was = ms && g.cols.map(function (c) { return { x: c.offsetLeft - x, w: c.offsetWidth }; }); if (m !== g.m) lgLay(m); else B.scrollLeft = lgLeft(g);
      if (!was) return; x = B.scrollLeft; g.cols.forEach(function (c, d) {
        var a = was[d], bx = c.offsetLeft - x, bw = c.offsetWidth; if (c._an) { c._an.cancel(); c._an = null; } if (!c.animate || a.x === bx && a.w === bw || (a.x + a.w <= 0 || a.x >= W) && (bx + bw <= 0 || bx >= W)) return;
        var q = c._an = c.animate([{ transform: 'translateX(' + (a.x - bx) + 'px) scale(' + Math.max(0.4, Math.min(2.4, a.w / bw)) + ')' }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(.2,.8,.3,1)' }); q.onfinish = function () { if (c._an === q) c._an = null; };
      });
    }
    function lgMidSwipe(d) { // one level on or back; as in the Lineage look a swipe picks nothing
      if (!lgOn() || !LN.lg.mid) return; lgEnd(); var g = LN.lg, m = Math.max(0, Math.min(g.cols.length - 1, g.m + d)), ms = lnStill() ? 0 : 260; lgFree(); if (m === g.m) { lgMidTo(m, ms); return; }
      if (LN.E) { var q = LN.E.e.ed.state.selection; LN.resume = { id: LN.E.id, from: q.from, to: q.to }; lnEditEnd(true); } if (biDraft()) biOff();
      lnIdle(); LN.fresh = null; LN.stay = null; lgMidTo(m, ms); lgSeen(); lgHere(g.cols[m]);
    }
    function lgHere(c) { // the group you moved to by hand shows at full strength, though nothing in it is picked
      if (!LN || !LN.lg) return; var x = c && lgOnLine(c, true), q = x && x.parentNode; if (q && !c._a) c._g = q; [].forEach.call(LN.body.querySelectorAll('.lin-g.here'), function (e) { if (e !== q) e.classList.remove('here'); }); if (q) q.classList.add('here');
    }
    function lgFaint(P) { ['fc', 'ff', 'fl'].forEach(function (k) { LN.el.classList.toggle(k, !!+P[k]); }); LN.el.style.setProperty('--lg-ff', 1 - Math.max(5, Math.min(90, +P.ffv || 40)) / 100); LN.el.style.setProperty('--lg-fl', Math.max(1, Math.min(8, +P.flv || 3))); /* (3.100, #355, #356) */ LN.el.style.setProperty('--lg-fo', 1 - Math.max(0, Math.min(90, +P.fa || 0)) / 100); LN.el.style.setProperty('--lg-bk', +P.bk ? 1 - Math.max(0, Math.min(35, +P.bk)) / 100 : 'none'); } // (3.96, #329)

    // ---- Nest: the stop at the end of a group (3.96, #326, made anew in 3.97; lnP().stop, in both looks with columns).
    // A swipe scrolls between the first and the last card of a group, and no further: while a finger moves a column, everything in
    // it (.lg-w) is moved up and cut to that group, so the browser itself has nothing more to scroll and a flick ends there too.
    // A swipe that begins at the end and goes on outwards is an elastic (lgTug): it gives less and less; pulled lnP().pl far it
    // gives way (lgGive), and the next parent and its cards are the active ones. Let go before that, it springs back.
    // c._a: { gs, i: the group, lo, hi: its ends, off: how far .lg-w is moved up, dl, dh: how far outside the column stood, dn, up: may be pulled }.
    function lgArm(c, t) {
      if (!+lnP().stop || LN.E || LN.D || LN.pz || biDraft()) return; if (LN.lg.run) lgEnd(); lgFree(c); LN.lg.up = null; var y = c.scrollTop, gs = [].slice.call(c.querySelectorAll('.lin-g'));
      if (!c._g || !c.contains(c._g)) c._g = gs.filter(function (q) { return !q.classList.contains('off') && lgShows(c, q); })[0]; // (3.97.5) not known yet: the one at full strength
      var a = { gs: gs, i: 0, off: 0, bot: (lnFoot() + (LN.el.classList.contains('low') ? 66 : 4)) / lnZ() }, bd = Infinity; if (!gs.length) return;
      gs.forEach(function (q, k) { var r = lgRange(c, q, a), d = q === c._g && (y > r[0] - 3 && y < r[1] + 3 || lgShows(c, q)) ? -1 : Math.max(r[2] - y, 0, y - r[3]); if (d < bd) { bd = d; a.i = k; a.dl = Math.max(0, r[0] - y); a.dh = Math.max(0, y - r[1]); } }); // c._g: the group moved last; it stays the one while its cards can be where they are, or (3.97.4, #348) while any of it shows: its last card, just put there or taken in hand, may stand higher than a finger could bring it
      c._g = gs[a.i];
      c._a = a; lgCap(c, y); c.classList.add('arm'); a.x = t.clientX; a.y = t.clientY; a.dn = y >= a.hi - 3 && !!gs[a.i + 1]; a.up = y <= a.lo + 3 && !!gs[a.i - 1];
    }
    function lgRange(c, q, a) { // the first and last place of a group, as if nothing was moved or cut
      var o = a.off || 0, H = c.clientHeight, z = a.gs[a.gs.length - 1], mx = Math.max(0, z.offsetTop + o + z.offsetHeight + LN.lg.pb - H), cut = function (v) { return Math.max(0, Math.min(mx, v)); }, top = q.firstChild.offsetTop + o, end = q.offsetTop + o + q.offsetHeight - H, lo = cut(top - LN.lg.line + 27), hi = Math.max(lo, cut(end + a.bot));
      return [Math.min(lo, cut(top - LN.lg.pt)), Math.max(hi, cut(end + H / 2), cut((q.lastChild.className === 'lin-bie' ? q.lastChild.previousSibling : q.lastChild).offsetTop + o - LN.lg.line)), lo, hi]; // (3.97.5, #356) and the last card always as far as the line, so that what is under it shows; (3.97.3, #340) the first card comes down to the middle of the screen and the last one up to it; then where the group rests by itself
    }
    function lgCap(c, y) { var a = c._a, r = lgRange(c, a.gs[a.i], a), w = c.firstChild; a.lo = Math.max(0, r[0] - a.dl); a.hi = r[1] + a.dh; a.off = a.lo; w.style.marginTop = -a.lo + 'px'; w.style.height = a.hi + c.clientHeight + 'px'; if (y !== undefined) c.scrollTop = y - a.lo; }
    function lgKeep(c) { // cards get built while a finger moves the column: other heights, and nothing on the screen moves
      if (c._a.pull || !c.querySelector('.lin-c.lz')) return; var top = c.scrollTop, x = [].filter.call(c.querySelectorAll('.lin-c:not(.lz)'), function (q) { return q.offsetTop + q.offsetHeight > top + 8; })[0], y = x && x.offsetTop - top, n = c.querySelectorAll('.lz').length;
      lgNear(c); if (n === c.querySelectorAll('.lz').length) return; lgCap(c); if (x && x.isConnected && Math.abs(x.offsetTop - c.scrollTop - y) > 0.5) c.scrollTop = x.offsetTop - y;
    }
    function lgFree(c) { // as it was: all groups there, at the same place on the screen
      if (!LN || !LN.lg) return; (c ? [c] : LN.lg.cols).forEach(function (q) { var a = q._a, w = q.firstChild; if (!a) return; var y = q.scrollTop + a.off; q._a = null; q.classList.remove('arm'); w.style.cssText = ''; q.scrollTop = y; if (LN.pull) LN.pull.className = 'lin-pull'; });
    }
    function lgTug(e) { // a finger pulls at the end of a group
      var c = lgOn() && e.target.closest('.lin-col'), a = c && c._a; if (!c) return; if (c._gv) { if (e.cancelable) e.preventDefault(); return; } if (!a || a.pull === 0 || e.touches.length > 1 || LN.D) return;
      var t = e.touches[0], dx = t.clientX - a.x, dy = t.clientY - a.y, w = c.firstChild, z = lnZ(); if (a.pull === undefined) { if (!dx && !dy) return; a.pull = Math.abs(dy) > Math.abs(dx) && e.cancelable && (dy < 0 ? a.dn : a.up) ? (dy < 0 ? 1 : -1) : 0; if (!a.pull) return; a.y = t.clientY; dy = 0; w.style.height = ''; w.style.transition = 'none'; }
      e.preventDefault(); var pl = +lnP().pl || 60, o = Math.max(0, -dy * a.pull), b = pl * 0.6 * (1 - Math.exp(-o / pl)), dn = a.pull > 0, q = a.gs[a.i + a.pull], P = LN.pull || (LN.pull = el('div', 'lin-pull', LN.el));
      if (o >= pl) { lgGive(c, q, dn, b / z); return; }
      w.style.transform = 'translateY(' + -a.pull * b / z + 'px)'; if (!P.isConnected) LN.el.appendChild(P); var r = c.getBoundingClientRect(), R = LN.el.getBoundingClientRect(); P.textContent = (dn ? '\u2193 ' : '\u2191 ') + q.firstChild.textContent; P.className = 'lin-pull' + (o > 4 ? ' on' : '');
      P.style.cssText = '--k:' + Math.min(1, o / pl) + ';left:' + Math.max(110, Math.min(R.width - 110, r.left - R.left + r.width / 2)) + 'px;' + (dn ? 'bottom:' + a.bot * z + 'px' : 'top:' + (Math.max(0, r.top - R.top) + 8) + 'px');
    }
    function lgGive(c, q, dn, b) { // it gives way: the next (or the last) group glides in and is the active one, with its parent beside it; nothing in it is picked
      var L = q.querySelectorAll('.lin-c'), x = L[dn ? 0 : L.length - 1]; if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) {}
      lgFree(c); c.scrollTop += dn ? b : -b; c._gv = true; c._g = q; if (!x || lgBusy() || LN.old) return; LN.path = x._p.slice(); lnIdle(); LN.fresh = null; LN.stay = null; LN.lg.up = null; if (!dn) LN.lg.up = lnKey(x._p); if (!lgGo({ keep: true, side: false, up: true })) lnRender();
    }
    function lgBack(c) { // let go too early
      var w = c.firstChild, a = c._a; if (LN.pull) LN.pull.className = 'lin-pull'; if (lnStill()) { lgFree(c); return; } w.style.transition = 'transform .3s cubic-bezier(.2, 1.5, .4, 1)'; w.style.transform = 'translateY(0)'; clearTimeout(c._t); c._t = setTimeout(function () { if (lgOn() && c._a === a) lgFree(c); }, 310);
    }
    function lgPull(c) { if (!LN.lg.run) lgLater(c); if (c._a) c._a.mv = true; } // the column moved by hand
    function lgLater(c) { if (!c._a && !LN.lg.mid) return; clearTimeout(c._t); c._t = setTimeout(function () { // it stands still
      if (!lgOn() || !c.isConnected || c._f1 || LN.lg.cols.indexOf(c) < 0) return; var by = c._a ? c._a.mv : c._u; lgFree(c); if (by && !LN.lg.run && !LN.E && (!LN.lg.mid || LN.lg.cols.indexOf(c) === LN.lg.m)) lgHere(c);
    }, 260); }

    // ---- Nest: widths, the stop and other branches (3.96), in a small card at the foot of Nest, so that what they change stays in sight
    function lnFineOff() { if (!LN || !LN.fine) return false; LN.fine.remove(); LN.fine = null; lnWatch(); return true; }
    function lnFine() {
      if (lnFineOff()) return; var c = LN.fine = el('div', 'lin-fine', LN.el), mid = lnP().look === 'mid', tab = mid ? 'w' : 'e', bd = null, fr = 0; c.setAttribute('role', 'region'); c.setAttribute('aria-label', 'How Nest looks');
      ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend', 'wheel', 'keydown'].forEach(function (k) { c.addEventListener(k, function (e) { if (k !== 'keydown' || e.key !== 'Escape') e.stopPropagation(); }, { passive: true }); });
      function seg(k, L) { var P = lnP(); return '<div class="sg" role="group">' + L.map(function (q) { return '<button type="button" data-k="' + k + '" data-v="' + q[0] + '" aria-pressed="' + (String(P[k]) === q[0]) + '">' + q[1] + '</button>'; }).join('') + '</div>'; }
      function rng(k, t, v, a, b, st, u) { return '<label class="r"><span>' + t + '</span><input type="range" data-k="' + k + '" min="' + a + '" max="' + b + '" step="' + st + '" value="' + v + '" data-u="' + u + '"><output>' + v + u + '</output></label>'; }
      function stp(k, t) { var P = lnP(), n = +P[k], full = n > 2 || lnWw() * 0.4 < LG_MINW * (+P.mb + +P.ma + 1); return '<span>' + t + '</span><span class="st"><button type="button" data-n="' + k + '" data-v="-1" aria-label="Fewer levels ' + t + '"' + (n < 1 ? ' disabled' : '') + '>\u2212</button><b>' + n + '</b><button type="button" data-n="' + k + '" data-v="1" aria-label="More levels ' + t + '"' + (full ? ' disabled' : '') + '>+</button></span>'; }
      function bar() {
        var P = lnP(), K = lgLevs(P), sum = 0, x = 0, nm = function (k) { return k ? (k > 0 ? '+' : '\u2212') + Math.abs(k) : 'Main'; }; K.forEach(function (k) { sum += lgShare(k, P); });
        return K.map(function (k) { var v = lgShare(k, P) / sum * 100; return '<div class="' + (k ? '' : 'm') + '" style="width:' + v + '%">' + nm(k) + '<br>' + Math.round(v) + '%</div>'; }).join('') + K.slice(0, -1).map(function (k, i) { x += lgShare(k, P) / sum * 100; return '<button type="button" data-i="' + i + '" style="left:' + x + '%" aria-label="Border between ' + nm(k) + ' and ' + nm(K[i + 1]) + '"></button>'; }).join('');
      }
      function draw() {
        var P = lnP(), T = (mid ? [['w', 'Widths']] : []).concat([['c', 'Focus'], ['e', 'Stop'], ['f', 'Faint']]);
        c.innerHTML = '<div class="hd">' + T.map(function (q) { return '<button type="button" data-tab="' + q[0] + '" aria-pressed="' + (tab === q[0]) + '">' + q[1] + '</button>'; }).join('') + '<button type="button" class="x" aria-label="Close">\u00d7</button></div>' +
          (tab === 'w' ? seg('mw', [['one', 'One slider'], ['each', 'Each level']]) + (P.mw === 'each' ? '<div class="r">' + stp('mb', 'before') + stp('ma', 'after') + '</div><div class="br">' + bar() + '</div>' : rng('mm', 'Main column', lgMain(), 40, 86, 1, '%')) :
            tab === 'c' ? '<div class="sg" role="group">' + [['fc', 'Corners'], ['ff', 'Others fainter'], ['fl', 'Lifted']].map(function (q) { return '<button type="button" data-tg="' + q[0] + '" aria-pressed="' + !!+P[q[0]] + '">' + q[1] + '</button>'; }).join('') + '</div>' + (+P.ff ? rng('ffv', 'Fainter by', +P.ffv, 10, 80, 2, '%') : '') + (+P.fl ? rng('flv', 'Lifted by', +P.flv, 1, 8, 1, '%') : '') + '<p>For the card in focus: the one the cards beside it belong to, before you tap it. Any of the three together.</p>' :
            tab === 'e' ? seg('stop', [['1', 'Stop at the end'], ['0', 'Scroll on']]) + rng('pl', 'Pull', +P.pl || 60, 20, 180, 5, ' px') + '<p>Scrolling stops at the last card of a group. Pull that much further, or flick again, and the next group comes.</p>' :
              rng('fa', 'Faint', +P.fa, 0, 90, 2, '%') + rng('bk', 'Set back', +P.bk, 0, 35, 1, '%') + '<p>For cards of other branches.</p>');
      }
      function again(ms) { cancelAnimationFrame(fr); fr = requestAnimationFrame(function () { if (!lgOn()) return; if (LN.lg.mid && !LN.E) lgLay(LN.lg.m); else LN.old = true; }); }
      function set(v) { lnP(v); lgFaint(lnP()); if (lgOn() && !LN.old && !LN.soon && LN.lg.what) LN.lg.what = lgWhat(); }
      function border(i, pc) { // only the two levels beside this border change
        var P = lnP(), K = lgLevs(P), sum = 0, sh = {}; K.forEach(function (k) { sum += lgShare(k, P); }); var v = K.map(function (k) { return lgShare(k, P) / sum * 100; }), lo = v.slice(0, i).reduce(function (a, b) { return a + b; }, 0), two = v[i] + v[i + 1], mn = Math.min(two / 2, LG_MINW / lnW() * 100);
        v[i] = Math.max(mn, Math.min(two - mn, pc - lo)); v[i + 1] = two - v[i]; Object.keys(P.msh || {}).forEach(function (k) { sh[k] = P.msh[k]; }); K.forEach(function (k, j) { sh[k] = Math.round(v[j] * 10) / 10; }); set({ msh: sh }); c.querySelector('.br').innerHTML = bar(); again();
      }
      c.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return; if (b.classList.contains('x')) { lnFineOff(); return; } if (b.dataset.tg) { var tg = {}; tg[b.dataset.tg] = +lnP()[b.dataset.tg] ? 0 : 1; set(tg); draw(); return; } if (b.dataset.tab) { tab = b.dataset.tab; draw(); return; }
        if (b.dataset.k) { var v = {}; v[b.dataset.k] = b.dataset.k === 'stop' ? +b.dataset.v : b.dataset.v; set(v); lgFree(); draw(); if (b.dataset.k === 'mw') again(); }
        else if (b.dataset.n) { var w = {}; w[b.dataset.n] = Math.max(0, Math.min(3, +lnP()[b.dataset.n] + +b.dataset.v)); set(w); draw(); again(); }
      });
      c.addEventListener('input', function (e) { var k = e.target.dataset.k, v = {}; if (!k) return; v[k] = +e.target.value; set(v); e.target.nextSibling.textContent = v[k] + e.target.dataset.u; if (k === 'mm') again(); });
      c.addEventListener('pointerdown', function (e) { var b = e.target.closest('.br button'); if (!b) return; bd = +b.dataset.i; try { c.setPointerCapture(e.pointerId); } catch (x) {} });
      c.addEventListener('pointermove', function (e) { if (bd === null) return; var r = c.querySelector('.br').getBoundingClientRect(); border(bd, (e.clientX - r.left) / r.width * 100); });
      ['pointerup', 'pointercancel'].forEach(function (k) { c.addEventListener(k, function () { bd = null; }); });
      c.addEventListener('keydown', function (e) { var b = e.target.closest('.br button'), d = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (!b || !d) return; e.preventDefault(); var i = b.dataset.i; border(+i, parseFloat(b.style.left) + d); c.querySelector('.br [data-i="' + i + '"]').focus(); });
      draw(); lnFootPut(); lnWatch();
    }

    // ---- Nest: the size of everything (3.93, #311). Two fingers, Ctrl and the wheel, or the zoom button. The columns get the CSS zoom of
    // that size, so all lengths inside keep their numbers and the words their lines; smaller, more columns fit. While the fingers move
    // the picture of the columns is only scaled; they are laid out once the fingers rest or leave. Nothing is built again for it.
    // LN.z: the size now (lnP().z keeps it on the device). LN.pz: fingers at work { d0, k, x0, y0 (where they began), x, y, rx, ry (left over) }.
    function lnZ() { return LN && LN.z || 1; }
    function lnZCut(z) { return Math.max(0.3, Math.min(2, z)); }
    function lnZoomPut(z) { LN.z = lnZCut(z || 1); LN.body.style.zoom = LN.z === 1 ? '' : LN.z; LN.el.style.setProperty('--lz', LN.z); LN.el.style.setProperty('--lzs', Math.min(1, LN.z)); LN.el.style.setProperty('--lzq', Math.max(0.62, Math.min(1, LN.z))); }
    function lnZoomTo(z, x0, y0, x1, y1) { // what lies at x0, y0 (from the corner of the columns, on the screen) goes to x1, y1, as far as the columns can scroll
      var B = LN.body, z0 = lnZ(), g = LN.lg, cs = g ? g.cols : [].slice.call(B.querySelectorAll('.lin-col')), xs = B.scrollLeft, ys = cs.map(function (c) { return c.scrollTop; }), l0 = g ? g.pt : 0, p0 = g ? g.pad : 0;
      if (z === z0) { // (3.97.1) two fingers that only move: the columns go along and stay (before, they sprang back)
        B._u = false; if (g && g.mid) { lgShift(g, lgShift(g) + (x1 - x0) / z); lgShift(g, lgShift(g)); B.scrollLeft = lgLeft(g); } else if (g) B.scrollLeft = xs + (x0 - x1) / z;
        cs.forEach(function (c, i) { c._u = true; c._q = null; c.scrollTop = ys[i] + (y0 - y1) / z; }); if (g) { clearTimeout(LN.seeT); LN.seeT = setTimeout(function () { if (lgOn() && LN.lg === g && !LN.lg.run) lgSeen(); }, 60); } return;
      }
      B._u = false; if (g && g.mid) { var sh = lgShift(g) * z0 / z + (x1 - x0) / z; lnZoomPut(z); LN.sh = { m: g.m, v: sh }; lgLay(g.m); lgShift(g, lgShift(g)); clearTimeout(LN.seeT); LN.seeT = setTimeout(function () { if (lgOn() && LN.lg === g && !LN.lg.run) lgSeen(); }, 120); LN.pzT = Date.now() + 400; if (hooks.view) hooks.view({ z: z, r: 0 }); return; } // (3.96) Middle: the columns fill the screen at any size
      if (g) { cancelAnimationFrame(g.an); g.an = 0; g.run = false; g.end = null; B.style.scrollSnapType = 'none'; }
      lnZoomPut(z); if (g) { var q = lgSize(g.cols.length); if (q.cw !== g.cw) g.hs = {}; Object.keys(q).forEach(function (k) { g[k] = q[k]; }); lgVars(g); }
      cs.forEach(function (c, i) { c._u = true; c._q = null; c.scrollTop = ys[i] + y0 / z0 - y1 / z + (g ? g.pt - l0 : 0); });
      if (g) { B.scrollLeft = xs + x0 / z0 - x1 / z + g.pad - p0; var xl = B.scrollLeft, xr = xl + B.clientWidth; cs.forEach(function (c) { if (c.offsetLeft < xr && c.offsetLeft + c.offsetWidth > xl) lgNear(c, undefined, 0); }); clearTimeout(LN.seeT); LN.seeT = setTimeout(function () { if (lgOn() && LN.lg === g && !LN.lg.run) lgSeen(); }, 120); } // what shows now; the rest a moment later
      LN.pzT = Date.now() + 400; if (hooks.view) hooks.view({ z: z, r: 0 });
    }
    function lnZoomEnd() { // the size stays: kept on the device, the nearest column to its place
      lnP({ z: Math.round(lnZ() * 100) / 100 }); var g = LN.lg; LN.pzT = Date.now() + 400; if (!g) { lnFloats(); if (LN.row && LN.rowC) lnFill(); return; }
      g.a = lgAt(LN.body.scrollLeft); lgSeen(); g.cols.forEach(function (c) { c._u = true; });
      if (!LN.old && !LN.soon && g.what) g.what = lgWhat(); lnFootPut(); lnFloats(); if (LN.row && LN.rowC) lnFill();
    }
    function lnRef(x, y) { // the card nearest to this place: where it stands, to see how far it moved
      var b = LN.body.getBoundingClientRect(), best = null, bd = Infinity; [].forEach.call(LN.body.querySelectorAll('.lin-c'), function (c) { var r = c.getBoundingClientRect(); if (!r.width || r.bottom < b.top || r.top > b.bottom) return; var d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); if (d < bd) { bd = d; best = { c: c, k: lnKey(c._p), l: r.left, t: r.top }; } }); return best;
    }
    function lnPzDraw() {
      var p = LN && LN.pz; if (!p) return; p.raf = 0; var k = p.k; p.tx = p.x - k * p.x0 + p.rx; p.ty = p.y - k * p.y0 + p.ry;
      LN.body.style.transform = 'translate(' + p.tx / lnZ() + 'px,' + p.ty / lnZ() + 'px) scale(' + k + ')'; // (its lengths are zoomed too)
      if (hooks.view) hooks.view({ z: lnZ() * k, r: 0 });
    }
    function lnPzLay() { // lays the columns out at the size the fingers have now; what they can't scroll to stays as a small shift (rx, ry)
      var p = LN && LN.pz; if (!p) return; clearTimeout(p.t); cancelAnimationFrame(p.raf); lnPzDraw(); var same = Math.abs(p.k - 1) < 0.002; if (same && Math.abs(p.x - p.x0) + Math.abs(p.y - p.y0) < 1) return;
      var B = LN.body, z0 = lnZ(), z = same ? z0 : lnZCut(z0 * p.k), r = lnRef(p.bx + p.x, p.by + p.y); if (p.off && !same && Math.abs(z - 1) < 0.04) z = 1;
      B.style.transform = 'none'; lnZoomTo(z, p.x0, p.y0, p.x, p.y); // (its own corner stays where it is: only what is in it changes size)
      var c = r && (LN.lg ? LN.lg.el[r.k] : r.c), q = c && c.isConnected && c.getBoundingClientRect(); if (q && LN.lg && LN.lg.mid) { var cl = c.closest('.lin-col'); cl.scrollTop += (q.top - r.t) / lnZ(); q = null; } p.rx = q ? r.l - q.left : 0; p.ry = q ? r.t - q.top : 0;
      p.x0 = p.x; p.y0 = p.y; p.d0 = p.d; p.k = 1; if (!p.off) lnPzDraw();
    }
    function lnPzOn(x, y, d) { // x, y: the middle of the fingers on the screen; d: how far apart
      lgEnd(); lgFree(); LN.body._u = false; var b = LN.body.getBoundingClientRect(); LN.body.style.transition = 'none'; LN.body.style.transformOrigin = '0 0'; LN.body.style.willChange = 'transform'; LN.el.classList.add('pinch');
      LN.pz = { bx: b.left, by: b.top, x0: x - b.left, y0: y - b.top, x: x - b.left, y: y - b.top, d0: d, d: d, k: 1, rx: 0, ry: 0 };
    }
    function lnPzTo(x, y, d) {
      var p = LN.pz, z = lnZ(); p.x = x - p.bx; p.y = y - p.by; p.d = d; p.k = lnZCut(z * d / p.d0) / z; if (!p.raf) p.raf = requestAnimationFrame(lnPzDraw);
      clearTimeout(p.t); p.t = setTimeout(lnPzLay, 160); // the fingers rest: the columns fill the screen again
    }
    function lnPzOff() {
      var p = LN && LN.pz, B = LN && LN.body; if (!p) return; p.off = true; lnPzLay(); LN.pz = null; LN.el.classList.remove('pinch');
      B.style.transform = p.rx || p.ry ? 'translate(' + p.rx / lnZ() + 'px,' + p.ry / lnZ() + 'px)' : ''; void B.offsetWidth; B.style.willChange = ''; B.style.transition = document.documentElement.dataset.motion === 'off' ? '' : 'transform .18s ease-out'; B.style.transform = '';
      setTimeout(function () { if (LN && LN.body === B && !LN.pz) { B.style.transition = ''; lnFloats(); } }, 220); lnZoomEnd(); if (LN.E) keepCaret(); if (LN.dirty) lnSoon();
    }

    // ---- Nest: long cards are short at first (3.93, #324). As many lines as lnP().lines says (0: always whole). A tap opens one and it
    // stays open (lnOp, while the note is open) until its button, or a double tap on empty space, which closes them all.
    var lnOp = {}, lnLong = {};
    function lnLines() { var n = lnP().lines; return n === 0 || n === '0' ? 0 : Math.max(2, Math.min(40, Math.round(+n) || 8)); }
    function lnShort(L) { // these cards were just put in the columns: which ones are too long? (all measured first, then changed)
      var n = lnLines(), H = 0, N = lnModel().N;
      function could(c) { var q = N[c.dataset.n], t = q && lcMd(q) || ''; return t.length > n * 12 || /!\[|^\||<img|#{1,6} |<span/m.test(t) || t.split('\n').length * 2 > n; } // (measuring makes the browser lay a card out, also one far off the screen: only those with enough in them)
      L = [].filter.call(L, function (c) { return n && c.isConnected && !c._to && !(LN.lg && LN.lg.mid && !c.closest('.lin-col.mm')) && !c.classList.contains('typing') && could(c) && c.querySelector(':scope > .lin-tx'); }); if (!L.length) return;
      var w = [n, LN.lg ? LN.lg.cw : lnW() + '/' + lnZ()].join(), K = L.map(function (c) { var md = lcMd(N[c.dataset.n]), k = lnLong[c.dataset.n]; return k && k.w === w && k.md === md ? k : lnLong[c.dataset.n] = { w: w, md: md }; }); // known from before: nothing to measure
      K.forEach(function (k, i) { if (k.v) lnFoldPut(L[i], !lnOp[L[i].dataset.n]); });
      if (K.every(function (k) { return k.v !== undefined; })) return; H = n * 17 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--qn-lh')) || 1.55);
      K.map(function (k, i) { return k.v === undefined ? L[i].querySelector(':scope > .lin-tx').scrollHeight : 0; }).forEach(function (h, i) { if (K[i].v !== undefined) return; K[i].v = h > H + 56; if (K[i].v) lnFoldPut(L[i], !lnOp[L[i].dataset.n]); });
    }
    function lnFoldPut(c, sh) { // the card short or open, and its button
      c.classList.toggle('sh', sh); c.classList.toggle('op', !sh); var b = c.querySelector('.lin-ft .fold'), h = lnSvg(sh ? '<path d="M6 9l6 6 6-6"/>' : '<path d="M6 15l6-6 6 6"/>', 15) + (sh ? 'Show all' : 'Show less');
      if (!b) { b = el('button', 'lin-b fold'); b.type = 'button'; b.dataset.ln = 'fold'; var ft = c.querySelector('.lin-ft'), kd = ft.querySelector('.lin-mk.kd'); if (kd) kd.after(b); else ft.prepend(b); } /* (3.102.1, #366) the kind first */ b.innerHTML = h; b.setAttribute('aria-expanded', String(!sh));
    }
    function lnFold(id, open) { // one card, wherever it shows; its upper edge stays in place, or comes back into sight
      var L = [].filter.call(LN.body.querySelectorAll('.lin-c.sh, .lin-c.op'), function (c) { return c.dataset.n === id; }); if (open) lnOp[id] = 1; else delete lnOp[id];
      L.forEach(function (c) { var q = c.closest('.lin-col'), y = c.offsetTop - q.scrollTop; lnFoldPut(c, !open); q._u = true; q._q = null; var y1 = open ? y : Math.max(y, LN.lg ? 34 : 14); if (Math.abs(c.offsetTop - q.scrollTop - y1) > 1) q.scrollTop = c.offsetTop - y1; });
      LN.pzT = Date.now() + 400; if (LN.lg) lgSeen(); lnFloats();
    }
    function lnFoldAll() {
      var any = Object.keys(lnOp).length; lnOp = {}; if (!any) return;
      [].forEach.call(LN.body.querySelectorAll('.lin-col'), function (q) {
        var L = q.querySelectorAll('.lin-c.op'), top = q.scrollTop, a = [].filter.call(q.querySelectorAll('.lin-c'), function (c) { return c.offsetTop + c.offsetHeight > top + 8; })[0], y = a ? Math.max(a.offsetTop - top, LN.lg ? 34 : 14) : 0; if (!L.length) return;
        [].forEach.call(L, function (c) { lnFoldPut(c, true); }); q._u = true; q._q = null; if (top > 0) q.scrollTop = a.offsetTop - y;
      });
      LN.pzT = Date.now() + 400; if (LN.lg) lgSeen(); lnFloats();
    }

    // ---- Lineage: finding the way (3.86). One bar: back and forward through the cards visited, the parents of the card in hand
    // (tap one to go there), and the tree of every card. On top, or by the thumb on a phone (lnP().nav). Drop a card on a parent there to move it up.
    function lnSeen() { // each card in hand is remembered once it shows
      var k = lnKey(LN.path), was = lnH.l[lnH.i]; if (!k || LN.idle || was && lnKey(was) === k) return;
      lnH.l = lnH.l.slice(0, lnH.i + 1).concat([LN.path.slice()]).slice(-120); lnH.i = lnH.l.length - 1;
    }
    function lnThere(d) { // the next card visited in this direction that is still on the page: { i, path }
      var T = lnModel(), cur = lnKey(LN.path); for (var i = lnH.i + d; i >= 0 && i < lnH.l.length; i += d) {
        var p = lnWayOf(lnH.l[i]); if (p && lnKey(p) !== cur) return { i: i, path: p };
      }
      return null;
    }
    function lnWayOf(p) { // the way to a card visited, as the page is now; null when it is gone
      var T = lnModel(), id = p[p.length - 1]; if (!T.N[id] || !T.ups[id].length) return null;
      for (var j = 0, par = LN_TOP; j < p.length; j++) { if (!(T.kids[par] || []).some(function (q) { return q.id === p[j]; })) break; par = p[j]; }
      return j < p.length ? lnPathTo(id) : p;
    }
    function lnHist(d) { var q = lnThere(d); if (!q) return false; lnHistTo(q); return true; }
    function lnHistTo(q) { lnEditEnd(); LN.fresh = null; lnH.i = q.i; lnH.l[q.i] = q.path.slice(); LN.path = q.path.slice(); LN.at = 0; if (!lgGo()) lnRender(true); }
    // (3.100, #360) The cards visited, in order, as a strip above the buttons: a finger along it goes through them and Nest comes
    // along; a tap goes to one. LN.tr: { el, L: [{ i: its place in lnH.l, path }], at: the one in the middle, done, hush: scrolled by us until then }.
    function lnTrail() {
      if (lnTrailOff()) return; lnEditEnd(true); lnPopEnd(); lnFineOff(); var e = el('div', 'lin-trail', LN.el), t = LN.tr = { el: e, L: [], at: -1, done: -1, hush: 0, T: 0, last: 0 }; e.setAttribute('role', 'group'); e.setAttribute('aria-label', 'Cards you opened, in order'); LN.el.classList.add('trail');
      function own() { t.hush = 0; }
      e.addEventListener('pointerdown', own); e.addEventListener('touchstart', own, { passive: true }); e.addEventListener('wheel', own, { passive: true });
      e.addEventListener('scroll', function () {
        if (Date.now() < t.hush || !t.L.length) return; var i = Math.max(0, Math.min(t.L.length - 1, Math.round(e.scrollLeft / 132))); if (i === t.at) return; lnTrailMark(i);
        clearTimeout(t.T); t.T = setTimeout(go, Math.max(0, 130 - (Date.now() - t.last)));
      }, { passive: true });
      function go() { if (!LN || LN.tr !== t || t.at === t.done || LN.D) return; t.done = t.at; t.last = Date.now(); t.self = true; LN.peek = true; lnHistTo(t.L[t.at]); LN.peek = false; t.self = false; }
      lnTrailDraw(true); lnNav(); lnWatch(); var h = lgOn() && LN.lg.el[lnKey(LN.path)]; if (h && h.getBoundingClientRect().bottom > e.getBoundingClientRect().top - 8) lgGo({ keep: true }); // the card in hand comes up from behind the strip
    }
    function lnTrailOff() { var t = LN && LN.tr; if (!t) return false; clearTimeout(t.T); t.el.remove(); LN.tr = null; LN.el.classList.remove('trail'); lnNav(); lnWatch(); return true; }
    function lnTrailMark(i) { var t = LN.tr, K = t.el.querySelectorAll('.tr-c'); if (K[t.at]) K[t.at].removeAttribute('aria-current'); t.at = i; if (K[i]) K[i].setAttribute('aria-current', 'true'); }
    function lnTrailDraw(first) { // after a tap on a card, or a change on the page
      var t = LN.tr; if (!t || t.self) return; var T = lnModel(), L = [], was = '';
      lnH.l.forEach(function (p, i) { var w = lnWayOf(p), k = w && lnKey(w); if (!w) return; if (k === was) { if (i === lnH.i) L[L.length - 1].i = i; return; } was = k; L.push({ i: i, path: w }); });
      var sig = L.map(function (q) { var n = T.N[q.path[q.path.length - 1]]; return q.i + lnTitle(n) + n.k + n.st + (n.b && n.b.sc || ''); }).join('|'); if (sig !== t.sig) {
        t.sig = sig; t.el.innerHTML = '<i class="tr-p"></i>' + L.map(function (q, j) { var n = T.N[q.path[q.path.length - 1]]; return '<button type="button" class="tr-c" data-ln="tr" data-i="' + j + '"' + (n.b && n.b.st ? ' data-st="' + n.b.st + '"' : '') + '><b>' + lnEsc(lnCut(n, 44)) + '</b>' + lnKindMk(n) + '</button>'; }).join('') + (L.length ? '' : '<p>Tap a card, and it shows here.</p>') + '<i class="tr-p"></i>';
        [].forEach.call(t.el.querySelectorAll('.tr-c'), function (e, j) { var n = T.N[L[j].path[L[j].path.length - 1]]; if (n.b && n.b.st) dress(e, n.b.sc); });
      }
      t.L = L; var at = 0; L.forEach(function (q, j) { if (q.i <= lnH.i) at = j; }); t.at = -1; if (L.length) lnTrailMark(at); t.done = at;
      t.hush = Date.now() + 500; t.el.scrollTo({ left: at * 132, behavior: first || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
    function lnTrailTap(j) { var t = LN.tr, q = t && t.L[j]; if (q) lnHistTo(q); }
    function lnFootPut() { var ft = lnFoot() + 'px'; if (LN.el.style.getPropertyValue('--lin-b') !== ft) LN.el.style.setProperty('--lin-b', ft); } // (3.89) only when it changed: it makes every card's style count again
    function lnFoot() { var y = innerHeight, r0 = LN.el.getBoundingClientRect(); [modeBtn, scrollBtn, document.getElementById('viewCtl'), document.getElementById('menuFab')].forEach(function (e) { var r = e && e.getBoundingClientRect(); if (r && r.height && r.top > innerHeight * 0.6) y = Math.min(y, r.top); }); if (SP && SP.g && !SP.aside && SP.el.classList.contains('rowy')) y = Math.min(y, SP.el.getBoundingClientRect().top); return Math.max(12, Math.round(r0.bottom - y + 10)); } // clear of the buttons at the bottom
    function lnNav() {
      if (!LN.peek) lnSeen(); var T = lnModel(), P = lnP(), cur = lnCur(), low = P.nav === 'low' && !lnWide(), n = LN.nav, pk = lnPar(), tot = (T.kids[pk] || []).length;
      LN.el.classList.toggle('low', low); lnFootPut();
      function b(a, ic, t, off) { return '<button type="button" class="lin-nb" data-ln="' + a + '" aria-label="' + t + '" title="' + t + '"' + (off ? ' disabled' : '') + '>' + lnSvg(LNI[ic], 23) + '</button>'; }
      // (3.100, #360) back, forward and the strip of cards visited: at the right of the bar, at its left, or on a small bar of their own that is moved and turned like the tool bar (app.js, 'nesth')
      var hb = b('back', 'up', 'Back to the card before', !lnThere(-1)) + b('fwd', 'fw', 'Forward', !lnThere(1)) + b('trail', 'trail', 'Cards you opened, in order').replace('<button', '<button aria-pressed="' + !!LN.tr + '"'), hw = P.hn === 'left' || P.hn === 'thumb' ? P.hn : 'right';
      if (hw === 'thumb') { if (!LN.hb) { LN.hb = el('div', 'lin-hist', LN.el); LN.hb.setAttribute('role', 'toolbar'); LN.hb.setAttribute('aria-label', 'Back and forward'); } LN.hb.innerHTML = hb; if (!LN.hbOn) { LN.hbOn = true; if (hooks.linBars) hooks.linBars(); } } else if (LN.hb) { LN.hb.remove(); LN.hb = null; LN.hbOn = false; if (hooks.linBars) hooks.linBars(); }
      n.innerHTML = (hw === 'left' ? hb : '') +
        '<div class="lin-way"><div class="lin-cr">' + [null].concat(LN.path).map(function (id, i, all) { return (i ? '<i aria-hidden="true">\u203a</i>' : '') + '<button type="button" class="lin-crumb" data-ln="crumb" data-i="' + (i - 1) + '"' + (i === all.length - 1 ? ' aria-current="true"' : '') + '>' + lnEsc(lnCut(id ? T.N[id] : null, 34)) + '</button>'; }).join('') + '</div>' +
        '<small>' + (cur ? 'Card ' + ((LN.at || 0) + 1) + ' of ' + tot + (pk === LN_TOP ? ' at the top' : ' in ' + lnEsc(lnCut(T.N[pk], 30))) : 'No cards yet') + '</small></div>' + (hw === 'right' ? hb : '') + (rbAny() || hooks.rib && rbP().how === 'stamp' ? '<button type="button" class="lin-nb" data-ln="ribs" aria-label="Ribbons: find cards, put them on" title="Ribbons">' + lnSvg(RIC.rib, 22) + '</button>' : '') + (qAny() && (lnWide() || !rbAny()) ? '<button type="button" class="lin-nb" data-ln="locks" aria-label="Open questions" title="Open questions">' + lnSvg(QIC.lock, 22) + '</button>' : '') + b('tree', 'tree', 'Every card', !cur);
      n.classList.toggle('hl', hw === 'left'); lnTrailDraw(); var cr = n.querySelector('.lin-cr'); cr.classList.toggle('long', cr.scrollWidth > cr.clientWidth + 1); cr.scrollLeft = cr.scrollWidth; (cr.onscroll = function () { cr.classList.toggle('cut', cr.scrollLeft > 2); cr.classList.toggle('end', cr.scrollLeft > cr.scrollWidth - cr.clientWidth - 2); })(); // (3.93) at its ends it pans one way only, or the browser swipes back and leaves the note
    }
    function lnTree() { // every card, as a list that opens
      var T = lnModel(), open = LN.open = LN.open || {}, ps = []; LN.path.forEach(function (id, i) { if (i < LN.path.length - 1) open[lnKey(LN.path.slice(0, i + 1))] = 1; });
      function rows() {
        var h = '', cur = lnKey(LN.path); ps = [];
        (function walk(k, path) { (T.kids[k] || []).forEach(function (q) {
          var p = path.concat(q.id), key = lnKey(p), loop = path.indexOf(q.id) >= 0, m = loop ? 0 : T.kids[q.id].length, i = ps.push(p) - 1; if (i > 1500) return;
          h += '<div class="lin-tr' + (key === cur ? ' on' : '') + '" style="padding-left:' + Math.min(path.length, 9) * 20 + 'px">' + (m ? '<button type="button" class="tg" data-v="t:' + i + '" aria-expanded="' + !!open[key] + '" aria-label="' + (open[key] ? 'Close ' : 'Open ') + lnEsc(lnCut(T.N[q.id], 40)) + '">' + lnSvg(LNI.fw, 16) + '</button>' : '<span class="tg"></span>') + '<button type="button" class="nm" data-v="g:' + i + '"' + (key === cur ? ' aria-current="true"' : '') + '><span>' + lnEsc(lnCut(T.N[q.id], 60)) + '</span>' + (m ? '<small>' + m + '</small>' : '') + '</button></div>';
          if (m && open[key]) walk(q.id, p);
        }); })(LN_TOP, []);
        return h;
      }
      var pop = lnPop('<div class="lin-trs">' + rows() + '</div>' + (hooks.ask ? '<button type="button" class="q-all" data-v="q:0">' + lnSvg(QIC.lock, 18) + 'Open questions</button>' : ''), function (v) {
        if (v === 'q:0') { lnPopEnd(); qList(); return; } // (3.109)
        var p = ps[+v.slice(2)]; if (v[0] === 'g') { lnPopEnd(); lnGo(p); return; }
        var k = lnKey(p); if (open[k]) delete open[k]; else open[k] = 1; pop.firstChild.innerHTML = rows(); var f = pop.querySelector('[data-v="' + v + '"]'); if (f) f.focus({ preventScroll: true });
      }, 'tree');
      var on = pop.querySelector('.on'); if (on && on.offsetTop + on.offsetHeight > pop.clientHeight) pop.scrollTop = on.offsetTop - pop.clientHeight / 2;
    }
    // The phone's back button: a panel closes, then picking ends, then the card before; with nothing left it leaves the note as always.
    function lnBackKey() { return !!LN && (lnPopEnd() || lnFineOff() || lnTrailOff() || lnCropEnd(false) || lnSetBack() || !!LN.sel && (lnSelOff(), true) || lnHist(-1)); }
    function lnWatch() {
      if (!window.CloseWatcher || !/Android/i.test(navigator.userAgent)) return;
      var need = !!LN && !!(LN.pop || LN.fine || LN.tr || LN.sel || LN.crop || lnSetBack(true) || lnThere(-1)); if (need === !!lnCW) return;
      if (!need) { var w0 = lnCW; lnCW = null; w0.destroy(); return; }
      try { var w = lnCW = new window.CloseWatcher(); w.onclose = function () { if (lnCW !== w) return; lnCW = null; if (document.querySelector('#sheetBack:not(.hidden), #whatsNew:not(.hidden), #drawer:not(.hidden)') || document.body.classList.contains('view-only')) history.back(); else if (!mapFull(false)) lnBackKey(); lnWatch(); }; } catch (e) { lnCW = null; }
    }
    // A line at the bottom after a move: where it went, a way there, and Undo. The card in hand stays.
    function lnTell(text, go) {
      lnTellEnd(); var t = LN.say = el('div', 'lin-say', LN.el); t.setAttribute('role', 'status'); t.innerHTML = '<span>' + lnEsc(text) + '</span>' + (go ? '<button type="button" data-go>Go there</button>' : '') + '<button type="button" data-undo>Undo</button>';
      t.addEventListener('click', function (e) { e.stopPropagation(); var b = e.target.closest('button'); if (!b) return; lnTellEnd(); if (b.hasAttribute('data-undo')) self.undo(); else { var p = go(); if (p) lnGo(p); } });
      LN.sayT = setTimeout(lnTellEnd, 6500); var a = t.getBoundingClientRect(), b = SP && !SP.aside && SP.el.getBoundingClientRect(); if (b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) { var l = b.left, r = innerWidth - b.right; if (Math.max(l, r) > a.width + 20) t.style.left = (l > r ? l / 2 : b.right + r / 2) - LN.el.getBoundingClientRect().left + 'px'; } // (3.104) never under the space's window
    }
    function lnTellEnd() { if (LN && LN.say) { clearTimeout(LN.sayT); LN.say.remove(); LN.say = null; } }

    // ---- Lineage: picking several cards (3.86) ----
    function lnSelOn(path) { lnEditEnd(); lnTellEnd(); LN.sel = {}; if (path) LN.sel[lnKey(path)] = path.slice(); lnRender(); }
    function lnSelOff() { if (LN && LN.sel) { LN.sel = null; lnRender(); } }
    function lnSelPaths() { // still on the page, each card once
      var T = lnModel(), seen = {}; return Object.keys(LN.sel || {}).map(function (k) { return LN.sel[k]; }).filter(function (p) { var id = p[p.length - 1]; if (!T.N[id] || seen[id]) return false; return seen[id] = 1; }).map(function (p) { return lnRel(p) ? p : lnPathTo(p[p.length - 1]); });
    }
    function lnSelTap(path) { var id = path[path.length - 1], had = false; if (id === LN_DRAW) { lnSay('Drawings are moved on the canvas: pick a part there and tap Make a card.'); return; } Object.keys(LN.sel).forEach(function (k) { if (LN.sel[k][LN.sel[k].length - 1] === id) { delete LN.sel[k]; had = true; } }); if (!had) LN.sel[lnKey(path)] = path.slice(); lnRender(); }
    function lnBar() {
      LN.el.classList.toggle('picking', !!LN.sel); if (!LN.sel) { if (LN.bar) { LN.bar.remove(); LN.bar = null; } return; }
      var n = lnSelPaths().length, b = LN.bar || (LN.bar = el('div', 'lin-sb', LN.el)); b.setAttribute('role', 'toolbar'); b.setAttribute('aria-label', 'Picked cards');
      b.innerHTML = '<b aria-live="polite">' + n + ' picked</b>' + [['under', 'under', 'Put under\u2026'], ['rel', 'rel', 'Relate'], ['del', 'del', 'Delete'], ['done', 'x', 'Done']].map(function (q) { return '<button type="button" data-ln="s:' + q[0] + '"' + (!n && q[0] !== 'done' ? ' disabled' : '') + '>' + lnSvg(LNI[q[1]], 21) + q[2] + '</button>'; }).join('');
    }
    function lnSelDo(a) {
      var ps = lnSelPaths(), ids = ps.map(function (p) { return p[p.length - 1]; }); if (a === 'done') { lnSelOff(); return; } if (!ps.length) return;
      if (a === 'under') lnFind(ps.length > 1 ? 'Put ' + ps.length + ' cards under\u2026' : 'Put it under\u2026', lnKin(ids), function (id) { lnAskPut(ps, id, true); });
      else if (a === 'rel') { if (ps.length === 2) lnPutAll([ps[0]], ids[1], 'rel'); else lnFind('Relate to\u2026', ids, function (id) { lnPutAll(ps, id, 'rel'); }); }
      else if (a === 'del') lnDelAll(ps);
    }
    function lnDelAll(ps, all) {
      var T = lnModel(), ids = ps.map(function (p) { return p[p.length - 1]; }).filter(function (id) { var n = T.N[id]; return !(n.lock || n.b && boxLocked(n.b)); }), ins = ids.filter(function (id) { return (T.by[id] || []).length; }).length;
      if (!ids.length) { lnSay('These are locked: tap the lock in the row of each first.'); return; }
      if (all == null) { lnPop('<b class="tt">Delete ' + ids.length + (ids.length > 1 ? ' cards' : ' card') + '</b>' + (ins ? '<button type="button" class="ln-l" data-v="all">Delete with the cards inside</button><button type="button" class="ln-l" data-v="one">Delete only the picked ones <small>what is inside goes one level up</small></button>' : '<button type="button" class="ln-l" data-v="all">Delete</button>') + '<button type="button" class="ln-l" data-v="no">Cancel</button>', function (v) { lnPopEnd(); if (v !== 'no') lnDelAll(ps, v === 'all'); }); return; }
      var stay = lnStay(ps);
      ids.forEach(function (id) {
        LN.M = null; var n = lnModel().N[id]; if (n) { lnGapOut(lnPathTo(id)); n = lnModel().N[id]; } if (!n) return; // (gone with the card it was in)
        if (n.k === 'item') eng.linDel([n.it]); else if (n.k === 'text') boxApi().remove([id]); else eng.abDelete(id, all, true, true);
      });
      LN.sel = null; LN.M = null; lnDone(null, stay()); lnTell(ids.length + (ids.length > 1 ? ' cards deleted' : ' card deleted'));
    }
    function lnStay(ps, tid) { // the card in hand after these cards leave their places: itself, else the card they went under, else a neighbour, else the parent
      var T = lnModel(), P0 = LN.path.slice(), keys = {}, gone = {}; ps.forEach(function (p) { keys[lnKey(p)] = 1; gone[p[p.length - 1]] = 1; });
      for (var i = 0; i < P0.length && !keys[lnKey(P0.slice(0, i + 1))]; i++); if (i === P0.length) return function (m) { return P0.map(function (x) { return m && m[x] || x; }); };
      var par = P0.slice(0, i), sib = (T.kids[i ? P0[i - 1] : LN_TOP] || []).map(function (k) { return k.id; }), at = sib.indexOf(P0[i]), left = sib.filter(function (x) { return !gone[x]; });
      var nx = tid && left.indexOf(tid) >= 0 ? tid : left[Math.min(sib.slice(0, at).filter(function (x) { return !gone[x]; }).length, left.length - 1)];
      return function (m) { return (nx ? par.concat(nx) : par).map(function (x) { return m && m[x] || x; }); };
    }
    function lnSave() { try { localStorage.setItem(VKEY, JSON.stringify(view)); } catch (e) {} }
    function lnGo(path, stay) { if (!path || !path.length) return; lnEditEnd(); if (BI && !BI.page && path.join('/') !== LN.path.join('/')) biOff(); if (LN.fresh && path[path.length - 1] !== LN.fresh) { LN.fresh = null; LN.old = true; } if (path.join('/') !== LN.path.join('/')) LN.keep = null; LN.path = path.slice(); LN.at = 0; LN.stay = stay || null; if (!lgGo()) lnRender(true); if (LN) LN.stay = null; }
    function lnStep(d) { var T = lnModel(), cur = lnCur(); if (!cur) return; if (d === 'up' && LN.path.length > 1) { (LN.last = LN.last || {})[lnPar()] = cur; lnGo(LN.path.slice(0, -1)); } else if (d === 'down' && T.kids[cur].length) { var w = LN.last && LN.last[cur], k = T.kids[cur].filter(function (x) { return x.id === w; })[0] || T.kids[cur][0]; if (LN.path.indexOf(k.id) < 0) lnGo(LN.path.concat(k.id)); } else if (d === 1 || d === -1) { var L = T.kids[lnPar()], q = L[LN.at + d]; if (q) lnGo(LN.path.slice(0, -1).concat(q.id)); } }

    // ---- Lineage: typing. The text box itself (its editor) sits in the card while it is typed in, and goes back to the page after.
    function lnEdit(id, ev, sel) {
      var n = lnModel().N[id], b = n && n.b, e, lq = lcOf(n); if (LN.E && (LN.E.b === b || LC && LC.id === id)) return; if (biDraft()) biOff(); if (SK && !SK.link) skOff();
      if (lq) { if (!lcNew(id)) return; if (LC.sheet) { lcSheet(sel); return; } b = LC.b; } // (3.105) a card of another note: its words are typed in here
      e = b && editors[b.id]; if (!e || !lq && boxLocked(b)) return; lnEditEnd(); lgEnd();
      var ch = -1; if (lnSideW() && !lnWide()) { // (3.92) the panel steps aside while a phone types; the caret still goes to the letter tapped
        if (ev && document.caretRangeFromPoint) try { var cr0 = document.caretRangeFromPoint(ev.clientX, ev.clientY), pm0 = cr0 && ev.target.closest('.lin-tx'), r0 = document.createRange(); if (pm0 && pm0.contains(cr0.startContainer)) { r0.selectNodeContents(pm0); r0.setEnd(cr0.startContainer, cr0.startOffset); ch = r0.toString().length; } } catch (x) {}
        LN.sideOff = LN.old = true; ev = null; lnRender(true); lgEnd();
      }
      var c = [].filter.call(LN.body.querySelectorAll('.lin-c.hand'), function (x) { return x.dataset.n === id; })[0], tx = c && c.querySelector('.lin-tx'); if (!tx) return;
      var ed = e.ed, mount = e.el.querySelector('.ed'), tall = lnTextH(e); e.el.style.minHeight = e.el.offsetHeight + 'px';
      lnOp[id] = 1; c.classList.remove('sh', 'op'); tx.classList.remove('empty'); tx.textContent = ''; tx.appendChild(mount); c.classList.add('typing'); LN.el.classList.add('ed'); LN.E = { b: b, e: e, mount: mount, id: id, r: n.r, tall: tall }; LN.old = true; if (lq) lcActs(c, tx);
      var at = null; if (ev) try { at = ed.view.posAtCoords({ left: ev.clientX, top: ev.clientY }); } catch (x) {}
      if (ch >= 0) try { var tw = document.createTreeWalker(ed.view.dom, 4), tn, left = ch; while ((tn = tw.nextNode())) { if (left <= tn.length) { at = { pos: ed.view.posAtDOM(tn, left) }; break; } left -= tn.length; } } catch (x) {}
      try { ed.view.dom.focus({ preventScroll: true }); if (sel) ed.commands.setTextSelection({ from: sel.from, to: sel.to }); else if (at) ed.commands.setTextSelection(at.pos); else ed.commands.focus('end'); } catch (x) {}
      var fb = document.getElementById('fmtBar'); if (window.ResizeObserver && fb) { LN.E.ro = new ResizeObserver(keepCaret); LN.E.ro.observe(fb); } // the bar comes, or grows a row
      keepCaret(); setTimeout(keepCaret, 350); // and once the keyboard is up
    }
    function lnEditEnd(soon) {
      var E = LN && LN.E; if (!E) return; LN.E = null; LN.sideOff = false; LN.el.classList.remove('ed');
      if (E.ro) E.ro.disconnect(); if (E.col) { E.col.style.paddingBottom = ''; E.col.style.removeProperty('--col-pb'); } LN.el.style.removeProperty('--lin-kb');
      if (E.mount.contains(document.activeElement)) document.activeElement.blur();
      if (editors[E.b.id] === E.e) { E.e.el.insertBefore(E.mount, E.e.el.querySelector('.resize')); E.e.el.style.minHeight = ''; clearTimeout(mdTimer); clearTimeout(textTimer); flushText(E.b.id); layout(); if (boxes.indexOf(E.b) >= 0 && (lnFits(E.id, E.r) || lnShrink(E.id, E.r.h, E.tall - lnTextH(E.e)))) { layout(); eng.linDone(); } if (lcGuest(E.b)) lcShut(); else record(); } // (nothing typed: nothing saved)
      if (soon) lnSoon(); setTimeout(function () { if (LN && !LN.E) lnFootPut(); }, 350); // (3.92) the formatting bar and the keyboard are gone by then
    }

    // (3.93.3, #330) Words taken out of a card in Nest: its paper gets shorter by as much. Paper keeps the height it was given when
    // something was put on it, so it would stay tall. Never below its usual size, its words or what lies on it, so room made by hand
    // stays. Paper that was tall only to hold this one follows.
    function lnTextH(e) { var pm = e.el.querySelector('.ProseMirror'), a = pm && pm.firstElementChild, z = pm && pm.lastElementChild; return z ? z.offsetTop + z.offsetHeight - a.offsetTop : 0; } // (the editor itself stretches over the paper)
    function lnShrink(id, was, by) {
      var done = false;
      for (var n = 0; id && by > 8 && n < 40; n++) {
        LN.M = null; var T = lnModel(), q = T.N[id]; if (!q || q.k !== 'paper' || !q.b || !q.tb || !q.b.st || q.lock) break;
        var y = layerOfBox(q.b), e = editors[q.b.id], P = PAPER[q.b.st]; if (y && y.lock || !e || !P) break;
        var mh = e.el.style.getPropertyValue('--qn-mh'); e.el.style.setProperty('--qn-mh', '0px'); var need = e.el.offsetHeight; e.el.style.setProperty('--qn-mh', mh); // as tall as its words alone
        var low = (T.by[id] || []).map(function (x) { return T.N[x].r; }).concat(eng.linItems().filter(function (i) { return i.ab === id; }).map(function (i) { return i.r; })).reduce(function (m, r) { return Math.max(m, r.y + r.h + 20 - q.r.y); }, 0);
        var h = Math.ceil(Math.max(Math.min(was, P.h), need, low, was - by)); if (h >= was - 0.5) break;
        var up = q.c && T.N[q.c], end = q.r.y + was; lnSize(id, q.b.w || q.r.w, h); layout(); done = true;
        if (!up || up.r.y + up.r.h - end > 44) break; // the paper around it had room to spare: it was not this card that made it tall
        by = was - h; was = up.r.h; id = q.c;
      }
      return done;
    }

    // (3.87.2, #304) The line typed in stays between the top of its column and whatever covers the foot of the screen (the
    // keyboard, the formatting bar). The column gets room below its last card while the typing lasts.
    function lnCaret() {
      var E = LN && LN.E; if (!E || !E.mount.contains(document.activeElement)) return;
      var col = E.mount.closest('.lin-col'), s = window.getSelection(); if (!col || !s || !s.rangeCount) return;
      var r = s.getRangeAt(0).getBoundingClientRect();
      if (!r.height && !r.top) { var at = s.anchorNode, kid = at && at.nodeType === 1 && at.childNodes[s.anchorOffset]; at = kid && kid.getBoundingClientRect ? kid : at && (at.nodeType === 1 ? at : at.parentNode); if (!at) return; r = at.getBoundingClientRect(); } // an empty line
      var vv = window.visualViewport, top = vv ? vv.offsetTop : 0, cr = col.getBoundingClientRect(), lo = Math.max(cr.top, top) + 14, hi = Math.min(cr.bottom, top + (vv ? vv.height : innerHeight));
      var fb = document.querySelector('.tabcard.low') || document.getElementById('fmtBar'); if (fb && fb.offsetHeight) { var ft = fb.getBoundingClientRect().top; if (ft > top) hi = Math.min(hi, ft); }
      ['menuFab', 'viewCtl'].forEach(function (q) { var x = document.getElementById(q), b = x && x.offsetHeight && x.getBoundingClientRect(); if (b && b.left < cr.right && b.right > cr.left && b.top > lo + 80) hi = Math.min(hi, b.top + 8); }); // the round buttons above the bar
      hi -= 16; if (hi - lo < 30) return;
      E.col = col; var z = lnZ(); col.style.paddingBottom = Math.max(LN.lg ? LN.lg.pb : 150 / z, Math.round((cr.bottom - hi + 60) / z)) + 'px';
      col.style.setProperty('--col-pb', col.style.paddingBottom); LN.el.style.setProperty('--lin-kb', Math.max(0, Math.round((lnTall() - LN.body.clientHeight) * z)) + 'px'); // (3.97.5, #354) the + at the sides count from the foot of the column: neither this room nor the keyboard may move them
      if (r.bottom > hi) col.scrollTop += (r.bottom - Math.max(lo + r.height, hi - Math.min(60, (hi - lo) * 0.25))) / z;
      else if (r.top < lo) col.scrollTop -= (Math.min(lo + 40, hi - r.height) - r.top) / z;
    }

    // ---- Lineage: changing the page. Each function below only changes; lnDone draws and saves one step for Undo.
    function lnDone(id, path) { layout(); LN.M = null; eng.linDone(); if (path) LN.path = path; else if (id) LN.path = lnPathTo(id); LN.at = 0; lnRender(true); }
    function lnWith(id) { // what moves with a card
      var n = lnModel().N[id];
      if (n.k === 'ab' || n.k === 'paper') { var w = eng.linWith(id); return { items: w.items, boxes: w.boxes, abs: w.abs }; }
      var g = n.b ? n.b.g : n.it && n.it.g; if (!g) return { items: n.it ? [n.it] : [], boxes: n.b ? [n.b.id] : [], abs: [] };
      return { items: eng.linGroup(g), boxes: boxes.filter(function (b) { return b.g === g; }).map(function (b) { return b.id; }), abs: [] };
    }
    function lnMove(id, x, y) {
      var n = lnModel().N[id], w = lnWith(id), dx = Math.max(0, Math.round(x)) - n.r.x, dy = Math.round(y) - n.r.y; if (n.k === 'ab') { dx = Math.round(x) - n.r.x; } if (!dx && !dy) return;
      boxes.forEach(function (b) { if (w.boxes.indexOf(b.id) >= 0) { b.x += dx; b.y += dy; } });
      eng.linShift(w.items, w.abs, dx, dy); LN.M = null; layout();
    }
    function lnSetC(id, c) { // the artboard it is in (null: loose on the page)
      var n = lnModel().N[id], w;
      if (n.k === 'ab' || n.k === 'paper') eng.linSet(id, { p: c || null });
      else { w = lnWith(id); boxes.forEach(function (b) { if (w.boxes.indexOf(b.id) >= 0 && !b.st) { if (c) b.ab = c; else delete b.ab; } }); eng.linTag(w.items, c); }
      LN.M = null;
    }
    function lnSize(id, w, h) { var n = lnModel().N[id]; w = Math.round(w); h = Math.round(h); if (n.b && n.tb) { n.b.w = w; n.b.h = h; eng.linSet(id, { w: w, h: h, mh: h }); layout(); } else eng.linSet(id, { w: w, h: h }); LN.M = null; }
    function lnBoth(a, b) { if (!a || !b) return a || b; var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x: x, y: y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; }
    function lnGrow(c, r) { // an artboard gets big enough for what was put in it, and so do the ones around it; what is below and beside each makes room
      for (var n = 0; c && n++ < 40;) {
        var q = lnModel().N[c], o = q.r, w = Math.max(o.w, r.x + r.w + 20 - o.x), h = Math.max(o.h, r.y + r.h + 20 - o.y), m = null;
        if (w > o.w + 0.5 || h > o.h + 0.5) { lnSize(c, w, h); m = lnRoom(c, o); }
        q = lnModel().N[c]; r = lnBoth(q.r, m); c = q.c;
      }
    }
    // (3.87.1, #300) A card got bigger than it was (o): if it now reaches a card below it, everything below on its level goes down
    // by the same amount, so rows and order stay; the same to the right. What lay over it before stays. Returns the space of what moved.
    function lnRoom(id, o) {
      var out = null;
      [['y', 'h', 'x', 'w'], ['x', 'w', 'y', 'h']].forEach(function (k) {
        var T = lnModel(), n = T.N[id], r = n.r, c = n.c || null, end = o[k[0]] + o[k[1]], d = 0, its = {}, L, bx = {}, abs = {}, dx, dy;
        if (r[k[0]] + r[k[1]] <= end + 0.5) return;
        function past(q) { return q[k[0]] >= end - 1; }
        function hit(q) { if (q[k[2]] < r[k[2]] + r[k[3]] && q[k[2]] + q[k[3]] > r[k[2]]) d = Math.max(d, r[k[0]] + r[k[1]] + Math.min(24, Math.max(0, q[k[0]] - end)) - q[k[0]]); }
        var cs = (T.by[c || LN_TOP] || []).filter(function (x) { var q = T.N[x], y = q.b && layerOfBox(q.b); return x !== id && !q.lock && !(y && y.lock) && past(q.r); });
        var all = eng.linItems(), at = {}; all.forEach(function (q) { at[q.it.id] = q; });
        var ln = all.filter(function (q) { var g = q.it.g; if (q.card || q.lock || (q.ab || null) !== c) return false; if (g && boxes.some(function (b) { return b.g === g; })) return false; return past(g ? eng.linBounds(eng.linGroup(g)) : (q.it.mi && at[q.it.mi] || q).r); });
        cs.forEach(function (x) { hit(T.N[x].r); }); ln.forEach(function (q) { hit(q.r); });
        if (d < 0.5) return; d = Math.ceil(d); dx = k[0] === 'x' ? d : 0; dy = d - dx;
        L = ln.map(function (q) { return q.it; });
        cs.forEach(function (x) { var w = lnWith(x); L = L.concat(w.items); w.boxes.forEach(function (b) { bx[b] = 1; }); w.abs.forEach(function (a) { abs[a] = 1; }); });
        L = L.filter(function (it) { if (its[it.id]) return false; its[it.id] = 1; return true; });
        boxes.forEach(function (b) { if (bx[b.id]) { b.x += dx; b.y += dy; } }); eng.linShift(L, Object.keys(abs), dx, dy); LN.M = null; layout();
        T = lnModel(); cs.forEach(function (x) { if (T.N[x]) out = lnBoth(out, T.N[x].r); }); ln.forEach(function (q) { out = lnBoth(out, { x: q.r.x + dx, y: q.r.y + dy, w: q.r.w, h: q.r.h }); });
      });
      return out;
    }
    function lnFits(id, o) { // after a card changed its size: room beside and below it, and the artboards around it big enough
      LN.M = null; var n = lnModel().N[id]; if (!n || n.r.w <= o.w + 0.5 && n.r.h <= o.h + 0.5) return false;
      var m = lnRoom(id, o); n = lnModel().N[id]; if (n.c) lnGrow(n.c, lnBoth(n.r, m)); return true;
    }
    function lnTaken(c, skip) { // what already lies on this level: cards, and lines drawn there
      var T = lnModel(), out = (T.by[c || LN_TOP] || []).filter(function (x) { return x !== skip; }).map(function (x) { return T.N[x].r; });
      eng.linItems().forEach(function (q) { if (!q.card && (q.ab || null) === (c || null)) out.push(q.r); });
      var n = c && T.N[c]; if (n && n.b && String(n.b.md || '').trim()) { var pm = editors[n.b.id] && editors[n.b.id].el.querySelector('.ProseMirror'), last = pm && pm.lastElementChild; if (last) out.push({ x: n.r.x, y: n.r.y, w: n.r.w, h: Math.min(n.r.h, last.offsetTop + last.offsetHeight + 12) }); }
      return out;
    }
    function lnHit(x, y, w, h, list, g) { for (var i = 0; i < list.length; i++) { var r = list[i]; if (x < r.x + r.w + g && x + w + g > r.x && y < r.y + r.h + g && y + h + g > r.y) return r; } return null; }
    function lnSpotIn(c, w, h, skip) { // on an artboard: below its last card, else any free place, else it grows
      var T = lnModel(), R = T.N[c].r, tk = lnTaken(c, skip), g = 16, x, y, L = T.kids[c].filter(function (k) { return k.how === 'in' && k.id !== skip; }), last = L.length && T.N[L[L.length - 1].id].r;
      function ok(x, y) { return x >= R.x + 8 && y >= R.y + 8 && x + w <= R.x + R.w - 8 && y + h <= R.y + R.h - 8 && !lnHit(x, y, w, h, tk, g - 1); }
      if (last && ok(last.x, last.y + last.h + 24)) return { x: last.x, y: last.y + last.h + 24 };
      for (y = R.y + 24; y + h <= R.y + R.h - 8; y += 12) for (x = R.x + 24; x + w <= R.x + R.w - 8; x += 12) if (ok(x, y) && (!last || y >= last.y)) return { x: x, y: y };
      var b = R.y; tk.forEach(function (r) { b = Math.max(b, r.y + r.h); });
      return { x: last ? Math.max(R.x + 24, last.x) : R.x + 24, y: b + 24 };
    }
    function lnSpotBy(id, w, h, skip) { // beside a card: to its right, going down until it is free
      var n = lnModel().N[id], tk = lnTaken(n.c, skip), x = n.r.x + n.r.w + 80, y = n.r.y, r, i = 0; while ((r = lnHit(x, y, w, h, tk, 16)) && i++ < 400) y = r.y + r.h + 24; return { x: x, y: y };
    }
    function lnEnd(id) { var n = lnModel().N[id]; return n.tb || n.id; } // what a connector holds on to
    function lnLink(a, b) { // b goes under a: a connector with an arrow (a plain line between them gets one)
      var A1 = lnEnd(a), B1 = lnEnd(b), st = hooks.linkStyle ? hooks.linkStyle() : { e: '>', k: 'curve' }, old = links.filter(function (l) { return l.a === A1 && l.b === B1 || l.e === '' && l.a === B1 && l.b === A1; })[0]; LN.M = null;
      if (old) { if (old.e === '') { old.a = A1; old.b = B1; old.e = '>'; } return; }
      links.push(lkNew({ id: 'k' + window.Notes.shortId(), a: A1, b: B1, e: st.e || '>', k: st.k }, st));
    }
    function lnRelate(a, b) { // (3.86) Related: a plain line; false if a connector already joins them
      var A1 = lnEnd(a), B1 = lnEnd(b), st = hooks.linkStyle ? hooks.linkStyle() : { k: 'curve' }; if (A1 === B1 || links.some(function (l) { return l.a === A1 && l.b === B1 || l.a === B1 && l.b === A1; })) return false;
      links.push(lkNew({ id: 'k' + window.Notes.shortId(), a: A1, b: B1, e: '', k: st.k }, st)); LN.M = null; return true;
    }
    function lnUnlink(lid) { var i = links.findIndex(function (l) { return l.id === lid; }); if (i >= 0) links.splice(i, 1); LN.M = null; }
    function lnSwapEnd(from, to) { links.forEach(function (l) { if (l.a === from) l.a = to; if (l.b === from) l.b = to; }); LN.M = null; }
    function lnFrame(id) { // an artboard round one thing, in its place
      var n = lnModel().N[id], g0 = n.gp, r = n.r, p = n.c, t = n.k === 'text' ? lnTitle(n).slice(0, 40) : n.k === 'item' && n.it.ttl ? String(n.it.ttl).slice(0, 48) : '', tk = lnTaken(p, id), m = 20, aid; while (m > 6 && lnHit(r.x - m, r.y - m, r.w + m, r.h + m, tk, 0) && !lnHit(r.x, r.y, r.w, r.h, tk, 0)) m -= 2; // (3.87.1) not over a close neighbour
      aid = eng.linNew({ x: r.x - m, y: r.y - m, w: r.w + m + 20, h: r.h + m + 20 }, p, t);
      LN.M = null; lnSetC(id, aid); if (n.k === 'text') lnSwapEnd(id, aid); lnFits(aid, r); if (p) lnGrow(p, lnModel().N[aid].r); if (g0) { lnGpPut(id, 0); lnGpPut(aid, g0); } return aid;
    }
    function lnToPaper(id, st) { // plain text becomes paper; the words stay
      var n = lnModel().N[id], b = n.b, e = editors[b.id], p = b.ab || null, g0 = n.gp; delete b.gp;
      b.w = Math.round(b.w || e.el.offsetWidth); b.st = st; b.h = Math.max(st === 'text' ? 0 : 90, Math.ceil(n.r.h + 24)); delete b.r; delete b.ab; if (st === 'sticky') { var sc = lnSticky(); if (sc) b.sc = sc; }
      layout(); if (st === 'sheet' || st === 'kraft') backPaper(e.el);
      var pid = eng.linPaper(b, p); lnFits(pid, n.r); if (g0) lnGpPut(pid, g0); return pid;
    }
    function lnSticky() { for (var i = boxes.length - 1; i >= 0; i--) if (boxes[i].st === 'sticky') return boxes[i].sc || null; return null; } // the colour last used on this page
    function lnBorn(kind, x, y, c, q) { // (3.103) q: with these words (md and what goes with them); a new card at this place, in this artboard
      var S = lnDim(kind); x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
      if (kind === 'ab') { var aid = eng.linNew({ x: x, y: y, w: S.w, h: S.h }, c, ''); LN.M = null; return aid; }
      var st = kind === 'text' ? '' : kind === 'voice' ? 'card' : kind, b = { id: 'b' + window.Notes.shortId(), x: x, y: y, w: S.w, md: '' };
      if (st) { b.st = st; b.h = S.h; if (st === 'sticky') { var sc = lnSticky(); if (sc) b.sc = sc; } }
      if (st === 'sheet' || st === 'kraft') b.z = ''; else if (eng.topAnchor) b.z = eng.topAnchor();
      var al = eng.activeLayer ? eng.activeLayer() : null; if (al && al !== ink[0].id) b.l = al;
      if (!st && c) b.ab = c; if (q) { delete b.sc; Object.assign(b, q); }
      boxes.push(b); mountBox(b); if (!st && eng.zBox) eng.zBox(b.id); applyBoxLayers(); layout(); if (q && st) vFit(b);
      LN.keep = b.id; LN.M = null; if (st) return eng.linPaper(b, c); eng.linSeen(b.id); return b.id;
    }
    function lnDim(kind) { return kind === 'ab' ? { w: 320, h: 240 } : kind === 'text' ? { w: 240, h: 34 } : { w: PAPER[kind === 'voice' ? 'card' : kind].w, h: PAPER[kind === 'voice' ? 'card' : kind].h }; }
    function lnAfterNew(id, kind, path) {
      lnP({ kind: kind }); LN.keep = lnModel().N[id] && lnModel().N[id].b ? lnModel().N[id].b.id : null; lnDone(id, path);
      if (kind === 'voice') { var bid = lnModel().N[id].b.id; lnCanvas(id); if (hooks.linVoice) hooks.linVoice(bid); return; }
      if (kind === 'ab') lnRename(id); else lnEdit(id);
    }
    function lnMake(how, kind, tid) { // a new card under this one
      var t = lnModel().N[tid], path = LN.path.slice(); if (!t || t.k === 'draw') return;
      if (how === 'in' && t.k === 'text') { lnAskText(tid, function (w) { if (w === 'ln') lnMake('ln', kind, tid); else { var z = w === 'paper' ? lnToPaper(tid, 'card') : lnFrame(tid); LN.path = path.map(function (x) { return x === tid ? z : x; }); lnMake('in', kind, z); } }); return; }
      if (t.k === 'item') { var f = lnFrame(tid); path = path.map(function (x) { return x === tid ? f : x; }); LN.path = path.slice(); tid = f; }
      var S = lnDim(kind), c = how === 'in' ? tid : lnModel().N[tid].c, s = how === 'in' ? lnSpotIn(tid, S.w, S.h) : lnSpotBy(tid, S.w, S.h), id = lnBorn(kind, s.x, s.y, c);
      if (how === 'ln') lnLink(tid, id); if (c) lnGrow(c, lnModel().N[id].r);
      lnP({ how: how }); lnAfterNew(id, kind, path.concat(id));
    }
    function lnSib(dir, kind) { // a new card above or below the one in hand, on the same level and joined the same way
      var T = lnModel(), cur = lnCur(), rel = lnRel(), pk = lnPar(), n = T.N[cur], S = lnDim(kind), c = n.c, C = c && T.N[c].r, tk = lnTaken(c), G = lnMates(pk, rel), i = G.indexOf(cur) + (dir > 0 ? 1 : 0), r = n.r, R = {}, spot;
      G.forEach(function (x) { R[x] = T.N[x].r; });
      (dir > 0 ? [[r.x, r.y + r.h + 24], [r.x + r.w + 24, r.y]] : [[r.x, r.y - S.h - 24], [r.x - S.w - 24, r.y]]).some(function (q) {
        if (q[0] < 0 || q[1] < 0 || lnHit(q[0], q[1], S.w, S.h, tk, 15) || C && (q[0] < C.x + 8 || q[1] < C.y + 8 || q[0] + S.w > C.x + C.w - 8)) return false;
        R['+'] = { x: q[0], y: q[1], w: S.w, h: S.h }; if (lnOrder(G.concat('+'), R).indexOf('+') !== i) return false; spot = { x: q[0], y: q[1] }; return true;
      });
      var path = LN.path.slice(0, -1), move = !spot;
      if (!spot) { if (c) spot = lnSpotIn(c, S.w, S.h); else { var y = 0; tk.forEach(function (q) { y = Math.max(y, q.y + q.h); }); spot = { x: r.x, y: y + 40 }; } }
      var id = lnBorn(kind, spot.x, spot.y, c); if (rel && rel.how === 'ln') lnLink(pk, id); if (c) lnGrow(c, lnModel().N[id].r);
      if (move) lnReorder(pk, id, i, false, dir > 0 ? 'after' : 'before'); else if (dir < 0 && n.gp) { lnGpPut(cur, 0); lnGpPut(id, n.gp); } // (3.100) a card added above the first of a set joins that set
      lnAfterNew(id, kind, path.concat(id));
    }
    function lnMates(pk, rel) { return (lnModel().kids[pk] || []).filter(function (k) { return rel && k.how === rel.how && k.id !== LN_DRAW; }).map(function (k) { return k.id; }); } // the cards a card can change places with
    // Putting a card before or after another: the cards between change places on the page. Two neighbours keep the gap between them.
    // (3.100, #359, Founder OK 31 Dec) Space above a card, so that cards of one parent read as sets without a parent of their own.
    // `gp`, 1 to 5 steps of GP_PX, kept with the card; the first card of a parent has none. On the page the cards from it on move
    // along by the same amount (lnGapPage), and Tidy keeps the space. The space belongs to the place, not to the card: when the card
    // goes elsewhere, the next one takes it over (lnGapOut); a card put right above or below a space joins the set on that side.
    var GP_PX = 28, GP_MAX = 5, GP_NM = ['none', 'small', 'medium', 'large', 'very large', 'the most'];
    function lnGpAt(path) { var id = path[path.length - 1], K = lnModel().kids[lnPar(path)] || [], n = lnModel().N[id]; return n && n.gp && K[0] && K[0].id !== id ? Math.min(GP_MAX, n.gp) : 0; }
    function lnGpDress(c, path) { var v = lnGpAt(path); c.classList.toggle('gp', !!v); if (v) c.style.setProperty('--gp', v); else c.style.removeProperty('--gp'); }
    function lnGpPut(id, v) { var n = lnModel().N[id]; if (!n || n.k === 'draw' || (n.gp || 0) === (v || 0)) return; if (n.k === 'text') { if (v) n.b.gp = v; else delete n.b.gp; } else eng.linGp(n.k === 'item' ? n.it : id, v || 0); LN.M = null; }
    function lnGapOut(path) { // before a card leaves its parent: the space above it stays for the next card
      var id = path[path.length - 1], T = lnModel(), n = T.N[id], K = (T.kids[lnPar(path)] || []).map(function (k) { return k.id; }), i = K.indexOf(id), x = K[i + 1], g = n && n.gp || 0; if (i < 0 || !n) return;
      var xg = x && T.N[x].gp || 0; lnGpPut(id, 0); if (x) lnGpPut(x, i ? Math.max(xg, g) : 0);
    }
    function lnGapPage(prev, id, d) { // the card and what comes after it on its level go down (or to the right, if it stands beside the one before) by d; back by as much as is free. Returns how far
      LN.M = null; var T = lnModel(), n = T.N[id], p = T.N[prev]; if (!n || !p || n.k === 'draw' || n.c !== p.c || !d || n.lock) return 0;
      var r = n.r, q = p.r, c = n.c || null, K = r.y >= q.y + Math.min(q.h, r.h) * 0.5 ? ['y', 'h', 'x', 'w'] : r.x > q.x ? ['x', 'w', 'y', 'h'] : null, bx = {}, abs = {}, its = {}, L; if (!K) return 0;
      function past(z) { return K[0] === 'y' ? z.y >= r.y - Math.min(z.h, r.h) * 0.5 + 1 : z.x >= r.x - 1 && z.y < r.y + r.h && z.y + z.h > r.y; }
      function stuck(x) { var m = T.N[x], y = m.b && layerOfBox(m.b); return m.lock || y && y.lock; }
      var all = eng.linItems(), at = {}, own = lnWith(prev), held = [q]; all.forEach(function (z) { at[z.it.id] = z; });
      var cs = (T.by[c || LN_TOP] || []).filter(function (x) { if (x === prev) return false; if (!stuck(x) && past(T.N[x].r)) return true; held.push(T.N[x].r); return false; });
      var ln = all.filter(function (z) { var g = z.it.g; if (z.card || (z.ab || null) !== c || own.items.indexOf(z.it) >= 0) return false; if (g && boxes.some(function (b) { return b.g === g; })) return false; if (!z.lock && past(g ? eng.linBounds(eng.linGroup(g)) : (z.it.mi && at[z.it.mi] || z).r)) return true; held.push(z.r); return false; });
      if (cs.indexOf(id) < 0) return 0;
      if (d < 0) { // not onto what stays
        var room = -d; cs.map(function (x) { return T.N[x].r; }).concat(ln.map(function (z) { return z.r; })).forEach(function (m) { held.forEach(function (h) { if (h[K[2]] < m[K[2]] + m[K[3]] && h[K[2]] + h[K[3]] > m[K[2]] && h[K[0]] + h[K[1]] <= m[K[0]] + 1) room = Math.min(room, Math.max(0, m[K[0]] - h[K[0]] - h[K[1]] - 8)); }); });
        d = -Math.floor(room); if (!d) return 0;
      }
      L = ln.map(function (z) { return z.it; }); cs.forEach(function (x) { var w = lnWith(x); L = L.concat(w.items); w.boxes.forEach(function (b) { bx[b] = 1; }); w.abs.forEach(function (a) { abs[a] = 1; }); });
      L = L.filter(function (it) { if (its[it.id]) return false; its[it.id] = 1; return true; });
      var dx = K[0] === 'x' ? d : 0, dy = d - dx, out = null; boxes.forEach(function (b) { if (bx[b.id]) { b.x += dx; b.y += dy; } }); eng.linShift(L, Object.keys(abs), dx, dy); LN.M = null; layout();
      if (c && d > 0) { T = lnModel(); cs.forEach(function (x) { out = lnBoth(out, T.N[x].r); }); lnGrow(c, out); }
      return d;
    }
    function lnGapSet(pk, id, v) { // one card's space, on its level and on the page
      var K = (lnModel().kids[pk] || []).map(function (k) { return k.id; }), i = K.indexOf(id), g = lnModel().N[id].gp || 0; if (i < 1) return 0; v = Math.max(0, Math.min(GP_MAX, v)); if (v === g) return 0;
      lnGpPut(id, v); return lnGapPage(K[i - 1], id, (v - g) * GP_PX);
    }
    function lnGapDo(path, id, v) { // from the + or the list: one step for Undo; the card in hand stays where it is on the screen
      var c = lgOn() ? LN.lg.el[lnKey(path)] : LN.body.querySelector('.lin-c.hand'), st = c && lnStayOf(c); lnGapSet(lnPar(path), id, v); LN.stay = st; lnDone(null, path.slice()); if (LN) LN.stay = null;
    }
    function lnReorder(pk, id, to, quiet, w) { // w: 'before' (the card now after it) or 'after' (the one before it), where there is a space between the two
      var T = lnModel(), K = (T.kids[pk] || []).map(function (k) { return k.id; }), rel = T.kids[pk].filter(function (k) { return k.id === id; })[0], G = lnMates(pk, rel), from = G.indexOf(id), want = G.slice(), g = {}, g1 = {};
      to = Math.max(0, Math.min(G.length - 1, to)); if (from < 0) return false; if (!K.some(function (x) { return T.N[x].gp; })) return lnReorder1(pk, id, to, quiet);
      want.splice(from, 1); want.splice(to, 0, id); w = w || (to < from ? 'before' : to > from ? 'after' : ''); K.forEach(function (x) { g[x] = g1[x] = T.N[x].gp || 0; });
      var i = K.indexOf(id), nx = K[i + 1], t = w === 'before' && want[to + 1]; if (nx) g1[nx] = i ? Math.max(g1[nx], g1[id]) : 0; g1[id] = 0; if (t && !(to === from && nx !== t)) { g1[id] = to ? g1[t] : 0; g1[t] = 0; }
      if (to === from && !K.some(function (x) { return g[x] !== g1[x]; })) return false;
      // the page: the spaces of this parent are closed, the cards change places, and the spaces open again where they belong now
      var moved = 0, full = 0, ok = true; K.slice(1).reverse().forEach(function (x) { if (!g[x]) return; full += g[x]; moved -= lnGapPage(K[K.indexOf(x) - 1], x, -g[x] * GP_PX); });
      K.forEach(function (x) { lnGpPut(x, 0); }); var part = full ? Math.min(1, moved / (full * GP_PX)) : 1; LN.M = null; if (to !== from) ok = lnReorder1(pk, id, to, quiet);
      LN.M = null; if (!ok) g1 = g; K = (lnModel().kids[pk] || []).map(function (k) { return k.id; });
      K.forEach(function (x, j) { if (!j || !g1[x]) return; lnGpPut(x, g1[x]); lnGapPage(K[j - 1], x, Math.round(g1[x] * GP_PX * part)); }); return ok;
    }
    function lnReorder1(pk, id, to, quiet) {
      var T = lnModel(), rel = T.kids[pk].filter(function (k) { return k.id === id; })[0], G = lnMates(pk, rel), from = G.indexOf(id), want = G.slice(), R0 = {}, lk0;
      to = Math.max(0, Math.min(G.length - 1, to)); if (from < 0 || to === from) return false; want.splice(from, 1); want.splice(to, 0, id);
      var span = G.slice(Math.min(from, to), Math.max(from, to) + 1), c = T.N[id].c;
      if (span.some(function (x) { return T.N[x].c !== c; })) { if (!quiet) lnSay('These cards are in different artboards, so they can\u2019t change places. Move one of them on the canvas.'); return false; }
      if ((lk0 = span.filter(function (x) { return T.N[x].lock; })[0])) { if (!quiet || lk0 !== id) lnSay(lk0 === id ? 'This card is locked: tap the lock in its row first.' : '\u201c' + lnCut(T.N[lk0], 30) + '\u201d is locked and keeps its place.'); return false; } // (3.90)
      function fresh() { var o = {}; G.forEach(function (x) { var r = T.N[x].r; o[x] = { x: r.x, y: r.y, w: r.w, h: r.h }; }); return o; }
      var ways = [function (r) {
        for (var o = G.slice(), i = from, d = to > from ? 1 : -1; i !== to; i += d) {
          var j = Math.min(i, i + d), a = r[o[j]], b = r[o[j + 1]], ax = a.x, ay = a.y;
          if (b.y >= a.y + a.h - 1) { a.x = b.x; a.y = b.y + b.h - a.h; b.x = ax; b.y = ay; } else if (b.x >= a.x + a.w - 1) { a.x = b.x + b.w - a.w; a.y = b.y; b.x = ax; b.y = ay; } else { a.x = b.x; a.y = b.y; b.x = ax; b.y = ay; }
          var x = o[j]; o[j] = o[j + 1]; o[j + 1] = x;
        }
      }, function (r) { var s = G.map(function (x) { return [r[x].x, r[x].y]; }); want.forEach(function (x, i) { r[x].x = s[i][0]; r[x].y = s[i][1]; }); },
      function (r) { var x0 = Infinity, y = Infinity; G.forEach(function (x) { x0 = Math.min(x0, r[x].x); y = Math.min(y, r[x].y); }); want.forEach(function (x) { r[x].x = x0; r[x].y = y; y += r[x].h + 24; }); }];
      function good(r, clean) {
        if (lnOrder(G, r).join() !== want.join()) return false; if (!clean) return true;
        var rest = lnTaken(c).filter(function (q) { return !G.some(function (x) { return T.N[x].r === q; }); });
        return !G.some(function (x, i) { var a = r[x], a0 = T.N[x].r; return lnHit(a.x, a.y, a.w, a.h, rest, -1) && !lnHit(a0.x, a0.y, a0.w, a0.h, rest, -1) || G.some(function (z, j) { return j > i && lnHit(a.x, a.y, a.w, a.h, [r[z]], -1) && !lnHit(a0.x, a0.y, a0.w, a0.h, [T.N[z].r], -1); }); });
      }
      var pick = null; [true, false].some(function (cl) { return ways.some(function (w) { var r = fresh(); w(r); if (good(r, cl)) { pick = r; return true; } }); });
      if (!pick) return false;
      G.forEach(function (x) { lnMove(x, pick[x].x, pick[x].y); }); if (c) G.forEach(function (x) { lnGrow(c, lnModel().N[x].r); });
      return true;
    }
    // (3.86) Four ways to put a card under another: 'in' (it moves into it), 'ln' (it moves beside it, with an arrow), 'also' (it stays where
    // it is and an arrow is added), 'rel' (a plain line, no parent). kids: 'with' what is under it, or 'one': that goes up to where the card was.
    function lnTail(id) { // the linked cards that go along: on its level, and only under it (or under each other)
      var T = lnModel(), c = T.N[id].c, set = {}, out = [], more = true; set[id] = 1;
      while (more) { more = false; Object.keys(set).forEach(function (x) { T.kids[x].forEach(function (k) { if (k.how !== 'ln' || set[k.id] || T.N[k.id].c !== c || !T.ups[k.id].every(function (u) { return u.how === 'ln' && set[u.id]; })) return; set[k.id] = 1; out.push(k.id); more = true; }); }); }
      return out;
    }
    function lnBring(id, tail) { // after the card moved to another artboard
      var c = lnModel().N[id].c; tail.forEach(function (x) { var q = lnModel().N[x]; if (!q || q.c === c) return; var s = lnSpotBy(id, q.r.w, q.r.h, x); lnMove(x, s.x, s.y); lnSetC(x, c); if (c) lnGrow(c, lnModel().N[x].r); });
    }
    function lnFree(path) { // what is under this card goes up to the card's own place
      var T = lnModel(), id = path[path.length - 1], pk = lnPar(path), rel = lnRel(path), n = T.N[id], ks = T.kids[id].slice(), ins = (T.by[id] || []).slice();
      ins.forEach(function (x) { lnSetC(x, n.c); if (n.c) lnGrow(n.c, lnModel().N[x].r); });
      ks.forEach(function (k) { if (k.how === 'ln') lnUnlink(k.lid); if (rel && rel.how === 'ln' && k.id !== pk) lnLink(pk, lnModel().N[k.id].k === 'item' ? lnFrame(k.id) : k.id); });
    }
    function lnPut1(path, tid, how, kids) { // changes only; returns the card's id (an artboard's, if it got a frame)
      var id = path[path.length - 1], n = lnModel().N[id], rel = lnRel(path), pk = lnPar(path);
      if (how === 'rel' || how === 'also') { if (n.k === 'item') id = lnFrame(id); if (how === 'rel') return lnRelate(tid, id) ? id : null; lnLink(tid, id); return id; }
      if (pk !== tid) lnGapOut(path); if (kids === 'one') lnFree(path); var tail = kids === 'one' ? [] : lnTail(id);
      if (how === 'ln' && n.k === 'item') id = lnFrame(id);
      if (rel && rel.how === 'ln' && (pk !== tid || how === 'in')) lnUnlink(rel.lid);
      n = lnModel().N[id];
      if (how === 'in') {
        if (n.c !== tid) { var s = lnSpotIn(tid, n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, tid); lnGrow(tid, lnModel().N[id].r); }
      } else {
        var c = lnModel().N[tid].c;
        if (n.c !== c) { var s2 = lnSpotBy(tid, n.r.w, n.r.h, id); lnMove(id, s2.x, s2.y); lnSetC(id, c); if (c) lnGrow(c, lnModel().N[id].r); } // on the same level it stays where it is
        lnLink(tid, id);
      }
      lnBring(id, tail); return id;
    }
    function lnSetAt(got, pk, at) { // (3.93, #323) the cards just put under pk go before or after the card at.id there
      var prev = null; got.forEach(function (id) {
        LN.M = null; var rel = (lnModel().kids[pk] || []).filter(function (k) { return k.id === id; })[0], G = rel ? lnMates(pk, rel).filter(function (x) { return x !== id; }) : [], i = G.indexOf(prev && at.after ? prev : at.id); prev = id;
        if (i >= 0) lnReorder(pk, id, i + (at.after ? 1 : 0), true, at.after ? 'after' : 'before');
      });
    }
    function lnPutAll(ps, tid, how, kids, at) { // one or several cards, one step for Undo; you stay where you are
      var T = lnModel(), t = T.N[tid], why = '', all = ps.map(function (p) { return p[p.length - 1]; }); if (!t) return;
      if (t.k === 'draw') { lnSay('Drawings are moved on the canvas: pick a part there and tap Make a card.'); return; }
      ps = ps.filter(function (p) {
        var id = p[p.length - 1], n = T.N[id]; if (!n) return false;
        if (n.k === 'draw') { why = 'Drawings are moved on the canvas: pick a part there and tap Make a card.'; return false; }
        if (id === tid || how !== 'rel' && lnUnder(tid, id)) { why = how === 'rel' ? 'That is the same card.' : 'A card can\u2019t go under itself or under a card below it.'; return false; }
        if ((how === 'in' || how === 'ln') && n.lock) { why = 'This card is locked: tap the lock in its row first.'; return false; }
        return how === 'rel' || how === 'also' || kids === 'one' || !all.some(function (x) { return x !== id && x !== tid && lnUnder(id, x); }); // it goes along with the picked card it is under
      });
      if (!ps.length) { if (why) lnSay(why); return; }
      if (how === 'in' && t.k === 'text') { lnAskText(tid, function (w) { if (w === 'ln') { lnPutAll(ps, tid, 'ln', kids, at); return; } var z = w === 'paper' ? lnToPaper(tid, 'card') : lnFrame(tid), sw = function (p) { return p.map(function (x) { return x === tid ? z : x; }); }; LN.path = sw(LN.path); lnPutAll(ps.map(sw), z, 'in', kids, at); }); return; }
      var stay = how === 'rel' || how === 'also' ? function (P0) { return function (m) { return P0.map(function (x) { return m[x] || x; }); }; }(LN.path.slice()) : lnStay(ps, tid), m = {}, t0 = tid, name = ps.length > 1 ? ps.length + ' cards' : '\u201c' + lnCut(T.N[ps[0][ps[0].length - 1]], 30) + '\u201d', got = [];
      if (t.k === 'item') { tid = lnFrame(tid); m[t0] = tid; }
      ps.forEach(function (p) { p = p.map(function (x) { return m[x] || x; }); if (!lnRel(p)) p = lnPathTo(p[p.length - 1]); var id = p[p.length - 1], z = lnPut1(p, tid, how, kids); if (z) { got.push(z); if (z !== id) m[id] = z; } });
      if (!got.length) { if (how === 'rel') lnSay('A connector already joins these cards.'); lnDone(null, stay(m)); return; }
      if (at && (how === 'in' || how === 'ln')) lnSetAt(got, tid, at); else if (how === 'in' || how === 'ln') lnP({ how: how }); LN.sel = null; LN.flash = { id: tid, t: Date.now() }; LN.M = null;
      lnDone(null, stay(m)); var tn = '\u201c' + lnCut(lnModel().N[tid], 30) + '\u201d';
      lnTell(name + (how === 'rel' ? ' and ' + tn + ' are related' : how === 'also' ? (ps.length > 1 ? ' also show under ' : ' also shows under ') + tn : (ps.length > 1 ? ' are' : ' is') + ' now under ' + tn), function () { var T = lnModel(); return !T.N[tid] ? null : how === 'rel' ? lnPathTo(tid) : T.N[got[0]] ? lnPathTo(tid).concat(got[0]) : null; });
    }
    function lnPutLinked(ps, tid, mv, at) { // (3.101, #362) linked duplicates of these cards go under tid; the cards themselves stay
      var T = lnModel(), t = T.N[tid], got = [], keep = LN.path.slice(), nm = ps.length > 1 ? 'Linked duplicates of ' + ps.length + ' cards' : 'A linked duplicate of \u201c' + lnCut(T.N[ps[0][ps[0].length - 1]], 26) + '\u201d', how = t.k === 'text' || t.k === 'item' ? 'ln' : mv;
      ps = ps.filter(function (p) { var id = p[p.length - 1]; return T.N[id] && T.N[id].k !== 'draw' && id !== tid && !lnUnder(tid, id); }); if (!ps.length || t.k === 'draw') { lnSay('Drawings are copied on the canvas: pick them there and tap Linked duplicate.'); return; }
      if (t.k === 'item') { var z = lnFrame(tid); keep = keep.map(function (x) { return x === tid ? z : x; }); tid = z; }
      ps.forEach(function (p) {
        var nid = lnDup(p.map(function (x) { return x === t.id ? tid : x; }), true, true, true); LN.M = null; LN.keep = null; if (!nid || !lnModel().N[nid]) return;
        if (how === 'in') { var n = lnModel().N[nid], s = lnSpotIn(tid, n.r.w, n.r.h, nid); lnMove(nid, s.x, s.y); lnSetC(nid, tid); lnGrow(tid, lnModel().N[nid].r); }
        else { if (lnModel().N[nid].k === 'item') nid = lnFrame(nid); var c = lnModel().N[tid].c, m = lnModel().N[nid], s2 = lnSpotBy(tid, m.r.w, m.r.h, nid); lnMove(nid, s2.x, s2.y); lnSetC(nid, c); if (c) lnGrow(c, lnModel().N[nid].r); lnLink(tid, nid); }
        got.push(nid);
      });
      if (at && got.length) lnSetAt(got, tid, at);
      lnDone(null, keep); lnTell(nm + (ps.length > 1 ? ' are' : ' is') + ' now under \u201c' + lnCut(lnModel().N[tid], 26) + '\u201d', function () { return got[0] && lnModel().N[got[0]] ? lnPathTo(got[0]) : null; });
    }
    function lnOut1(path) { // one level up: beside the card it was under; returns its new way from the top
      var rel = lnRel(path), id = path[path.length - 1], pk = lnPar(path), n = lnModel().N[id];
      var up = path.slice(0, -1), ur = lnRel(up), c = lnModel().N[pk].c, gp = lnPar(up), tail = lnTail(id); lnGapOut(path);
      if (rel.how === 'ln') lnUnlink(rel.lid);
      if (n.c !== c) { var s = lnSpotBy(pk, n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, c); if (c) lnGrow(c, lnModel().N[id].r); }
      if (ur && ur.how === 'ln') { if (n.k === 'item') id = lnFrame(id); lnLink(gp, id); }
      lnBring(id, tail); LN.M = null; return up.slice(0, -1).concat(id);
    }
    function lnOutAll(ps, depth, at) { // depth: how many parents are left (a card dropped on a parent in the bar)
      ps = ps.filter(function (p) { return p.length - 1 > depth && lnRel(p); }); if (!ps.length) return;
      if (ps.some(function (p) { return lnModel().N[p[p.length - 1]].lock; })) { lnSay('This card is locked: tap the lock in its row first.'); return; }
      var stay = lnStay(ps), name = ps.length > 1 ? ps.length + ' cards are' : '\u201c' + lnCut(lnModel().N[ps[0][ps[0].length - 1]], 30) + '\u201d is', to = null, all = [];
      ps.forEach(function (p) { while (p.length - 1 > depth && lnRel(p)) p = lnOut1(p); to = to || p; all.push(p[p.length - 1]); }); if (at) lnSetAt(all, LN_TOP, at);
      LN.sel = null; lnDone(null, stay()); var par = to.length > 1 ? to[to.length - 2] : null;
      lnTell(name + (par ? ' now under \u201c' + lnCut(lnModel().N[par], 30) + '\u201d' : ' now at the top of the note'), function () { return lnModel().N[to[to.length - 1]] ? to : null; });
    }
    function lnKind(id, k) { // a card changes its look: the paper kinds and the artboard are the same thing; plain text and paper trade places
      var n = lnModel().N[id], b = n.b, path = LN.path.slice(), z = id; if (n.lock) { boxLocked({ lk: 1 }); return; }
      if (n.k === 'text') { if (k === 'text') return; z = k === 'ab' ? lnFrame(id) : lnToPaper(id, k); }
      else if (n.k === 'paper' && k === 'text') { var p0 = n.c; eng.linLift(id); delete b.st; delete b.sc; delete b.h; if (p0) b.ab = p0; else delete b.ab; eng.linSeen(b.id); z = b.id; LN.keep = b.id; }
      else if (n.k === 'paper' && k === 'ab') {
        if (b.pt) ldKeep(b); var t = String(b.md || '').trim(), one = t && t.length < 48 && !/\n/.test(t); eng.linSet(id, { tb: null, st: null, sc: null, mh: null, w: n.r.w, h: n.r.h }); if (t) eng.linSet(id, { n: lnTitle(n).slice(0, 48) }); else eng.linSet(id, { n: n.named || 'Artboard' });
        lnSwapEnd(b.id, id); delete b.st; delete b.sc; delete b.h;
        if ((!t || one) && boxes.length > 1) boxApi().remove([b.id]); else { b.ab = id; b.x += 14; b.y += 12; b.w = Math.max(120, Math.round(n.r.w - 28)); eng.linSeen(b.id); }
      } else if (n.k === 'paper') { b.st = k; if (k === 'sticky') { if (!b.sc && lnSticky()) b.sc = lnSticky(); } else delete b.sc; eng.linSet(id, { st: k, sc: b.sc || null }); if (k === 'sheet' || k === 'kraft') backPaper(editors[b.id].el); }
      else if (n.k === 'ab' && k !== 'ab') {
        var nm = n.nm, nb = { id: 'b' + window.Notes.shortId(), x: Math.max(0, Math.round(n.r.x)), y: Math.round(n.r.y), w: Math.round(n.r.w), h: Math.round(n.r.h), md: /^Artboard \d+$/.test(nm) ? '' : '**' + nm.replace(/[*_]/g, '') + '**', st: k, z: '' };
        if (k === 'sticky' && lnSticky()) nb.sc = lnSticky(); boxes.push(nb); var e = mountBox(nb); backPaper(e.el); applyBoxLayers(); layout(); eng.linSeen(nb.id);
        eng.linSet(id, { n: null, tb: nb.id, st: k, sc: nb.sc || null, mh: nb.h, x: nb.x, y: nb.y, w: nb.w, h: nb.h }); lnSwapEnd(id, nb.id);
      }
      LN.M = null; layout(); lnFits(z, n.r); if (n.gp) lnGpPut(z, n.gp); lnDone(null, path.map(function (x) { return x === id ? z : x; }));
    }
    function lnDelete(id, all) {
      var n = lnModel().N[id], ins = (lnModel().by[id] || []).length; if (!n) return;
      if (n.lock || n.b && boxLocked(n.b)) { if (n.lock) lnSay('This card is locked: tap the lock in its row first.'); return; }
      if (all == null && ins) { lnPop('<b class="tt">Delete \u201c' + lnEsc(lnCut(n, 40)) + '\u201d</b><button type="button" class="ln-l" data-v="all">Delete it with the ' + ins + (ins > 1 ? ' cards' : ' card') + ' inside</button><button type="button" class="ln-l" data-v="one">Delete only this card <small>what is inside goes one level up</small></button>', function (v) { lnPopEnd(); lnDelete(id, v === 'all'); }); return; }
      lnGapOut(id === lnCur() ? LN.path : lnPathTo(id)); n = lnModel().N[id];
      if (n.k === 'item') { eng.linDel([n.it]); eng.linDone(); }
      else if (n.k === 'text') { if (boxes.length === 1) { editors[n.b.id].ed.commands.clearContent(); n.b.md = ''; changed('layout'); } else removeBox(id); }
      else eng.abDelete(id, all !== false, true);
      LN.M = null; lnRender(true); lnSay('Deleted. Undo brings it back.');
    }
    function lnRename(id) {
      var n = lnModel().N[id], c = LN.body.querySelector('.lin-c.hand'), nm = c && c.querySelector('.lin-nm'); if (!n || n.k !== 'ab' || !nm || nm.querySelector('input')) return;
      var i = el('input', 'lin-in'), done = false; i.type = 'text'; i.value = n.nm; i.maxLength = 60; i.setAttribute('aria-label', 'Name of this card'); nm.textContent = ''; nm.appendChild(i); i.focus(); i.select();
      function end(ok) { if (done) return; done = true; if (LN) { LN.nm = null; if (ok && i.value.trim() && i.value.trim() !== n.nm) eng.abRename(id, i.value); lnSoon(); } }
      if (n.lock) { nm.textContent = n.nm; boxLocked({ lk: 1 }); return; }
      LN.nm = i; LN.old = true; i.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }); i.addEventListener('blur', function () { end(true); });
    }

    // ---- Nest: a card's own settings (3.90, #299; only on request since 3.92, #305, #307). The button on the card in hand (lnAdds)
    // brings them out: a row under the card, or a panel at the side (lnP().set); they stay out from card to card (LN.cs). What they
    // show is made in app.js ("Nest: a card's own settings"); what it does to the page is here (self.linSet), one step for Undo each.
    // LN.set: the settings themselves. LN.row: their place under the card; once the card is scrolled away LN.set floats at that edge
    // of the screen and LN.row keeps the room (LN.fl). LN.side: the panel; the columns get narrower beside it (lnW), nothing is covered.
    function lnSideW() { return !LN || !LN.cs || LN.sel || LN.sideOff || lnP().set !== 'side' ? 0 : lnWide() ? 340 : Math.max(222, Math.min(262, Math.round(lnWw() * 0.505))); }
    function lnW() { return lnWw() - lnSideW(); }
    function lnSet(onn) { // the settings come or go
      var idle = LN.idle, side = lnP().set === 'side'; LN.cs = !!onn; if (LN.crop) { LN.crop = null; LN.old = true; } if (side || LN.old) { LN.old = true; lnRender(true); if (idle) lnIdle(); } else lnRowPut(); lnWatch();
    }
    function lnSetBack(ask) { // Back: what is open in the row closes; the panel closes
      if (!LN || !LN.cs) return false; if (lnSideW()) { if (!ask) lnSet(false); return true; } return !!(hooks.linRowShut && hooks.linRowShut(ask));
    }
    function lnTiny() { var w = LN.rowC ? LN.rowC.offsetWidth * lnZ() : 999; return w < 200 ? Math.min(440, lnWw() - 28) : 0; } // (3.93) zoomed out, cards are too narrow for the row: it stands at the foot of the screen
    function lnFloat(f, up) {
      var W = LN.row, S = LN.set; if (!f) { if (LN.fl) { LN.fl = ''; W.style.height = W.style.minHeight = ''; S.classList.remove('fl'); S.style.cssText = ''; } return; }
      var r = W.getBoundingClientRect(), q = LN.body.getBoundingClientRect(), h = W.offsetHeight, tw = lnTiny(); if (tw) r = { left: q.left + 14, width: tw }; if (tw) W.style.height = W.style.minHeight = '0'; else if (!LN.fl) W.style.height = h + 'px'; LN.fl = up ? 'up' : 'dn'; S.classList.add('fl');
      S.style.cssText = 'left:' + r.left + 'px;width:' + r.width + 'px;' + (up ? 'top:' + (q.top + 6) + 'px' : 'bottom:' + (innerHeight - q.bottom + lnFoot() + (LN.el.classList.contains('low') ? 62 : 0)) + 'px');
    }
    function lnFloats() { // is the card scrolled away, up or down? (sideways nothing is in hand)
      if (!LN || !LN.row || !LN.row.isConnected || !LN.rowC) return; var was = LN.fl || '', q = LN.body.getBoundingClientRect(), r = LN.rowC.getBoundingClientRect(), f = '';
      if (!LN.idle && !LN.E && r.right > q.left + 20 && r.left < q.right - 20) f = r.bottom <= q.top + 1 ? 'up' : r.top >= q.bottom - 1 ? 'dn' : ''; if (f && lnTiny() || !LN.idle && !LN.E && lnTiny()) f = 'dn';
      if (f && !lnTiny() && LN.row.classList.contains('open')) { var w = LN.row.getBoundingClientRect(); if (w.bottom > q.top && w.top < q.bottom) f = ''; } // what is open under it still shows
      if (f === was) return; lnFloat(f, f === 'up'); lnFill();
    }
    function lnFill() { // what they show
      var S = LN && LN.set, q = S && S.isConnected && lnInfo(), sw = lnSideW(), k; if (!q) return;
      if (sw) { q.w = sw; q.side = true; } else {
        k = [lnWw(), LN.lg ? LN.lg.cw : 0, lnP().look, lnZ()].join(); if (LN.rowK !== k) { LN.rowK = k; LN.rowW = Math.round(LN.rowC.offsetWidth * lnZ()); } // (measured once: it makes the browser lay out every card)
        q.w = LN.fl && lnTiny() ? lnTiny() : LN.rowW; q.fl = LN.fl || '';
      }
      hooks.linRow(S, q); if (!sw) LN.row.classList.toggle('open', S.classList.contains('open')); if (LN.crop) lnCropDraw(); lnWatch();
    }
    function lnRowPut() {
      if (!LN || !hooks.linRow) return; var id = lnCur(), c = LN.cs && id && id !== LN_DRAW && !LN.sel ? LN.body.querySelector('.lin-c.hand') : null, sw = lnSideW(), S = LN.set, W = LN.row, P = LN.side;
      if (LN.crop && (!c || LN.crop.id !== id)) LN.crop = null; if (c && c.classList.contains('loop')) c = null;
      [].forEach.call(LN.body.querySelectorAll('.lin-b.set'), function (b) { b.setAttribute('aria-pressed', !!LN.cs); });
      LN.el.classList.toggle('rowby', !!c && !sw);
      if (!S) { S = LN.set = el('div', 'lin-set'); W = LN.row = el('div', 'lin-setw'); if (window.IntersectionObserver) LN.rowIO = new IntersectionObserver(lnFloats); }
      if (LN.rowC !== c || sw) { if (LN.rowId !== id || sw || !c) lnFloat(false); if (LN.rowIO) { LN.rowIO.disconnect(); if (c && !sw) { LN.rowIO.observe(c); LN.rowIO.observe(W); } } LN.rowC = c; }
      if (!sw && P) { P.remove(); P = LN.side = null; }
      if (sw) {
        W.remove(); if (!P) { P = LN.side = el('div', 'lin-side', LN.el); P.setAttribute('role', 'region'); P.setAttribute('aria-label', 'Card settings'); P.innerHTML = '<div class="hd"><b>Card settings</b><button type="button" data-ln="setx" aria-label="Close the settings">\u00d7</button></div><p>Tap a card to see its settings.</p>'; }
        if (S.parentNode !== P) P.appendChild(S); P.classList.toggle('none', !c); if (!c) return;
      } else {
        if (!c) { W.remove(); return; }
        if (S.parentNode !== W) W.appendChild(S); if (c.nextSibling !== W) c.parentNode.insertBefore(W, c.nextSibling);
      }
      if (LN.rowId !== id && !S.classList.contains('open')) { LN.rowId = id; cancelAnimationFrame(LN.rowR); LN.rowR = requestAnimationFrame(function () { LN && (LN.rowR = requestAnimationFrame(function () { if (LN && LN.set === S && lnCur() === id) lnFill(); })); }); } else { LN.rowId = id; lnFill(); } // another card: it shows first, its row a moment later
    }
    function lnInfo() { // what the row has to know about the card in hand
      var id = LN && lnCur(), n = id && lnModel().N[id]; if (!n || n.k === 'draw') return null; var b = n.b, e = b && editors[b.id], mk = n.it && n.it.mk;
      var q = { id: id, k: n.k, lock: !!n.lock, r: { x: n.r.x, y: n.r.y, w: n.r.w, h: n.r.h }, nm: lnTitle(n) };
      q.kind = n.k === 'ab' ? 'ab' : n.k === 'item' && eng.linLive(n.it) ? 'live' : n.k === 'item' ? { audio: 'clip', video: 'file', file: 'file', link: 'link', web: 'link', thumb: 'link', note: 'note', notecard: 'note' }[mk] || 'pic' : auList(b).some(function (x) { return x.f; }) ? 'voice' : n.k === 'text' ? 'text' : b.st;
      if (b) { q.st = b.st || ''; q.sc = b.sc || ''; q.base = PAPER_C[b.st] || ''; q.ed = e && e.ed; q.au = auList(b); }
      if (n.it) { q.src = n.it.src; q.mk = mk || ''; q.ttl = n.it.ttl || ''; q.fx = eng.linEff(id); }
      if (n.k === 'ab') q.ab = eng.linAb(id); q.crop = !!(LN.crop && LN.crop.id === id); return q;
    }
    self.linHandBack = function () { if (LN && !lgGo()) lnRender(true); }; // to the card in hand, from its row that stayed
    self.linInfo = lnInfo; self.linRowDraw = function () { if (LN) lnRowPut(); }; self.linStill = function () { if (LN && LN.live) { LN.live = false; lnSoon(); } }; // the finger is off the slider
    function lnBatch(f) { noRec++; try { return f(); } finally { noRec--; record(); } }
    function lnSettle(o) { lnFits(lnCur(), o); layout(); LN.M = null; eng.linDone(); LN.old = true; lnRender(); } // after a change: room for the card, drawn, one step
    function lnLetters(ed) { // the letters of a card, as its first words have them
      var a = {}; ed.state.doc.descendants(function (nd) { if (!a.got && nd.isText) { a.got = 1; nd.marks.forEach(function (m) { if (m.type.name === 'textStyle') { a.ff = m.attrs.fontFamily; a.fs = m.attrs.fontSize; a.c = m.attrs.color; } }); } });
      return { ff: a.ff || '', fs: a.fs || '', c: a.c || '' };
    }
    function lnLettersTo(ed, L) { var c = ed.chain().selectAll(); c = L.ff ? c.setFontFamily(L.ff) : c.unsetFontFamily(); c = L.fs ? c.setFontSize(L.fs) : c.unsetFontSize(); c = L.c ? c.setColor(L.c) : c.unsetColor(); c.run(); } // (not how it is aligned: that isn't kept in the note file)
    function lnTextDone(b) { clearTimeout(mdTimer); clearTimeout(textTimer); flushText(b.id); layout(); }
    self.linText = function (f) { // f(chain with every word of the card picked, editor)
      var n = LN && lnModel().N[lnCur()], b = n && n.b, e = b && editors[b.id]; if (!e) return false; if (boxLocked(b)) return false; var ed = e.ed, o = n.r, sl = ed.state.selection, a = sl.from, z = sl.to;
      lnBatch(function () { f(ed.chain().selectAll(), ed); var m = ed.state.doc.content.size; try { ed.commands.setTextSelection({ from: Math.min(a, m), to: Math.min(z, m) }); } catch (x) {} lnTextDone(b); lnSettle(o); }); return true;
    };
    function ldPageDup(id, linked) { // (3.101) an artboard or paper with everything on it, copied on the page
      var had = LN; if (!LN) LN = { path: [id] }; try { var r = lnDup([id], linked, true); } finally { LN = had; }
      eng.linDone(); var n = lnModel().N[r]; if (n) { centerOn(n.r.x + M + n.r.w / 2, n.r.y + M + Math.min(n.r.h / 2, host.clientHeight / 3 / view.z)); if (n.k === 'ab') self.goArtboard(r); } if (hooks.notice) hooks.notice(linked ? 'A linked duplicate: its cards have the same words as the first ones.' : 'Duplicated.');
    }
    function lnDup(path, linked, bare, over) { // the card with everything on it, below it (or in the first free place further down); connectors inside go along
      var id = path[path.length - 1], n = lnModel().N[id], rel = lnRel(path), r = n.r, c = n.c, bx = {}, y = r.y + r.h + 24, i = 0, h, w; flushAll();
      if (over) y = r.y; // (3.101) in its place: it goes somewhere else next
      w = lnWith(id); w.boxes.forEach(function (b) { bx[b] = 'b' + window.Notes.shortId(); }); var tk = lnTaken(c), g = {}; while (!over && (h = lnHit(r.x, y, r.w, r.h, tk, 15)) && i++ < 400) y = h.y + h.h + 24;
      if (linked) boxes.forEach(function (b) { if (bx[b.id] && !b.ld && (b.st || String(b.md || '').trim())) { b.ld = 'w' + window.Notes.shortId(); ldW[b.id] = ldSig(b); } });
      var N1 = eng.linDup({ items: w.items, abs: w.abs, box: bx, linked: linked, dx: 0, dy: Math.round(y - r.y) }); g = N1.g;
      boxes.filter(function (b) { return bx[b.id]; }).forEach(function (b) {
        var q = JSON.parse(JSON.stringify(b)); q.id = bx[b.id]; q.y += Math.round(y - r.y); delete q.lo; if (!linked) { delete q.ld; if (q.pt) { if (ptOn(b)) { q.md = bw(b); ['ta', 'tb', 'hr'].forEach(function (k) { delete q[k]; }); } delete q.pt; } } delete q.lk; delete q.hp; if (q.ab && N1.ab[q.ab]) q.ab = N1.ab[q.ab]; if (q.g) q.g = g[q.g] || (g[q.g] = 'g' + window.Notes.shortId()); if (q.z && N1.it[q.z]) q.z = N1.it[q.z];
        boxes.push(q); var e = mountBox(q); if (q.st === 'sheet' || q.st === 'kraft') backPaper(e.el);
      });
      links.slice().forEach(function (l) { var A1 = bx[l.a] || N1.ab[l.a] || N1.it[l.a], B1 = bx[l.b] || N1.ab[l.b] || N1.it[l.b]; if (A1 && B1) { var q = JSON.parse(JSON.stringify(l)); q.id = 'k' + window.Notes.shortId(); q.a = A1; q.b = B1; links.push(q); } });
      var nid = n.k === 'item' ? N1.it[id] : n.k === 'text' ? bx[id] : N1.ab[id]; applyBoxLayers(); layout(); LN.M = null; LN.keep = n.b ? bx[n.b.id] : null;
      if (n.gp) lnGpPut(nid, 0); if (over) return nid; if (rel && rel.how === 'ln') lnLink(lnPar(path), nid); if (c) lnGrow(c, lnModel().N[nid].r); if (bare) return nid; lnDone(null, path.slice(0, -1).concat(nid)); lnTell(linked ? 'A linked duplicate: change one and the other changes' : 'Duplicated: the copy is in hand');
    }
    function lnLookCopy(n) {
      if (n.k === 'item') eng.linItem(n.id, 'copy'); var L = { k: n.k, plain: n.it ? !n.it.mk || n.it.mk === 'pdf' : null }; if (n.b) { L.st = n.b.st || ''; L.sc = n.b.sc || ''; L.lt = lnLetters(editors[n.b.id].ed); } if (n.k === 'ab') L.bg = eng.linAb(n.id).bg;
      hooks.linLook(L); lnSay('Look copied. Take another card in hand and tap Paste look.');
    }
    function lnLookPaste(n) {
      var L = hooks.linLook(), no = null, o = n.r, b = n.b; if (!L) { lnSay('Copy a look first: the brush with the plus.'); return; }
      if (n.k === 'item') no = L.k === 'item' ? null : 'A picture only takes the look of a picture.'; else if (L.k === 'item') no = 'The look of a picture only goes on another picture.'; else if (n.k === 'text' && L.k === 'ab') no = 'Plain text has no background: change its kind first.'; else if (n.k === 'ab' && L.k === 'text') no = 'An artboard has no letters of its own.';
      if (no) { lnSay(no); return; }
      if (n.k === 'item') { eng.linItem(n.id, 'paste'); lnRender(); return; }
      lnBatch(function () {
        if (n.k === 'ab') eng.linSet(n.id, { bg: (L.k === 'ab' ? L.bg : L.sc || PAPER_C[L.st]) || null });
        else {
          if (n.k === 'paper' && L.k === 'paper') { b.st = L.st; if (L.sc) b.sc = L.sc; else delete b.sc; if (L.st === 'sheet' || L.st === 'kraft') backPaper(editors[b.id].el); }
          if (n.k === 'paper' && L.k === 'ab') { if (typeof L.bg === 'string') b.sc = L.bg; else delete b.sc; }
          if (n.k === 'paper') eng.linSet(n.id, { st: b.st, sc: b.sc || null });
          if (L.lt) { lnLettersTo(editors[b.id].ed, L.lt); lnTextDone(b); }
        }
        lnSettle(o);
      });
    }
    self.linSet = function (k, v, live) { // one setting of the card in hand; live: while a slider or a colour is still being dragged
      var id = LN && lnCur(), n = id && lnModel().N[id]; if (!n || n.k === 'draw') return; var b = n.b, e = b && editors[b.id], o = n.r, c = LN.body.querySelector('.lin-c.hand'), T = n.it ? [n.it] : [], W; LN.live = !!live;
      if (LN.crop && k !== 'crop') lnCropEnd(false);
      if (n.lock && !/^(lock|look|dup|ldup|ctext|clink|nn|svg)$/.test(k)) { boxLocked({ lk: 1 }); return; }
      if (k === 'lock') { if (n.k === 'item') eng.linItem(id, 'lk', v); else { if (n.k === 'text') boxApi().setLock([id], v); else eng.linLock(id, v); eng.linDone(); } LN.old = true; lnRender(); lnSay(v ? 'Locked: it can\u2019t be moved, changed or deleted.' : 'Unlocked.'); }
      else if (k === 'sc') { if (v) b.sc = v; else delete b.sc; dress(c, b.sc); dress(e.el, b.sc); if (live) return; eng.linSet(id, { sc: b.sc || null }); lnSettle(o); }
      else if (k === 'bg') { eng.abSetBg(id, v, live); if (!live) { LN.old = true; lnRender(); } }
      else if (k === 'cl') { eng.linSet(id, { cl: v ? 1 : null }); lnSettle(o); lnSay(v ? 'Clipped: on the page only what is inside its edge shows.' : 'Everything on it shows whole again.'); }
      else if (k === 'kind') lnKind(id, v);
      else if (k === 'name') lnRename(id);
      else if (k === 'dup' && ldPref().make === 'ask') { var dr = (c && c.querySelector('.lin-ft') || LN.el).getBoundingClientRect(), dp = LN.path.slice(); ldAsk(dr, function (l) { if (LN) lnDup(dp, l); }); }
      else if (k === 'dup' || k === 'ldup') lnDup(LN.path.slice(), k === 'ldup'); // (3.101)
      else if (k === 'look') { if (v === 'copy') lnLookCopy(n); else if (n.lock) boxLocked({ lk: 1 }); else lnLookPaste(n); }
      else if (k === 'size') lnBatch(function () {
        var w = Math.max(20, Math.min(20000, Math.round(v.w || o.w))), h = Math.max(20, Math.min(20000, Math.round(v.h || o.h)));
        if (n.k === 'item') { var z = v.w ? w / o.w : h / o.h; eng.linItem(id, 'size', { w: n.it.w * z, h: n.it.h * z }); } else if (n.k === 'text') { b.w = Math.max(60, w); delete fitW[b.id]; layout(); } else if (n.k === 'paper') { lnSize(id, Math.max(60, w), Math.max(60, h)); if (n.b && (Math.abs(h - o.h) > 1 || Math.abs(w - o.w) > 1)) eng.paperHand(n.b.id); } else eng.abSetSize(id, w, h, !!v.grow, true);
        LN.M = null; lnSettle(o);
      });
      else if (k === 'web') lnBatch(function () { eng.linClick(T, [], { wm: v }); LN.M = null; lnSettle(o); });
      else if (k === 'arr' || k === 'nn' || k === 'svg') { W = n.k === 'item' ? { items: T, boxes: [] } : n.k === 'paper' ? { items: [], boxes: [b.id] } : lnWith(id); eng.linClick(W.items, W.boxes, k === 'arr' ? { arr: v } : { act: k === 'svg' ? 'svgout' : v }); if (LN) { LN.M = null; if (k === 'arr') lnSay(v === 'front' ? 'In front on the page.' : 'At the back on the page.'); else lnSoon(); } }
      else if (k === 'ctext') boxApi().copyText(lnWith(id).boxes);
      else if (k === 'clink') hooks.copyLink({ x: o.x, y: o.y, w: o.w, h: o.h });
      else if (k === 'crop') { if (v === 'on') { var q = eng.linCrop(id); if (!q || !q.u) { lnSay('The picture is still on its way: try again in a moment.'); return; } LN.crop = { id: id, q: q, c: q.c.slice() }; lnRowPut(); } else if (v === 'all') { LN.crop.c = [0, 0, 0, 0]; lnCropDraw(); } else lnCropEnd(v === 'ok'); }
      else if (k === 'rec' || k === 'trans') { lnCanvas(id); if (k === 'rec') hooks.linVoice(b.id); else hooks.linTrans(id); }
      else if (/^rot/.test(k)) lnBatch(function () { eng.linItem(id, k); LN.M = null; lnSettle(o); });
      else { eng.linItem(id, k, v, live); if (live) lnPicNow(c, id); else { LN.old = true; lnRender(); } }
    };
    var lnPicR = 0;
    function lnPicNow(c, id) { // the picture on the card follows a slider, without drawing the cards again
      cancelAnimationFrame(lnPicR); lnPicR = requestAnimationFrame(function () { if (!LN || !c.isConnected) return; LN.M = null; var n = lnModel().N[id], p = c.querySelector('.lin-pic'), cv = p && n && lnPic(n, Math.min((LN.lg ? LN.lg.cw - 60 : c.offsetWidth - 30) || 260, 300), 190); if (cv && !cv.isConnected) { p.textContent = ''; p.appendChild(cv); } });
    }
    // Crop on the card itself: the whole picture with a frame; Done saves it.
    function lnCropDraw() {
      var K = LN.crop, c = LN.body.querySelector('.lin-c.hand'), p = c && c.querySelector('.lin-pic'); if (!K || !p) { LN.crop = null; return; }
      var k = Math.min((c.clientWidth - 44) / K.q.W, Math.max(180, LN.body.clientHeight * 0.45) / K.q.H), w = K.q.W * k, h = K.q.H * k, x = p.querySelector('.lin-crop');
      if (!x) {
        var q = c.closest('.lin-col'), y0 = q.scrollTop; requestAnimationFrame(function () { q.scrollTop = y0; var d = c.getBoundingClientRect().top - q.getBoundingClientRect().top - (lnWide() || lnP().nav === 'low' ? 30 : 90); if (d < 0) q.scrollTop += d / lnZ(); }); // the frame's upper dots stay on the screen
        p.textContent = ''; x = el('div', 'lin-crop', p); x.innerHTML = '<div class="cs"><img alt="" draggable="false"><div class="cd"></div></div><div class="cf">' + ['tl', 't', 'tr', 'l', 'r', 'bl', 'b', 'br'].map(function (q) { return '<i class="' + q + '" data-h="' + q + '"></i>'; }).join('') + '</div>'; x.querySelector('img').src = K.q.u;
        var D = null; x.addEventListener('pointerdown', function (e) { e.stopPropagation(); if (D) return; var t = e.target.closest('[data-h]'), f = e.target.closest('.cf'); if (!t && !f) return; e.preventDefault(); D = { id: e.pointerId, x: e.clientX, y: e.clientY, h: t ? t.dataset.h : 'm', c: LN.crop.c.slice(), b: x.getBoundingClientRect() }; x.setPointerCapture(e.pointerId); });
        x.addEventListener('pointermove', function (e) {
          if (!D || e.pointerId !== D.id || !LN || !LN.crop) return; var u = (e.clientX - D.x) / D.b.width, v = (e.clientY - D.y) / D.b.height, a = D.c, n = a.slice(), m = 0.06, cl = function (q, hi) { return Math.max(0, Math.min(hi, q)); };
          if (D.h === 'm') { u = Math.max(-a[0], Math.min(a[2], u)); v = Math.max(-a[1], Math.min(a[3], v)); n = [a[0] + u, a[1] + v, a[2] - u, a[3] - v]; }
          else { if (/l/.test(D.h)) n[0] = cl(a[0] + u, 1 - m - a[2]); if (/r/.test(D.h)) n[2] = cl(a[2] - u, 1 - m - a[0]); if (/t/.test(D.h)) n[1] = cl(a[1] + v, 1 - m - a[3]); if (/b/.test(D.h)) n[3] = cl(a[3] - v, 1 - m - a[1]); }
          LN.crop.c = n; lnCropDraw();
        });
        ['pointerup', 'pointercancel'].forEach(function (t) { x.addEventListener(t, function (e) { if (D && e.pointerId === D.id) D = null; }); }); x.addEventListener('click', function (e) { e.stopPropagation(); });
      }
      x.style.width = w + 'px'; x.style.height = h + 'px'; [x.querySelector('.cf'), x.querySelector('.cd')].forEach(function (f) { f.style.left = K.c[0] * 100 + '%'; f.style.top = K.c[1] * 100 + '%'; f.style.right = K.c[2] * 100 + '%'; f.style.bottom = K.c[3] * 100 + '%'; });
    }
    function lnCropEnd(ok) {
      var K = LN && LN.crop; if (!K) return false; LN.crop = null; LN.old = true;
      if (ok && K.c.some(function (q, i) { return Math.abs(q - K.q.c[i]) > 1e-4; })) eng.linItem(K.id, 'crop', K.c.slice()); lnRender(); return true;
    }

    // ---- Lineage: its small cards (the choice Inside / Linked and kind, plain text, more) ----
    function lnPop(html, pick, cls) {
      lnPopEnd(); lnEditEnd(true); var v = el('div', 'lin-veil', LN.el), p = el('div', 'lin-pop ' + (cls || ''), v); p.setAttribute('role', 'dialog'); p.innerHTML = html; LN.pop = v; lnTellEnd(); lnWatch();
      v.addEventListener('click', function (e) { e.stopPropagation(); if (e.target === v) { lnPopEnd(); return; } var b = e.target.closest('[data-v]'); if (b) pick(b.dataset.v, b, p); });
      var f = p.querySelector('button'); if (f && !phoneNow()) f.focus(); return p;
    }
    function lnPopEnd() { if (LN && LN.pop) { LN.pop.remove(); LN.pop = null; lnWatch(); return true; } return false; }
    function lnBig(v, on, t, s) { return '<button type="button" class="ln-big' + (on ? ' on' : '') + '" data-v="' + v + '" aria-pressed="' + !!on + '">' + lnPicB(v) + '<b>' + t + '</b><small>' + s + '</small></button>'; }
    function lnKinds(on, not) { return '<div class="ln-kd">' + LN_KIND.filter(function (k) { return (not || []).indexOf(k[0]) < 0; }).map(function (k) { return '<button type="button" data-v="k:' + k[0] + '"' + (k[0] === on ? ' class="on"' : '') + '><svg viewBox="0 0 32 32" fill="none">' + LNK[k[0]] + '</svg>' + k[1] + '</button>'; }).join('') + '</div>'; }
    // The + on the right of a card: a new card or an existing one (of this note, another note, or a part of one), under this card or above it as its parent.
    function lnAskNew(tid, up0) { // up0 (3.93): it opens on "Above it, as a parent"
      var P = lnP(), how = P.how, n = lnModel().N[tid], dir = up0 ? 'd:a' : 'd:u', src = 's:n', sc = 'w:t', q = '', open = {}, R = [], hasN = !!hooks.linNotes, pop;
      function body() {
        var up = dir === 'd:a';
        if (src === 's:n') return '<div class="ln-two">' + (up ? lnBig('in', how === 'in', 'Round it', 'this card goes inside it') : lnBig('in', how === 'in', 'Inside', n.k === 'paper' ? 'on that paper' : 'on that artboard')) + lnBig('ln', how === 'ln', 'Linked', 'beside it, with a connector') + '</div>' + lnKinds(P.kind) + '<p>' + (n.k === 'item' ? 'The picture gets a frame (an artboard) first. ' : '') + 'Tap a kind to make the card. The last one used is marked.</p>';
        return lnQBox(q, sc === 'w:o' ? 'Find a note' : '') + (hasN ? '<div class="ln-ch"><button type="button" data-v="w:t" aria-pressed="' + (sc === 'w:t') + '">This note</button><button type="button" data-v="w:o" aria-pressed="' + (sc === 'w:o') + '">Other notes</button></div>' : '') + '<div class="ln-rs">' + rows() + '</div>';
      }
      function rows() {
        if (sc === 'w:t') { var r = lnRows(q, lnKin([tid], dir === 'd:u'), 'Add'); R = r[1]; return r[0]; }
        R = []; var L = hooks.linNotes(q);
        return L.map(function (x) {
          var i = R.push(x) - 1, h = '<div class="ln-nr">' + lnRow('n:' + i, null, x.title, x.sub, 'Add') + '<button type="button" class="pt" data-v="p:' + i + '" aria-expanded="' + !!open[x.id] + '">Parts ' + (open[x.id] ? '\u2303' : '\u2304') + '</button></div>';
          if (open[x.id]) { var ps = hooks.linParts(x.id); h += ps.length ? ps.map(function (z) { var j = R.push(z) - 1; return '<div class="ln-pt">' + lnRow('n:' + j, null, z.title, z.sub, 'Add') + '</div>'; }).join('') : '<p class="ln-pt">This note has no parts of its own: add the whole note.</p>'; }
          return h;
        }).join('') || '<p>No note with these words.</p>';
      }
      function draw() {
        pop.innerHTML = '<b class="tt">Add to ' + lnEsc(lnCut(n, 36)) + '</b>' + lnSeg(dir, [['d:u', 'Under it'], ['d:a', 'Above it, as a parent']]) + lnSeg(src, [['s:n', 'New card'], ['s:e', 'Existing']]) + '<div class="ln-bd">' + body() + '</div>';
        lnQOn(pop, function (v) { q = v; pop.querySelector('.ln-rs').innerHTML = rows(); });
      }
      pop = lnPop('', function (v) {
        var k = v.slice(0, 2), i = +v.slice(2);
        if (v === 'in' || v === 'ln') { how = v; [].forEach.call(pop.querySelectorAll('.ln-big'), function (x) { var on = x.dataset.v === v; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }); return; }
        if (k === 'd:' || k === 's:' || k === 'w:') { if (k === 'd:') dir = v; else if (k === 's:') src = v; else sc = v; draw(); var f = pop.querySelector('[data-v="' + v + '"]'); if (f) f.focus({ preventScroll: true }); return; }
        if (k === 'p:') { var x = R[i]; if (open[x.id]) delete open[x.id]; else open[x.id] = 1; pop.querySelector('.ln-rs').innerHTML = rows(); return; }
        lnPopEnd(); var up = dir === 'd:a';
        if (k === 'k:') { if (up) lnAbove(tid, how, v.slice(2)); else lnMake(how, v.slice(2), tid); }
        else if (k === 'c:') { var p = R[i], id = p[p.length - 1]; if (up) lnAskPut([LN.path.slice()], id, true); else lnAskPut([p], tid, true); }
        else if (k === 'n:') lnAddNote(tid, up, R[i]);
      }, 'add'); draw(); var f0 = pop.querySelector('button'); if (f0 && !phoneNow()) f0.focus();
    }
    function lnSlip(pid, id) { // the new card pid takes the place of id under its parent (id is the card in hand)
      var rel = lnRel(), pk = lnPar(), g0 = lnModel().N[id].gp; if (rel && rel.how === 'ln') { lnUnlink(rel.lid); lnLink(pk, pid); }
      if (g0) { lnGpPut(id, 0); lnGpPut(pid, g0); } // (3.100) the space above it too
    }
    function lnLeft(id, w, h) { var n = lnModel().N[id], x = n.r.x - w - 80, C = n.c && lnModel().N[n.c].r; return x >= (C ? C.x + 8 : 0) && !lnHit(x, n.r.y, w, h, lnTaken(n.c), 15) ? { x: x, y: n.r.y } : lnSpotBy(id, w, h); } // before a card, else beside it
    function lnAbove(id, how, kind) { // a new card as the parent of the one in hand
      var n = lnModel().N[id], up = LN.path.slice(0, -1), pid, S = lnDim(kind), pk0 = lnPar(), r0 = lnRel(), i0 = lnMates(pk0, r0).indexOf(id); if (n.k === 'draw') return; if (n.lock) { lnSay('This card is locked: tap the lock in its row first.'); return; }
      if (kind === 'text' || kind === 'voice') how = 'ln';
      if (how === 'in') {
        var g = 24, top = kind === 'ab' ? 24 : 84, C = n.c && lnModel().N[n.c].r, x = Math.min(n.r.x, Math.max(C ? C.x + 8 : kind === 'ab' ? -1e9 : 0, Math.round(n.r.x - g))), y = Math.max(C ? C.y + 8 : kind === 'ab' ? -1e9 : 0, Math.round(n.r.y - top)); if (kind === 'ab') y = Math.min(n.r.y, y);
        var dy = kind === 'ab' ? 0 : Math.max(0, y + top - n.r.y), w = Math.round(Math.max(kind === 'ab' ? 0 : S.w, n.r.x + n.r.w + g - x)), h = Math.round(Math.max(kind === 'ab' ? 0 : S.h, n.r.y + dy + n.r.h + g - y)), tk = lnTaken(n.c, id), dx = 0;
        if (kind !== 'ab' && lnHit(x, y, w, h, tk, -1) && !lnHit(n.r.x, n.r.y, n.r.w, n.r.h, tk, -1)) { // no room round it here: both go to a free place
          var fr = null, y1 = y, i1 = 0; if (n.c) fr = lnSpotIn(n.c, w, h, id); else { while ((fr = lnHit(x, y1, w, h, tk, 16)) && i1++ < 400) y1 = fr.y + fr.h + 24; fr = { x: x, y: y1 }; } dx = fr.x - x; dy += fr.y - y; x = fr.x; y = fr.y;
        }
        if (dx || dy) lnMove(id, n.r.x + dx, n.r.y + dy);
        if (kind === 'ab') { pid = eng.linNew({ x: x, y: y, w: w, h: h }, n.c, ''); LN.M = null; }
        else { pid = lnBorn(kind, x, y, n.c); lnSize(pid, w, h); var pb = lnModel().N[pid].b; pb.z = ''; backPaper(editors[pb.id].el); } // (3.98.1, #365) behind what is drawn on the card; over the paper it lies on by itself (makePlan)
        lnSlip(pid, id); lnSetC(id, pid); lnFits(pid, { x: n.r.x + dx, y: n.r.y + dy, w: n.r.w, h: n.r.h }); lnGrow(pid, lnModel().N[id].r);
        if (i0 >= 0) lnReorder(pk0, pid, i0, true, 'after'); // (3.93, #322) in the place the card had
      } else { if (n.k === 'item') { var f = lnFrame(id); LN.path = up.concat(f); id = f; } var s = lnLeft(id, S.w, S.h); pid = lnBorn(kind, s.x, s.y, lnModel().N[id].c); lnSlip(pid, id); lnLink(pid, id); }
      var c = lnModel().N[pid].c; if (c) lnGrow(c, lnModel().N[pid].r); lnP({ how: how }); lnAfterNew(pid, kind, up.concat(pid));
    }
    function lnAddNote(tid, up, o) { // another note, or a part of it, as a card that shows it live; nothing leaves that note
      var t = lnModel().N[tid], spec = { src: o.src, mk: 'note', ttl: o.title }, path = LN.path.slice(), nm = '\u201c' + (o.title.length > 30 ? o.title.slice(0, 29) + '\u2026' : o.title) + '\u201d', go, id;
      if (up) {
        if (t.k === 'item') { var f = lnFrame(tid); path = path.slice(0, -1).concat(f); LN.path = path.slice(); tid = f; }
        var s = lnLeft(tid, o.w + 40, o.h + 40), c = lnModel().N[tid].c; id = eng.linMedia(spec, s.x + 20, s.y + 20, o.w, o.h, c); if (!id) return; LN.M = null; var fid = lnFrame(id);
        lnSlip(fid, tid); lnLink(fid, tid); if (c) lnGrow(c, lnModel().N[fid].r); LN.M = null; lnDone(null, path.slice(0, -1).concat(fid, tid));
        lnTell('This card is now under ' + nm, function () { return lnModel().N[fid] ? lnPathTo(fid) : null; }); return;
      }
      if (t.k === 'text') { lnAskText(tid, function (w) {
        if (w !== 'ln') { var z = w === 'paper' ? lnToPaper(tid, 'card') : lnFrame(tid); LN.path = path.map(function (x) { return x === tid ? z : x; }); lnAddNote(z, false, o); return; }
        var s1 = lnSpotBy(tid, o.w + 40, o.h + 40), c1 = lnModel().N[tid].c; id = eng.linMedia(spec, s1.x + 20, s1.y + 20, o.w, o.h, c1); if (!id) return; LN.M = null; id = lnFrame(id); lnLink(tid, id); if (c1) lnGrow(c1, lnModel().N[id].r); fin();
      }); return; }
      if (t.k === 'item') { var f2 = lnFrame(tid); path = path.map(function (x) { return x === tid ? f2 : x; }); tid = f2; }
      var s2 = lnSpotIn(tid, o.w, o.h); id = eng.linMedia(spec, s2.x, s2.y, o.w, o.h, tid); if (!id) return; LN.M = null; lnGrow(tid, lnModel().N[id].r); fin();
      function fin() { LN.flash = { id: tid, t: Date.now() }; LN.M = null; lnDone(null, path); lnTell(nm + ' is now under this card', function () { return lnModel().N[id] ? lnPathTo(tid).concat(id) : null; }); }
    }
    function lnAskSib(dir) { lnPop('<b class="tt">New card ' + (dir > 0 ? 'below' : 'above') + '</b>' + lnKinds(lnP().kind), function (v) { lnPopEnd(); lnSib(dir, v.slice(2)); }); }
    function lnAskText(tid, go) {
      lnPop('<b class="tt">Plain text can\u2019t hold a card inside it</b><p>What should happen to \u201c' + lnEsc(lnCut(lnModel().N[tid], 44)) + '\u201d?</p><div class="ln-two">' + lnBig('paper', 0, 'Make it paper', 'the words stay') + lnBig('frame', 0, 'Draw a frame round it', 'an artboard') + lnBig('link', 0, 'Link it instead', 'nothing changes') + '</div>', function (v) { lnPopEnd(); go(v === 'link' ? 'ln' : v); });
    }
    function lnPicP(k) { // the pictures of the three ways
      return '<svg viewBox="0 0 64 46" aria-hidden="true">' + { 'in': '<rect x="24" y="4" width="36" height="38" rx="4"/><rect x="33" y="15" width="19" height="16" rx="3" class="a"/><path d="M3 23h15M13 18l5 5-5 5"/>', also: '<rect x="3" y="4" width="25" height="38" rx="4"/><rect x="36" y="4" width="25" height="38" rx="4"/><rect x="9" y="15" width="13" height="14" rx="3" class="a"/><rect x="42" y="15" width="13" height="14" rx="3" class="d"/>', rel: '<rect x="3" y="13" width="19" height="20" rx="4"/><rect x="42" y="13" width="19" height="20" rx="4"/><path d="M22 23h20" class="l"/>' }[k] + '</svg>';
    }
    function lnSeg(on, L) { return '<div class="ln-sg">' + L.map(function (q) { return '<button type="button" data-v="' + q[0] + '" aria-pressed="' + (q[0] === on) + '">' + q[1] + '</button>'; }).join('') + '</div>'; }
    function lnAskPut(ps, tid, force, at) { // at (3.93): dropped between two cards there
      // Move here (with what is under it, or only the card), Also show here, Related
      var T = lnModel(), t = T.N[tid], P = lnP(), one = ps.length === 1, id = ps[0][ps[0].length - 1], n = T.N[id], way = 'in', kd = 'k:with', kids = 0, pk = lnPar(ps[0]), from = one ? pk === LN_TOP ? 'the top of the note' : '\u201c' + lnEsc(lnCut(T.N[pk], 26)) + '\u201d' : 'their places'; if (!t || !n) return;
      if (ps.every(function (p) { var x = p[p.length - 1]; return x === tid || lnUnder(tid, x); })) { lnSay('A card can\u2019t go under itself or under a card below it.'); return; }
      var mv = at && at.how === 'ln' ? 'ln' : 'in'; if (P.ask === 'def' && !force) { lnPutAll(ps, tid, at ? mv : P.how, 'with', at); return; }
      ps.forEach(function (p) { kids += T.kids[p[p.length - 1]].length; });
      var same = ps.every(function (p) { var r = lnRel(p), x = T.N[p[p.length - 1]]; return x.c === t.c && !(r && r.how === 'ln'); }); // side by side on one level: with an arrow, it shows under the other only
      function op(v, b, s) { return '<button type="button" class="ln-op" data-v="' + v + '" aria-pressed="' + (way === v) + '">' + lnPicP(v) + '<span><b>' + b + '</b><small>' + s + '</small></span></button>'; }
      function html() {
        return '<b class="tt">' + (one ? lnEsc(lnCut(n, 26)) : ps.length + ' cards') + ', under ' + lnEsc(lnCut(t, 26)) + '</b>' + op('in', 'Move here', (one ? 'It leaves ' : 'They leave ') + from + (at ? ' and ' + (one ? 'goes' : 'go') + (at.after ? ' below \u201c' : ' above \u201c') + lnEsc(lnCut(T.N[at.id], 24)) + '\u201d' : '')) +
          (way === 'in' && kids ? lnSeg(kd, [['k:with', one ? 'With the ' + kids + (kids > 1 ? ' cards' : ' card') + ' under it' : 'With what is under them'], ['k:one', one ? 'Only this card' : 'Only these cards']]) + (kd === 'k:one' ? '<p>What is under ' + (one ? 'it goes' : 'them goes') + ' up to ' + (one ? from : 'where they were') + '.</p>' : '') : '') +
          (same ? op('also', 'Link here', (one ? 'It stays' : 'They stay') + ' put on the page; in Nest ' + (one ? 'it shows' : 'they show') + ' under this card') : op('also', 'Also show here', one ? 'It stays in ' + from + ' and shows under both' : 'They stay where they are and show here too')) +
          op('ld', one ? 'Linked duplicate here' : 'Linked duplicates here', one ? 'A second card with the same words, with its own place and colour' : 'Second cards with the same words, each with its own place and colour') + // (3.101, #362)
          op('rel', 'Related', 'A plain line; nobody is the parent') + '<div class="ln-end"><button type="button" data-v="no">Cancel</button><button type="button" class="primary" data-v="go">' + (way === 'rel' ? 'Relate' : 'Put here') + '</button></div>';
      }
      var pop = lnPop(html(), function (v) {
        if (v === 'no') { lnPopEnd(); return; } if (v === 'go') { lnPopEnd(); if (way === 'ld') { lnPutLinked(ps, tid, mv, at); return; } lnPutAll(ps, tid, way === 'in' ? mv : way, kd.slice(2), at); return; }
        if (v.slice(0, 2) === 'k:') kd = v; else way = v; pop.innerHTML = html(); var f = pop.querySelector('[data-v="' + v + '"]'); if (f) f.focus({ preventScroll: true });
      });
    }
    function lnList(q, skip) { // the cards of this note with these words, each with its parents
      var T = lnModel(), seen = {}, out = [], w = String(q || '').toLowerCase().trim(); (skip || []).forEach(function (x) { seen[x] = 1; });
      (function walk(k, path, dep) { if (dep > 40) return; T.kids[k].forEach(function (r) {
        if (r.id === LN_DRAW || path.indexOf(r.id) >= 0) return; var n = T.N[r.id], p = path.concat(r.id), had = seen[r.id]; if (had === 2) return; seen[r.id] = 2;
        if (!had && (!w || (lnTitle(n) + ' ' + bw(n.b)).toLowerCase().indexOf(w) >= 0)) out.push(p); walk(r.id, p, dep + 1);
      }); })(LN_TOP, [], 0);
      return out;
    }
    function lnKin(ids, up) { // these cards and everything under them (up: every card above them)
      var T = lnModel(), seen = {}, st = ids.slice(); while (st.length) { var x = st.pop(); if (seen[x] || x === LN_TOP) continue; seen[x] = 1; ((up ? T.ups[x] : T.kids[x]) || []).forEach(function (q) { st.push(q.id); }); } return Object.keys(seen);
    }
    function lnRow(v, n, t, s, b) { return '<button type="button" class="ln-r" data-v="' + v + '">' + (n ? '<i class="sw' + (n.k === 'ab' ? ' ab' : '') + '"' + (n.b && n.b.st ? ' style="background:' + lnEsc(n.b.sc || PAPER_C[n.b.st] || '#fffdf7') + '"' : '') + '></i>' : '') + '<span>' + lnEsc(t) + '<small>' + lnEsc(s) + '</small></span>' + (b ? '<b>' + b + '</b>' : '') + '</button>'; }
    function lnRows(q, skip, b) { // [html, paths]
      var T = lnModel(), L = lnList(q, skip), h = L.slice(0, 120).map(function (p, i) { return lnRow('c:' + i, T.N[p[p.length - 1]], lnCut(T.N[p[p.length - 1]], 60), p.length > 1 ? p.slice(0, -1).map(function (x) { return lnCut(T.N[x], 24); }).join(' \u203a ') : 'At the top', b); }).join('');
      return [h || '<p>No card with these words.</p>', L];
    }
    function lnQBox(v, t) { return '<label class="ln-q">' + lnSvg(LNI.find, 19) + '<input type="search" class="lin-in" value="' + lnEsc(v || '') + '" placeholder="' + (t || 'Find a card') + '" aria-label="' + (t || 'Find a card') + '" autocomplete="off"></label>'; }
    function lnQOn(pop, fn) { var i = pop.querySelector('.ln-q input'); if (!i) return; i.addEventListener('input', function () { fn(i.value); }); i.addEventListener('keydown', function (e) { if (e.key !== 'Escape') e.stopPropagation(); }); }
    function lnFind(title, skip, go) { // one card of this note, picked from a list
      var r = lnRows('', skip), pop = lnPop('<b class="tt">' + title + '</b>' + lnQBox() + '<div class="ln-rs">' + r[0] + '</div>', function (v) { var p = r[1][+v.slice(2)]; lnPopEnd(); go(p[p.length - 1], p); }, 'find');
      lnQOn(pop, function (q) { r = lnRows(q, skip); pop.querySelector('.ln-rs').innerHTML = r[0]; });
    }
    function lnMore(path) {
      function gapRow(t, x) { if (!x) return ''; var g = lnModel().N[x].gp || 0, b = function (s, l, off) { return '<button type="button" data-v="gp:' + s + lnEsc(x) + '" aria-label="' + l + ' ' + t.toLowerCase() + '"' + (off ? ' disabled' : '') + '>' + (s === '-' ? '\u2212' : '+') + '</button>'; }; return '<div class="ln-gp"><span>' + t + '</span>' + b('-', 'Less', !g) + '<b aria-live="polite">' + GP_NM[g] + '</b>' + b('+', 'More', g >= GP_MAX) + '</div>'; } // (3.100, #359)
      var T = lnModel(), id = path[path.length - 1], n = T.N[id], rel = lnRel(path), G = lnMates(lnPar(path), rel), i = G.indexOf(id), KK = (T.kids[lnPar(path)] || []).map(function (k) { return k.id; }).filter(function (x) { return x !== LN_DRAW; }), ki = KK.indexOf(id), B = function (v, t, s) { return '<button type="button" class="ln-l" data-v="' + v + '">' + t + (s ? ' <small>' + s + '</small>' : '') + '</button>'; };
      lnPop('<b class="tt">' + lnEsc(lnCut(n, 44)) + '</b>' + B('canvas', 'Edit on canvas') + (n.k === 'ab' ? B('name', 'Rename') : '') + (n.k !== 'item' ? B('kind', 'Change to\u2026') : '') + (n.k !== 'draw' ? B('ldup', 'Linked duplicate') + B('space', 'To the space') : '') + (lcOf(n) || n.b && lcIn(n.b.id) ? B('lcp', 'Its notes\u2026', 'where it shows, its home, own words') : '') + B('sel', 'Select several') + B('under', 'Put it under\u2026') + B('rel', 'Relate to\u2026') + (path.length > 1 ? B('out', 'One level up') : '') +
        (rel && rel.how ? B('how', rel.how === 'in' ? 'Make it Linked' : 'Make it Inside') : '') + (rel && rel.how === 'ln' && T.ups[id].length > 1 ? B('off', 'Don\u2019t show it here', 'it stays in its other place') : '') + (T.rel[id] || []).slice(0, 8).map(function (q) { return B('u:' + q.lid, 'Not related to \u201c' + lnEsc(lnCut(T.N[q.id], 24)) + '\u201d'); }).join('') +
        (i > 0 ? B('up', 'Move up') : '') + (i >= 0 && i < G.length - 1 ? B('dn', 'Move down') : '') + gapRow('Space above', ki > 0 && id) + gapRow('Space below', KK[ki + 1]) + B('del', 'Delete'), function (v) {
        if (v.slice(0, 3) === 'gp:') { var gx = v.slice(4), gb = v[3] === '+' ? 1 : -1; lnPopEnd(); lnGapDo(path, gx, lnModel().N[gx].gp + gb); if (LN) lnMore(path); return; }
        lnPopEnd(); if (v === 'sel') { lnSelOn(path); return; }
        if (v === 'under') { lnFind('Put it under\u2026', lnKin([id]), function (to) { lnAskPut([path], to, true); }); return; }
        if (v === 'rel') { lnFind('Relate to\u2026', [id], function (to) { lnPutAll([path], to, 'rel'); }); return; }
        if (path.join('/') !== LN.path.join('/')) { LN.path = path.slice(); lnRender(true); }
        if (v === 'lcp') { lcPlaces(id, { left: innerWidth / 2 - 165, right: innerWidth / 2 + 165, top: innerHeight * 0.3, bottom: innerHeight * 0.3 }); return; } // (3.105)
        if (v === 'space') { spAdd([id]); return; } if (v === 'ldup') lnDup(path.slice(), true); else if (v === 'canvas') lnCanvas(id); else if (v === 'name') lnRename(id); else if (v === 'out') lnOutAll([path], path.length - 2); else if (v === 'del') lnDelete(id);
        else if (v === 'how') lnHow(path, rel.how === 'in' ? 'ln' : 'in');
        else if (v === 'off' || v.slice(0, 2) === 'u:') { var st = v === 'off' ? lnStay([path]) : null; lnUnlink(v === 'off' ? rel.lid : v.slice(2)); lnDone(null, st ? st() : path); lnTell(v === 'off' ? 'Taken off here; it stays in its other place' : 'Not related any more'); }
        else if (v === 'up' || v === 'dn') { if (lnReorder(lnPar(path), id, i + (v === 'up' ? -1 : 1))) lnDone(null, path); }
        else if (v === 'kind') lnPop('<b class="tt">Change to</b>' + lnKinds(n.k === 'ab' ? 'ab' : n.k === 'text' ? 'text' : n.st, n.k === 'ab' ? ['voice', 'text'] : ['voice']), function (k) { lnPopEnd(); lnKind(id, k.slice(2)); });
      }, 'menu');
    }
    function lnHow(path, how) { // Inside or Linked, under the same card
      var tid = lnPar(path), t = lnModel().N[tid], id = path[path.length - 1]; if (lnModel().N[id].lock) { lnSay('This card is locked: tap the lock in its row first.'); return; }
      if (how === 'in' && t.k === 'text') { lnAskText(tid, function (w) { if (w === 'ln') return; var z = w === 'paper' ? lnToPaper(tid, 'card') : lnFrame(tid); path = path.map(function (x) { return x === tid ? z : x; }); LN.path = path.slice(); lnHow(path, 'in'); }); return; }
      id = lnPut1(path, tid, how, 'with'); lnP({ how: how }); LN.M = null; lnDone(null, path.slice(0, -1).concat(id));
    }

    // ---- Lineage: fingers, pen and mouse. Hold a card to drag it (the mouse drags at once); swipe sideways to go up or down a level.
    function lnTouch(root) {
      var D = null, quiet = 0;
      function zone(ev) { // what lies under the pointer: { card or strip, where: 'before' | 'after' | 'under' | 'out' }
        if (spOver(ev.clientX, ev.clientY)) return { el: SP.el, w: 'space' }; if (spOnBtn(ev.clientX, ev.clientY)) return { el: spBtn, w: 'space', id: '~btn' }; // (3.102, #361)
        var x = document.elementFromPoint(ev.clientX, ev.clientY), c = x && x.closest && x.closest('.lin-c, .lin-peek'), nv = x && x.closest && x.closest('.lin-nav');
        if (nv) { // (3.86) a parent in the bar: up to under it; elsewhere on the bar: one level up
          var cr = x.closest('.lin-crumb'), ci = cr ? +cr.dataset.i : D.path.length - 3, up0 = D.path.slice(0, -1), C = cr ? LN.path.slice(0, ci + 1) : up0.slice(0, -1); if (!up0.length && !cr) return null;
          if (lnKey(C) === lnKey(up0)) return null; if (up0.length > C.length && lnKey(up0.slice(0, C.length)) === lnKey(C)) return { el: cr || nv, w: 'out', dep: C.length, id: C[C.length - 1] || null };
          return C.length && C[C.length - 1] !== D.path[D.path.length - 1] ? { el: cr, w: 'under', id: C[C.length - 1] } : null;
        }
        if (!c || !root.contains(c)) { // in the gap between two cards: as it was; (3.93) else the card just above or below the gap
          var cl = x && x.closest && x.closest('.lin-col'); if (!cl) return null; if (D.z && (D.z.w === 'before' || D.z.w === 'after') && D.z.el.closest('.lin-col') === cl && gapTo(D.z.el, ev.clientY) < 46) return D.z;
          var nb = null, nd = 90; [].forEach.call(cl.querySelectorAll('.lin-c:not(.lz)'), function (q) { var g = gapTo(q, ev.clientY); if (g < nd) { nd = g; nb = q; } }); if (!nb) return null; var nr = nb.getBoundingClientRect();
          return beside(nb, ev.clientY < nr.top + nr.height / 2 ? 'before' : 'after');
        }
        if (!c._p || c.classList.contains('loop')) return null;
        var id = c._p[c._p.length - 1], me = D.path[D.path.length - 1]; if (id === me || D.ps.length > 1 && D.ps.some(function (p) { return p[p.length - 1] === id; })) return null;
        var r = c.getBoundingClientRect(), f = (ev.clientY - r.top) / r.height, edge = Math.min(0.3, 34 / r.height), sib = lnPar(c._p) === lnPar(D.path), G = lnMates(lnPar(D.path), lnRel(D.path)), par = D.path.length > 1 && id === lnPar(D.path);
        if (D.ps.length < 2 && sib && G.indexOf(id) >= 0 && G.indexOf(me) >= 0 && (f < edge || f > 1 - edge)) return { el: c, w: f < edge ? 'before' : 'after', id: id };
        if (f < edge || f > 1 - edge) { var bs = beside(c, f < edge ? 'before' : 'after'); if (bs) return bs; }
        if (par) return { el: c, w: 'out', dep: D.path.length - 2, id: D.path[D.path.length - 3] || null };
        return id === LN_DRAW ? null : { el: c, w: 'under', id: id };
      }
      function gapTo(c, y) { var r = c.getBoundingClientRect(); return Math.max(r.top - y, 0, y - r.bottom); }
      // (3.93, #323) Before or after a card of another parent: the card goes under that parent, to this place. par: the parent (null: the top of the note).
      function beside(c, w) {
        if (!c._p || c.classList.contains('loop')) return null; var id = c._p[c._p.length - 1], pk = lnPar(c._p), rel = lnRel(c._p), G = lnMates(pk, rel), D0 = D.path[D.path.length - 1]; if (id === LN_DRAW || !rel) return null;
        if (lnKey(c._p.slice(0, -1)) === lnKey(D.path.slice(0, -1))) { if (D.ps.length > 1 || id === D0 || G.indexOf(D0) < 0) return null; return { el: c, w: w, id: id }; } // its own group: as before
        if (D.ps.some(function (q) { var x = q[q.length - 1]; return x === id || c._p.indexOf(x) >= 0 || lnPar(q) === pk || pk !== LN_TOP && (x === pk || lnUnder(pk, x)); })) return null; // not under itself; its own parent's group shows somewhere else too
        return { el: c, w: w, id: id, to: { par: pk === LN_TOP ? null : pk, id: id, after: w === 'after', how: rel.how } };
      }
      function start(ev) {
        var c = D.card, r = c.getBoundingClientRect(); lgFree(); D.on = true; LN.D = D; D.path = c._p; lnTellEnd();
        if (LN.sel) { if (!c.classList.contains('picked')) { LN.sel[lnKey(c._p)] = c._p.slice(); c.classList.add('picked'); lnBar(); } D.ps = lnSelPaths(); [].forEach.call(root.querySelectorAll('.lin-c.picked'), function (q) { q.classList.add('from'); }); } else D.ps = [c._p]; if (navigator.vibrate) try { navigator.vibrate(10); } catch (e) {}
        D.g = c.cloneNode(true); D.g.className += ' lift'; D.zz = lnZ(); D.g.style.cssText += ';zoom:' + D.zz + ';width:' + r.width / D.zz + 'px;left:' + r.left / D.zz + 'px;top:' + r.top / D.zz + 'px'; var cv = c.querySelectorAll('canvas'); [].forEach.call(D.g.querySelectorAll('canvas'), function (q, i) { q.getContext('2d').drawImage(cv[i], 0, 0); });
        if (D.ps.length > 1) { D.g.classList.add('many'); el('span', 'lin-n', D.g).textContent = D.ps.length; } root.appendChild(D.g); c.classList.add('from'); D.ox = D.x - r.left; D.oy = D.y - r.top; D.line = el('div', 'lin-line'); D.tag = el('div', 'lin-tag', root);
        try { root.setPointerCapture(D.id); } catch (e) {} move(ev || { clientX: D.x, clientY: D.y });
      }
      function move(ev) {
        D.g.style.left = (ev.clientX - D.ox) / D.zz + 'px'; D.g.style.top = (ev.clientY - D.oy) / D.zz + 'px'; D.lx = ev.clientX; D.ly = ev.clientY;
        var z = zone(ev), isp = !!z && z.w === 'space'; if (isp !== !!D.isp || isp && D.key !== z.w + (z.id || '')) { D.isp = isp; spTake(isp, isp && !!z.id); D.g.style.visibility = isp ? 'hidden' : ''; } if (isp) spGhost(D.path[D.path.length - 1], ev.clientX, ev.clientY, D.ps.length > 1 ? D.ps.length + ' cards' : ''); else if (spGh) spGhost();
        if (isp) { if (D.key !== z.w + (z.id || '')) { D.key = z.w + (z.id || ''); D.z = z; [].forEach.call(root.querySelectorAll('.drop, .lin-g.into'), function (x) { x.classList.remove('drop', 'into'); }); D.line.remove(); D.tag.textContent = ''; D.tag.style.visibility = 'hidden'; } return; }
        var key = z ? z.w + (z.id || '') + (z.to ? '>' : '') : ''; if (key !== D.key) {
          D.key = key; D.z = z; [].forEach.call(root.querySelectorAll('.drop, .lin-g.into'), function (x) { x.classList.remove('drop', 'into'); }); D.line.remove();
          var t = z && z.id && lnTitle(lnModel().N[z.id]).slice(0, 28), G = lnMates(lnPar(D.path), lnRel(D.path)), a = G.indexOf(D.path[D.path.length - 1]), b = z && G.indexOf(z.id);
          if (z && (z.w === 'before' || z.w === 'after')) { D.to = z.w === 'before' ? (a < b ? b - 1 : b) : (a < b ? b : b + 1); D.jn = !z.to && D.to === a && lnModel().N[z.w === 'before' ? z.id : D.path[D.path.length - 1]].gp > 0; if (!z.to && D.to === a && !D.jn) D.z = null; else { if (z.to && LN.lg) z.el.parentNode.classList.add('into'); z.el.parentNode.appendChild(D.line); D.line.style.top = (z.w === 'before' ? z.el.offsetTop - 10 : z.el.offsetTop + z.el.offsetHeight + 5) + 'px'; D.line.style.left = z.el.offsetLeft + 'px'; D.line.style.width = z.el.offsetWidth + 'px'; } }
          else if (z) z.el.classList.add('drop');
          D.tag.textContent = !D.z ? '' : z.to ? (z.to.par ? 'Under \u201c' + lnCut(lnModel().N[z.to.par], 24) + '\u201d' : 'To the top of the note') + ', ' + (z.w === 'before' ? 'above' : 'below') + ' \u201c' + lnCut(lnModel().N[z.id], 20) + '\u201d' : z.w === 'out' ? (z.id ? 'Up, under \u201c' + t + '\u201d' : 'Up, to the top of the note') : z.w === 'under' ? (D.ps.length > 1 ? D.ps.length + ' cards under' : 'Under') + ' \u201c' + t + '\u201d' : D.jn && D.to === a ? 'Joins \u201c' + t + '\u201d, across the space' : Math.abs(D.to - a) === 1 ? 'Changes places with \u201c' + t + '\u201d' : 'Goes here; the cards between move along';
        }
        D.tag.style.left = Math.max(8, Math.min(innerWidth - D.tag.offsetWidth - 8, ev.clientX - D.tag.offsetWidth / 2)) + 'px'; D.tag.style.top = (ev.clientY - 58) + 'px'; D.tag.style.visibility = D.tag.textContent ? '' : 'hidden';
        if (!D.sc) D.sc = requestAnimationFrame(auto);
      }
      function auto() { // near the top or bottom of a column, it scrolls along
        if (!D || !D.on) return; D.sc = 0; if (D.isp) return; var sx = lgOn() ? D.lx < 34 ? -8 : D.lx > innerWidth - 34 ? 8 : 0 : 0, x0 = LN.body.scrollLeft; if (sx) { D.side = true; LN.body.style.scrollSnapType = 'none'; LN.body.scrollLeft += sx; if (LN.body.scrollLeft !== x0) { move({ clientX: D.lx, clientY: D.ly }); return; } } // (3.89) near the side: the columns beside
        var x = document.elementFromPoint(D.lx, D.ly), c = x && x.closest && x.closest('.lin-col'); if (!c) return; var r = c.getBoundingClientRect(), v = D.ly < r.top + 60 ? D.ly - r.top - 60 : D.ly > r.bottom - 110 ? D.ly - r.bottom + 110 : 0;
        if (!v) return; var y = c.scrollTop; c.scrollTop += Math.max(-14, Math.min(14, v / 5)) / D.zz; if (c.scrollTop !== y) move({ clientX: D.lx, clientY: D.ly });
      }
      // (3.97.4, #348) A card put in another place of its group stands where it was let go; it isn't brought up to the line. The card it was
      // dropped beside keeps its place on the screen (or gives it to this one).
      function dropAt(q) {
        var t = q.z.el, c = t.closest('.lin-col'), G = lnMates(lnPar(q.path), lnRel(q.path)), dn = G.indexOf(q.z.id) > G.indexOf(q.path[q.path.length - 1]), y, h = q.card.offsetHeight, gap = (parseFloat(getComputedStyle(t).marginTop) || 14) - (t.classList.contains('gp') ? (+t.style.getPropertyValue('--gp') || 0) * GP_PX : 0); if (!c) return null;
        y = t.offsetTop - c.scrollTop; y = q.z.w === 'after' ? y + t.offsetHeight + gap : dn ? y - h - gap : y; return { k: lnKey(q.path), y: Math.max(8, Math.min(Math.max(c.clientHeight * 0.5, c.clientHeight - h - (lnFoot() + (LN.el.classList.contains('low') ? 72 : 10)) / lnZ()), y)) }; // at the very bottom: up from behind the round buttons
      }
      // (3.100, #359) The + above or below the card in hand, pulled away from it: space there, in steps. A tap on it still adds a card.
      function gapOn() {
        lnEditEnd(); lgFree(); var p = LN.path.slice(), pk = lnPar(p), K = (lnModel().kids[pk] || []).map(function (k) { return k.id; }), i = K.indexOf(p[p.length - 1]), up = D.pull === 'above', x = up ? i > 0 && K[i] : K[i + 1], n = x && x !== LN_DRAW && lnModel().N[x], k = n && lnKey(p.slice(0, -1).concat(x)), e = n && [].filter.call(root.querySelectorAll('.lin-body .lin-c'), function (c) { return c._p && lnKey(c._p) === k; })[0];
        D.gp = { path: p, up: up, x: x, e: e, g: n ? n.gp : 0, v: n ? n.gp : 0, c: e && e.closest('.lin-col') }; LN.D = D; lnTellEnd(); D.tag = el('div', 'lin-tag', root); D.b = root.querySelector('.lin-add.' + (up ? 't' : 'b')); if (D.b) D.b.classList.add('on'); try { root.setPointerCapture(D.id); } catch (x1) {}
        if (!e) D.tag.textContent = up ? 'No card above it here' : 'No card below it here';
      }
      function gapSee(G, v) { var d = (v - G.v) * GP_PX; G.v = v; G.e.classList.toggle('gp', !!v); G.e.style.setProperty('--gp', v); if (G.up && G.c) G.c.scrollTop += d; }
      function gapMove(ev) {
        var G = D.gp; if (G.e) { var v = Math.max(0, Math.min(GP_MAX, Math.round(G.g + (ev.clientY - D.y) * (G.up ? -1 : 1) / lnZ() / GP_PX))); if (v !== G.v) { gapSee(G, v); if (navigator.vibrate) try { navigator.vibrate(5); } catch (e) {} } D.tag.textContent = 'Space: ' + GP_NM[G.v]; }
        D.tag.style.left = Math.max(8, Math.min(innerWidth - D.tag.offsetWidth - 8, ev.clientX - D.tag.offsetWidth / 2)) + 'px'; D.tag.style.top = Math.max(8, ev.clientY + (G.up ? 34 : -64)) + 'px';
      }
      function gapOff(q, ok) { var G = q.gp; quiet = Date.now(); LN.D = null; q.tag.remove(); if (q.b) q.b.classList.remove('on'); if (G.e && G.v !== G.g) { if (ok) lnGapDo(G.path, G.x, G.v); else gapSee(G, G.g); } if (LN && LN.dirty) lnSoon(); }
      function end(ok) {
        var q = D; D = null; if (!q) return; clearTimeout(q.t); if (q.gp) { gapOff(q, ok); return; } if (!q.on) return; quiet = Date.now(); LN.D = null; if (q.isp) { spTake(false); spGhost(); } cancelAnimationFrame(q.sc); q.g.remove(); q.line.remove(); q.tag.remove(); [].forEach.call(root.querySelectorAll('.from'), function (x) { x.classList.remove('from'); });
        [].forEach.call(root.querySelectorAll('.drop, .lin-g.into'), function (x) { x.classList.remove('drop', 'into'); });
        var at = ok && q.z && !q.z.to && (q.z.w === 'before' || q.z.w === 'after') ? dropAt(q) : null;
        if (ok && q.isp) { spAdd(q.ps.map(function (p) { return p[p.length - 1]; }), q.z.id ? null : spAt(q.lx, q.ly)); if (LN && LN.sel) { LN.sel = null; LN.old = true; lnSoon(); } }
        else if (ok && q.z) { if (q.z.to) { if (q.z.to.par) lnAskPut(q.ps, q.z.to.par, false, q.z.to); else lnOutAll(q.ps, 0, q.z.to); } else if (q.z.w === 'out') lnOutAll(q.ps, q.z.dep); else if (q.z.w === 'under') lnAskPut(q.ps, q.z.id); else if (lnReorder(lnPar(q.path), q.path[q.path.length - 1], q.to, false, q.z.w)) { LN.stay = at; lnDone(null, q.path); if (LN) LN.stay = null; } }
        if (LN && LN.dirty) lnSoon(); if (q.side && lgOn() && !LN.lg.run) lgRun([], lgSideTo(), 220);
      }
      root.addEventListener('pointerdown', function (ev) {
        ev.stopPropagation(); if (D) { if (!D.on) end(false); return; } if (held || LN.pz) return; if (ev.button > 0 || LN.pop || ev.target.closest('.lin-veil, input')) return;
        var c = ev.target.closest('.lin-c'), E = LN.E && LN.E.mount.contains(ev.target);
        D = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, card: c, row: ev.target.closest('.lin-row, .lin-nav, .lin-sb, .lin-side, .lin-fine, .lin-trail, .lin-hist'), set: ev.target.closest('.lin-set'), mouse: ev.pointerType === 'mouse', t0: Date.now(), E: E };
        if (E) { D = null; return; }
        var can = c && c._p && !c.classList.contains('loop') && c.dataset.n !== LN_DRAW && !ev.target.closest('[data-ln]:not(.cnt)'), hold = ev.target.closest('.lin-add');
        if (can && !D.mouse) D.t = setTimeout(function () { if (D && !D.on) { lnEditEnd(); if (!D.card.isConnected) { D = null; return; } start(); } }, 380);
        if (hold && lnP().ask === 'def') D.t = setTimeout(function () { quiet = Date.now(); D = null; var w = hold.dataset.ln; if (w === 'child' || w === 'parent') lnAskNew(lnCur(), w === 'parent'); else lnAskSib(w === 'below' ? 1 : -1); }, 450);
        D.can = can; if (hold && /^(above|below)$/.test(hold.dataset.ln)) D.pull = hold.dataset.ln;
      });
      root.addEventListener('pointermove', function (ev) {
        if (!D || ev.pointerId !== D.id) return; if (D.on) { ev.preventDefault(); move(ev); return; } if (D.gp) { gapMove(ev); return; }
        var dx = ev.clientX - D.x, dy = ev.clientY - D.y; if (Math.hypot(dx, dy) < 9) return; clearTimeout(D.t); if (D.pull) { gapOn(); gapMove(ev); return; }
        if (!D.mouse && !D.row && !D.set && lgOn() && LN.lg.mid && !LN.sel && !LN.pop) { // (3.96) Middle: the columns follow a swipe sideways
          if (!D.sw && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) { lgEnd(); D.sw = { x: LN.body.scrollLeft }; }
          if (D.sw) { var G = LN.lg, G0 = lgLeft(G) + lgShift(G), GR = Math.max(0, (G.w - G.ws[G.m]) / 2), last = G.m === G.cols.length - 1; LN.body._u = false; LN.body.scrollLeft = Math.max(G.m ? G.pad : G0 - GR, Math.min(last ? G0 + GR : G.pad + G.tot - G.w, D.sw.x - dx / lnZ())); D.far = [dx, dy]; return; }
        }
        if (D.mouse && D.can && ev.buttons & 1) { if (LN.E) { lnEditEnd(); D = null; return; } start(ev); } else D.far = [dx, dy];
      });
      function up(ev) {
        if (!D || ev.pointerId !== D.id) return; if (D.on || D.gp) { end(ev.type === 'pointerup'); return; }
        if (D.sw) { var w = D, G1 = LN.lg, s0 = lgShift(G1) * lnZ(), sx = ev.clientX - w.x, out = s0 * sx < 0 ? Math.abs(s0) : 0, at = lgLeft(G1) + lgShift(G1) - LN.body.scrollLeft; lgShift(G1, Math.abs(at) * lnZ() < 16 ? 0 : at); if (out && Date.now() - w.t0 >= 260) sx = Math.abs(sx) > out ? sx - (sx > 0 ? out : -out) : 0; /* (3.97.1) first back to its place, then on to the next level */ var go = ev.type === 'pointerup' && (Math.abs(sx) > Math.min(90, lnW() * 0.16) || Math.abs(sx) > 30 && Date.now() - w.t0 < 260); end(false); quiet = Date.now(); lgMidSwipe(go ? (sx < 0 ? 1 : -1) : 0); return; }
        var q = D; end(false); if (ev.type !== 'pointerup' || q.mouse || q.row || !q.far || Date.now() - q.t0 > 900) return; var dx = ev.clientX - q.x, dy = ev.clientY - q.y;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.7) { quiet = Date.now(); if (!lgOn()) lnStep(dx < 0 ? 'down' : 'up'); } // (3.92.2) Lineage: the columns scroll by themselves; past the last or first one nothing happens
      }
      root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
      root.addEventListener('touchmove', function (e) { if (D && D.on) e.preventDefault(); }, { passive: false });
      root.addEventListener('contextmenu', function (e) { if (!e.target.closest('.typing, input')) e.preventDefault(); });
      root.addEventListener('click', function (ev) {
        ev.stopPropagation(); if (Date.now() - quiet < 350) { ev.preventDefault(); return; }
        var t = ev.target, b = t.closest('[data-ln]'), c = t.closest('.lin-c'); if (LN.E && LN.E.mount.contains(t) || t.closest('input.lin-in')) return;
        if (t.closest('a')) ev.preventDefault();
        var lb = !t.matches('input') && t.closest('.lin-tx label'); if (lb && lb.querySelector('input')) return; // beside a tick box: the browser sends the click on to the box
        if (LN.sel && c && !(b && b.dataset.ln === 'down')) { if (t.closest('input, a')) ev.preventDefault(); if (c._p && !c._to) lnSelTap(c._p); return; } // (3.86) picking
        if (RS && c && !(b && b.dataset.ln === 'down')) { if (c._p && !c._to) rsTap(c.dataset.n); return; } // (3.110)
        if (!b && c && c._p && t.closest('.lin-pm') && pmTap(c, ev)) return; // (3.106.1, #370)
        if (b) {
          var a = b.dataset.ln, P = lnP(), path = c && c._p;
          if (c && c.classList.contains('hand') && b.dataset.ln !== 'fold') lnPick();
          if (a === 'back' || a === 'fwd') { lnHist(a === 'back' ? -1 : 1); return; } if (a === 'trail') { lnTrail(); return; } if (a === 'tr') { lnTrailTap(+b.dataset.i); return; }
          if (a === 'crumb') { var ci = Math.max(0, +b.dataset.i), cp = LN.path.slice(0, ci + 1); lnEditEnd(); if (lnKey(cp) === lnKey(LN.path)) { if (lgGo()) return; [].forEach.call(LN.body.querySelectorAll('.lin-col'), function (q) { q.scrollTop = 0; }); lnSoon(); } else { if (LN.path.length > cp.length) (LN.last = LN.last || {})[cp[cp.length - 1]] = LN.path[cp.length]; lnGo(cp); } return; }
          if (a === 'tree') { lnEditEnd(true); lnTree(); return; }
          if (a.slice(0, 2) === 's:') { lnSelDo(a.slice(2)); return; }
          if (a === 'rel') { lnEditEnd(); lnGo(lnPathTo(b.dataset.to)); return; }
          if (a === 'places') { var lq = ldNest(lnModel().N[c.dataset.n]); if (lq) ldPlaces(lq.k, lq.id, b.getBoundingClientRect()); return; } // (3.101)
          if (a === 'lcp') { var lr = b.getBoundingClientRect(); lnEditEnd(true); lcPlaces(c.dataset.n, lr); return; } // (3.105)
          if (a === 'note') { lnEditEnd(); var ln0 = lcOf(lnModel().N[c.dataset.n]); if (ln0) { if (!ln0.left) hooks.cardGo(ln0.n, ln0.c, null); else lcPlaces(c.dataset.n, b.getBoundingClientRect()); return; } hooks.linOpen(lnModel().N[c.dataset.n].it.src); return; } if (a === 'go') path = b._p;
          if (a === 'fold') { lnEditEnd(true); lnFold(c.dataset.n, c.classList.contains('sh'), c); return; } // (3.93, #324)
          if (a === 'more') { lnEditEnd(true); lnMore(path); return; }
          if (a === 'ask') { biOpen({ tid: c.dataset.n, ask: { a: 'c' } }); return; } if (a === 'askg') { biOpen({ tid: b.dataset.to || null, ask: { a: 'g' } }); return; } if (a === 'locks') { lnEditEnd(true); qList(); return; } if (a[0] === 'q') { qDo(a, c, path); return; } // (3.109)
          if (a === 'ribok') { lnEditEnd(true); rbOk(c.dataset.n); return; } if (a === 'ribs') { rbFind(); return; } if (a === 'rib') { lnEditEnd(true); if (lnKey(path) !== lnKey(LN.path)) lnGo(path, lnStayOf(c)); else if (LN.idle) lnTake(lnStayOf(c)); var rc = LN.body.querySelector('.lin-c.hand'), rr = (rc && rc.querySelector('.rib, .rb-add, .q-bd') || rc || c).getBoundingClientRect(); rbOpen([c.dataset.n], rr); return; } // (3.110)
          if (a === 'bring') { biOpen({ tid: c.dataset.n }); return; } if (a === 'bringg') { biOpen({ tid: b.dataset.to || null }); return; } /* (3.107) */ if (a === 'spark') { skAsk({ tid: b.dataset.to || null }); return; } // (3.108)
          if (a === 'tosp') { lnEditEnd(true); spAdd([c.dataset.n]); return; } // (3.102, #361)
          if (a === 'spopen') { lnEditEnd(true); view.sp = c.dataset.n; if (SP && SP.g) spOpen(false); spTo = 'here'; spFull = true; spP({ on: 1 }); if (SP) { SP.pick = []; spFullOn(true); } else spOpen(true); return; } // (3.106.1)
          if (a === 'spk') { lnEditEnd(true); var so = LN.spo = LN.spo || {}, sid = c.dataset.n, si = LN.path.indexOf(sid), sl = LN.idle; if (so[sid]) { delete so[sid]; if (si >= 0) LN.path = LN.path.slice(0, si + 1); } else { so[sid] = 1; } LN.old = true; lnRender(); if (sl) lnIdle(); return; }
          if (a === 'part') { lnEditEnd(true); lnOp[c.dataset.n] = 1; LN.tick = { id: c.dataset.n, on: {} }; LN.old = true; lnRender(); return; } // (3.103, #361)
          if (a === 'tk') { var ti = b.dataset.i, go1 = c.querySelector('[data-ln=tkgo]'); if (LN.tick.on[ti]) delete LN.tick.on[ti]; else LN.tick.on[ti] = 1; b.setAttribute('aria-checked', String(!!LN.tick.on[ti])); go1.disabled = !Object.keys(LN.tick.on).length; return; }
          if (a === 'tkoff') { lnTickOff(); return; } if (a === 'tkgo') { var tb = lnModel().N[c.dataset.n].b, tv = Object.keys(LN.tick.on).map(Number), tr1 = b.getBoundingClientRect(); LN.tick = null; LN.old = true; spWords([{ b: tb, V: tv }], null, tr1); lnSoon(); return; }
          if (a === 'ptsh') { ptShow(lnModel().N[c.dataset.n].b.id); return; }
          if (a === 'set' || a === 'setx') { lnEditEnd(); lnSet(a === 'set' && !LN.cs); return; } // (3.92)
          if (a === 'play') { if (hooks.voicePlay) hooks.voicePlay(auList(lnModel().N[c.dataset.n].b), b); return; }
          lnEditEnd();
          if (a === 'go') lnGo(path); else if (a === 'up') lnStep('up'); else if (a === 'down') { LN.path = path.slice(); LN.M = null; lnStep('down'); }
          else if (a === 'also') { if (b.dataset.to === LN_TOP) lnGo([c.dataset.n]); else lnGo(lnPathTo(b.dataset.to).concat(c.dataset.n)); }
          else if (a === 'canvas') lnCanvas(c.dataset.n);
          else if (a === 'child') { if (P.ask === 'def') lnMake(P.how, P.kind, lnCur()); else lnAskNew(lnCur()); }
          else if (a === 'parent') { if (P.ask === 'def') lnAbove(lnCur(), P.how, P.kind); else lnAskNew(lnCur(), true); }
          else if (a === 'above' || a === 'below') { var d = a === 'below' ? 1 : -1; if (P.ask === 'def') lnSib(d, P.kind); else lnAskSib(d); }
          else if (a === 'first') { LN.path = []; var id = lnBorn(P.kind === 'voice' ? 'card' : P.kind, 40, 40, null); lnAfterNew(id, P.kind === 'voice' ? 'card' : P.kind, [id]); }
          return;
        }
        if (!c) { if (!t.closest('.lin-nav, .lin-sb, .lin-say, .lin-side, .lin-trail, .lin-hist')) { var t1 = Date.now(), two = t1 - (LN.gap || 0) < 380; LN.gap = two ? 0 : t1; if (two) lnFoldAll(); else lnDrop(); } else if (LN.E && t.closest('.lin-side')) lnEditEnd(true); return; }
        if (c._to) { lnGo(c._to); return; }
        if (t.matches('input[type=checkbox]')) { // tick it on the page itself
          ev.preventDefault(); var n = lnModel().N[c.dataset.n], i = [].indexOf.call(c.querySelectorAll('.lin-tx input[type=checkbox]'), t), e = editors[n.b.id]; if (boxLocked(n.b)) return; e.ed; var q = e.el.querySelectorAll('.ProseMirror input[type=checkbox]')[i]; if (q) { q.click(); clearTimeout(mdTimer); clearTimeout(textTimer); flushText(n.b.id); changed('layout'); } return;
        }
        var rs = LN.resume; LN.resume = null;
        var sh = c.classList.contains('sh') && !c.closest('.lin-col.sd'), st0 = lnStayOf(c); if (sh && !(rs && rs.id === c.dataset.n)) lnFold(c.dataset.n, true); // (3.93, #324) a tap opens a long card
        if (!c.classList.contains('hand')) { lnGo(c._p, st0); return; }
        if (LN.idle || c.closest('.lin-col.sd')) { lnTake(st0); if (rs && rs.id === c.dataset.n) lnEdit(rs.id, null, rs); return; } // (3.87.2) the first tap only takes it in hand again; (3.91.1) typing left by a swipe goes on
        if (sh) return;
        var now = Date.now(), dbl = LN.tap && LN.tap.n === c.dataset.n && now - LN.tap.t < 380; LN.tap = { n: c.dataset.n, t: now };
        if (t.closest('.lin-tx.tk')) return; if (t.closest('.lin-tx')) { lnEdit(c.dataset.n, ev); return; }
        if (t.closest('.lin-nm') && c.classList.contains('k-ab')) { lnRename(c.dataset.n); return; }
        if (t.closest('.lin-pic') && dbl) { lnCanvas(c.dataset.n); return; }
        if (LN.E) lnEditEnd(true);
      });
      ['dblclick', 'touchstart', 'touchend'].forEach(function (k) { root.addEventListener(k, function (e) { e.stopPropagation(); }, { passive: true }); });
      // (3.93, #311) two fingers on the columns, or Ctrl and the wheel (a trackpad's pinch comes as that too)
      function two(e) { var a = e.touches[0], b = e.touches[1]; return [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))]; }
      var held = false, wt = 0; // held: a finger is still down after a pinch; it doesn't scroll or tap
      LN.body.addEventListener('touchstart', function (e) {
        if (e.touches.length !== 2 || !LN || LN.pz || LN.pop || LN.crop || D && D.on || ![0, 1].every(function (i) { return LN.body.contains(e.touches[i].target); })) return;
        if (D) end(false); clearTimeout(wt); held = true; var t = two(e); lnPzOn(t[0], t[1], t[2]);
      }, { passive: true });
      root.addEventListener('touchmove', function (e) { if (!held) return; if (e.cancelable) e.preventDefault(); if (LN && LN.pz && e.touches.length > 1) { var t = two(e); lnPzTo(t[0], t[1], t[2]); } }, { passive: false });
      ['touchend', 'touchcancel'].forEach(function (k) { root.addEventListener(k, function (e) { if (!held) return; quiet = Date.now(); if (e.touches.length < 2) lnPzOff(); if (!e.touches.length) held = false; }, { passive: true }); });
      root.addEventListener('wheel', function (e) {
        e.stopPropagation(); if (!e.ctrlKey || !LN || LN.pop) return; e.preventDefault(); if (held || !LN.body.contains(e.target)) return;
        if (!LN.pz) lnPzOn(e.clientX, e.clientY, 100); lnPzTo(e.clientX, e.clientY, LN.pz.d * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.008)); clearTimeout(LN.pz.t); clearTimeout(wt); wt = setTimeout(lnPzOff, 170);
      }, { passive: false });
    }
    on(document, 'keydown', function (e) {
      if (!LN || e.defaultPrevented && !(e.key === 'Escape' && LN.E) || e.ctrlKey || e.metaKey || e.altKey) return; var ae = document.activeElement;
      if (e.key === 'Escape') { if (lnPopEnd() || lnFineOff() || lnTrailOff()) { e.preventDefault(); return; } if (LN.sel) { e.preventDefault(); lnSelOff(); return; } if (LN.E) { e.preventDefault(); lnEditEnd(true); } else if (!LN.pop && !document.querySelector('#sheetBack:not(.hidden), .tl-colpop, #pop:not(.hidden)') && (lnCropEnd(false) || lnSetBack())) e.preventDefault(); return; }
      if (mapNest()) { var mk = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: 'up', ArrowRight: 'down' }[e.key]; if (mk) { e.preventDefault(); mapStep(mk); } else if (e.key === 'Enter' && !(ae && ae.tagName === 'BUTTON')) { e.preventDefault(); mapPick(MP.sel, true); } return; }
      if (LN.E || LN.pop || ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable) || document.querySelector('#sheetBack:not(.hidden)')) return;
      var k = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: 'up', ArrowRight: 'down' }[e.key];
      if (LN.idle && (k || e.key === 'Enter' && !(ae && ae.tagName === 'BUTTON') || e.key === 'Delete')) { e.preventDefault(); lnTake(); return; } // nothing in hand: the key only takes the card again
      if (k) { e.preventDefault(); lnStep(k); } else if (e.key === 'Enter' && !(ae && ae.tagName === 'BUTTON') && lnCur()) { e.preventDefault(); if (lnModel().N[lnCur()].b || lcOf(lnModel().N[lnCur()])) lnEdit(lnCur()); else lnRename(lnCur()); }
      else if (e.key === 'Delete' && lnCur() && lnCur() !== LN_DRAW) { e.preventDefault(); if (LN.sel) lnSelDo('del'); else lnDelete(lnCur()); }
    });

    // ---- Lineage: on, off, and the way to the canvas and back ----
    function lnNear() { // the card at the middle of the screen: where Lineage opens
      var T = lnModel(), p = toWorld(host.clientWidth / 2, host.clientHeight / 2), x = p[0] - M, y = p[1] - M, best = null, bd = Infinity;
      Object.keys(T.N).forEach(function (id) { if (id === LN_DRAW) return; var r = T.N[id].r, dx = Math.max(r.x - x, 0, x - r.x - r.w), dy = Math.max(r.y - y, 0, y - r.y - r.h), d = Math.hypot(dx, dy) * 1e4 + Math.sqrt(r.w * r.h); if (d < bd) { bd = d; best = id; } });
      return best ? lnPathTo(best) : [];
    }
    function lnOver(x, y) { var T = lnModel(), best = null; Object.keys(T.N).forEach(function (id) { var r = T.N[id].r; if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && (!best || r.w * r.h < T.N[best].r.w * T.N[best].r.h)) best = id; }); return best; }
    // (3.87.2, #302) A tap on empty space: nothing in hand. The place stays (the bar, the columns); the frame and the three + go.
    function lnDrop() { lnEditEnd(); biOff(); skFade(); LN.sel = null; LN.idle = true; LN.fresh = null; LN.resume = null; lnRender(); }
    function lnTake(stay) { LN.stay = stay || null; if (!lgGo()) lnPick(); LN.stay = null; } // the card in hand again, with what is under it beside it
    function lnPick() { if (LN.idle) { LN.idle = false; LN.el.classList.remove('idle'); } }
    function lnAt(x, y) { var id = lnOver(x, y); if (id) lnGo(lnPathTo(id)); } // a tap on the map
    // (3.87.1, #301) A finger drags the map's frame from card to card: Nest shows each at once; only the one it ends on is a card visited.
    function lnNearest(x, y, near, cur) { // the nearest card with nothing on it, within a fingertip; else the artboard under the finger
      var T = lnModel(), id = null, d0 = near;
      Object.keys(T.N).forEach(function (q) {
        if (q === LN_DRAW || T.kids[q].some(function (k) { return k.how === 'in'; })) return;
        var r = T.N[q].r, d = Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h)); if (d < d0 || d === d0 && q === cur) { d0 = d; id = q; }
      });
      return id || lnOver(x, y);
    }
    function lnHover(x, y, near) {
      var cur = lnCur(), id = lnNearest(x, y, near, cur); if (!id || id === (LN.over || cur)) return; LN.over = id; LN.peek = true;
      if (!LN.overT) LN.overT = setTimeout(lnFollow, Math.max(0, 110 - (performance.now() - (LN.overAt || 0)))); // the frame keeps up with the finger, the cards follow a little later
    }
    function lnFollow() { if (!LN) return; clearTimeout(LN.overT); LN.overT = 0; var id = LN.over; if (id && lnModel().N[id] && id !== lnCur()) lnGo(lnPathTo(id)); LN.overAt = performance.now(); }
    function lnPeekEnd() { if (LN && LN.peek) { lnFollow(); LN.over = null; LN.peek = false; lnNav(); mapSoon(); } }
    function lnPickedAt(P) { // (3.108.2) the card for what is picked: several in one group give the group, else the first
      var T = lnModel(), ids = P.boxes.map(function (b) { return T.tb[b] || b; }).concat(P.items.map(function (i) { return T.N[i.id] ? i.id : i.ab && T.N[i.ab] ? i.ab : LN_DRAW; })).filter(function (x) { return T.N[x]; });
      var real = ids.filter(function (x) { return x !== LN_DRAW; }); if (!real.length) return ids[0] || null;
      var ways = real.map(lnPathTo), n = 0; while (ways.every(function (w) { return n < w.length && w[n] === ways[0][n]; })) n++;
      return n ? ways[0][n - 1] : real[0];
    }
    function lnOpenAt(P) { // (3.108.1, #402) from the page: Nest with the picked card in hand (a loose drawing is on the Drawing card)
      var id = lnPickedAt(P); if (id) lnOpen(lnPathTo(id), null, true);
    }
    function lnOpen(path, fresh, hand) {
      if (LN) return; var pk = selected && selected.kind === 'box' ? selected.id : null;
      // (3.108.2, #405 #406) what is picked on the page, with Select (a thing, several, words) or an artboard's name: read before it is let go
      var P = hand ? null : WD ? { boxes: Object.keys(WD.w), items: [] } : eng.picked() || (eng.linAbSel() ? { boxes: [], items: [{ id: eng.linAbSel() }] } : null);
      rbAllOff(); flushAll(); mapFull(false); clearHold(); areaMode = false; host.classList.remove('picking'); if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur();
      select(null); eng.finishText(); eng.clearSelection(); if (eng.curveStop) eng.curveStop(); if (eng.vectorStop) eng.vectorStop();
      LN = { el: el('div', 'lin', wrap), path: [], E: null, M: null, D: null, fresh: fresh || null }; LN.nav = el('div', 'lin-nav', LN.el); LN.nav.setAttribute('role', 'navigation'); LN.nav.setAttribute('aria-label', 'Where this card is'); LN.body = el('div', 'lin-body', LN.el); el('div', 'lin-sky', LN.el); lnTouch(LN.el); lgWatch(LN.body);
      var at = P && lnPickedAt(P); if (!at && pk) { var T = lnModel(); at = T.tb[pk] || pk; if (!T.N[at]) at = null; } if (at) path = lnPathTo(at);
      LN.path = Array.isArray(path) ? path.slice() : lnNear();
      wdOff(); host.classList.add('lineage'); lnPillOff(); if (hooks.lineage) hooks.lineage(true); drawBtns(); if (SP) { spEditEnd(); spPlace(true); } lnRender(true); if (hooks.view) hooks.view({ z: lnZ(), r: 0 });
      if (!fresh && !pk && !at && !hand) lnIdle(); // (3.91.1, #305) nothing in hand until a tap
    }
    function lnClose() {
      if (!LN) return; rbAllOff(); lnEditEnd(); biOff(); skOff(); cancelAnimationFrame(lnRaf); lnPopEnd(); var cp = document.querySelector('.tl-colpop'); if (cp && String(cp._k).indexOf('cr:') === 0) cp.remove(); LN.el.remove(); LN = null; pmKeep = {}; if (hooks.linBars) hooks.linBars(); lnPics = {}; lnQ = []; delete view.lg; host.classList.remove('lineage'); if (hooks.lineage) hooks.lineage(false); lnWatch(); if (SP) spPlace(true); layout(); applyView(); drawBtns();
    }
    function lnCanvas(id) { // to the page, at this card, with a way back
      var T = lnModel(), n = T.N[id] || null, r = n && n.r, path = LN.path.slice(), abs = {}; eng.artboards().forEach(function (a) { abs[a.id] = 1; });
      lnClose(); lnBack = { path: path, abs: abs };
      if (r) { var w = Math.max(r.w + 2 * Math.max(24, Math.min(80, r.w * 0.12)), host.clientWidth / 1.7), h = r.h + 60; fitRect({ x: r.x + r.w / 2 - w / 2, y: r.y + r.h / 2 - h / 2, w: w, h: h }, true); } // (a small card: not blown up)
      lnPill = el('button', 'qn-linpill', host); lnPill.type = 'button'; lnPill.innerHTML = lnSvg(LNI.back, 18) + '<span>Nest</span>'; lnPill.setAttribute('aria-label', 'Back to Nest');
      lnPill.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); lnPill.addEventListener('click', lnReturn);
      lnMk = el('button', 'qn-linpill mk hidden', host); lnMk.type = 'button'; lnMk.textContent = 'Make a card'; lnMk.title = 'An artboard round what is picked: in Nest it is a card of its own';
      lnMk.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); lnMk.addEventListener('click', function () { eng.linMake(); }); lnPillAt();
    }
    function lnPillAt() { // under the top row, clear of the tools
      if (!lnPill) return; var hr = host.getBoundingClientRect(), w = lnPill.offsetWidth, h = lnPill.offsetHeight, y = topIn() + 6, W = host.clientWidth, obs = [].map.call(document.querySelectorAll('#tools .tool-row, .tl-wscol, .tl-wslayers, .tl-wstop, .tl-pal, .tl-pucks-l, .tl-pucks-r, .tl-wheel, .tl-corner'), function (e) { return e.getBoundingClientRect(); }).filter(function (r) { return r.width; });
      var x = 12; for (var i = 12; i + w < W - 8; i += 12) if (!obs.some(function (r) { return hr.left + i < r.right + 6 && hr.left + i + w > r.left - 6 && hr.top + y < r.bottom && hr.top + y + h > r.top; })) { x = i; break; }
      lnPill.style.left = x + 'px'; lnPill.style.top = y + 'px'; if (lnMk) { lnMk.style.left = (x + w + 8) + 'px'; lnMk.style.top = y + 'px'; }
    }
    function lnPillOff() { if (lnPill) lnPill.remove(); if (lnMk) lnMk.remove(); lnPill = lnMk = null; }
    function lnReturn() {
      var b = lnBack || {}, made = eng.artboards().filter(function (a) { return !(b.abs || {})[a.id]; }).pop(); lnBack = null; select(null); // an artboard or paper made meanwhile: it is the card in hand, marked New
      lnOpen(b.path, made ? made.id : null); if (made && LN) { LN.path = lnPathTo(made.id); lnRender(true); }
    }
    // the list the Scroll / Free / Nest button opens; (3.109.1, #409) a mode with settings of its own has their button in its line; set: those settings
    var LNSET = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';
    function lnMenu(set) {
      if (lnMenuEl) { lnMenuOff(); if (!set) return; }
      var cur = LN ? 'lin' : scrollMode() ? 'scroll' : 'free', m = lnMenuEl = el('div', 'lin-menu', document.body), P = lnP(); m.setAttribute('role', 'menu');
      var btn = scrollBtn;
      m.innerHTML = !set ? [['free', 'Free canvas'], ['scroll', 'Scroll'], ['lin', 'Nest']].map(function (q) { return '<div class="mr"><button type="button" role="menuitemradio" data-m="' + q[0] + '" aria-checked="' + (q[0] === cur) + '">' + lnSvg(LNI[q[0]]) + q[1] + '</button>' + (q[0] === 'lin' ? '<button type="button" class="st" data-nset="1" aria-haspopup="menu" aria-label="Nest settings" title="Nest settings">' + LNSET + '</button>' : '') + '</div>'; }).join('') :
        '<button type="button" class="bk" data-nback="1" aria-label="Back to Free, Scroll, Nest">' + lnSvg('<path d="M14 6l-6 6 6 6"/>', 20) + 'Nest settings</button>' + (LN ? grp('look', 'Nest looks like', [['cards', 'Cards'], ['line', 'Lineage'], ['mid', 'Middle']]) + (P.look !== 'cards' ? '<button type="button" class="fi" data-fine="1">' + (P.look === 'mid' ? 'Widths, focus, stop, faint' : 'Focus, stop, faint') + ' \u203a</button>' + (lnWide() || P.look === 'mid' ? '' : grp('cols', 'Columns on the screen', [['1', 'One'], ['2', 'Two']])) + grp('follow', 'Other columns move', [['tap', 'When I tap'], ['scroll', 'As I scroll']]) : '') + (lnWide() ? '' : grp('nav', 'Bar with back and parents', [['top', 'At the top'], ['low', 'At the bottom']])) + grp('hn', 'Back and forward', [['right', 'Right'], ['left', 'Left'], ['thumb', 'By the thumb']]) + '<div class="lh" aria-hidden="true">Lines a long card shows</div>' + lnStepper() + grp('set', 'A card\u2019s settings open', [['row', 'By the card'], ['side', 'At the side']]) + grp('abp', 'A picture on', [['space', 'Spaces'], ['all', 'All artboards']]) + grp('spk', 'Cards of a space', [['show', 'Always'], ['ask', 'On request']]) : '');
      function grp(k, t, L) { return '<div class="lh" aria-hidden="true">' + t + '</div><div class="lk" role="group" aria-label="' + t + '">' + L.map(function (q) { return '<button type="button" data-pr="' + k + '" data-v="' + q[0] + '" aria-pressed="' + (P[k] === q[0]) + '">' + q[1] + '</button>'; }).join('') + '</div>'; }
      var r = btn.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left + r.width / 2 - m.offsetWidth / 2)) + 'px'; m.style.bottom = (innerHeight - r.top + 8) + 'px'; btn.setAttribute('aria-expanded', 'true');
      m.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return; m._y = m.scrollTop; if (b.dataset.ls) { self.linLines(b.dataset.ls); m.querySelector('.ls').outerHTML = lnStepper(); var f = m.querySelector('[data-ls="' + b.dataset.ls + '"]'); if (f) f.focus({ preventScroll: true }); return; } lnMenuOff(); if (b.dataset.nback) { lnMenu(); return; }
        if (b.dataset.nset) { if (!LN) { var b0 = lnBack; lnBack = null; lnOpen(b0 && b0.path); } lnMenu(true); return; }
        if (b.dataset.fine) { lnFine(); return; }
        if (b.dataset.pr) { if (b.dataset.pr === 'look') { LN.mid = null; lnFineOff(); } var pv = {}; pv[b.dataset.pr] = b.dataset.v; lnP(pv); var y0 = m._y || 0; lnAgain(); lnMenu(true); if (lnMenuEl) { lnMenuEl.scrollTop = y0; var fb = lnMenuEl.querySelector('[data-pr="' + b.dataset.pr + '"][data-v="' + b.dataset.v + '"]'); if (fb) fb.focus({ preventScroll: true }); } return; } // the list stays, so that the next way is one tap away
        var v = b.dataset.m; if (v === 'lin') { if (!LN) { var bk = lnBack; lnBack = null; lnOpen(bk && bk.path); } return; }
        if (LN) lnClose(); lnPillOff(); lnBack = null; if (scrollMode() !== (v === 'scroll')) toggleMode();
      });
    }
    // (3.93, #324) how many lines a long card shows: - and +, or all of them (the number is kept for when it is short again)
    function lnStepper() { var n = lnLines(), w = !n; return '<div class="lk ls" role="group" aria-label="Lines a long card shows"><button type="button" data-ls="-1" aria-label="Fewer lines"' + (w || n <= 2 ? ' disabled' : '') + '>\u2212</button><b aria-live="polite">' + (w ? 'All' : n) + '</b><button type="button" data-ls="1" aria-label="More lines"' + (w || n >= 40 ? ' disabled' : '') + '>+</button><button type="button" data-ls="all" class="al" aria-pressed="' + w + '">Whole</button></div>'; }
    self.linLines = function (v) { // 1, -1 or 'all' (on and off)
      var n = lnLines(), P = lnP(); if (v === 'all') lnP(n ? { lines: 0, lines0: n } : { lines: P.lines0 || 8 }); else if (n) lnP({ lines: Math.max(2, Math.min(40, n + +v)) });
      if (LN) { if (LN.lg) LN.lg.hs = {}; LN.old = true; var idle = LN.idle; lnEditEnd(); lnRender(); if (idle) lnIdle(); }
    };
    function lnAgain() { var idle = LN.idle; lnEditEnd(); lnRender(true); if (idle) lnIdle(); } // a setting changed: a card is picked only if one was
    function lnMenuOff() { if (lnMenuEl) lnMenuEl.remove(); lnMenuEl = null; scrollBtn.setAttribute('aria-expanded', 'false'); }
    on(document, 'pointerdown', function (e) { if (lnMenuEl && !e.target.closest('.lin-menu, .qn-scrollbtn')) lnMenuOff(); }, true);

    // ---- The space (3.102, #361) ----
    // An artboard of this note (its entry has `sp`, Founder OK 31 Dec) seen through a small window over Nest or the page: cards put in
    // are linked duplicates, the originals stay. The window shows copies of what is on that artboard, in the artboard's own places (r.x - A.x);
    // every change is made on the page with Nest's functions (spIn) and saved as one step (spEnd). Large goes to the artboard itself.
    // SP: { el, vw, world, ft, ab: the artboard's id (null: none yet, it is made when something is put in), v: { x, y, z } how the window looks at
    // it, pick: [ids], els: id -> its element, E: the text typed in (its editor sits in the window meanwhile), D: the finger at work,
    // pt, pr: how much of Nest it takes at the top and at the right (lnTop, lnWw) }. On the device PREF.space { way: 'win' | 'drw', box };
    // with the note's view: view.sp (which one), view.spo (open).
    var SP = null, spT = 0, spQ = [], spQT = 0, spPopEl = null, spGh = null, spBig = false, SPW = 560, SPH = 420;
    var SPIC = { ld: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>', part: '<path d="M4 6h16M4 18h16" opacity=".45"/><path d="M4 12h16" stroke-width="4"/>', note: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>', open: '<path d="M9 5H5v14h14v-4M13 4h7v7M20 4l-9 9"/>', own: '<path d="M4 20l1-4L16 5l3 3L8 19zM13 21h7"/>', ok: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', space: '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="6.500" y="8" width="5" height="4" rx="1"/><rect x="13" y="12.500" width="5" height="4" rx="1"/>', plus: '<path d="M12 5v14M5 12h14"/>', down: '<path d="M4 4v5c0 4 14 2 14 6v5M14.500 16.500L18 20l3.500-3.500"/>', type: '<path d="M5 6h14M12 6v13"/>', go: '<path d="M5 12h14M13 6l6 6-6 6"/>', out: '<path d="M6 6l12 12M18 6L6 18"/>', chev: '<path d="M6 9l6 6 6-6"/>',
      fit: '<rect x="3.500" y="5.500" width="17" height="13" rx="2"/><path d="M7.500 12h9M9.500 10l-2 2 2 2M14.500 10l2 2-2 2"/>', big: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', min: '<path d="M5 12h14"/>', put: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', pin: '<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>', dots: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>', back: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 5 5v2"/>', one: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M8.500 8.500h7M8.500 12h7M8.500 15.500h4"/>', all: '<path d="M4 12.500l4 4L16 8M12 16.500L20.500 8"/>', page: '<path d="M12 21s-6.500-6-6.500-11a6.500 6.500 0 0 1 13 0c0 5-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.300"/>', small: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>', undo: '<path d="M9 5L4.500 9.500 9 14M5 9.500h9a5 5 0 0 1 0 10h-3"/>', redo: '<path d="M15 5l4.500 4.500L15 14M19 9.500h-9a5 5 0 0 0 0 10h3"/>', nest: '<path d="M5 12h5M10 12V6h3M10 12v6h3M10 12h3"/><rect x="14" y="4" width="6" height="4" rx="1"/><rect x="14" y="10" width="6" height="4" rx="1"/><rect x="14" y="16" width="6" height="4" rx="1"/>', prev: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>' };
    function spP(v) { return Object.assign({ way: 'win', how: 'words', part: 'copy', over: 'win', come: 'self', ask: 'set', as: 'back', col: 'space', lib: 'list', lh: 0 }, hooks.spacePref ? hooks.spacePref(v) : v); }
    function spList() { return eng.linAbs().filter(function (a) { return a.sp && !a.tb; }); }
    function spCur() { var L = spList(), id = SP ? SP.ab : view.sp; return L.filter(function (a) { return a.id === id; })[0] || L[L.length - 1] || null; }
    function spOver(x, y) { if (!SP || SP.aside) return false; var r = SP.el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }
    function spOnBtn(x, y) { var r = spBtn.getBoundingClientRect(); return r.width > 0 && x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 8 && y <= r.bottom + 8; }
    function spAt(x, y) { var A = spCur(), r = SP && SP.vw.getBoundingClientRect(); if (!r) return null; var X = (x - r.left - SP.v.x) / SP.v.z, Y = (y - r.top - SP.v.y) / SP.v.z; return A ? [X + A.r.x, Y + A.r.y] : [X, Y, 1]; } // a place on the screen, on the page (no space yet: from the corner of the one to come)
    function lnTop() { return topIn() + (LN && SP && SP.pt || 0); }
    function lnPr() { return (SP && SP.pr || 0) + (BI && BI.pr || QA && QA.pr || 0); } // what stands at the right of Nest: the space as a drawer, Bring in (3.107)
    function lnWw() { return wrap.clientWidth - (LN ? lnPr() : 0); }
    // Nest's functions need its tree (LN); on the page a bare one serves, as in ldPageDup. Nothing is recorded until spEnd.
    function spIn(f) {
      var had = LN, keep = LN && LN.keep; if (LN) LN.M = null; else LN = { path: [] }; noRec++;
      try { return f(); } finally { noRec--; if (had) { had.M = null; had.old = true; had.keep = keep; } LN = had; }
    }
    function spEnd() { layout(); eng.linDone(); if (SP) spDraw(true); spBtnDraw(); spUsed(); }
    function spHand(id) { var n = lnModel().N[id]; if (!n) return; if (n.k === 'text') n.b.hp = 1; else if (n.k === 'item') eng.linHand(id); else eng.linSet(id, { hp: 1 }); } // placed by hand: Tidy leaves it
    function spName() { var n = 1, L = eng.linAbs().map(function (a) { return a.n; }); while (L.indexOf('Space ' + n) >= 0) n++; return 'Space ' + n; }
    function spNew(name) { // (in spIn) a new one: under the last space, or at the right of everything on the page (new cards go below), level with the last card, so it comes last in Nest
      var L = spList(), T = lnModel(), B = null, x = 40, y = 40, y0 = 0, h, i = 0; (T.by[LN_TOP] || []).forEach(function (id) { B = lnBoth(B, T.N[id].r); if (T.kids[LN_TOP].some(function (k) { return k.id === id; })) y0 = Math.max(y0, T.N[id].r.y); }); if (T.loose.length) B = lnBoth(B, eng.linBounds(T.loose));
      if (L.length) { var q = L[L.length - 1].r; x = q.x; y = q.y + q.h + 100; } else if (B) { x = B.x + B.w + 160; y = Math.max(y0, B.y); }
      var tk = lnTaken(null); while ((h = lnHit(x, y, SPW, SPH, tk, 40)) && i++ < 300) y = h.y + h.h + 80;
      var id = eng.linNew({ x: Math.round(x), y: Math.round(y), w: SPW, h: SPH }, null, name || spName()); eng.linSet(id, { sp: 1 }); LN.M = null; if (SP) { SP.ab = id; SP.v = { x: 14, y: 14, z: SP.v.z || 0.8 }; } view.sp = id; return id;
    }
    function spNeed() { var A = spCur(); if (A) { if (SP) SP.ab = A.id; view.sp = A.id; return A.id; } return spNew(); }
    function spKids(ab) { return (lnModel().by[ab] || []).slice(); }
    function spIsIn(id, ab) { var T = lnModel(); for (var x = T.N[id] && T.N[id].c, n = 0; x && n++ < 60; x = T.N[x] && T.N[x].c) if (x === ab) return true; return false; }
    function spTwin(n, ab) { // the copy of this card that is on that artboard already
      var T = lnModel(), k = n.b ? ldTie(n.b) : n.it && (eng.linLive(n.it) || n.it.ld); if (!k) return null;
      return Object.keys(T.N).filter(function (x) { var q = T.N[x]; return x !== n.id && (q.b ? ldTie(q.b) === k && !q.b.pt : q.it && (eng.linLive(q.it) || q.it.ld) === k) && spIsIn(x, ab); })[0] || null;
    }
    function spSpot(ab, w, h, skip) { // the first free place, line by line, in the width the space has
      var R = lnModel().N[ab].r, tk = lnTaken(ab, skip), W = Math.max(SPW, R.w), x, y; for (y = 24; y < 40000; y += 22) for (x = 24; x + w <= W - 16 || x === 24; x += 22) if (!lnHit(R.x + x, R.y + y, w, h, tk, 18)) return { x: R.x + x, y: R.y + y };
    }
    function spFit(ab) { // room for what is on it: things past its left or upper edge push the rest along, at the right and below it grows
      var T = lnModel(), R = T.N[ab].r, B = null, own = eng.linItems().filter(function (q) { return q.ab === ab && !q.card; }).map(function (q) { return q.it; });
      spKids(ab).forEach(function (id) { B = lnBoth(B, T.N[id].r); }); if (own.length) B = lnBoth(B, eng.linBounds(own)); if (!B) return;
      var dx = Math.max(0, Math.ceil(R.x + 14 - B.x)), dy = Math.max(0, Math.ceil(R.y + 14 - B.y));
      if (dx || dy) { spKids(ab).forEach(function (id) { var r = lnModel().N[id].r; lnMove(id, r.x + dx, r.y + dy); }); if (own.length) eng.linShift(own, [], dx, dy); LN.M = null; if (SP && SP.ab === ab) { SP.v.x -= dx * SP.v.z; SP.v.y -= dy * SP.v.z; } B = { x: B.x + dx, y: B.y + dy, w: B.w, h: B.h }; }
      lnGrow(ab, B);
    }
    // Cards of the note (ids of Nest's tree) and loose drawings go in as linked duplicates; at: [x, y] on the page, where the finger let go.
    function spAdd(ids, at, loose) {
      if (LN) lnEditEnd(true); spEditEnd(); flushAll(); if (spRoute(function () { spAdd(ids, at, loose); }, function () { return spCarry(ids, loose); })) return; var made = [], here = null, why = '';
      spIn(function () {
        var ab = spNeed(), y = 0; if (at && at[2]) { var R0 = lnModel().N[ab].r; at = [at[0] + R0.x, at[1] + R0.y]; }
        ids.forEach(function (id) {
          var n = lnModel().N[id]; if (!n || id === LN_DRAW) return; if (id === ab || spIsIn(ab, id)) { why = 'A space can\u2019t be put into itself.'; return; }
          var tw = spIsIn(id, ab) ? id : spTwin(n, ab); if (tw) { here = tw; return; }
          var r = n.r, nid = lnDup([id], true, true, true); LN.M = null; if (!nid || !lnModel().N[nid]) return;
          var s = at ? { x: at[0] - Math.min(r.w / 2, 120), y: at[1] - Math.min(r.h / 2, 50) + y } : spSpot(ab, r.w, r.h, nid); lnMove(nid, s.x, s.y); lnSetC(nid, ab); if (at) { spHand(nid); y += r.h + 24; } made.push(nid);
        });
        if (loose && loose.length) {
          var b = eng.linBounds(loose), p = at ? { x: at[0] - b.w / 2, y: at[1] - b.h / 2 } : spSpot(ab, b.w, b.h), C = eng.linCopies(loose, Math.round(p.x - b.x), Math.round(p.y - b.y), ab); LN.M = null; made = made.concat(C);
        }
        if (made.length) spFit(ab);
      });
      if (!made.length) { if (here) { if (SP) { spDraw(true); spFlash([here]); } lnSay('It is in this space already.'); } else if (why) lnSay(why); return; }
      if (SP) SP.pick = []; spEnd(); if (SP) { spFlash(made); if (!at) spShow(made); }
      if (!SP) lnSay((made.length > 1 ? made.length + ' cards are' : 'It is') + ' in the space now. The original' + (made.length > 1 ? 's stay' : ' stays') + ' here.');
    }
    function spFlash(ids) { ids.forEach(function (id) { var e = SP.els[id]; if (e) { e.classList.remove('sp-new'); void e.offsetWidth; e.classList.add('sp-new'); } }); }
    function spShow(ids) { // are they in sight? else the window looks at everything
      var r = SP.vw.getBoundingClientRect(); if (ids.some(function (id) { var e = SP.els[id], q = e && e.getBoundingClientRect(); return q && (q.left < r.left || q.top < r.top || q.right > r.right || q.bottom > r.bottom); })) spLook();
    }
    function spLook() { // everything in it, never bigger than on the page
      var A = SP.g ? { r: { x: 0, y: 0 } } : spCur(), B = null, W = SP.vw.clientWidth, H = SP.vw.clientHeight, T = SP.g ? null : lnModel(); if (SP.g) Object.keys(SP.R).forEach(function (k) { B = lnBoth(B, SP.R[k]); }); else if (A) { spKids(A.id).forEach(function (id) { if (T.N[id]) B = lnBoth(B, T.N[id].r); }); var own = SP.own || []; if (own.length) B = lnBoth(B, eng.linBounds(own)); }
      if (!A || !B) { SP.v = { x: 14, y: 14, z: 0.8 }; spPut(); return; }
      var z = Math.max(0.15, Math.min(1, (W - 40) / B.w, (H - 40) / B.h)); SP.v = { z: z, x: (W - B.w * z) / 2 - (B.x - A.r.x) * z, y: (H - B.h * z) / 2 - (B.y - A.r.y) * z }; spPut();
    }
    function spPut() { SP.world.style.transform = 'translate(' + SP.v.x.toFixed(1) + 'px,' + SP.v.y.toFixed(1) + 'px) scale(' + SP.v.z.toFixed(4) + ')'; SP.world.style.setProperty('--sz', SP.v.z.toFixed(3)); }

    // ---- The space: what the window shows ----
    function spSoon() { if (!spT) spT = setTimeout(function () { spT = 0; if (self.busy()) { spSoon(); return; } spBtnDraw(); if (SP) spDraw(); }, 130); }
    function spBtnDraw() {
      if (!eng || !spBtn.isConnected) return; var G0 = SP ? SP.g : spFollows(), A = G0 ? null : spCur(), n = G0 ? spCount(G0) : 0; if (A) { var B = {}; eng.linAbs().forEach(function (a) { if (a.tb) B[a.tb] = 1; if (a.p === A.id) n++; }); boxes.forEach(function (b) { if (!b.st && b.ab === A.id && !B[b.id]) n++; }); eng.linItems().forEach(function (q) { if (q.card && q.ab === A.id) n++; }); }
      var k = n + '|' + !!SP; if (spBtn._k === k) return; spBtn._k = k; spBtn.innerHTML = lnSvg(SPIC.space, 18) + '<span>Space</span>' + (n ? '<i>' + n + '</i>' : ''); spBtn.setAttribute('aria-pressed', String(!!SP)); spBtn.setAttribute('aria-label', (SP ? 'Put the space away' : 'Open the space') + (n ? ', ' + n + (n > 1 ? ' cards' : ' card') + ' in it' : ''));
    }
    function spPic(key, items, box) { // what is drawn, on a canvas of its own; kept while nothing in it changes
      var d = Math.min(2, window.devicePixelRatio || 1) * 1.2, k = Math.min(d, 2600 / Math.max(box.w, box.h, 1)), old = SP.pics[key], bx = [box.x, box.y, box.w, box.h].join(); if (old && old.n === items.length && old.wh === [box.w, box.h].join() && old.ink === SP.ink && items.every(function (it, i) { return old.items[i] === it; }) && (old.bx === bx)) return old.cv;
      var cv = document.createElement('canvas'), st = { only: new Set(items) }; cv.width = Math.max(1, Math.ceil(box.w * k)); cv.height = Math.max(1, Math.ceil(box.h * k)); cv.style.width = box.w + 'px'; cv.style.height = box.h + 'px'; cv.className = 'sp-cv';
      spQ.push({ st: st, tries: 0, job: function () { st.miss = 0; var c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); return eng.mapPaint(c, [k, 0, 0, k, -box.x * k, -box.y * k], box, st); } }); if (!spQT) spQT = setTimeout(spPaint, 0);
      SP.pics[key] = { cv: cv, items: items, n: items.length, bx: bx, wh: [box.w, box.h].join(), ink: SP.ink }; return cv;
    }
    function spPaint() {
      spQT = 0; if (!SP) { spQ = []; return; } if (SP.D || self.busy() || LN && LN.D) { spQT = setTimeout(spPaint, 120); return; } var t0 = performance.now();
      while (spQ.length && performance.now() - t0 < 8) { var q = spQ[0]; if (!q.step) q.step = q.job(); if (!q.step(8)) break; spQ.shift(); if (q.st.miss && q.tries++ < 8) { q.step = null; setTimeout(function (z) { return function () { if (SP) { spQ.push(z); if (!spQT) spQT = setTimeout(spPaint, 0); } }; }(q), 1200); } }
      if (spQ.length) spQT = setTimeout(spPaint, 4);
    }
    function spBox(n) { // a text or paper, as it stands on the page
      var e = editors[n.b.id], q = e.pending ? lnQuick(n.b) : null, c = e.el.cloneNode(true), ed = c.querySelector('.ed'), pm = ed && ed.querySelector('.ProseMirror');
      [].forEach.call(c.querySelectorAll('.grip, .resize, .au-play'), function (x) { x.remove(); }); if (!ed) { ed = el('div', 'ed', c); var away = LN && LN.E && LN.E.e === e && LN.E.mount.querySelector('.ProseMirror') || SP && SP.E && SP.E.e === e && SP.E.mount.querySelector('.ProseMirror'); if (away) pm = ed.appendChild(away.cloneNode(true)); } // (being typed in, in Nest)
      if (q) { ed.textContent = ''; ed.appendChild(q); } else if (pm) lnClean(pm);
      c.removeAttribute('data-id'); c.classList.remove('selected', 'focused', 'qn-flash'); c.classList.add('sp-c'); c.style.zIndex = ''; c.style.minHeight = ''; c.style.width = n.r.w + 'px'; if (n.k === 'paper') c.style.setProperty('--qn-mh', n.r.h + 'px'); return c;
    }
    function spDraw(force) {
      if (!SP) return; if (SP.g) { if (SP.D) SP.dirty = true; else { SP.dirty = false; spGuest(force); } return; } if (SP.D || SP.E) { SP.dirty = true; return; } SP.dirty = false;
      if (SP.nest !== !!LN) { SP.nest = !!LN; spPlace(true); }
      var A = spCur(); if (SP.ab !== (A && A.id || null)) { SP.ab = A && A.id || null; SP.pick = []; force = true; if (SP.ab) view.sp = SP.ab; SP.look = true; }
      SP.nm.textContent = A ? A.nm : 'Space'; if (LN) LN.M = null; var T = lnModel(), L = [], own = [], by = {}, W = SP.world, id;
      if (A) { (function walk(c, up) { (T.by[c] || []).forEach(function (x) { L.push(T.N[x]); T.N[x]._up = up; if (up.length < 20) walk(x, up.concat(x)); }); })(A.id, []); eng.linItems().forEach(function (q) { if (!q.card && q.ab) (by[q.ab] = by[q.ab] || []).push(q.it); }); own = by[A.id] || []; }
      var z = {}; byDepth().forEach(function (b, i) { z[b.id] = i + 1; }); L.sort(function (a, b) { var p = a.k === 'ab' ? -1 : a.b ? z[a.b.id] : 1e6, q = b.k === 'ab' ? -1 : b.b ? z[b.b.id] : 1e6; return p === q ? a._up.length - b._up.length : p - q; });
      SP.ink = getComputedStyle(SP.el).getPropertyValue('--ink').trim(); var ids = {}; L.forEach(function (n) { ids[n.id] = 1; ids[n.tb || n.id] = 1; }); SP.pick = SP.pick.filter(function (x) { return ids[x]; });
      var lk = links.filter(function (l) { return ids[l.a] && ids[l.b]; }), its = [].concat.apply(own.slice(), L.map(function (n) { return n.it ? [n.it] : by[n.id] || []; }));
      var sig = JSON.stringify([A && [A.id, A.r], SP.ink, SP.pick, ldPref().mark, lk, L.map(function (n) { var e = n.b && editors[n.b.id]; return [n.id, n.r, n.lock, n.nm, n.b && [ldSig(n.b), n.b.st, n.b.sc, n.b.r, n.b.ls, n.b.ps, n.b.tk, n.b.pt, ptAll[n.b.id], e.ldOld, !!e.pending, e.ldS], n.it && ldNest(n), lcOf(n) && [lcOf(n).html, lcOf(n).own, lcOf(n).title, lcOf(n).st, lcOf(n).sc, lcCount(lcOf(n))]]; }), lcP().sign]);
      if (SP.look) force = true; if (!force && sig === SP.sig && its.length === SP.its.length && its.every(function (it, i) { return SP.its[i] === it; })) return; SP.sig = sig; SP.its = its; SP.own = own;
      var bgs = {}; eng.artboards().forEach(function (a) { if (a.bg) bgs[a.id] = window.QNInk.bgCss(a.bg); }); SP.vw.style.background = A && bgs[A.id] || ''; W.classList.toggle('ld-pick', ldPref().mark === 'pick');
      W.textContent = ''; SP.els = {}; SP.R = {}; SP.up = {}; SP.lk = lk; SP.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); SP.svg.setAttribute('class', 'sp-lk');
      function cv(key, items, r, to) { var b = eng.linBounds(items); if (!b) return; b = { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 }; var c = spPic(key, items, b); c.style.left = (b.x - r.x) + 'px'; c.style.top = (b.y - r.y) + 'px'; to.appendChild(c); }
      L.forEach(function (n) {
        var c = spEl(n, bgs); if (n.k === 'item' && !lcOf(n)) { if (!c.classList.contains('nt')) c.appendChild(spPic(n.id, [n.it], n.r)); var m = ldNest(n); if (m) { var k = el('div', 'ld-mk', c); k.dataset.k = m.k; k.dataset.id = m.id; k.innerHTML = LDI + m.n; } }
        c._n = n.id; c.style.left = (n.r.x - A.r.x) + 'px'; c.style.top = (n.r.y - A.r.y) + 'px'; if (by[n.id]) cv(n.id + '|d', by[n.id], n.r, c); if (n.lock) c.classList.add('sp-lkd'); if (n._up.length && n.it && eng.linLive(n.it)) c.classList.add('sp-part'); // a drawing on a card is part of it here
        SP.els[n.id] = c; SP.R[n.id] = { x: n.r.x - A.r.x, y: n.r.y - A.r.y, w: n.r.w, h: n.r.h }; if (n.tb) SP.R[n.tb] = SP.R[n.id]; SP.up[n.id] = n._up; W.appendChild(c);
      });
      if (own.length) cv('|own', own, A.r, W); W.appendChild(SP.svg); spLinks(); spMark(); spLibMarks(); SP.empty.style.display = L.length || own.length ? 'none' : ''; spFoot(); if (SP.look) { SP.look = false; spLook(); } else spPut();
    }
    function spEl(n, bgs) { // one card as it stands in the window, and in a picture of a space in Nest (3.106.1); what is drawn is put in by the caller
      var c; if (n.b) return spBox(n);
      if (n.k === 'ab') { c = el('div', 'sp-c sp-ab'); el('span', '', c).textContent = n.nm; if (bgs[n.id]) c.style.background = bgs[n.id]; c.style.width = n.r.w + 'px'; c.style.height = n.r.h + 'px'; return c; }
      if (lcOf(n)) { var lq = lcOf(n); c = el('div', 'sp-c box'); c.style.width = n.r.w + 'px'; lcDress(c, n, lq); c.style.setProperty('--qn-mh', Math.max(40, n.r.h - 34) + 'px'); el('div', 'ProseMirror', el('div', 'ed', c)).innerHTML = lq.html; var lf = el('div', 'ld-mk', c); lf.dataset.lc = n.id; lf.innerHTML = LCI + lcCount(lq); return c; } // (3.105)
      c = el('div', 'sp-c sp-it'); c.style.width = n.r.w + 'px'; c.style.height = n.r.h + 'px'; var nt = lnNoteOf(n); if (nt) { c.classList.add('nt'); var nh = el('b', '', c); if (nt.words) nh.innerHTML = lnSvg(SPIC.note, 15) + '<span>' + lnEsc(nt.title) + '</span>'; else nh.textContent = lnTitle(n); if (nt.html) el('div', 'lin-note' + (nt.words ? ' ed' : ''), c).innerHTML = nt.html; } return c;
    }
    function spLinks(mv, dx, dy, tmp) { // connectors; mv: what is being moved (by dx, dy), tmp: [id, x, y] one being pulled
      spLkDraw(SP.svg, SP.lk, function (id) { var r = SP.R[id], e = r && mv && mv[id]; return !r ? null : e ? { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h } : r; }, 'spArr-', tmp);
    }
    function spLkDraw(svg, lk, R, pre, tmp) { // connectors between cards that stand at R(id); pre: the arrow heads' own name
      var h = '', arr = {}; function one(a, b, l) { var p1 = edgeTo(a, b.x + b.w / 2, b.y + b.h / 2, 6), p2 = edgeTo(b, a.x + a.w / 2, a.y + a.h / 2, 6), w = lkW(l), e = l.e == null ? '>' : l.e, c = lkC(l), m = 'url(#' + pre + w + ')'; if (e) arr[w] = 1; h += '<path fill="none" stroke="var(--ink)" d="' + linkPath(p1, p2, l.k !== 'line') + '" style="stroke-width:' + w + (c ? ';stroke:' + c : '') + (l.s === 'dash' ? ';stroke-dasharray:' + (w * 3 + 2) + ' ' + (w * 2.4 + 2) : l.s === 'dot' ? ';stroke-dasharray:.1 ' + (w * 2 + 2) : '') + '"' + (e ? ' marker-end="' + m + '"' : '') + (e === '<>' ? ' marker-start="' + m + '"' : '') + '/>'; }
      lk.forEach(function (l) { var a = R(l.a), b = R(l.b); if (a && b) one(a, b, l); }); if (tmp) { var q = R(tmp[0]); one(q, tmp[3] ? R(tmp[3]) : { x: tmp[1], y: tmp[2], w: 0, h: 0 }, { e: '>' }); }
      svg.innerHTML = '<defs>' + Object.keys(arr).map(function (w) { var z = +(5 + 2 * w + 5 / w).toFixed(1); return '<marker id="' + pre + w + '" viewBox="0 0 10 10" refX="8.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="' + z + '" markerHeight="' + z + '" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke" stroke="none"/></marker>'; }).join('') + '</defs>' + h;
    }
    function spMark() { // what is picked, and the dot of a single one
      Object.keys(SP.els).forEach(function (id) { var e = SP.els[id], on = SP.pick.indexOf(id) >= 0, d = e.querySelector(':scope > .sp-dot'); e.classList.toggle('on', on); if (d) d.remove(); if (on && SP.pick.length === 1 && !SP.g) el('span', 'sp-dot', e).title = 'Pull to another card to connect them'; });
    }
    function spFoot() {
      if (SP.g) { spFootG(); return; } setTimeout(function () { if (SP) spPan(); }, 0);
      var P = SP.pick, n = P.length, N = lnModel().N[P[0]], b = function (k, i, t, p) { return '<button type="button" data-sp="' + k + '"' + (p === 1 ? ' class="p"' : p != null ? ' aria-pressed="' + p + '"' : '') + '>' + lnSvg(SPIC[i], 18) + t + '</button>'; }, two = n === 1 && N && (N.b || N.it) && ldNest(N), nt = n === 1 && N && lnNoteOf(N), back = n === 1 && N && N.b && spBackOf(N.b);
      if (SP.E && lcGuest(SP.E.b)) { SP.ft.innerHTML = b('done', 'ok', 'Done', 1) + '<span>Changes go</span>' + b('every', 'ld', 'Everywhere', !LC.own) + b('only', 'own', 'Only here', LC.own); return; } // (3.105)
      if (SP.E && two) { var ow = ldOwn(SP.E.b); SP.ft.innerHTML = b('done', 'ok', 'Done', 1) + '<span>Changes go</span>' + b('every', 'ld', 'Everywhere', !ow) + b('only', 'own', 'Only here', ow); return; } // (3.103)
      SP.ft.innerHTML = !n ? b('new', 'plus', 'New card', 1) + (hooks.linNotes ? SP.full ? b('notes', 'note', spL.on ? 'Close notes' : 'Notes', spL.on) : b('from', 'note', 'From a note') : '') + (spCur() ? b('here', 'nest', 'Show in Nest') : '') : b('new', 'down', n > 1 ? 'What follows from these ' + n : 'What follows', 1) + (n === 1 && N && (N.b || nt && nt.words) ? b('type', 'type', 'Type') : '') + (nt && !nt.gone ? b('open', 'open', 'Open its note') : '') + (two && N.b && !N.b.lk ? b('own', 'own', 'Own words', !!two.own) : nt && nt.words && !nt.left ? b('own', 'own', 'Own words', !!nt.own) : '') + (two || back ? b('go', 'go', 'Go to it') : '') + b('rm', 'out', 'Take out'); if (spCur() && spCards(spRaw(note.id), SP.ab).length) SP.ft.innerHTML += spPutHtml(false);
    }

    // ---- The space: typing. The text box itself sits in the window meanwhile, as in Nest (lnEdit). ----
    function spEdit(id, ev, sel) {
      var n = lnModel().N[id], b = n && n.b, e, c = SP && SP.els[id], lq = lcOf(n); if (!c) return; if (LN) lnEditEnd(true); spEditEnd();
      if (lq) { if (!lcNew(id)) return; if (LC.sheet) { lcSheet(sel); return; } b = LC.b; } // (3.105)
      e = b && editors[b.id]; if (!e || !lq && boxLocked(b)) return; c = SP.els[id]; if (!c) return;
      SP.pick = [id]; spMark(); spFoot(); var ed = e.ed, mount = e.el.querySelector('.ed'), slot = c.querySelector('.ed'), tall = lnTextH(e); e.el.style.minHeight = e.el.offsetHeight + 'px';
      slot.parentNode.replaceChild(mount, slot); c.classList.add('typing'); SP.E = { b: b, e: e, mount: mount, id: id, r: n.r, tall: tall, kin: b.ld ? JSON.stringify(boxes.filter(function (q) { return q !== b && q.ld === b.ld; })) : null }; spFoot(); if (LN) lnTallOn(true);
      var at = null; if (ev) try { at = ed.view.posAtCoords({ left: ev.clientX, top: ev.clientY }); } catch (x) {}
      try { ed.view.dom.focus({ preventScroll: true }); if (sel) ed.commands.setTextSelection({ from: sel.from, to: sel.to }); else if (at) ed.commands.setTextSelection(at.pos); else ed.commands.focus('end'); } catch (x) {}
      if (SP.v.z < 0.9) { var q = SP.R[id], v0 = SP.v, z = Math.min(1, Math.max(0.6, (SP.vw.clientWidth - 36) / q.w)); if (z > v0.z) { SP.E.v = v0; SP.v = { z: z, x: Math.round((SP.vw.clientWidth - q.w * z) / 2 - q.x * z), y: Math.round(18 - q.y * z) }; SP.E.v1 = SP.v; spPut(); } } // big enough to read while it is typed in; then back
      var fb = document.getElementById('fmtBar'), sn = function () { if (SP && SP.E) { spPlace(); keepCaret(); } }; if (window.ResizeObserver) { SP.E.ro = new ResizeObserver(sn); if (fb) SP.E.ro.observe(fb); SP.E.ro.observe(c); } sn(); setTimeout(sn, 350);
    }
    function spEditEnd() {
      var E = SP && SP.E; if (!E) return; SP.E = null; if (E.ro) E.ro.disconnect(); if (E.mount.contains(document.activeElement)) document.activeElement.blur(); if (LN) lnTallOn(false);
      if (editors[E.b.id] === E.e) {
        E.e.el.insertBefore(E.mount, E.e.el.querySelector('.resize')); E.e.el.style.minHeight = ''; clearTimeout(mdTimer); clearTimeout(textTimer); flushText(E.b.id); layout();
        if (boxes.indexOf(E.b) >= 0 && spIn(function () { return lnFits(E.id, E.r) || lnShrink(E.id, E.r.h, E.tall - lnTextH(E.e)); })) { layout(); eng.linDone(); } if (lcGuest(E.b)) lcShut(); else record();
      }
      if (E.v && SP.v === E.v1) SP.v = E.v; spDraw(true); spPlace(); setTimeout(function () { if (SP && !SP.E) { spPlace(); if (E.v) spShow([E.id]); } }, 380);
    }
    function spCaret() { // the line typed in stays in sight in the window
      var s = window.getSelection(); if (!s || !s.rangeCount || !SP.E.mount.contains(document.activeElement)) return; var r = s.getRangeAt(0).getBoundingClientRect();
      if (!r.height && !r.top) { var at = s.anchorNode, kid = at && at.nodeType === 1 && at.childNodes[s.anchorOffset]; at = kid && kid.getBoundingClientRect ? kid : at && (at.nodeType === 1 ? at : at.parentNode); if (!at) return; r = at.getBoundingClientRect(); }
      var q = SP.vw.getBoundingClientRect(), h = Math.min(r.height, 60), dy = r.top + h > q.bottom - 14 ? q.bottom - 14 - r.top - h : r.top < q.top + 14 ? q.top + 14 - r.top : 0, dx = r.left > q.right - 24 ? q.right - 60 - r.left : r.left < q.left + 14 ? q.left + 24 - r.left : 0;
      if (dx || dy) { SP.v.x += dx; SP.v.y += dy; spPut(); } SP.vw.scrollTop = SP.vw.scrollLeft = 0;
    }

    // ---- The space: what the buttons do ----
    function spFollow() { // a new card; below the ones picked and connected from each of them
      var P = SP.pick.slice(), nid; spEditEnd();
      spIn(function () {
        var ab = spNeed(), T = lnModel(), S = lnDim('card'), s; P = P.filter(function (id) { return T.N[id]; });
        if (P.length) { var B = null, sx = 0, i = 0, h, tk = lnTaken(ab); P.forEach(function (id) { var r = T.N[id].r; B = lnBoth(B, r); sx += r.x + r.w / 2; }); s = { x: Math.round(sx / P.length - S.w / 2), y: B.y + B.h + 56 }; while ((h = lnHit(s.x, s.y, S.w, S.h, tk, 14)) && i++ < 200) s.y = h.y + h.h + 24; } else s = spSpot(ab, S.w, S.h);
        nid = lnBorn('card', s.x, s.y, ab); P.forEach(function (id) { lnLink(id, nid); }); spFit(ab);
      });
      SP.pick = [nid]; spEnd(); spShow([nid]); spEdit(nid);
    }
    function spLink(a, b) { // joins two cards; joined already: takes the connector away
      spIn(function () { var A1 = lnEnd(a), B1 = lnEnd(b), i = links.findIndex(function (l) { return l.a === A1 && l.b === B1 || l.a === B1 && l.b === A1; }); if (i >= 0) links.splice(i, 1); else lnLink(a, b); }); spEnd();
    }
    function spRemove() {
      var T = lnModel(), P = SP.pick.filter(function (id) { return T.N[id] && !(SP.up[id] || []).some(function (u) { return SP.pick.indexOf(u) >= 0; }); }), else1 = 0; if (P.some(function (id) { return T.N[id].lock || T.N[id].b && T.N[id].b.lk; })) { lnSay('This card is locked.'); return; }
      P.forEach(function (id) { var n = T.N[id]; if (n.k === 'ab' ? (T.by[id] || []).some(function (x) { return ldNest(T.N[x]); }) : ldNest(n)) else1++; });
      spIn(function () { P.forEach(function (id) { var n = T.N[id]; if (n.k === 'item') eng.linDel([n.it]); else if (n.k === 'text') boxApi().remove([id]); else eng.abDelete(id, true, true, true); LN.M = null; }); }); SP.pick = []; changed('layout'); spEnd();
      lnSay(else1 === P.length ? 'Taken out of the space. In the note nothing changed.' : 'Deleted. Undo brings it back.');
    }
    function spGo(id) { // to its other place in the note
      var n = lnModel().N[id], m = n && ldNest(n); if (!m) { var bk = n && n.b && spBackOf(n.b); if (bk) spBackGo(bk); return; } ldItems(); var L = (ldI[m.k] || ldKin(m.k)).filter(function (q) { return q.id !== m.id; }); if (L.length > 1) { ldPlaces(m.k, m.id, SP.ft.getBoundingClientRect()); return; } var q = L[0]; if (!q) return;
      if (LN) { var T = lnModel(), x = q.kind === 'src' ? T.N[q.id] ? q.id : q.ab || LN_DRAW : T.tb[q.id] || q.id; if (T.N[x]) lnGo(lnPathTo(x)); return; }
      if (q.box) { spCentre(q.box); return; } var r = self.boxRect(q.id); self.showBox(q.id); if (r) spCentre(r);
    }
    function spCentre(r) { // to the middle of what the window leaves free
      var h = hostRect(), W = host.clientWidth, H = host.clientHeight, be = SP ? SP.el : BI && BI.sheet && BI.el, q = be && be.getBoundingClientRect(), cx = W / 2, cy = H / 2; centerOn(r.x + M + r.w / 2, r.y + M + r.h / 2); if (!q) return;
      var a = [q.top - h.top - topIn(), H - (q.bottom - h.top), q.left - h.left, W - (q.right - h.left)], i = a.indexOf(Math.max.apply(null, a)); if (i === 0) cy = topIn() + a[0] / 2; else if (i === 1) cy = H - a[1] / 2; else if (i === 2) cx = a[2] / 2; else cx = W - a[3] / 2; view.x += cx - W / 2; view.y += cy - H / 2; applyView();
    }
    function spLarge() { // the artboard itself, on the page, with every tool
      var A = spCur(); if (!A) { spIn(function () { spNew(); }); spEnd(); A = spCur(); } spEditEnd(); var r = A.r, nest = !!LN; spOpen(false); if (nest) lnCanvas(A.id); var p = 40, o = spTools(), W = innerWidth, l = (r.w + 2 * p) * o.l / Math.max(200, W - o.l - o.r), g = (r.w + 2 * p) * o.r / Math.max(200, W - o.l - o.r); fitRect({ x: r.x - p - l, y: r.y - p - 20, w: r.w + 2 * p + l + g, h: r.h + 2 * p + 20 }, true); spBig = nest; // clear of the tools
      if (!nest) { lnPillOff(); lnPill = el('button', 'qn-linpill', host); lnPill.type = 'button'; lnPill.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); lnPill.addEventListener('click', function () { spBring(); }); } else lnPill.addEventListener('click', function () { spBig = false; spBring(); }); // (3.106.1, #368) the way back: to the space as it was, in Nest too
      lnPill._sp = 1; lnPill.innerHTML = lnSvg(LNI.back, 18) + '<span>The space</span>'; lnPill.setAttribute('aria-label', 'Back to the space'); lnPillAt();
    }
    function spPopOff() { if (!spPopEl) return false; spPopEl.remove(); spPopEl = null; SP && SP.nmB.setAttribute('aria-expanded', 'false'); return true; }
    function spMenu() { // the spaces of this note, and how the window stands
      if (spPopOff()) return; spEditEnd(); var gs = SP.g, L = spList(), A = gs ? null : spCur(), T = lnModel(), way = spP().way, m = spPopEl = el('div', 'sp-pop', document.body); m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Spaces in this note');
      m.innerHTML = '<b>Spaces in this note</b>' + L.map(function (a) { var n = (T.by[a.id] || []).length; return '<button type="button" data-s="' + a.id + '"' + (A && a.id === A.id ? ' aria-current="true"' : '') + '>' + lnSvg(SPIC.space, 19) + '<span>' + lnEsc(a.nm) + '</span><small>' + n + (n === 1 ? ' card' : ' cards') + '</small></button>'; }).join('') + '<button type="button" data-s="+">' + lnSvg(SPIC.plus, 19) + '<span>New space' + (gs ? ' in this note' : '') + '</span></button>' + spElse() +
        (A ? '<b>Name of this one</b><input type="text" maxlength="60" aria-label="Name of this space" value="' + lnEsc(A.nm) + '"><button type="button" data-s="page">' + lnSvg(SPIC.page, 19) + '<span>Show it on the page</span></button>' : '') + '<b>It stands as</b><div role="group" aria-label="It stands as"><button type="button" data-w="win" aria-pressed="' + (way !== 'drw') + '">Window</button><button type="button" data-w="drw" aria-pressed="' + (way === 'drw') + '">Drawer</button></div>' + SPWAYS.map(function (w) { return '<b>' + w[1] + '</b><div role="group" aria-label="' + w[1] + '">' + w[2].map(function (o) { return '<button type="button" data-o="' + w[0] + ':' + o[0] + '" aria-pressed="' + (spP()[w[0]] === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>'; }).join('');
      var r = SP.nmB.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.left)) + 'px'; m.style.top = Math.max(8, Math.min(innerHeight - m.offsetHeight - 8, r.bottom + 4)) + 'px'; SP.nmB.setAttribute('aria-expanded', 'true');
      m.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); var i = m.querySelector('input');
      if (i) { i.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') spPopOff(); if (e.key === 'Escape') { i.value = A.nm; spPopOff(); } }); i.addEventListener('change', function () { if (i.value.trim() && i.value.trim() !== A.nm) { eng.abRename(A.id, i.value); spSoon(); } }); }
      m.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return; if (b.dataset.w) { spP({ way: b.dataset.w }); spPopOff(); spPlace(true); spLook(); return; } if (b.dataset.g) { var go = b.dataset.g.split('|'); spPopOff(); spSwitch({ n: decodeURIComponent(go[0]), ab: go[1] }); return; }
        if (b.dataset.o) { var ow = b.dataset.o.split(':'), op = {}; op[ow[0]] = ow[1]; spP(op); [].forEach.call(b.parentNode.children, function (x) { x.setAttribute('aria-pressed', String(x === b)); }); if (ow[0] === 'lib' && SP && SP.full) { spL.at = null; spLibDraw(); } if (LN && ow[0] === 'how') { LN.tick = null; LN.old = true; lnSoon(); } if (/^(come|over|ask)$/.test(ow[0])) { if (ow[0] === 'over' && SP && SP.g) { spPopOff(); if (ow[1] === 'strip') spOpen(false); else { SP.sig = null; SP.look = true; spPlace(true); spDraw(true); } } else if (SP) { SP.sig = null; spHead(); spDraw(true); } } return; } // (3.103)
        var k = b.dataset.s; spPopOff(); if (k === 'page') { spLarge(); return; } if (SP.g) { spTo = 'here'; spOpen(false); if (k !== '+') view.sp = k; spP({ on: 1 }); spOpen(true); if (k !== '+') return; }
        if (k === '+') { spIn(function () { spNew(); }); spEnd(); spLook(); } else { SP.ab = view.sp = k; SP.pick = []; SP.look = true; spDraw(true); } lnSave();
      });
    }

    // ---- The space: where the window stands ----
    function spTools() { // on the page the tools stay free: how far in from the top, the left and the right they reach
      var W = innerWidth, H = innerHeight, o = { t: 0, l: 0, r: 0 }; if (LN) return o;
      [].forEach.call(document.querySelectorAll('#tools:not(.hidden) .tool-row, #tools .tl-wscol, #tools .tl-wslayers, #tools .tl-wstop, .tl-pal, .tl-pucks-l, .tl-pucks-r, .tl-wheel, .tl-corner'), function (e) { var r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return; if (r.width > r.height * 1.4 && r.bottom < H * 0.35) o.t = Math.max(o.t, r.bottom + 6); else if (r.right < W * 0.3) o.l = Math.max(o.l, r.right + 6); else if (r.left > W * 0.7) o.r = Math.max(o.r, W - r.left + 6); }); return o;
    }
    function spPlace(moved) {
      if (!SP) return; var W = innerWidth, H = innerHeight, vv = window.visualViewport, hr = host.getBoundingClientRect(), wide = W >= 700, full = !!SP.full && !SP.g, drw = !full && spP().way === 'drw', E = SP.el, st = E.style, k = LN ? 'nest' : 'page', S = spP(), sv = S.box && S.box[k] || {}; if (SP.W !== W) { if (SP.W) SP.look = true; SP.W = W; SP.H = 0; if (SP.look) spSoon(); } SP.H = Math.max(SP.H, H); H = SP.H;
      var up = H - (vv ? Math.min(vv.height, innerHeight) : innerHeight) > 120, aside = up && !SP.E && !full, o = spTools(), top = Math.round(hr.top + topIn()), vc = document.getElementById('viewCtl'), vr = vc && vc.getBoundingClientRect(), foot = !up && vr && vr.height ? vr.top - 8 : H - 84, x, y, w, h, side = drw && wide, pt = 0, pr = 0; if (o.t > top) top = o.t;
      E.classList.toggle('full', full); E.classList.toggle('wide', full && wide); var kb = full && up && !SP.E && SP.lib.contains(document.activeElement); E.classList.toggle('kb', kb); if (kb !== !!SP.kb) { SP.kb = kb; if (!SP.E) setTimeout(function () { if (SP && SP.full && !SP.E) spLook(); }, 60); } E.classList.toggle('typ', full && !!SP.E); E.classList.toggle('notes', full && spL.on);
      if (full) { x = y = 0; w = W; h = Math.round(vv ? vv.offsetTop + vv.height : innerHeight); } // (3.106.1, #368)
      else if (E.classList.toggle('rowy', !!SP.g && S.over === 'row')) { w = Math.min(W - 16, 860); x = (W - w) / 2; h = 190; y = foot - h; }
      else if (side) { w = Math.max(300, Math.min(W - 330, sv.dw || Math.round(W * 0.42))); x = W - w - o.r; y = top + 4; h = Math.max(200, foot - y); pr = w + 4; }
      else if (drw) { h = Math.max(190, Math.min(H - top - 270, sv.dh || Math.round(H * 0.38))); x = o.l; w = W - o.l - o.r; y = top; pt = h + 4; }
      else {
        w = Math.max(240, Math.min(W - 16, sv.w || (wide ? Math.min(590, Math.round(W * 0.42)) : W - 16 - o.l))); h = Math.max(190, Math.min(H - top - 90, sv.h || (wide ? 350 : Math.min(340, Math.round(H * 0.36)))));
        x = sv.x != null ? sv.x : wide ? 12 + o.l : 8 + o.l; y = sv.y != null ? sv.y : wide ? H - h - 84 : top + 4; x = Math.max(4, Math.min(W - w - 4, x)); y = Math.max(Math.min(top, 60), Math.min(H - h - 8, y));
        if (!wide && y < H * 0.3 && w > W * 0.55) pt = Math.min(y + h + 6 - Math.round(hr.top + topIn()), H - top - 260);
      }
      if (SP.E && up) { var lim = vv ? vv.offsetTop + vv.height : innerHeight, fb = document.querySelector('.tabcard.low') || document.getElementById('fmtBar'), ft = fb && fb.offsetHeight ? fb.getBoundingClientRect().top : lim; lim = Math.min(lim, ft > 60 ? ft : lim) - (full ? 0 : 4); if (y + h > lim) { h = Math.max(150, lim - y); y = full ? 0 : Math.max(4, Math.min(y, lim - h)); } }
      SP.aside = aside; E.classList.toggle('aside', aside); E.classList.toggle('drw', drw); E.classList.toggle('side', side); st.left = Math.round(x) + 'px'; st.top = Math.round(y) + 'px'; st.width = Math.round(w) + 'px'; st.height = Math.round(h) + 'px'; SP.drw = drw; SP.side = side;
      spPan(); if (!LN || aside) pt = pr = 0; if (up && !aside) { pt = SP.pt; pr = SP.pr; } if (pt !== SP.pt || pr !== SP.pr) { var d = pt - SP.pt; SP.pt = pt; SP.pr = pr; if (LN && !SP.D) spPush(d, up || SP.was); } SP.was = up; if (moved) lnSave(); if (LN && SP.rowY !== (SP.el.classList.contains('rowy') && !aside)) { SP.rowY = !SP.rowY; lnFootPut(); }
    }
    function spPush(d, still) { // Nest makes room. still: the keyboard came or went, so its cards stay where they are on the screen
      if (!LN) return; LN.el.style.top = lnTop() + 'px'; LN.el.style.right = lnPr() + 'px'; LN.el.style.setProperty('--lin-top', lnTop() + 'px'); LN.hz = null;
      if (still) {
        var L = [].slice.call(LN.body.querySelectorAll('.lin-col')), h = LN.body.querySelector('.lin-c.hand'), z = lnZ(); L.forEach(function (c) { c.scrollTop += d / z; });
        var up = h ? LN.body.getBoundingClientRect().top + 24 - h.getBoundingClientRect().top : 0; if (up > 0) L.forEach(function (c) { c.scrollTop -= up / z; }); // the card in hand is never left behind the window
      }
      if (LN.E) { keepCaret(); return; } var idle = LN.idle; LN.old = true; lnRender(); if (idle) lnIdle();
    }
    function spOpen(on, g) { // g (3.103): the space of another note, { n, ab, nm, t }: only looked at, and what waits for it
      if (!!SP === !!on) return; spPopOff();
      if (!on) { spEditEnd(); if (SP.full && hooks.fbDock) hooks.fbDock(null); var pt = SP.pt, pr = SP.pr; SP.el.remove(); SP = null; delete view.spo; if (LN) lnFootPut(); spStripDraw(); if (LN && (pt || pr)) spPush(-pt); if (LN) { LN.old = true; lnSoon(); } spBtnDraw(); lnSave(); return; }
      if (LN) lnEditEnd(true); var E = el('div', 'sp-win', document.body), B = function (k, t) { return '<button type="button" data-sp="' + k + '" aria-label="' + t + '" title="' + t + '">' + lnSvg(SPIC[k], 20) + '</button>'; }; E.setAttribute('role', 'region'); E.setAttribute('aria-label', 'The space');
      E.innerHTML = '<div class="sp-hd"><button type="button" class="sp-nm" data-sp="name" aria-haspopup="dialog" aria-expanded="false"><span></span>' + lnSvg(SPIC.chev, 16) + '</button><u></u>' + '<button type="button" class="gt" data-sp="there">Go there</button><span class="sp-fb fbslot"></span>' + B('undo', 'Undo') + B('redo', 'Redo') + B('pin', 'Take it along to other notes') + B('fit', 'Show everything in it') + B('page', 'Show where it is on the page') + B('big', 'Fill the screen') + B('min', 'Put the space away') + '</div><div class="sp-mid"><div class="sp-vw"><div class="sp-w"></div><p>Pull cards in here. The originals stay where they are.</p></div><div class="sp-lib"></div></div><div class="sp-row"></div><div class="sp-ft"></div><div class="sp-rs" aria-hidden="true"></div>';
      SP = { el: E, nmB: E.querySelector('.sp-nm'), nm: E.querySelector('.sp-nm span'), vw: E.querySelector('.sp-vw'), world: E.querySelector('.sp-w'), row: E.querySelector('.sp-row'), empty: E.querySelector('.sp-vw p'), ft: E.querySelector('.sp-ft'), ab: undefined, v: { x: 14, y: 14, z: 0.8 }, pick: [], els: {}, R: {}, up: {}, lk: [], its: [], pics: {}, pt: 0, pr: 0, look: true, nest: !!LN, g: g || null, full: !g && spFull, lib: E.querySelector('.sp-lib') }; if (g) E.classList.add('guest'); else { view.spo = 1; spUsed(); }
      spTouch(); spLibTouch(); spHead(); spPlace(true); spFullDress(); spDraw(true); spStripDraw(); if (lnPill && lnPill._sp) lnPillOff(); if (LN) { LN.old = true; lnSoon(); } spBtnDraw();
    }
    function spTouch() {
      var E = SP.el, vw = SP.vw, P = {}, G = null;
      function n() { return Object.keys(P).length; }
      function at(ev) { var r = vw.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; }
      function pair() { var k = Object.keys(P), a = P[k[0]], b = P[k[1]]; return { m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) }; }
      function zoom(z, p, q) { var v = SP.v; z = Math.max(0.12, Math.min(2.5, z)); var k = z / v.z; v.x = q[0] - (p[0] - v.x) * k; v.y = q[1] - (p[1] - v.y) * k; v.z = z; spPut(); }
      function kin(id) { var m = {}; Object.keys(SP.els).forEach(function (x) { if (x === id || SP.up[x].indexOf(id) >= 0) { m[x] = 1; var t = lnModel().N[x]; if (t && t.tb) m[t.tb] = 1; } }); return m; }
      function shift(D, dx, dy) { Object.keys(D.kin || {}).forEach(function (x) { var e = SP.els[x]; if (e) e.style.translate = dx || dy ? dx + 'px ' + dy + 'px' : ''; }); }
      function off(D) { shift(D, 0, 0); Object.keys(D.kin || {}).forEach(function (x) { if (SP.els[x]) SP.els[x].classList.remove('sp-out'); }); spGhost(); if (D.z && D.z.el) D.z.el.classList.remove('sp-aim'); if (D.aim && SP.els[D.aim]) SP.els[D.aim].classList.remove('sp-aim'); }
      ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'dblclick', 'wheel'].forEach(function (k) { E.addEventListener(k, function (e) { e.stopPropagation(); }, { passive: true }); });
      E.addEventListener('mousedown', function (e) { if (!e.target.closest('.typing, input')) e.preventDefault(); }); // what is typed in keeps the caret
      E.addEventListener('contextmenu', function (e) { if (!e.target.closest('.typing, input')) e.preventDefault(); });
      vw.addEventListener('scroll', function () { vw.scrollTop = vw.scrollLeft = 0; });
      vw.addEventListener('pointerdown', function (ev) {
        if (ev.button > 0 || n() >= 2) return; var c = ev.target.closest('.sp-c'), id = c && c._n; if (SP.E && SP.E.mount.contains(ev.target)) return; ev.preventDefault();
        if (SP.E) spEditEnd(); else { if (LN) lnEditEnd(true); var ae = document.activeElement; if (ae && (ae.isContentEditable || SP.lib.contains(ae))) ae.blur(); } mapStop(); P[ev.pointerId] = at(ev); try { vw.setPointerCapture(ev.pointerId); } catch (x) {}
        if (n() === 2) { if (SP.D) { off(SP.D); SP.D = null; spLinks(); } var q = pair(); G = { d: q.d, m: q.m }; return; }
        if (G) return; SP.D = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, c: id && SP.els[id] ? id : null, dot: !!ev.target.closest('.sp-dot'), mk: ev.target.closest('.ld-mk'), rows: 0, v: [SP.v.x, SP.v.y], ev: ev };
      });
      vw.addEventListener('pointermove', function (ev) {
        if (!P[ev.pointerId]) return; P[ev.pointerId] = at(ev); if (G) { if (n() < 2) return; var q = pair(); zoom(SP.v.z * q.d / G.d, G.m, q.m); G = { d: q.d, m: q.m }; return; }
        var D = SP.D; if (!D || ev.pointerId !== D.id) return; var dx = ev.clientX - D.x, dy = ev.clientY - D.y;
        if (!D.on) { if (Math.hypot(dx, dy) < 7) return; D.on = true; if (SP.g) D.kin = {}; else if (D.c && !D.dot) { var N = lnModel().N[D.c]; if (N && (N.lock || N.b && N.b.lk)) { lnSay('This card is locked.'); D.c = null; } else D.kin = kin(D.c); } }
        if (!D.c) { SP.v.x = D.v[0] + dx; SP.v.y = D.v[1] + dy; spPut(); return; }
        if (SP.g) { spPull(D, ev); return; }
        if (D.dot) { var o = document.elementFromPoint(ev.clientX, ev.clientY), t = o && E.contains(o) && o.closest('.sp-c'), a = t && t._n !== D.c ? t._n : null, p = at(ev); if (a !== D.aim) { if (D.aim && SP.els[D.aim]) SP.els[D.aim].classList.remove('sp-aim'); if (a) t.classList.add('sp-aim'); D.aim = a; } spLinks(null, 0, 0, [D.c, (p[0] - SP.v.x) / SP.v.z, (p[1] - SP.v.y) / SP.v.z, a]); return; }
        var out = !spOver(ev.clientX, ev.clientY); if (out !== !!D.out) { D.out = out; Object.keys(D.kin).forEach(function (x) { if (SP.els[x]) SP.els[x].classList.toggle('sp-out', out); }); if (out) { shift(D, 0, 0); spLinks(); } else { spGhost(); if (D.z && D.z.el) D.z.el.classList.remove('sp-aim'); D.z = null; } }
        if (out) { var z = spZone(ev, D.c); if ((D.z && D.z.el) !== (z && z.el)) { if (D.z && D.z.el) D.z.el.classList.remove('sp-aim'); if (z && z.el) z.el.classList.add('sp-aim'); } D.z = z; spGhost(D.c, ev.clientX, ev.clientY, z ? z.say : ''); return; }
        D.dx = dx / SP.v.z; D.dy = dy / SP.v.z; shift(D, D.dx, D.dy); spLinks(D.kin, D.dx, D.dy);
      });
      function up(ev) {
        if (!P[ev.pointerId]) return; delete P[ev.pointerId]; if (G) { if (!n()) { G = null; if (SP.dirty) spDraw(); } return; } var D = SP.D; if (!D || ev.pointerId !== D.id) return; SP.D = null; var ok = ev.type === 'pointerup'; if (D.on && D.c) off(D);
        if (SP.g) { spLet(D, ok); return; }
        if (ok && !D.on) { tap(D, ev); return; }
        if (ok && D.on && D.c) { if (D.dot) { if (D.aim) { SP.pick = []; spLink(D.c, D.aim); return; } spLinks(); } else if (D.out) { if (D.z) { spOut(D.c, D.z); return; } spLinks(); } else if (D.dx || D.dy) { move(D); return; } } else if (D.c) spLinks();
        if (SP.dirty) spDraw();
      }
      function tap(D, ev) {
        if (D.mk && D.mk.dataset.lc) { spEditEnd(); lcPlaces(D.mk.dataset.lc, D.mk.getBoundingClientRect()); return; } // (3.105)
        if (D.mk && D.mk.classList.contains('pt-mk')) { ptShow(D.mk.dataset.id); return; } if (D.mk) { ldItems(); ldPlaces(D.mk.dataset.k, D.mk.dataset.id, D.mk.getBoundingClientRect()); return; }
        if (D.c && !lnModel().N[D.c]) { SP.pick = []; spDraw(true); return; } // (3.103) gone meanwhile (Undo)
        if (!D.c) { if (SP.pick.length) { SP.pick = []; spMark(); spFoot(); } } else if (D.dot) return; else { var i = SP.pick.indexOf(D.c); if (i >= 0 && SP.pick.length === 1) { if (lnModel().N[D.c].b || lcOf(lnModel().N[D.c])) spEdit(D.c, ev); return; } if (i >= 0) SP.pick.splice(i, 1); else SP.pick.push(D.c); spMark(); spFoot(); }
        if (SP.dirty) spDraw();
      }
      function move(D) { // let go in the window: it is there on the page too
        spIn(function () { var ab = SP.ab, n1 = lnModel().N[D.c], r = n1.r, x = r.x + D.dx, y = r.y + D.dy, c = n1.c; if (x < 0 || y < 0) { var R = lnModel().N[ab].r, sx = Math.max(0, Math.ceil(R.x + 14 - x)), sy = Math.max(0, Math.ceil(R.y + 14 - y)), own = SP.own; spKids(ab).forEach(function (q) { if (q === D.c) return; var t = lnModel().N[q].r; lnMove(q, t.x + sx, t.y + sy); }); if (own.length) eng.linShift(own, [], sx, sy); SP.v.x -= sx * SP.v.z; SP.v.y -= sy * SP.v.z; x += sx; y += sy; LN.M = null; } // (nothing can lie left of the page's own edge)
          lnMove(D.c, x, y); if (c && c !== ab) { var q = lnModel().N[c].r, m = [x + r.w / 2, y + r.h / 2]; if (m[0] < q.x || m[0] > q.x + q.w || m[1] < q.y || m[1] > q.y + q.h) lnSetC(D.c, ab); } spHand(D.c); spFit(ab); }); spEnd();
      }
      vw.addEventListener('pointerup', up); vw.addEventListener('pointercancel', up);
      vw.addEventListener('wheel', function (ev) { ev.preventDefault(); if (ev.ctrlKey || !ev.shiftKey && Math.abs(ev.deltaY) >= 50) { var p = at(ev); zoom(SP.v.z * Math.exp(-Math.max(-60, Math.min(60, ev.deltaY)) * (ev.ctrlKey ? 0.01 : 0.004)), p, p); } else { SP.v.x -= ev.deltaX; SP.v.y -= ev.deltaY; spPut(); } }, { passive: false });
      E.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-sp]'), k = b && b.dataset.sp; if (!k) return; ev.stopPropagation();
        if (k === 'name') spMenu(); else if (k === 'fit') spLook(); else if (k === 'big') spFullOn(!SP.full); else if (k === 'page') spLarge(); else if (k === 'undo') self.undo(); else if (k === 'redo') self.redo(); else if (k === 'notes') spNotes(); else if (k === 'here') spHere(); else if (k === 'min') spAway(); else if (k === 'pin') spPin(); else if (k === 'put') spPutGo(spChosen(), null, b); else if (k === 'as') spAsk(b, null); else if (k === 'more') spMore(b); else if (k === 'new') spFollow(); else if (k === 'type') spEdit(SP.pick[0]); else if (k === 'go') { spEditEnd(); spGo(SP.pick[0]); } else if (k === 'rm') { spEditEnd(); spRemove(); } else if (k === 'from') spFrom(); else if (k === 'there') spThere(); else if (k === 'drop') spDrop(); else if (k === 'open') hooks.linOpen(lnModel().N[SP.pick[0]].it.src); else if (k === 'own') spOwn(); else if (k === 'only') { if (LC) lcOnly(); else spOnly(); } else if (k === 'every' && LC) { var lid = LC.id, lr = b.getBoundingClientRect(), lo = LC.own; spEditEnd(); if (lo) lcWhich(lid, lr); } else if (k === 'every') { var eb = SP.E && SP.E.b, er = b.getBoundingClientRect(); spEditEnd(); if (eb) ldWhich(eb.id, er); } else if (k === 'done') spEditEnd();
      });
      spRowTouch();
      // The window by its top, its size by the corner; a drawer by its edge.
      var hd = E.querySelector('.sp-hd'), rs = E.querySelector('.sp-rs');
      [hd, rs].forEach(function (h) {
        var d = null;
        h.addEventListener('pointerdown', function (ev) { if (ev.button > 0 || ev.target.closest('button') || E.classList.contains('rowy') || SP.full || h === hd && SP.drw) return; ev.preventDefault(); var r = E.getBoundingClientRect(); d = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, l: r.left, t: r.top, w: r.width, h: r.height }; try { h.setPointerCapture(ev.pointerId); } catch (x) {} });
        h.addEventListener('pointermove', function (ev) {
          if (!d || ev.pointerId !== d.id) return; var dx = ev.clientX - d.x, dy = ev.clientY - d.y, s = E.style; if (!d.on && Math.hypot(dx, dy) < 4) return; d.on = true;
          if (h === hd) { s.left = Math.max(4, Math.min(innerWidth - d.w - 4, d.l + dx)) + 'px'; s.top = Math.max(4, Math.min(innerHeight - d.h - 8, d.t + dy)) + 'px'; }
          else if (SP.side) { var w = Math.max(300, Math.min(innerWidth - 330, d.w - dx)); s.width = w + 'px'; s.left = (d.l + d.w - w) + 'px'; }
          else { if (!SP.drw) s.width = Math.max(240, Math.min(innerWidth - d.l - 4, d.w + dx)) + 'px'; s.height = Math.max(190, Math.min(innerHeight - d.t - (SP.drw ? 270 : 8), d.h + dy)) + 'px'; }
        });
        function end(ev) {
          if (!d || ev.pointerId !== d.id) return; var on1 = d.on; d = null; if (!on1) return; var r = E.getBoundingClientRect(), o = Object.assign({}, spP().box), k = LN ? 'nest' : 'page', b = Object.assign({}, o[k]);
          if (SP.side) b.dw = Math.round(r.width); else if (SP.drw) b.dh = Math.round(r.height); else { b.x = Math.round(r.left); b.y = Math.round(r.top); b.w = Math.round(r.width); b.h = Math.round(r.height); } o[k] = b; spP({ box: o }); spPlace(true);
        }
        h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
      });
    }
    // ---- The space: in from the note and out into it ----
    function spGhost(id, x, y, say) { // the card under the finger, over everything
      if (!id) { if (spGh) spGh.remove(); spGh = null; return; }
      if (!spGh || spGh._id !== id) { if (spGh) spGh.remove(); spGh = el('div', 'sp-gh', document.body); spGh._id = id; var g1 = SP && SP.g && SP.G[id], n = g1 ? null : lnModel().N[id], c = el('div', 'sp-gc', spGh); if (n && n.b && n.b.st) { c.dataset.st = n.b.st; c.style.background = n.b.sc || PAPER_C[n.b.st] || ''; } if (g1) { if (g1.st) { c.dataset.st = g1.st; c.style.background = g1.sc || PAPER_C[g1.st] || ''; } c.textContent = g1.ttl; } else c.textContent = n ? lnCut(n, 70) : ''; el('span', '', spGh); }
      var t = spGh.lastChild; if (t.textContent !== (say || '')) t.textContent = say || ''; t.style.display = say ? '' : 'none'; spGh.style.transform = 'translate(' + Math.round(Math.max(6, Math.min(innerWidth - 196, x - 95))) + 'px,' + Math.round(Math.max(6, y - 46)) + 'px)';
    }
    function spTake(on, btn) { if (SP) SP.el.classList.toggle('take', !!on && !btn); spBtn.classList.toggle('take', !!on && !!btn); clearTimeout(spTake.t); if (on && btn && !SP) spTake.t = setTimeout(function () { if (!SP && spBtn.classList.contains('take')) { spBring(); spBtn.classList.remove('take'); } }, 600); } // held over the button, the window opens
    function spZone(ev, id) { // where a card pulled out of the window would go
      var x = document.elementFromPoint(ev.clientX, ev.clientY); if (!x || !x.closest('#canvasHost, .lin') || spOnBtn(ev.clientX, ev.clientY)) return null;
      if (!LN) { if (x.closest('button, input, .linkbar, .inkbar')) return null; return { page: point(ev), say: 'Here too' }; }
      var c = x.closest('.lin-c'); if (!c || !c._p || c.classList.contains('loop') || c.dataset.n === LN_DRAW) return null; var T = lnModel(), to = c._p[c._p.length - 1], pk = lnPar(c._p), rel = lnRel(c._p), r = c.getBoundingClientRect(), f = (ev.clientY - r.top) / r.height;
      if (to === id || to === SP.ab || spIsIn(to, SP.ab)) return null; var nm = '\u201c' + lnCut(T.N[to], 24) + '\u201d';
      if (pk !== LN_TOP && rel && (f < 0.32 || f > 0.68)) return { el: c, par: pk, how: rel.how === 'in' ? 'in' : 'ln', at: { id: to, after: f > 0.5, how: rel.how }, say: (f > 0.5 ? 'Below ' : 'Above ') + nm };
      var k = (T.kids[to] || []).filter(function (q) { return q.how; })[0]; return { el: c, par: to, how: k ? k.how : lnP().how === 'ln' ? 'ln' : 'in', say: 'Under ' + nm };
    }
    function spOut(id, z) {
      var n = lnModel().N[id]; if (!n) return; SP.pick = [];
      if (z.page) {
        spIn(function () { var r = n.r, nid = lnDup([id], true, true, true); LN.M = null; if (!nid) return; lnMove(nid, z.page[0] - Math.min(r.w / 2, 120), z.page[1] - Math.min(r.h / 2, 50)); lnSetC(nid, null); layout(); if (n.k !== 'ab') { var w = lnWith(nid); eng.abPlace(w.items, w.boxes); LN.M = null; } spHand(nid); }); spEnd();
        lnSay('Now also on the page. It stays in the space too.'); return;
      }
      var k = n.b && n.b.ld, T = lnModel(); if (k && (T.kids[z.par] || []).some(function (q) { var m = T.N[q.id]; return m && m.b && m.b.ld === k; })) { lnSay('It is there already.'); spDraw(true); return; }
      lnPutLinked([lnPathTo(id)], z.par, z.how, z.at); spDraw(true);
    }
    function spFromPage(ev, d) { // something moved on the page was let go over the window (or its button): it goes back, a linked duplicate goes in
      var x = ev.clientX, y = ev.clientY, win = spOver(x, y); if (ev.type !== 'pointerup' || !win && !spOnBtn(x, y)) return false; var P = null;
      if (d.type === 'ink') { P = eng.moveBack(); if (!P) return false; } else if (d.type === 'move') { if (d.abd) { eng.abDragCancel(d.abd); P = { items: [], boxes: [d.item.id] }; } else { if (d.item.x === d.ox && d.item.y === d.oy) return false; d.item.x = d.ox; d.item.y = d.oy; layout(); P = { items: [], boxes: [d.item.id] }; } } else return false;
      spTake(false); spGhost(); spPicked(P, win ? spAt(x, y) : null); return true;
    }
    function spPicked(P, at) { // { items, boxes } of the page, as cards of Nest's tree and loose drawings
      var T = lnModel(), ids = P.boxes.map(function (b) { return T.tb[b] || b; }).filter(function (x) { return T.N[x]; }), within = {}, loose = []; ids.forEach(function (id) { if (T.N[id].k !== 'text') eng.linWith(id).items.forEach(function (it) { within[it.id] = 1; }); }); ids = ids.filter(function (id) { return !ids.some(function (o) { return o !== id && spIsIn(id, o); }); });
      P.items.forEach(function (it) { if (within[it.id]) return; if (T.N[it.id]) ids.push(it.id); else loose.push(it); }); if (!ids.length && !loose.length) return; var A = spCur(), Q = A && loose.filter(function (it) { return it.ab === A.id; }); if (Q && Q.length) loose = loose.filter(function (it) { return Q.indexOf(it) < 0; }); if (!ids.length && !loose.length) { lnSay('It is in this space already.'); return; } spAdd(ids, at, loose);
    }
    function spPageMove(ev, d) { // while it is moved: does the window take it?
      var x = ev.clientX, y = ev.clientY, win = spOver(x, y), btn = !win && spOnBtn(x, y), on1 = (win || btn) && (d.type === 'ink' ? eng.movingSel() : d.type === 'move' && (d.abd || d.item.x !== d.ox || d.item.y !== d.oy)); if (on1) { if (!d.spi) { var S = d.type === 'ink' && eng.picked(), T = lnModel(), bid = S ? S.boxes[0] : d.item.id, it = S && S.items[0]; d.spi = bid ? T.tb[bid] || bid : it && T.N[it.id] ? it.id : LN_DRAW; } spGhost(d.spi, x, y); } else if (d.sp) spGhost();
      if (on1 === !!d.sp && btn === !!d.spb) return; d.sp = on1; d.spb = btn; spTake(on1, btn);
    }
    // ---- (3.107) Bring in ----
    // A word or a faint idea, and the single cards of other notes that fit it; nothing typed: those that share words with the group.
    // + brings one in, Enter keeps what was typed as a card. BI: { tid: the card it goes under (null: the top of the note), sheet: in a
    // sheet, else on a new card in Nest's columns (biPut), page: from the page, { c: the artboard or paper it goes on, id: the card
    // beside it, ids: whose words count }, gw: the group's words, off: those left out, op: offers opened, R: src -> offer, got: what
    // was gathered in the space from here, max, all: every note counted }. What was typed is kept until it is used (biLast).
    // On the device: PREF.bring { at: card | sheet, gw: quiet | show, to: group | space, as: live | back | copy }.
    // (3.109) ask: { a, t } questions are offered in place of cards; qid: an open question, what comes goes under it; write: only his own words.
    var BI = null, biLast = '', biLastQ = '', biT = 0, BIC = '<path d="M12 3v11M7.500 9.500L12 14l4.500-4.500M4 15v5h16v-5"/>';
    function biP() { return Object.assign({ at: 'card', gw: 'quiet', to: 'group', as: 'live' }, hooks.bring ? hooks.bring.pref() : null); }
    function biDraft() { return !!(BI && !BI.sheet); }
    function biKey(src) { var m = /^qn:\/\/note\/([^#\s]+)(?:#(-?[\d.]+,-?[\d.]+))?/.exec(src || ''), c = (/[#&]c=([\w-]+)/.exec(src || '') || [])[1]; return m ? m[1] + '|' + (c || m[2] || '') : ''; }
    function biHere() { var o = {}; eng.linItems().forEach(function (q) { var k = /^qn:/.test(q.it.src || '') && biKey(q.it.src); if (k) o[k] = 1; }); boxes.forEach(function (b) { var re = /\]\((qn:\/\/note\/[^)\s]+)\)/g, m; while ((m = re.exec(b.md || ''))) o[biKey(m[1])] = 1; }); if (BI) BI.got.forEach(function (x) { o[biKey(x.src)] = 1; }); return o; } // what this note shows already
    function biTexts(q) { // the words of the group (q: of a spark, 3.108)
      var T, ids, Q = q || BI; return biM(function () {
        T = lnModel(); var qi = Q.q || Q.qid || Q.tid; if (qi && qIs(T.N[qi])) return qTexts(qi); // (3.109) near a question: its words and those of what it asks about
        ids = Q.page ? Q.page.ids.slice() : Q.tid ? [Q.tid].concat((T.kids[Q.tid] || []).map(function (k) { return k.id; })) : (T.kids[LN_TOP] || []).map(function (k) { return k.id; });
        return ids.filter(function (x, i) { return T.N[x] && ids.indexOf(x) === i; }).slice(0, 60).map(function (x) { var n = T.N[x], q = !n.b && lnNoteOf(n); return n.b ? bw(n.b) : lnTitle(n) + (q && q.words ? ' ' + String(q.html || '').replace(/<[^>]*>/g, ' ') : ''); });
      });
    }
    function biM(f) { return LN ? f() : spIn(f); } // only to read: Nest's tree, also from the page
    function biName() { var T = biM(function () { return lnModel(); }), id = BI.qid || (BI.page ? !(BI.ask && BI.ask.a !== 'g') && BI.page.c || BI.page.id : BI.tid), n = id && T.N[id]; return n ? lnCut(n, 40) : String(note.title || '').trim() || 'the note'; }
    function biOpen(o) { // { tid, at: 'group' } in Nest, { page }
      if (!hooks.bring) return; skOff(); if (LN) { lnEditEnd(true); lnPopEnd(); } biOff();
      var sh = !!o.page || !LN || biP().at === 'sheet'; BI = { tid: o.tid || null, page: o.page || null, ask: o.ask || null, qid: o.qid || null, write: !!o.write, at: qAt, sheet: sh, off: {}, op: {}, R: {}, got: [], gw: [], max: 10, all: false, pr: 0 };
      var e = BI.el = el('div', 'bi ' + (sh ? 'bi-sh' : 'bi-cd')); e.setAttribute('role', sh ? 'dialog' : 'group'); e.setAttribute('aria-label', BI.ask ? 'Ask' : BI.qid ? 'Answer' : 'Bring in'); var qk = BI.ask || BI.qid;
      e.innerHTML = '<div class="bi-hd"><b>' + (BI.ask ? 'Ask<small>about ' + lnEsc(qAbout(BI.ask, biName())) : BI.qid ? 'Answer<small>' + lnEsc(biName()) : 'Bring in<small>to ' + lnEsc(biName())) + '</small></b></div>' + (BI.ask ? '<div class="bi-qs"></div>' : '') + '<div class="bi-in"><textarea rows="' + (BI.write ? 2 : 1) + '" enterkeyhint="done" aria-label="' + (BI.ask ? 'Your own question' : BI.write ? 'Your answer' : 'A word or a faint idea') + '" placeholder="' + (BI.ask ? 'Or your own question' : BI.write ? 'Your answer, or a first guess' : BI.qid ? 'Your answer, or a word to find' : 'A word, a faint idea\u2026') + '"></textarea><div class="bi-dk"><button type="button" class="k" data-bi="keep" disabled>' + (BI.ask ? 'Keep my question' : BI.qid ? 'Keep as the answer' : 'Keep as card') + '</button>' + (BI.qid && BI.page ? '<button type="button" class="x" data-bi="ai" aria-label="Ask an AI app" title="Ask an AI app">' + lnSvg(QIC.ai, 20) + '</button>' : '') + '<button type="button" class="x" data-bi="x" aria-label="Close" title="Close">' + lnSvg(SPIC.out, 20) + '</button></div></div><div class="bi-ch"></div><div class="bi-rs"></div><div class="bi-ft"></div>';
      var t = BI.ta = e.querySelector('textarea'); t.value = qk ? BI.ask ? biLastQ : '' : biLast; biWire(e, t); if (!sh) biPut(true);
      else { document.body.appendChild(e); if (LN && lnWide()) { BI.pr = 416; LN.old = true; lnRender(true); } e.style.right = lnWide() ? 12 + (SP && SP.pr || 0) + 'px' : ''; }
      if (BI.ask || BI.qid && !BI.write ? lnWide() : lnWide() || !o.page && !sh) try { t.focus({ preventScroll: true }); } catch (x) {} biTall(); biRes(); if (BI.ask || BI.write) return;
      var B = BI; hooks.bring.ready(function (d) { if (BI !== B) return false; if (d || Date.now() - (B.seen || 0) > 900) { B.seen = Date.now(); B.all = d; B.gw = hooks.bring.words(biTexts()); biRes(); } return true; });
    }
    function biOff() { // closed; what was typed comes back the next time
      if (!BI) return false; var B = BI; BI = null; clearTimeout(biT); if (B.ask) biLastQ = B.ta.value; else if (!B.qid) biLast = B.ta.value; B.el.remove(); if (LN) { if (B.pr) { LN.old = true; lnRender(); } else biEnds(); } return true;
    }
    function biWire(e, t) {
      ['pointerdown', 'touchstart', 'dblclick', 'wheel'].forEach(function (k) { e.addEventListener(k, function (x) { if (k === 'touchstart' && x.touches.length > 1 && !BI.sheet || k === 'wheel' && x.ctrlKey && !BI.sheet) return; x.stopPropagation(); }, { passive: true }); });
      e.addEventListener('mousedown', function (x) { x.stopPropagation(); if (!x.target.closest('textarea')) x.preventDefault(); }); // the keyboard stays
      e.addEventListener('keydown', function (x) { x.stopPropagation(); if (x.key === 'Escape') { x.preventDefault(); biOff(); } else if (x.target === t && x.key === 'Enter' && !x.shiftKey && !x.isComposing) { x.preventDefault(); biKeep(); } });
      t.addEventListener('beforeinput', function (x) { if (/^insert(LineBreak|Paragraph)$/.test(x.inputType) && !x.isComposing) { x.preventDefault(); biKeep(); } }); // keyboards that give no key
      t.addEventListener('input', function () { biTall(); BI.max = 10; clearTimeout(biT); biT = setTimeout(biRes, 110); var k = e.querySelector('[data-bi=keep]'); k.disabled = !t.value.trim(); });
      e.addEventListener('click', function (x) {
        x.stopPropagation(); var b = x.target.closest('[data-bi]'), o = x.target.closest('.bi-o'), k = b && b.dataset.bi; if (!BI) return;
        if (k === 'qq') qKeep(b.dataset.q); else if (k === 'others') { BI.at += +b.dataset.v; biRes(); } else if (k === 'ai') { var aq = BI.qid, ap = BI.page; biOff(); qaOpen(aq, ap); }
        else if (k === 'x') biOff(); else if (k === 'keep') biKeep(); else if (k === 'add') biTake(o.dataset.s); else if (k === 'down') biDownAll(); else if (k === 'more') { BI.max += 20; biRes(); }
        else if (k === 'w') { var s = b.dataset.w; if (BI.off[s]) delete BI.off[s]; else BI.off[s] = 1; biRes(); }
        else if (o) { var q = o.dataset.s; if (BI.op[q]) delete BI.op[q]; else BI.op[q] = 1; biRes(); }
      });
    }
    function biTall() { var t = BI.ta; t.style.height = 'auto'; if (t.scrollHeight) t.style.height = Math.min(160, t.scrollHeight) + 'px'; BI.el.querySelector('[data-bi=keep]').disabled = !t.value.trim(); }
    function biRes() { // what is offered now
      if (!BI) return; clearTimeout(biT); if (BI.ask) { qOffer(); return; } if (BI.write) return; // (3.109)
      var B = BI, P = biP(), q = B.ta.value.trim(), G = B.gw.filter(function (g) { return !B.off[g.s]; }).map(function (g) { return g.s; }), has = biHere(), r = hooks.bring.find(q, G, function (p) { return !!has[biKey(p.src)]; }, B.max), more = r.hit.length > B.max, L = r.hit.slice(0, B.max), h = '', Q = '\u201c' + lnEsc(q.length > 40 ? q.slice(0, 39) + '\u2026' : q) + '\u201d', rs = B.el.querySelector('.bi-rs'), st = rs.scrollTop;
      var ch = P.gw === 'show' && B.gw.length ? '<small>Words of this group that count:</small><div role="group">' + B.gw.map(function (g) { return '<button type="button" data-bi="w" data-w="' + lnEsc(g.s) + '" aria-pressed="' + !B.off[g.s] + '">' + lnEsc(g.w) + '</button>'; }).join('') + '</div>' : '', ce = B.el.querySelector('.bi-ch'); if (ce._h !== ch) { ce._h = ch; ce.innerHTML = ch; }
      B.R = {}; function lab(t, s) { return '<p>' + (t ? '<b>' + t + '</b>' : '') + (s || '') + '</p>'; }
      function offer(x) {
        var p = x.p, op = !!B.op[p.src], sh = {}, w = ''; B.R[p.src] = p; if (!x.m.length && x.u.length) { x.u.slice(0, 2).forEach(function (s) { var g = B.gw.filter(function (y) { return y.s === s; })[0]; if (g) sh[g.w] = 1; }); w = Object.keys(sh).map(function (s) { return '\u201c' + lnEsc(s) + '\u201d'; }).join(', '); }
        return '<div class="bi-o' + (op ? ' op' : '') + '" data-s="' + lnEsc(p.src) + '"><div class="nn">' + lnEsc(p.whole ? 'Whole note' : p.note) + '</div>' + (p.title ? '<div class="t">' + hooks.bring.mark(p.title, x.m, x.u) + '</div>' : '') + (p.text ? '<div class="l">' + hooks.bring.mark(p.text, x.m, x.u, op ? 0 : 190) + '</div>' : '') + '<div class="f"><span>' + lnEsc(p.fo || '') + (w ? (p.fo ? ', ' : '') + 'shares ' + w : '') + '</span><button type="button" data-bi="add" aria-label="Bring in ' + lnEsc(p.title || p.note) + '" title="' + (P.to === 'space' ? 'Into the space' : 'Into the group') + '"><i>' + lnSvg(SPIC.plus, 18) + '</i></button></div></div>';
      }
      if (L.length) h = lab('With ' + Q) + L.map(offer).join('') + (more ? '<button type="button" class="m" data-bi="more">Show more</button>' : '');
      else if (q && B.all) h = lab('No other note has ' + Q + '.', ' Enter keeps it as a card.');
      if (!L.length && r.near.length) h += lab(B.qid ? 'Near this question' : 'Near this group') + r.near.map(offer).join('');
      if (!B.all) h += lab('', 'Looking through your notes\u2026'); else if (!h) h = lab('', B.qid ? 'No other note has words like these. Type one, write the answer, or ask an AI app.' : 'Type a word, and cards of other notes with it come here. Or write, and keep it as a card.');
      rs.innerHTML = h; rs.scrollTop = st; var n = B.got.length, ft = B.el.querySelector('.bi-ft'); ft.innerHTML = n ? '<span>' + n + ' gathered in the space</span><button type="button" data-bi="down">Put ' + (n > 1 ? 'them' : 'it') + ' down here</button>' : '';
    }
    function biTake(src) {
      var x = BI.R[src]; if (!x) return; var q = { src: x.src, ttl: x.ttl || x.title, w: x.w, h: x.h }; if (biP().to !== 'space' || BI.qid) { if (biDown([q], biP().as)) qDone(); return; }
      var B = BI, y = biY(), here = function () { spPut2([q], null); }; if (!spRoute(here, function () { return [Object.assign({ i: null }, q)]; })) here(); if (BI !== B) return; B.got.push(q); biStay(y); biRes();
    }
    function biDownAll() { var L = BI.got.slice(); if (biDown(L, biP().as) && BI) { BI.got = []; biRes(); } }
    function biKeep() {
      var q = BI.ta.value.trim(), k = lnP().kind, st = k === 'sticky' || k === 'sheet' || k === 'kraft' ? k : 'card'; if (!q) return; if (BI.ask) { qKeep(/[?\u061f\uff1f]$/.test(q) ? q : q.replace(/[.!,;:\u0964]$/, '') + '?'); biLastQ = BI ? biLastQ : ''; return; } if (biDown([1], '', function () { return lnBorn(st, 24, 24, null, { md: q }); }) && BI) { if (qDone()) return; BI.ta.value = ''; biTall(); biRes(); }
    }
    function biDown(L, as, one) { // into the group; true: it is there
      var B = BI, y = biY(), z = biZ(B), r = spPutDown(one ? L : L.map(function (q, i) { return spWaitEnt({ src: q.src, ttl: q.ttl, w: q.w, h: q.h }, i); }), as, z, one); B.put = r && r.got; if (!r || BI !== B) return !!r;
      if (!B.page && r.tid) { if (B.tid !== r.tid) { B.tid = r.tid; biPut(); } } if (B.page) r.got.forEach(function (id) { B.page.ids.push(id); }); B.gw = hooks.bring.words(biTexts()); biStay(y); biRes(); return true;
    }
    function biZ(B) { // (3.109) a question stands under the card it asks about, an answer under its question, both by a connector; else into the group
      var id = B.qid || B.ask && B.ask.a !== 'g' && (B.page ? B.page.id : B.tid) || null, T = biM(lnModel), ln = id ? T.N[id] && T.N[id].k !== 'ab' : !!B.tid && qIs(T.N[B.tid]);
      return B.page ? id ? { under: id, near: B.page, how: ln ? 'ln' : 'in' } : { near: B.page } : { par: B.tid, quiet: !B.sheet && B.kids, how: ln ? 'ln' : undefined };
    }
    // Its place in Nest: at the end of the group, if that is on the screen and wide enough; else right under the card it belongs to.
    function biY() { return biDraft() && BI.el.isConnected ? BI.el.getBoundingClientRect().top : null; }
    function biStay(y) { // it stays where it was on the screen: what came in stands just above it
      var c = biDraft() && BI.el.closest('.lin-col'); if (!c || y == null) return; lgEnd(); if (LN.lg) { lgFree(c); c._q = null; } c.scrollTop += (BI.el.getBoundingClientRect().top - y) / lnZ(); if (LN.lg) lgNear(c);
    }
    function biPut(first) {
      if (!LN) return; biEnds(); if (!biDraft()) return; var T = lnModel(); if (BI.tid && !T.N[BI.tid]) { biOff(); return; }
      var k = BI.tid ? LN.path.indexOf(BI.tid) : -1, path = !BI.tid ? [] : k >= 0 ? LN.path.slice(0, k + 1) : lnPathTo(BI.tid), key = lnKey(path), W = LN.body.getBoundingClientRect(), own = null, last = null, c; if (first) lgEnd();
      [].forEach.call(LN.body.querySelectorAll('.lin-c'), function (x) { if (!x._p) return; if (lnKey(x._p) === key) own = x; if (x._p.length && lnKey(x._p.slice(0, -1)) === key) last = x; });
      var ok = function (x) { var q = x && x.closest('.lin-col'), r; if (!q || q.classList.contains('sd')) return false; if (!first && BI.kids) return true; r = q.getBoundingClientRect(); return r.width >= 150 && r.left > W.left - r.width * 0.2 && r.right < W.right + r.width * 0.2; };
      BI.kids = ok(last) && (first || BI.kids || !own); var at = BI.kids ? last : own || last; if (!at) { biOff(); return; }
      if (at.nextSibling === LN.row && LN.row) at = LN.row; BI.el.classList.toggle('und', !BI.kids); at.parentNode.insertBefore(BI.el, at.nextSibling); biEnds(); biTall();
      if (first) { c = BI.el.closest('.lin-col'); var y = c.getBoundingClientRect().top + Math.min(BI.ask || BI.qid ? 330 : 110, BI.el.previousSibling ? BI.el.previousSibling.offsetHeight * lnZ() + 24 : 24); biStay(Math.min(y, BI.el.getBoundingClientRect().top)); }
    }
    function biEnds() { // "Bring in here" under the group of the card in hand and under the one beside it; it takes no room, so nothing moves
      if (!LN) return; skSoon(); var ask = skP(); ask = ask && ask.when === 'ask' && ask.dial !== 'off'; [].forEach.call(LN.body.querySelectorAll('.lin-bie'), function (e) { e.remove(); }); if (!hooks.bring || LN.sel || LN.idle || !lnCur() || lnCur() === LN_DRAW) return;
      var n = LN.path.length, A = lnKey(LN.path.slice(0, -1)), B = lnKey(LN.path), ends = {}, L = LN.body.querySelectorAll('.lin-c'), i, x, p, k;
      for (i = L.length - 1; i >= 0 && !(ends[A] && ends[B]); i--) { x = L[i]; p = x._p; if (!p || p.length !== n && p.length !== n + 1 || p.length > 1 && p[p.length - 2] !== LN.path[p.length - 2]) continue; k = lnKey(p.slice(0, -1)); if ((k === A || k === B) && !ends[k]) ends[k] = x; }
      Object.keys(ends).forEach(function (k) { var x = ends[k]; if (x.closest('.sd, .lin-row')) return; var id = x._p.length > 1 ? x._p[x._p.length - 2] : ''; if (biDraft() && BI.kids && (BI.tid || '') === id) return; if (biDraft() && (BI.ask || BI.qid) && BI.el.parentNode === x.parentNode) return; if (x.nextSibling === LN.row && LN.row) x = LN.row; var d = document.createElement('div'); d.className = 'lin-bie'; d.innerHTML = '<button type="button" data-ln="bringg" data-to="' + lnEsc(id) + '">' + lnSvg(BIC, 16) + (hooks.ask && x.offsetWidth < (ask ? 360 : 270) ? 'Bring in' : 'Bring in here') + '</button>' + (hooks.ask ? '<button type="button" data-ln="askg" data-to="' + lnEsc(id) + '">' + lnSvg(QIC.ask, 16) + 'Ask</button>' : '') + (ask ? '<button type="button" data-ln="spark" data-to="' + lnEsc(id) + '">' + lnSvg(SKIC, 15) + 'Spark</button>' : ''); x.parentNode.insertBefore(d, x.nextSibling); });
    }
    function biPg(P) { // from the page: into the artboard or paper that is picked or that the picked card is on; else beside it. Its words: that group, or the cards nearby
      return biM(function () {
        var T = lnModel(), id = P.ab ? P.ab : P.boxes.map(function (b) { return T.tb[b] || b; }).concat(P.items.map(function (i) { return i.ab && !T.N[i.id] ? i.ab : i.id; })).filter(function (x) { return T.N[x]; })[0], n = id && T.N[id], c, ids, r; if (!n) return null;
        c = n.k === 'ab' || n.k === 'paper' && (T.by[id] || []).length ? id : n.c || null; if (c) return { c: c, id: id, ids: [c, id].concat(T.by[c] || []) };
        r = n.r; ids = Object.keys(T.N).filter(function (x) { return x !== LN_DRAW && !T.N[x].c; }).map(function (x) { var q = T.N[x].r; return { x: x, d: Math.hypot(Math.max(q.x - r.x - r.w, 0, r.x - q.x - q.w), Math.max(q.y - r.y - r.h, 0, r.y - q.y - q.h)) }; }).filter(function (q) { return q.d < 420; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 9).map(function (q) { return q.x; }); return { c: null, id: id, ids: ids };
      });
    }
    function biPage(P) {
      var pg = biPg(P); if (!pg) { lnSay('Pick a card or an artboard first.'); return; } biOpen({ page: pg });
    }

    // ---- (3.108) Sparks ----
    // One card of another note, offered faintly at the end of the group in hand. By itself at a pause (SKW without a touch; after one that
    // was not taken SKG, longer each time), or asked for. Kinds: close, side (one shared word), wild (none): search.js spark(). Nothing
    // enters the note unless it is kept: then it is an ordinary live card (spPutDown). SK: { el, tid: the group (null: the top of the
    // note) or page: as in Bring in, L: those shown, i: the one shown now, open: the card is out, not only the star, ask, menu, gw: the
    // group's words, link: the card that was kept, while what links them is written }. It lies over Nest or the page and takes no room; by
    // itself it only lies over faint cards, else the star shows. Any tap elsewhere fades it. On the device: PREF.spark, see app.js.
    var SK = null, SKW = 20000, SKG = 120000, skLast = Date.now(), skNext = 0, skMiss = 0, skRaf = 0, skTap = null, skBusy = false, skAll = false, SKIC = '<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>';
    function skP() { return hooks.spark ? hooks.spark.pref() : null; }
    function skSoon() { if (SK && !skRaf) skRaf = requestAnimationFrame(function () { skRaf = 0; skPlace(); }); }
    function skGroup() { // the group a spark is for: what is under the card in hand, if that can be seen; else the group it stands in
      var id = lnCur(), n = LN.path.length, up = n > 1 ? LN.path[n - 2] : null; if (!id || id === LN_DRAW) return undefined; return lnKids(id).length && (skEnd(id) || !skEnd(up)) ? id : up;
    }
    function skEnd(tid) { // the last card of that group, if its column can be read
      var L = LN.body.querySelectorAll('.lin-c'), i, p, q, r, W = LN.body.getBoundingClientRect(); for (i = L.length - 1; i >= 0; i--) {
        p = L[i]._p; if (!p || !p.length || (p.length > 1 ? p[p.length - 2] : null) !== tid || L[i].closest('.lin-row')) continue; q = L[i].closest('.lin-col'); if (!q || q.classList.contains('sd')) return null;
        r = q.getBoundingClientRect(); return r.width >= 150 && r.left > W.left - r.width * 0.2 && r.right < W.right + r.width * 0.2 ? L[i] : null;
      } return null;
    }
    function skPage() { // by itself on the page: the smallest artboard in the middle of the screen, else the nearest card
      var c = toWorld(host.clientWidth / 2, host.clientHeight / 2), x = c[0] - M, y = c[1] - M, id = biM(function () { var T = lnModel(), best = null, bd = 700, ab = null; Object.keys(T.N).forEach(function (k) { var a = T.N[k], r = a.r, d; if (k === LN_DRAW) return; d = Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h)); if (a.k === 'ab' && !d && (!ab || r.w * r.h < T.N[ab].r.w * T.N[ab].r.h)) ab = k; if (d < bd) { bd = d; best = k; } }); return ab || best; });
      return id ? biPg({ ab: id, boxes: [], items: [] }) : null;
    }
    function skReady(cb) { // all notes counted, in small pieces; it stops as soon as he goes on
      var t0 = skLast, t = SK; if (skBusy) return; skBusy = true; hooks.bring.ready(function (d) { if (spDead || (t ? SK !== t : skLast !== t0)) { skBusy = false; return false; } if (d) { skBusy = false; cb(); } return true; });
    }
    function skFind(o) { // the next one for this group
      var has = biHere(); (o.L || []).forEach(function (x) { has[biKey(x.p.src)] = 1; }); o.gw = hooks.bring.words(biTexts(o)); var x = hooks.spark.pick(o.gw.map(function (g) { return g.s; }), function (p) { return !!has[biKey(p.src)]; }, biKey, !!o.q);
      if (o.q && !(x && x.u.length)) { if ((o.L || []).length) return null; o.q = null; return skFind(o); } // (3.109) nothing near the question: an ordinary one
      if (x) hooks.spark.mark(biKey(x.p.src), 's'); return x;
    }
    function skTick() {
      if (SK || !hooks.spark || document.hidden || viewOnly || PR || TC || RE || RS || RF) return; var P = skP(), now = Date.now(), a = document.activeElement; if (P.when !== 'pause' || P.dial === 'off' || !LN && P.page !== 'on') return;
      if (!skAll && now - skLast > 5000 && now - skLast < SKW && !hooks.spark.busy()) { skReady(function () { skAll = true; }); return; } // the words of all notes, once: a little in every pause
      if (now - skLast < SKW || now < skNext) return;
      if (BI || LC || SP && SP.full || hooks.spark.busy() || a && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName))) return; if (LN ? LN.E || LN.D || LN.sel || LN.pop || LN.nm || LN.pz : P.page !== 'on') return;
      skReady(function () {
        if (SK || (LN ? LN.E : P.page !== 'on')) return; var o = {}; if (LN) { o.tid = skGroup(); if (o.tid === undefined) return; o.q = qNext(o.tid); } else if (!(o.page = skPage())) { skNext = Date.now() + SKG; return; }
        var x = skFind(o); if (!x) { skNext = Date.now() + SKG * 5; return; } skShow(o, x);
      });
    }
    function skAsk(P) { // the Spark button: under a group in Nest { tid }, or in the row of what is picked on the page
      if (!hooks.spark) return; skOff(); biOff(); var o = { ask: true }; if (P.boxes) { o.page = biPg(P); if (!o.page) { lnSay('Pick a card or an artboard first.'); return; } } else { lnEditEnd(true); lnPopEnd(); o.tid = P.tid; if (qOpen(P.tid)) o.q = P.tid; }
      skShow(o, null); skReady(function () { var x = skFind(SK); if (!x) { skOff(); lnSay('Nothing to offer here. Settings \u203a Look: folders kept out of sparks.'); return; } SK.L = [x]; SK.i = 0; skDraw(); });
    }
    function skShow(o, x) {
      SK = Object.assign(o, { L: x ? [x] : [], i: 0, open: !!o.ask, menu: false, link: null }); var e = SK.el = el('div', 'sk in' + (o.page ? ' pg' : ''), o.page ? document.body : LN.el); e.setAttribute('role', 'group'); e.setAttribute('aria-label', 'Spark'); skWire(e); if (!o.page) LN.body.addEventListener('scroll', skSoon, { capture: true, passive: true });
      skDraw(); requestAnimationFrame(function () { e.classList.remove('in'); });
    }
    function skDraw() {
      if (!SK) return; var P = skP(), e = SK.el, x = SK.L[SK.i], h; if (SK.link) return; SK.star = false; e.classList.remove('mk');
      if (!x) { e.innerHTML = '<div class="hd">' + lnSvg(SKIC, 16) + '<span>Looking through your notes\u2026</span></div>'; skPlace(); return; }
      var p = x.p, sh = {}, d = new Date(p.at), when = isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), why, nm; x.u.slice(0, 2).forEach(function (s) { SK.gw.forEach(function (g) { if (g.s === s) sh[g.w] = 1; }); }); sh = Object.keys(sh).map(function (s) { return '\u201c' + lnEsc(s) + '\u201d'; }).join(', '); why = x.k === 'wild' || !sh ? 'far from here' : 'shares ' + sh; var qn = SK.q && biM(lnModel).N[SK.q]; // (3.109)
      nm = biM(function () { var T = lnModel(), id = SK.page ? SK.page.id : LN.path.indexOf(SK.tid) >= 0 && lnCur() !== SK.tid ? lnCur() : SK.tid, n = id && T.N[id]; return n ? lnCut(n, 44) : ''; }) || String(note.title || '').trim();
      h = '<div class="hd">' + lnSvg(SKIC, 16) + '<span>' + lnEsc([p.note === 'Untitled' || p.note === p.title ? '' : p.note, p.fo].filter(Boolean).join(' \u00b7 ')) + (when ? ', ' + when : '') + '<br>' + why + (qn ? '<br>might answer \u201c' + lnEsc(lnCut(qn, 60)) + '\u201d' : '') + '</span><button type="button" data-sk="menu" aria-expanded="' + !!SK.menu + '" aria-label="How surprising, and folders to leave out"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg></button></div>';
      if (SK.menu) h += '<div class="mn">' + [['closer', 'Closer'], ['mixed', 'Mixed'], ['far', 'More surprising'], ['off', 'Off']].map(function (q) { return '<button type="button" data-sk="dial" data-v="' + q[0] + '" aria-pressed="' + (P.dial === q[0]) + '">' + q[1] + '</button>'; }).join('') + (p.fid && p.fo ? '<button type="button" class="w" data-sk="out">Never from \u201c' + lnEsc(p.fo) + '\u201d</button>' : '') + '</div>';
      else h += (p.title ? '<div class="t">' + hooks.bring.mark(p.title, [], x.u) + '</div>' : '') + (p.text ? '<div class="l">' + hooks.bring.mark(p.text, [], x.u, 170) + '</div>' : '') + (x.k === 'wild' && nm ? '<div class="q">What if this and \u201c' + lnEsc(nm) + '\u201d were about the same thing?</div>' : '');
      e.innerHTML = h + '<div class="ft"><button type="button" data-sk="no" aria-label="Not this one again" title="Not this one again">' + lnSvg(SPIC.out, 20) + '</button><div><button type="button" data-sk="back" aria-label="The one before" title="The one before"' + (SK.i ? '' : ' disabled') + '>' + lnSvg('<path d="M14.500 5.500L8 12l6.500 6.500"/>', 22) + '</button><button type="button" data-sk="next" aria-label="Another one" title="Another one">' + lnSvg('<path d="M9.500 5.500L16 12l-6.500 6.500"/>', 22) + '</button></div><button type="button" data-sk="keep" aria-label="Keep it in this group" title="Keep it in this group"><i>' + lnSvg(SPIC.plus, 18) + '</i></button></div>';
      skPlace();
    }
    function skStar() { if (SK.star) return; SK.star = true; SK.el.classList.add('mk'); SK.el.innerHTML = '<button type="button" data-sk="open" aria-label="A spark: show it" title="A spark">' + lnSvg(SKIC, 22) + '</button>'; }
    function skPlace() { // at the end of its group; not on the screen or no room: at the foot, as the star unless it was opened
      if (!SK) return; var P = skP(), e = SK.el, mark = P.show === 'mark'; if (SK.page) { if (!SK.open && mark && !SK.link && SK.L.length) skStar(); return; } if (!LN) { skOff(); return; }
      var n = LN.path.length, id = lnCur(); if (!SK.link && SK.tid !== id && SK.tid !== (n > 1 ? LN.path[n - 2] : null)) { skFade(); return; } // another group is in hand
      var x = skEnd(SK.tid), R = LN.el.getBoundingClientRect(), c = x ? x.closest('.lin-col') : LN.body.querySelector('.lin-c.hand') && LN.body.querySelector('.lin-c.hand').closest('.lin-col'), q = (c || LN.body).getBoundingClientRect(), xr = x && x.getBoundingClientRect(), w = Math.max(210, Math.min(440, xr ? xr.width : q.width - 16)), l = Math.max(R.left + 8, Math.min(R.left + lnWw() - w - 8, xr ? xr.left : q.left + 8)), b = R.bottom - lnFoot(), t0 = Math.max(R.top, LN.nav && !LN.el.classList.contains('low') ? LN.nav.getBoundingClientRect().bottom : R.top) + 8, y, h, free;
      if (!SK.open && !mark && SK.star) { SK.star = false; skDraw(); return; } e.style.width = w + 'px'; h = e.offsetHeight; y = xr ? xr.bottom + 40 : b; free = xr && xr.bottom > t0 && y + h <= b + 4;
      if (free && !SK.open) free = ![].some.call(c.querySelectorAll('.lin-c:not(.off)'), function (z) { if (z === x) return false; var r = z.getBoundingClientRect(); return r.bottom > y && r.top < y + h; });
      if (!SK.link && !SK.open && SK.L.length && (mark || !free)) { skStar(); l = l + w - 44; w = 44; h = 44; y = xr && xr.bottom > t0 ? Math.min(y, b - 44) : b - 44; }
      y = Math.max(t0, Math.min(y, b - h)); SK.end = !!free; e.style.left = Math.round(l - R.left) + 'px'; e.style.top = Math.round(y - R.top) + 'px'; if (w === 44) e.style.width = '44px';
    }
    function skStep(d) { if (d < 0) { if (!SK.i) return; SK.i--; } else if (SK.i < SK.L.length - 1) SK.i++; else { var x = skFind(SK); if (!x) { lnSay('That was the last one for now.'); return; } SK.L.push(x); SK.i++; } SK.open = true; SK.menu = false; skDraw(); }
    function skKeep() {
      var B = SK, x = B.L[B.i], z = B.q ? { par: B.q, how: 'ln' } : B.page ? { near: B.page } : { par: B.tid, quiet: B.end }, r = spPutDown([spWaitEnt({ src: x.p.src, ttl: x.p.ttl || x.p.title, w: x.p.w, h: x.p.h }, 0)], 'live', z); if (!r || !r.got.length) return; hooks.spark.mark(biKey(x.p.src), 'k'); hooks.spark.kept(x.k); skMiss = 0; skNext = Date.now() + SKG;
      if (SK !== B) return; if (B.q || skP().keep !== 'link') { skOff(); return; } B.link = r.got[0]; if (B.page) B.page.id = B.page.c ? B.page.id : r.got[0]; else if (r.tid) B.tid = r.tid; B.el.className = 'sk ln' + (B.page ? ' pg' : '');
      B.el.innerHTML = '<textarea rows="2" enterkeyhint="done" aria-label="What links them" placeholder="What links them? Leave it empty if you don\u2019t know yet."></textarea><button type="button" data-sk="done">Done</button>'; skPlace(); try { B.el.firstChild.focus({ preventScroll: true }); } catch (e) {}
    }
    function skDone() { // what links them: a card of its own right after the one that was kept
      var B = SK, t = B.el.firstChild.value.trim(), k = lnP().kind, st = k === 'sticky' || k === 'sheet' || k === 'kraft' ? k : 'card', z = B.page ? { near: B.page } : { par: B.tid, quiet: true }; SK = B.link = null; B.el.remove(); skClear(); if (t) spPutDown([1], '', z, function () { return lnBorn(st, 24, 24, null, { md: t }); });
    }
    function skWire(e) {
      var g = null; ['touchstart', 'dblclick', 'wheel'].forEach(function (k) { e.addEventListener(k, function (x) { if (k === 'touchstart' && x.touches.length > 1 || k === 'wheel' && x.ctrlKey) return; x.stopPropagation(); }, { passive: true }); });
      e.addEventListener('mousedown', function (x) { x.stopPropagation(); if (!x.target.closest('textarea')) x.preventDefault(); });
      e.addEventListener('keydown', function (x) { x.stopPropagation(); if (x.key === 'Escape') { x.preventDefault(); skBack(); } else if (x.target.tagName === 'TEXTAREA' && x.key === 'Enter' && !x.shiftKey && !x.isComposing) { x.preventDefault(); skDone(); } });
      e.addEventListener('beforeinput', function (x) { if (/^insert(LineBreak|Paragraph)$/.test(x.inputType) && !x.isComposing) { x.preventDefault(); skDone(); } });
      e.addEventListener('pointerdown', function (x) { x.stopPropagation(); if (!SK || SK.link || SK.star || !SK.L.length || x.target.closest('button') || g || x.button) return; g = { id: x.pointerId, x: x.clientX, y: x.clientY }; try { e.setPointerCapture(x.pointerId); } catch (q) {} });
      e.addEventListener('pointermove', function (x) { if (g && x.pointerId === g.id) e.style.transform = 'translate(' + (x.clientX - g.x) + 'px,' + Math.min(16, x.clientY - g.y) + 'px)'; });
      ['pointerup', 'pointercancel'].forEach(function (k) { e.addEventListener(k, function (x) { if (!g || x.pointerId !== g.id) return; var a = x.clientX - g.x, b = x.clientY - g.y; g = null; e.style.transform = ''; if (k === 'pointercancel' || !SK || SK.el !== e) return; if (b < -45 && -b > Math.abs(a)) skKeep(); else if (Math.abs(a) > 55) skStep(a < 0 ? 1 : -1); }); }); // pulled up: keep; to the left: on, to the right: back
      e.addEventListener('click', function (x) {
        x.stopPropagation(); var b = x.target.closest('[data-sk]'), k = b && b.dataset.sk; if (!k || !SK || SK.el !== e) return; if (k === 'open') { SK.open = true; skDraw(); } else if (k === 'next') skStep(1); else if (k === 'back') skStep(-1); else if (k === 'keep') skKeep(); else if (k === 'done') skDone(); else if (k === 'menu') { SK.menu = !SK.menu; SK.open = true; skDraw(); }
        else if (k === 'no') { hooks.spark.mark(biKey(SK.L[SK.i].p.src), 'n'); skNext = Date.now() + SKG; skFade(true); }
        else if (k === 'dial') { hooks.spark.set('dial:' + b.dataset.v); if (b.dataset.v === 'off') { skOff(); if (LN) biEnds(); lnSay('Sparks are off. Settings \u203a Look brings them back.'); } else skStep2(); }
        else if (k === 'out') { var p = SK.L[SK.i].p; hooks.spark.set('out:' + p.fid); lnSay('No sparks from \u201c' + p.fo + '\u201d any more.'); skStep2(); }
      });
    }
    function skStep2() { SK.L = []; SK.i = 0; SK.menu = false; var x = skFind(SK); if (!x) { skOff(); return; } SK.L = [x]; skDraw(); } // another choice: start again with it
    function skClear() { cancelAnimationFrame(skRaf); skRaf = 0; if (LN) LN.body.removeEventListener('scroll', skSoon, { capture: true }); skLast = Date.now(); }
    function skOff() { if (!SK) return false; var e = SK.el, L = SK.link; if (L) { skDone(); return true; } SK = null; e.remove(); skClear(); return true; }
    function skBack() { return SK && SK.L.length && !SK.star ? skOff() : false; } // the phone's Back, Escape
    function skFade(no) { // he goes on: it fades by itself, and the next one waits longer
      if (!SK) return; if (SK.link) { var B = SK; setTimeout(function () { if (SK === B) skOff(); }, 80); return; } var e = SK.el, ask = SK.ask; SK = null; skClear(); if (!no && !ask) { skMiss++; skNext = Date.now() + Math.min(5, skMiss) * SKG; } e.classList.add('out'); setTimeout(function () { e.remove(); }, 650);
    }
    function skSee(e) { // every touch and key: the pause starts again; a tap elsewhere (not a scroll) fades it
      var t = e.type; skLast = Date.now(); if (!SK) { skTap = null; return; } var inn = SK.el.contains(e.target); if (t === 'pointerdown') { skTap = inn ? null : { x: e.clientX, y: e.clientY, id: e.pointerId }; if (skTap && SK.page) skFade(); return; }
      if (t === 'pointerup') { var q = skTap; skTap = null; if (q && q.id === e.pointerId && Math.hypot(e.clientX - q.x, e.clientY - q.y) < 10) skFade(); } else if (t === 'pointercancel') skTap = null; else if (t === 'keydown' && !inn && !/^(Shift|Control|Alt|Meta|Tab)$/.test(e.key)) skFade();
    }
    var skEv = ['pointerdown', 'pointerup', 'pointercancel', 'keydown', 'wheel', 'input'], skT = hooks.spark ? setInterval(skTick, 2000) : 0; if (skT) skEv.forEach(function (k) { document.addEventListener(k, skSee, { capture: true, passive: true }); }); if (skT) window.addEventListener('resize', skSoon);
    function skDead() { clearInterval(skT); window.removeEventListener('resize', skSoon); skEv.forEach(function (k) { document.removeEventListener(k, skSee, { capture: true }); }); if (SK) { var e = SK.el; if (SK.link) skDone(); else { SK = null; e.remove(); } } }

    // ---- (3.109) Questions ----
    // Ask about a card, a group or words: the question is a card with a mark (rb, see QNAsk) that stays open, like a lock, until something
    // is under it (or until he says so). It is asked and answered in the place of Bring in (BI.ask, BI.qid, BI.write). On the device:
    // PREF.ask { how: three | one, look: lock | rib, done: auto | me, off: questions left out, own: his own }.
    var QIC = { ask: '<path d="M8 9a4 4 0 1 1 5.500 3.700c-1 .5-1.500 1.100-1.500 2.300M12 19v.01"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>', ai: '<path d="M5 5h14v10h-7l-4 4v-4H5zM9 10h.01M12 10h.01M15 10h.01"/>' };
    var qAt = 0, qWas = {}, qPg = 0, QA = null;
    function qP() { return Object.assign({ how: 'three', look: 'lock', done: 'auto', off: [], own: [] }, hooks.ask ? hooks.ask.pref() : null); }
    function qIs(n) { return !!(n && n.rb && n.rb.k === 'q'); }
    function qAll() { var T = biM(lnModel); if (T.q === undefined) T.q = window.QNAsk.of(ink, boxes, links); return T.q; }
    function qAny() { return !!(hooks.ask && qAll()); }
    function qOpen(id) { var Q = id && qAll(); return !!Q && window.QNAsk.open(Q[id], qP().done); }
    function qNext(tid) { // the open question a spark looks for: the card in hand, else one of the group; every other time, so the group gets its own too
      var id = lnCur(), L = (lnModel().kids[tid || LN_TOP] || []).map(function (k) { return k.id; }).filter(qOpen); if (qOpen(id)) return id; qNext.n = !qNext.n; return L.length && qNext.n ? L[0] : null;
    }
    function qPlain(t) { return String(t || '').replace(/\[\u21a9[^\]]*\]\([^)]*\)/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, '').replace(/&(lt|gt|quot|nbsp|#39);/g, function (m, k) { return { lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" }[k]; }).replace(/&amp;/g, '&').replace(/\\([!-\/:-@\[-`{-~])/g, '$1').replace(/^\s*#{1,6}\s+/gm, '').replace(/\*\*|~~|==/g, '').replace(/\n{3,}/g, '\n\n').trim(); }
    function qSub(id) { // the cards a question asks about
      var T = biM(lnModel), n = T.N[id], u = (T.ups[id] || [])[0], p = u && u.id !== LN_TOP ? u.id : null; if (!qIs(n)) return [id]; if (n.rb.a !== 'g') return p ? [p] : []; return (T.kids[p || LN_TOP] || []).map(function (k) { return k.id; }).filter(function (x) { return x !== id && x !== LN_DRAW && !qIs(T.N[x]); }).slice(0, 60);
    }
    function qSay(n) { if (n.b) return qPlain(bw(n.b)); var q = lnNoteOf(n); return q && q.words ? qPlain(String(q.html || '').replace(/<\/(p|h\d|li)>/g, '\n')) : lnTitle(n); }
    function qTexts(id) { var T = lnModel(); return [id].concat(qSub(id)).map(function (x) { return qSay(T.N[x]); }); }
    function qAbout(a, nm) { return a.a === 'w' ? '\u201c' + a.t + '\u201d' : a.a === 'g' ? 'the cards of ' + nm : nm; }
    // what is offered: questions from different angles, in turn
    function qSet() { var P = qP(); return window.QNAsk.Q.map(function (q, i) { return { k: 's' + i, a: q[0], c: q[1], g: q[2], w: q[3] }; }).concat((P.own || []).map(function (t) { return { k: 'o' + t, a: 'My own', c: t, g: t, w: t }; })).filter(function (q) { return (P.off || []).indexOf(q.k) < 0; }); }
    function qOffer() {
      var B = BI, L = qSet(), n = L.length, one = qP().how === 'one', e = B.el.querySelector('.bi-qs'), i, h = '', m = one ? Math.min(1, n) : Math.min(3, n); B.at = n ? (B.at % n + n) % n : 0;
      for (i = 0; i < m; i++) { var q = L[(B.at + i) % n], t = (B.ask.a === 'w' ? q.w : q[B.ask.a]).replace('*', function () { return '\u201c' + B.ask.t + '\u201d'; }); h += '<button type="button" class="bi-q' + (one ? ' one' : '') + '" data-bi="qq" data-q="' + lnEsc(t) + '"><small>' + lnEsc(q.a) + '</small>' + lnEsc(t) + '</button>'; }
      if (one && n > 1) h += '<div class="bi-tn"><button type="button" data-bi="others" data-v="-1" aria-label="The question before">' + lnSvg('<path d="M14.500 5.500L8 12l6.500 6.500"/>', 22) + '</button><span>' + (B.at + 1) + ' of ' + n + '</span><button type="button" data-bi="others" data-v="1" aria-label="Another question">' + lnSvg('<path d="M9.500 5.500L16 12l-6.500 6.500"/>', 22) + '</button></div>';
      else if (!one && n > 3) h += '<button type="button" class="bi-ot" data-bi="others" data-v="3">Other questions</button>';
      e.innerHTML = h;
    }
    function qKeep(t) { // the question becomes a card, and is in hand
      var B = BI, rb = { k: 'q', a: B.ask.a }, r; if (B.ask.a === 'w') rb.t = B.ask.t; r = spPutDown([1], '', biZ(B), function () { var id = lnBorn('card', 24, 24, null, { md: t, h: 110 }); eng.linSet(id, { rb: rb }); return id; }); if (!r || !r.got.length) return;
      qAt = B.at + (qP().how === 'one' ? 1 : 3); if (BI === B) biOff(); var id = r.got[0]; if (!LN) { qLook(r.got); lnSay('The question stays open until something is under it. Pick it and tap Ask to answer.'); return; }
      var k = r.tid ? LN.path.indexOf(r.tid) : -1, p = !r.tid ? [] : k >= 0 ? LN.path.slice(0, k + 1) : lnPathTo(r.tid); lnGo(p.concat(id));
    }
    function qDone() { // the question has its answer: the place closes, and the question is in sight (unless it gathers more)
      if (!BI || !BI.qid || !BI.write && qP().done === 'me') return false; var put = BI.put; biOff(); if (LN) { LN.old = true; lnGo(LN.path.slice()); } else qLook(put); return true;
    }
    function qLook(ids) { // on the page: what has come is in the middle, now that the sheet is gone
      var T = biM(lnModel), r = null; (ids || []).forEach(function (id) { if (T.N[id]) r = lnBoth(r, T.N[id].r); }); var l = innerWidth < 700 ? 90 / view.z : 0; if (r) spCentre({ x: r.x - l, y: r.y, w: r.w + l, h: Math.min(r.h, 500) }); // (clear of the tools on a phone)
    }
    function qWords(bid, t) { // a question about a few words of this text
      t = String(t || '').replace(/\s+/g, ' ').replace(/^[\s.,;:!?\u2026)\]-]+|[\s.,;:!?\u2026(\[-]+$/g, ''); if (!t) return; if (t.length > 90) t = t.slice(0, 89).replace(/\s\S*$/, '') + '\u2026'; var T = biM(lnModel), id = T.tb[bid] || bid; if (!T.N[id]) return;
      if (LN) { lnEditEnd(true); biOpen({ tid: id, ask: { a: 'w', t: t } }); } else biOpen({ page: biPg({ boxes: [bid], items: [] }), ask: { a: 'w', t: t } });
    }
    function qTyped() { // the words picked while typing (the small text menu)
      if (!active || !editors[active.box.id]) return; var b = active.box, ed = active.ed, s = ed.state.selection, t = ed.state.doc.textBetween(s.from, s.to, ' ', ' '); ed.view.dom.blur(); flushText(b.id); qWords(b.id, t);
    }
    function qPage(P) { // the button in the row of what is picked: an open question is answered, anything else is asked about
      var pg = biPg(P), n = pg && biM(lnModel).N[pg.id], many = P.boxes.length + P.items.length > 1; if (!n) { lnSay('Pick a card or an artboard first.'); return; } if (qOpen(pg.id)) { biOpen({ page: pg, qid: pg.id }); return; }
      if (many || n.k === 'ab') { if (n.k !== 'ab') pg.c = n.c || null; biOpen({ page: pg, ask: { a: 'g' } }); } else biOpen({ page: pg, ask: { a: 'c' } });
    }
    // how it looks: in Nest and on the page
    function qDress(c, n, id) {
      if (!/^(q|ai|r)$/.test(n.rb.k)) return; c.classList.add('rb-c0'); if (rbP().look === 'tab' && !(qIs(n) && qP().look !== 'rib')) c.classList.add('rb-tab'); var o = qIs(n) && qOpen(id), w = qWas[id]; if (qIs(n)) { c.classList.add('qq', qP().look === 'rib' ? 'q-rib' : 'q-lock'); if (!o) c.classList.add('ans'); if (w && w.o && !o) w.t = Date.now(); qWas[id] = { o: o, t: !o && w && w.t || 0 }; if (Date.now() - qWas[id].t < 900) c.classList.add('turn'); }
      c.insertAdjacentHTML('beforeend', rbRib(n.rb, o, true));
    }
    function qFoot(c, n, id) {
      if (!qIs(n)) return; var o = qOpen(id), me = qP().done === 'me', b = function (a, ic, t, x) { return '<button type="button" class="lin-b' + (x || '') + '" data-ln="' + a + '">' + lnSvg(ic, 18) + t + '</button>'; };
      if (n.rb.a === 'w' && n.rb.t) el('div', 'q-ab', c).textContent = 'About \u201c' + n.rb.t + '\u201d'; if (LN && LN.sel) return;
      var h = o ? b('qwrite', LNI.pen, 'Write') + b('qfind', BIC, 'Find') + b('qai', QIC.ai, 'AI') : ''; if (o && me && (qAll()[id] || {}).kid) h += b('qok', QIC.key, 'It is answered', ' wd'); if (!o && n.rb.ok) h += b('qok', QIC.lock, 'Open it again', ' wd'); if (h) el('div', 'q-bt', c).innerHTML = h;
    }
    function qDo(a, c, path) {
      var id = c && c.dataset.n; if (!id) return; if (a === 'qok') { lnEditEnd(true); var rb = Object.assign({}, lnModel().N[id].rb); if (rb.ok) delete rb.ok; else rb.ok = 1; eng.linSet(id, { rb: rb }); LN.M = null; changed('ink'); record(); layout(); return; }
      var st = lnStayOf(c); lnEditEnd(true); if (LN.path.join('/') !== path.join('/')) lnGo(path, st); else if (LN.idle) lnTake(st); if (a === 'qai') qaOpen(id, null); else biOpen({ tid: id, qid: id, write: a === 'qwrite' });
    }
    function qMarks() { // on the page: on the card's upper edge, so that nothing moves
      var M1 = {}, A1 = [], any = false; ink.forEach(function (l) { (l._ab || []).forEach(function (a) { if (a.rb && /^(q|ai|r)$/.test(a.rb.k)) { if (a.tb) M1[a.tb] = a; else A1.push(a); any = true; } }); }); if (!any && !qPg && !rbHad) return; qPg = 0; var Q = any && window.QNAsk.of(ink, boxes, links), P = qP(), kid = any ? rbKids() : {}; rbZ = []; rbHad = any;
      function put(x, a, el0) {
        var q = a.rb.k === 'q', o = q && !!Q && window.QNAsk.open(Q[a.id], P.done), h = rbRib(a.rb, o, false), k = 'q-pg' + (el0 ? '' : ' rb-ab') + (q ? P.look === 'rib' ? ' q-rib' : ' q-lock' : '') + (o || a.rb.k === 'r' ? '' : ' ans') + (RF && QR.key(a.rb) === RF.key ? ' hit' : '');
        if (!x) x = el('div', k, el0 || stage); if (x._k0 !== k) { x._k0 = k; x.className = k; x._c = null; } if (x._h !== h) { x._h = h; x.innerHTML = h; } x.dataset.id = a.id; rbZ.push({ el: x, w: a.w || 1, own: !!kid[a.id] }); return x;
      }
      boxes.forEach(function (b) { var e = editors[b.id], a = M1[b.id], x; if (!e) return; x = e.el.querySelector(':scope > .q-pg'); var ht = !!(RF && a && QR.key(a.rb) === RF.key); if (!!e.rbH !== ht) { e.rbH = ht; e.el.classList.toggle('rb-hit', ht); } if (!a) { if (x) x.remove(); return; } qPg++; put(x, a, e.el); });
      var seen = {}; A1.forEach(function (a) { var r = a, x = rbA[a.id] = put(rbA[a.id], a, null); seen[a.id] = 1; rbAt2(x, r); });
      Object.keys(rbA).forEach(function (id) { if (!seen[id]) { rbA[id].remove(); delete rbA[id]; } }); rbZoom();
    }
    // every open question, here and in other notes
    function qList() {
      var T = lnModel(), Q = qAll() || {}, here = Object.keys(Q).filter(function (id) { return T.N[id] && qOpen(id); }), far = hooks.ask ? hooks.ask.list(qP().done) : [], h = '<b class="tt">Still open in this note</b>';
      h += here.map(function (id, i) { var u = T.ups[id][0]; return '<button type="button" class="q-li" data-v="h:' + i + '">' + lnSvg(QIC.lock, 18) + '<span>' + lnEsc(lnCut(T.N[id], 90)) + '<small>' + lnEsc(lnCut(u && u.id !== LN_TOP ? T.N[u.id] : null, 50)) + '</small></span></button>'; }).join('') || '<p class="q-no">None. Ask on a card asks the first one.</p>';
      if (far.length) h += '<b class="tt">In other notes</b>' + far.slice(0, 80).map(function (q, i) { return '<button type="button" class="q-li" data-v="f:' + i + '">' + lnSvg(QIC.lock, 18) + '<span>' + lnEsc(q.t) + '<small>' + lnEsc(q.note) + '</small></span></button>'; }).join('') + (far.length > 80 ? '<p class="q-no">and ' + (far.length - 80) + ' more</p>' : '');
      lnPop(h, function (v) { lnPopEnd(); var i = +v.slice(2); if (v[0] === 'h') lnGo(lnPathTo(here[i])); else hooks.linOpen(far[i].src); }, 'tree q-pop');
    }
    // To any AI app and back, by copying: he sees exactly what goes out, and nothing is sent by the app itself.
    function qaText(id) {
      var T = biM(lnModel), n = T.N[id], L = qSub(id).map(function (x) { return qSay(T.N[x]); }).filter(Boolean), nt = String(note.title || '').trim(), s = L.length > 1 ? L.map(function (t) { return '- ' + t.replace(/([^.:?!])\s*\n\s*/, '$1: ').replace(/\s*\n\s*/g, ' '); }).join('\n') : L[0] || ''; if (s.length > 8000) s = s.slice(0, 8000) + '\u2026';
      return (nt ? 'I am working on a note called \u201c' + nt + '\u201d.\n\n' : '') + (s ? s + '\n\n' : '') + 'My question' + (n.rb.a === 'w' && n.rb.t ? ' about \u201c' + n.rb.t + '\u201d' : '') + ': ' + qSay(n) + '\n\nGive me three short answers from different angles. For each, a short title and one or two sentences. Disagree with me where you should.';
    }
    function qaParts(t) { // the reply, in pieces: what stands apart, or is a point of its own
      var L = String(t || '').replace(/\r/g, '').split(/\n[ \t]*\n+|\n(?=(?:\d+[.)]|[-*\u2022]|#{1,6})\s)/), out = [], hd = ''; L.forEach(function (p) {
        p = p.replace(/^\s*(?:-{3,}|\*{3,})\s*$/gm, '').trim(); if (!p) return; var head = /^#{1,6}\s+[^\n]+$/.test(p) || /^\*\*[^*\n]{2,80}\*\*:?$/.test(p); p = p.replace(/^(?:#{1,6}|\d+[.)]|[-*\u2022])\s+/, ''); var one = p.replace(/\*\*|__/g, '').replace(/:\s*$/, '').trim(); if (head) { if (hd) out.push({ t: hd, x: '' }); hd = one; return; }
        var m = /^\*\*([^*\n]{2,90}?)[:.]?\*\*[:.]?\s*(?:[\u2013\u2014-]\s+)?([\s\S]+)$/.exec(p) || /^([^:.?!\n]{3,60}):\s+([\s\S]+)$/.exec(p) || /^([^\n]{3,80})\n([\s\S]+)$/.exec(p); if (hd) { out.push({ t: hd, x: p }); hd = ''; } else out.push(m ? { t: m[1].replace(/\*\*|__/g, '').trim(), x: m[2].trim() } : { t: '', x: p });
      }); if (hd) out.push({ t: hd, x: '' }); return out.slice(0, 40).map(function (q, i, a) { q.on = !(a.length > 1 && !q.t && (i === 0 || i === a.length - 1) && /[:?]$/.test(q.x)); return q; }); // (“Here are three thoughts:” and “Shall I go on?” stay behind)
    }
    function qaOpen(id, pg) {
      skOff(); biOff(); qaOff(); var n = biM(lnModel).N[id]; if (!n) return; var e = el('div', 'bi bi-sh qa', document.body); QA = { id: id, pg: pg || null, el: e, L: [], pr: 0 }; if (LN && lnWide()) { QA.pr = 416; LN.old = true; lnRender(true); } e.style.right = lnWide() ? 12 + (SP && SP.pr || 0) + 'px' : ''; e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'Ask an AI app');
      e.innerHTML = '<div class="bi-hd"><b>Ask any AI app<small>' + lnEsc(lnCut(n, 60)) + '</small></b><button type="button" class="x" data-qa="x" aria-label="Close" title="Close">' + lnSvg(SPIC.out, 20) + '</button></div><div class="qa-in"><b class="tt">This goes out when you paste it there, and nothing else</b><textarea class="qa-o" rows="7" aria-label="What goes out; you can change it"></textarea><button type="button" class="k" data-qa="copy">Copy it</button><b class="tt">Then bring the reply back</b><textarea class="qa-r" rows="3" aria-label="The reply" placeholder="Paste the reply here"></textarea><div class="qa-p"></div></div><div class="qa-f"><button type="button" class="k" data-qa="put" disabled>Put it under the question</button></div>';
      e.querySelector('.qa-o').value = qaText(id); ['pointerdown', 'mousedown', 'touchstart', 'dblclick', 'wheel'].forEach(function (k) { e.addEventListener(k, function (x) { x.stopPropagation(); }, { passive: true }); });
      e.addEventListener('keydown', function (x) { x.stopPropagation(); if (x.key === 'Escape') { x.preventDefault(); qaOff(); } });
      e.querySelector('.qa-r').addEventListener('input', function () { QA.L = qaParts(this.value); qaDraw(); });
      e.addEventListener('click', function (x) {
        x.stopPropagation(); var b = x.target.closest('[data-qa]'), k = b && b.dataset.qa; if (!k || !QA) return; if (k === 'x') qaOff(); else if (k === 'tick') { var q = QA.L[+b.dataset.i]; q.on = !q.on; qaDraw(); } else if (k === 'put') qaPut();
        else { var o = e.querySelector('.qa-o'), ok = function () { b.textContent = 'Copied. Paste it in your AI app'; }, no = function () { o.focus(); o.select(); try { if (document.execCommand('copy')) { ok(); return; } } catch (z) {} b.textContent = 'Picked: copy it with the phone\u2019s menu'; }; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(o.value).then(ok, no); else no(); }
      });
    }
    function qaDraw() {
      var n = 0; QA.el.querySelector('.qa-p').innerHTML = QA.L.map(function (q, i) { if (q.on) n++; return '<button type="button" data-qa="tick" data-i="' + i + '" role="checkbox" aria-checked="' + q.on + '"><i>' + (q.on ? lnSvg(LNI.ok, 16) : '') + '</i><span>' + (q.t ? '<b>' + lnEsc(q.t) + '</b>' : '') + lnEsc(q.x.replace(/\*\*|__/g, '')) + '</span></button>'; }).join('');
      var b = QA.el.querySelector('[data-qa=put]'); b.disabled = !n; b.textContent = n > 1 ? 'Put ' + n + ' cards under the question' : 'Put it under the question';
    }
    function qaPut() { // each piece a card of its own, all in one step
      var B = QA, L = B.L.filter(function (q) { return q.on; }), i = 0, safe = function (t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }; if (!L.length) return;
      var r = spPutDown(L, '', B.pg ? { under: B.id, near: B.pg, how: 'ln' } : { par: B.id, how: 'ln' }, function () { var q = L[i++], id = lnBorn('card', 24, 24, null, { md: (q.t ? '### ' + safe(q.t) + (q.x ? '\n\n' : '') : '') + safe(q.x), h: 110 }); eng.linSet(id, { rb: { k: 'ai' } }); return id; }); if (r && r.got.length) { qaOff(); if (!LN) qLook(r.got.slice(0, 1)); }
    }
    function qaOff() { if (!QA) return false; var e = QA.el, pr = QA.pr; QA = null; e.remove(); if (LN && pr) { LN.old = true; lnRender(); } return true; }

    // ---- (3.110) Ribbons ----
    // A ribbon on paper or an artboard says what it is for, or is a title that stays readable far out (rb, see QNRib). Drawn by rbRib, in Nest
    // (qDress) and on the page (qMarks, rbZoom keeps it readable). Put on by + Ribbon on the card in hand (rbOpen: RE) or like a stamp
    // (RS: { rb, null takes off }), found in their place (RF: { key, L, at }) or in a list. On the device: PREF.rib { how: card | stamp,
    // look: band | tab, see: place | list, own: his own ribbons, and ready ones he changed, the newest first }.
    var RIC = { rib: '<path d="M6 4h12v16l-6-4-6 4z"/>', idea: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.6.500 1 1.200 1 2.100h5c0-.9.400-1.600 1-2.100A6 6 0 0 0 12 3z"/>', src: '<path d="M5 5.500C8 4 10 4.500 12 6c2-1.500 4-2 7-.5V19c-3-1.500-5-1-7 .5-2-1.500-4-2-7-.5zM12 6v13.500"/>', todo: '<rect x="5" y="5" width="14" height="14" rx="3"/>', tick: '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M8.500 12l2.500 2.500 5-5.500"/>', dec: '<path d="M6 21V4M6 5h12l-3 4 3 4H6"/>', mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', fw: '<path d="M10 6l6 6-6 6"/>', bk: '<path d="M14 6l-6 6 6 6"/>', find: '<circle cx="11" cy="11" r="6"/><path d="M15.500 15.500L20 20"/>', many: '<rect x="4" y="4" width="12" height="12" rx="2"/><path d="M20 9v9a2 2 0 0 1-2 2H9"/>', none: '<path d="M6 4h12v16l-6-4-6 4zM4 20L20 4"/>' };
    RIC.lock = QIC.lock; RIC.key = QIC.key; RIC.ai = QIC.ai;
    var QR = window.QNRib, RE = null, RS = null, RF = null, RB_ID = 'rb~', rbA = {}, rbZ = [], rbZT = 0, rbHad = false;
    function rbP(v) { return Object.assign({ how: 'card', look: 'band', see: 'place', own: [] }, hooks.rib ? hooks.rib.pref(v) : null); }
    function rbCan(n) { return !!(hooks.rib && n && (n.k === 'paper' || n.k === 'ab')); }
    function rbAny() { return !!hooks.rib && ink.some(function (l) { return (l._ab || []).some(function (a) { return a.rb && a.rb.k === 'r'; }); }); }
    function rbList() { var o = rbP().own || [], K = {}; o.forEach(function (r) { K[QR.key(r)] = r; }); return QR.SET.map(function (r) { var k = QR.key(r), x = K[k]; delete K[k]; return x && r.k !== 'q' ? x : r; }).concat(o.filter(function (r) { return K[QR.key(r)] === r; })); }
    function rbKeep(rb) { // his own words, or a ready one in another look: offered again the next time
      var k = QR.key(rb), d = QR.SET.filter(function (r) { return QR.key(r) === k; })[0], o = (rbP().own || []).filter(function (r) { return QR.key(r) !== k; }), q = { k: 'r', w: rb.w, c: rb.c }; if (rb.i === 'mic' || d && d.k === 'q') return; if (rb.i) q.i = rb.i; if (rb.ta) q.ta = rb.ta;
      if (!d || d.c !== q.c || d.w !== q.w || q.ta) o.unshift(q); rbP({ own: o.slice(0, 24) });
    }
    function rbRib(rb, open, nest) { // one ribbon; of a question with the lock look: its lock
      var q = rb.k === 'q', ai = rb.k === 'ai', c = QR.colour(rb), sg = q ? open ? 'lock' : 'key' : ai ? 'ai' : rb.i === 'todo' && rb.ok ? 'tick' : RIC[rb.i] ? rb.i : '', at = nest ? ' role="button" tabindex="0" data-ln="rib"' : '';
      if (q && qP().look !== 'rib') return '<div class="q-bd"' + (nest ? ' data-ln="rib"' : '') + '>' + lnSvg(QIC[sg], 17) + '</div>';
      return '<div class="q-rb rib' + (rbP().look === 'tab' ? ' tab' : '') + (rb.ok && !q ? ' ok' : '') + (ai ? ' ai' : '') + '"' + at + (q || ai ? '' : ' style="--r:' + c + ';--ri:' + QR.on(c) + '"') + '>' + (sg ? sg === 'todo' || sg === 'tick' ? '<i data-ln="ribok" role="checkbox" aria-label="Done" aria-checked="' + !!rb.ok + '">' + lnSvg(RIC[sg], 17) + '</i>' : lnSvg(RIC[sg], 15) : '') + '<span' + (rb.ta ? ' style="text-align:' + (TAN[rb.ta] || 'left') + '"' : '') + '>' + (q ? open ? 'Open question' : 'Question, answered' : ai ? 'From an AI app' : nest ? QR.clean(rb.w) : QR.clean(rb.w).replace(/font-size: ([\d.]+)px/g, function (m, s) { return 'font-size: ' + (Math.min(20, s) / 13).toFixed(3) + 'em'; })) + '</span></div>';
    }
    function rbFocus(c, n) { if (RF) c.classList.add(n && n.rb && QR.key(n.rb) === RF.key ? 'rb-hit' : 'rb-dim'); }
    // On the page a ribbon keeps its size on the screen when the page gets smaller. Too narrow for words: those of cards with something
    // on or under them keep them, the others show their sign, and very far out nothing. Only when the page rests (a pinch stays smooth),
    // and by the size of its letters alone: everything in a ribbon is in em (a transform on each of 300 halved the frames of a zoom).
    function rbZoom() {
      clearTimeout(rbZT); if (!rbZ.length) return; if (LF || gest) { rbZT = setTimeout(rbZoom, 160); return; } var z = view.z, k = String(z < 1 ? +(1 / z).toFixed(3) : 1);
      rbZ.forEach(function (q) { var s = q.w * z, c = (s < 92 ? ' sm' : '') + (s < 30 ? ' xs' : '') + (q.own ? ' own' : ''); var r = q.el.firstChild; if (q.el._k !== k || r._k !== k) { q.el._k = r._k = k; if (r.classList.contains('q-rb')) r.style.fontSize = 13 * k + 'px'; } if (RF) q.el.style.setProperty('--rk', k); if (q.el._c !== c) { q.el._c = c; ['sm', 'xs', 'own'].forEach(function (x) { q.el.classList.toggle(x, c.indexOf(x) > 0); }); } });
    }
    function rbAt2(x, r) { var k = x && [r.x, r.y, r.w, r.h].join(); if (!x || x._at === k) return; x._at = k; x.style.left = r.x + M + 'px'; x.style.top = r.y + M + 'px'; x.style.width = r.w + 'px'; x.style.height = r.h + 'px'; }
    function rbUp(a) { return a.rb && !(a.rb.k === 'q' && qP().look !== 'rib') ? 24 * Math.max(1, 1 / Math.max(0.02, LF ? LF.z : view.z)) : 0; } // how far the name over it steps up
    function rbKids() { var K = {}, tb = {}; ink.forEach(function (l) { (l._ab || []).forEach(function (a) { if (a.tb) tb[a.tb] = a.id; if (a.p) K[a.p] = 1; }); }); boxes.forEach(function (b) { if (b.ab) K[b.ab] = 1; }); links.forEach(function (l) { if (l.e !== '') K[tb[l.a] || l.a] = 1; }); return K; }
    function rbSet(ids, rb) { // on these cards; null: taken off. One step for Undo
      var T = biM(lnModel), lk = false, L = ids.filter(function (id) { var n = T.N[id]; if (n && n.lock) lk = true; return rbCan(n) && !n.lock; });
      if (!L.length) { lnSay(lk ? 'This card is locked: tap its lock first.' : 'A ribbon goes on paper and on artboards. Make this a card first.'); return false; }
      flushAll(); L.forEach(function (id) { eng.linSet(id, { rb: rb ? JSON.parse(JSON.stringify(rb)) : null }); }); rbDone(); return true;
    }
    function rbDone() { if (LN) LN.M = null; changed('ink'); record(); layout(); eng.drawUi(); if (RF) rfAgain(); }
    function rbOk(id) { var n = biM(lnModel).N[id]; if (!n || !n.rb) return; if (n.lock) { lnSay('This card is locked: tap its lock first.'); return; } var rb = Object.assign({}, n.rb); if (rb.ok) delete rb.ok; else rb.ok = 1; rbSet([id], rb); }
    function rbIds(P) { // what is picked on the page: the cards among it
      if (P.ab) return [P.ab]; var T = biM(lnModel); return P.boxes.map(function (b) { return T.tb[b] || b; }).concat(P.items.map(function (i) { return i.id; })).filter(function (id, i, a) { return a.indexOf(id) === i; });
    }
    function rbPage(P) { // the button in the row of what is picked, or in an artboard's bar
      var ids = rbIds(P), T = biM(lnModel), L = ids.filter(function (id) { return rbCan(T.N[id]); }), R = null; if (!L.length) { rbSet(ids, null); return; } if (rbP().how === 'stamp' && !T.N[L[0]].rb) { rsOn(); return; }
      L.forEach(function (id) { R = lnBoth(R, T.N[id].r); }); rbOpen(L, rbRect(R));
    }
    function rbRect(r) { var h = hostRect(), a = toScreen(r.x + M, r.y + M), b = toScreen(r.x + r.w + M, r.y + M); return { left: h.left + Math.min(a[0], b[0]), right: h.left + Math.max(a[0], b[0]), top: h.top + Math.min(a[1], b[1]) - 28, bottom: h.top + Math.min(a[1], b[1]) }; }
    // The choices, and the words of the ribbon in a real editor with the whole formatting bar. What was changed goes on when it closes.
    function rbOpen(ids, r) { // ids null: for the stamp
      rbShut(true); rbPopEnd(); skOff(); if (LN) { lnEditEnd(true); lnPopEnd(); } var T = biM(lnModel), n = ids && T.N[ids[0]], was = n && n.rb || null, mine = was && was.k === 'r' ? was : null, au = n && n.b && auList(n.b)[0];
      var L = rbList(), e = el('div', 'rb-pop rb-ch', document.body); if (au) L.push({ k: 'r', w: 'Voice note' + (au.s ? ', ' + Math.floor(au.s / 60) + ':' + ('0' + Math.floor(au.s % 60)).slice(-2) : ''), c: QR.COL[5], i: 'mic' });
      RE = { el: e, ids: ids, r: r, L: L, c: mine ? QR.colour(mine) : QR.COL[4], i: mine && mine.i || '', was: mine, dirty: false, ed: null }; e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'Ribbon');
      e.innerHTML = '<div class="rb-hd"><b>' + (ids && ids.length > 1 ? 'Ribbon on ' + ids.length + ' cards' : 'Ribbon') + '</b><button type="button" data-rk="x" aria-label="Close" title="Close">' + lnSvg(LNI.x, 18) + '</button></div>' + (ids ? '<div class="rb-g">' + L.map(function (q, i) { return rbChip(q, 'data-rk="c" data-i="' + i + '"', was && QR.key(was) === QR.key(q)); }).join('') + '</div>' : '') +
        '<b class="tt">' + (mine ? 'Its words' : 'Your own words') + '</b><div class="rb-wl"><div class="rb-w"></div><button type="button" class="p" data-rk="ok">' + (ids ? mine ? 'Done' : 'Put it on' : 'Use it') + '</button></div><div class="rb-cs">' + QR.COL.map(function (c) { return '<button type="button" data-rk="col" data-c="' + c + '" aria-label="Colour ' + c + '"><i style="background:' + c + '"></i></button>'; }).join('') + '<button type="button" data-rk="any" aria-label="Any colour (opens Colours)" title="Any colour"><i class="any"></i></button></div>' +
        (ids ? '<div class="rb-ft">' + (was ? '<button type="button" data-rk="off">' + lnSvg(RIC.none, 17) + 'Take it off</button><button type="button" data-rk="all">' + lnSvg(RIC.find, 17) + 'Find all like it</button>' : '') + '<button type="button" data-rk="stamp">' + lnSvg(RIC.many, 17) + 'Put on many cards</button></div>' : '');
      var w = e.querySelector('.rb-w'), ed = RE.ed = LIB().makeEditor(el('div', 'ed', w), mine ? '<p' + (mine.ta ? ' style="text-align: ' + (TAN[mine.ta] || 'left') + '"' : '') + '>' + QR.clean(mine.w) + '</p>' : '', { placeholder: 'A purpose, or a title', onUpdate: function () { if (RE && RE.ed) { RE.dirty = true; rbPlace(); } },
        onFocus: function () { if (!RE || !RE.ed) return; active = { box: RE.b, ed: RE.ed }; editors[RB_ID] = { el: w, ed: RE.ed, keep: [] }; document.body.classList.add('rb-ty'); e.classList.add('typ'); hooks.focus(RE.ed); rbPlace(); setTimeout(rbPlace, 350); },
        onBlur: function () { setTimeout(function () { if (!RE || RE.el !== e) return; var a = document.activeElement; if (!w.contains(a) && !(a && a.closest && a.closest('#pop, .tl-colpop'))) { rbTyEnd(); e.classList.remove('typ'); rbPlace(); } }, 160); },
        onSelectionUpdate: function () { if (RE && RE.ed) hooks.selection(RE.ed); }, onTransaction: function () { if (RE && RE.ed) hooks.selection(RE.ed); } });
      RE.b = { id: RB_ID, x: 0, y: 0, w: 200, md: '' }; RE.first = mine ? ed.getHTML() : ''; RE.dirty = false; rbCol(RE.c, true);
      w.addEventListener('keydown', function (x) { x.stopPropagation(); if (x.key === 'Enter' && !x.isComposing) { x.preventDefault(); rbShut(true); } else if (x.key === 'Escape') { x.preventDefault(); rbShut(false); } }, true);
      e.addEventListener('pointerdown', function (x) { if (x.target.closest('button')) x.preventDefault(); }); e.addEventListener('click', rbDo); ['touchstart', 'wheel', 'dblclick'].forEach(function (k) { e.addEventListener(k, function (x) { x.stopPropagation(); }, { passive: true }); });
      RE.away = function (x) { if (!RE || e.contains(x.target) || x.target.closest && x.target.closest('#fmtBar, #pop, .tl-colpop, .txt-menu, .sheet-back, .shelf, #tools')) return; rbShut(true); }; RE.key = function (x) { if (x.key === 'Escape' && !x.defaultPrevented) { x.preventDefault(); x.stopPropagation(); rbShut(false); } };
      setTimeout(function () { if (RE && RE.el === e) { document.addEventListener('pointerdown', RE.away, true); document.addEventListener('keydown', RE.key); } }, 0); if (window.visualViewport) visualViewport.addEventListener('resize', rbPlace); rbPlace(); if (!ids) ed.view.dom.focus({ preventScroll: true });
    }
    function rbChip(q, at, on) { var c = QR.colour(q), i = q.k === 'q' ? 'lock' : q.k === 'ai' ? 'ai' : q.i; return '<button type="button" class="rb-c" ' + at + ' aria-pressed="' + !!on + '" style="--r:' + c + ';--ri:' + QR.on(c) + '">' + (RIC[i] ? lnSvg(RIC[i], 17) : '') + '<span>' + (q.k === 'r' ? QR.clean(q.w) : QR.word(q)) + '</span></button>'; }
    function rbTyEnd() { if (active && active.box.id === RB_ID) active = null; delete editors[RB_ID]; document.body.classList.remove('rb-ty'); if (RE && RE.ed && hooks.blur) hooks.blur(RE.ed); setTimeout(function () { if (LN && LN.el && !LN.E) lnFootPut(); }, 260); } // (the buttons at the bottom come down again)
    function rbCol(c, quiet) { if (!RE) return; RE.c = QR.colour({ k: 'r', c: c }); var w = RE.el.querySelector('.rb-w'); w.style.setProperty('--r', RE.c); w.style.setProperty('--ri', QR.on(RE.c)); if (!quiet) RE.dirty = true; var k = false; [].forEach.call(RE.el.querySelectorAll('.rb-cs [data-c]'), function (b) { var on = b.dataset.c === RE.c; if (on) k = true; b.setAttribute('aria-pressed', on); }); var a = RE.el.querySelector('[data-rk=any]'); a.setAttribute('aria-pressed', !k); a.firstChild.style.background = k ? '' : RE.c; }
    function rbPlace() { // by the card, above the keyboard and the formatting bar
      if (!RE) return; var e = RE.el, vv = window.visualViewport, lo = vv ? vv.offsetTop + vv.height : innerHeight, fb = document.getElementById('fmtBar'), fr = e.classList.contains('typ') && fb && fb.offsetHeight ? fb.getBoundingClientRect().top : lo; lo = Math.min(lo, fr) - 8; e.style.maxHeight = Math.max(120, lo - 8) + 'px';
      var w = e.offsetWidth, h = e.offsetHeight, r = RE.r, y = r.bottom + 8; if (y + h > lo) y = r.top - h - 8 >= 8 && !e.classList.contains('typ') ? r.top - h - 8 : lo - h; e.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left))) + 'px'; e.style.top = Math.round(Math.max(8, y)) + 'px';
    }
    function rbNow() { // the ribbon as it is being written; null: no words
      var h = RE.ed.getHTML(), w = QR.clean(h), ta = taOf(RE.ed), rb; if (!QR.plain(w)) return null; if (QR.plain(w).length > 160) w = QR.clean(QR.plain(w).slice(0, 160).replace(/&/g, '&amp;').replace(/</g, '&lt;')); rb = { k: 'r', w: w, c: RE.c }; if (RE.i) rb.i = RE.i; if (typeof ta === 'string' && ta !== 'j') rb.ta = ta; if (RE.was && RE.was.ok) rb.ok = 1; return rb;
    }
    function rbShut(keep) { // keep: what was changed goes on
      if (!RE) return false; var q = RE, rb = keep && q.dirty ? rbNow() : null; rbTyEnd(); RE = null; document.removeEventListener('pointerdown', q.away, true); document.removeEventListener('keydown', q.key); if (window.visualViewport) visualViewport.removeEventListener('resize', rbPlace); var cp = document.querySelector('.tl-colpop'); if (cp && cp._k === 'rib') cp.remove(); var d = document.activeElement; if (d && q.el.contains(d)) d.blur(); try { q.ed.destroy(); } catch (x) {} q.el.remove();
      if (rb && !(q.was && JSON.stringify(rb) === JSON.stringify(q.was))) { if (!q.ids) { rbKeep(rb); rsPick(rb); } else if (rbSet(q.ids, rb)) rbKeep(rb); } return true;
    }
    function rbDo(ev) {
      ev.stopPropagation(); var b = ev.target.closest('[data-rk]'), k = b && b.dataset.rk, q = RE, r; if (!q || !k) return;
      if (k === 'x') rbShut(true); else if (k === 'ok') { if (!rbNow()) { q.ed.view.dom.focus({ preventScroll: true }); return; } q.dirty = true; rbShut(true); } else if (k === 'col') rbCol(b.dataset.c);
      else if (k === 'any') hooks.rib.colour(b, { k: 'rib', my: true, get: function () { return q.c; }, on: function () { return q.c; }, set: function (c) { if (RE === q) rbCol(c === 'ink' ? '#1b1b1f' : c); } });
      else if (k === 'c') { r = q.L[+b.dataset.i]; q.dirty = false; rbShut(false); rbSet(q.ids, rbOf(r, q.ids)); } else if (k === 'off') { rbShut(false); rbSet(q.ids, null); }
      else if (k === 'stamp') { rbShut(true); rsOn(q.was ? q.was : null); } else if (k === 'all') { rbShut(true); var n = biM(lnModel).N[q.ids[0]]; if (n && n.rb) { if (rbP().see === 'list') rbFind(QR.key(n.rb)); else rfOn(QR.key(n.rb), n.id); } }
    }
    function rbOf(r) { var rb = Object.assign({}, r); if (rb.k === 'q') return { k: 'q', a: 'c' }; delete rb.ok; return rb; }
    // Like a stamp: one is chosen in the bar below, and every card tapped gets it (tapped again it loses it).
    function rsOn(rb) { rbShut(true); rbPopEnd(); rfOff(); skOff(); if (LN) { lnEditEnd(true); if (!LN.idle) lnDrop(); } if (!RS) { RS = { rb: null, el: el('div', 'rb-bar', document.body) }; RS.el.setAttribute('role', 'toolbar'); RS.el.setAttribute('aria-label', 'Ribbons: choose one, then tap cards'); RS.el.addEventListener('click', rsDo); ['pointerdown', 'touchstart'].forEach(function (k) { RS.el.addEventListener(k, function (e) { e.stopPropagation(); }, { passive: true }); }); if (LN) LN.el.classList.add('stamping'); else { select(null); eng.linDone(); host.classList.add('td-on'); document.body.classList.add('td-pick'); } } rsPick(rb ? rbOf(rb) : rbList()[0]); }
    function rsPick(rb) { if (!RS) return; RS.rb = rb; var s = RS.el.querySelector('.rb-g'), x = s ? s.scrollLeft : 0, L = RS.L = rbList(); if (rb && !L.some(function (q) { return QR.key(q) === QR.key(rb); })) L.push(rb); RS.el.innerHTML = '<div class="rb-hd"><span>' + (rb ? 'Tap the cards that get \u201c' + lnEsc(QR.word(rb)) + '\u201d' : 'Tap a card to take its ribbon off') + '</span><button type="button" data-rs="undo" aria-label="Undo" title="Undo">' + lnSvg('<path d="M9 5L4.500 9.500 9 14M5 9.500h9a5 5 0 0 1 0 10h-3"/>', 20) + '</button><button type="button" class="p" data-rs="x">Done</button></div><div class="rb-g">' + L.map(function (q, i) { return rbChip(q, 'data-rs="c" data-i="' + i + '"', rb && QR.key(q) === QR.key(rb)); }).join('') + '<button type="button" class="rb-c no" data-rs="new">' + lnSvg(SPIC.plus, 17) + 'My own</button><button type="button" class="rb-c no" data-rs="off" aria-pressed="' + !rb + '">' + lnSvg(RIC.none, 17) + 'Take off</button></div>'; s = RS.el.querySelector('.rb-g'); s.scrollLeft = x; spEdge(s); }
    function rsDo(e) { e.stopPropagation(); var b = e.target.closest('[data-rs]'), k = b && b.dataset.rs; if (!k || !RS) return; if (k === 'x') rsOff(); else if (k === 'undo') self.undo(); else if (k === 'c') rsPick(rbOf(RS.L[+b.dataset.i])); else if (k === 'off') rsPick(null); else if (k === 'new') rbOpen(null, b.getBoundingClientRect()); }
    function rsTap(id) { var n = id && biM(lnModel).N[id]; if (!n) return; if (RS.rb && n.rb && QR.key(n.rb) === QR.key(RS.rb)) rbSet([id], null); else if (RS.rb || n.rb) rbSet([id], RS.rb); }
    function rsOff() { if (!RS) return false; RS.el.remove(); RS = null; if (LN) LN.el.classList.remove('stamping'); host.classList.remove('td-on'); if (!TC) document.body.classList.remove('td-pick'); return true; }
    function rbAt(p) { // the card at this place of the page: the smallest it lies in
      var N = biM(lnModel).N, best = null, s = Infinity; Object.keys(N).forEach(function (id) { var n = N[id], r = n.r; if (rbCan(n) && p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h && r.w * r.h < s) { s = r.w * r.h; best = id; } }); return best;
    }
    function rbHitEl(ev) { var m = rbZ.length ? document.elementsFromPoint(ev.clientX, ev.clientY).filter(function (x) { return x.closest && x.closest('.q-pg > .rib'); })[0] : null; return m ? { id: m.closest('.q-pg').dataset.id, ok: !!m.closest('[data-ln=ribok]') } : null; }
    function rbTap(h, p) { // a tap on the page: on a ribbon, or on a card while stamping
      if (RS) { rsTap(h ? h.id : rbAt(p)); return; } if (!h) return; if (h.ok) rbOk(h.id); else { var n = biM(lnModel).N[h.id]; if (n) rbOpen([h.id], rbRect(n.r)); }
    }
    // Every card with the same one: in their place, the others faint (RF), or in a list with other notes.
    var rbPop = null;
    function rbPopEnd() { if (!rbPop) return false; document.removeEventListener('pointerdown', rbPop.away, true); rbPop.el.remove(); rbPop = null; return true; }
    function rbFind(key) { // the list of ribbons; key: of one, every card with it
      rbShut(true); rbPopEnd(); rsOff(); if (LN) { lnEditEnd(true); lnPopEnd(); } var P = rbP(), T = biM(lnModel), L = Object.keys(T.N).filter(function (id) { return T.N[id].rb && /^(r|q|ai)$/.test(T.N[id].rb.k); }), K = {}, all = P.see === 'list' && hooks.rib ? hooks.rib.list() : [], h, V = [];
      L.forEach(function (id) { var rb = T.N[id].rb, k = QR.key(rb), m = K[k] = K[k] || { rb: rb, n: 0, o: 0, f: 0 }; m.n++; if (rb.k === 'q' ? qOpen(id) : !rb.ok) m.o++; }); all.forEach(function (q) { var k = QR.key(q.rb), m = K[k] = K[k] || { rb: q.rb, n: 0, o: 0, f: 0 }; m.f++; });
      var e = el('div', 'rb-pop rb-li', document.body), ks = Object.keys(K).sort(function (a, b) { return K[b].n - K[a].n || K[b].f - K[a].f; }); rbPop = { el: e, away: function (x) { if (rbPop && !e.contains(x.target)) rbPopEnd(); } }; e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'Ribbons');
      function row(v, c, t, s) { V.push(v); return '<button type="button" class="r" data-v="' + (V.length - 1) + '"><i style="background:' + c + '"></i><span>' + lnEsc(t) + '<small>' + lnEsc(s) + '</small></span></button>'; }
      if (key && P.see === 'list') {
        var here = L.filter(function (id) { return QR.key(T.N[id].rb) === key; }), far = all.filter(function (q) { return QR.key(q.rb) === key; }), m0 = K[key];
        h = '<div class="rb-hd"><button type="button" data-v="back" aria-label="All ribbons" title="All ribbons">' + lnSvg(RIC.bk, 20) + '</button>' + (m0 ? rbChip(Object.assign({}, m0.rb, { ok: 0 }), 'tabindex="-1" data-v="-"') : '') + '<button type="button" data-v="x" aria-label="Close">' + lnSvg(LNI.x, 18) + '</button></div><b class="tt">In this note</b>' + (here.map(function (id) { var n = T.N[id], u = T.ups[id][0]; return row({ id: id }, QR.colour(n.rb), lnCut(n, 90), lnCut(u && u.id !== LN_TOP ? T.N[u.id] : null, 50) + (n.rb.ok ? ', done' : '')); }).join('') || '<p>None.</p>') + '<b class="tt">In other notes</b>' + (far.slice(0, 120).map(function (q) { return row({ src: q.src }, QR.colour(q.rb), q.t, q.note + (q.rb.ok ? ', done' : '')); }).join('') || '<p>None.</p>') + (far.length > 120 ? '<p>and ' + (far.length - 120) + ' more</p>' : '');
      } else h = '<div class="rb-hd"><b>Ribbons</b><button type="button" data-v="x" aria-label="Close">' + lnSvg(LNI.x, 18) + '</button></div>' + (ks.map(function (k, i) { var m = K[k], td = m.rb.i === 'todo' || m.rb.k === 'q'; return '<div class="k">' + rbChip(Object.assign({}, m.rb, { ok: 0 }), 'data-v="k:' + i + '"') + '<small>' + (m.n ? m.n + ' here' : '') + (td && m.o < m.n ? ', ' + m.o + ' open' : '') + (m.f ? (m.n ? ', ' : '') + m.f + ' elsewhere' : '') + '</small></div>'; }).join('') || '<p>None yet. A ribbon says what a card is for: an idea, a source, something to do, a decision, or your own words.</p>') + '<button type="button" class="st" data-v="stamp">' + lnSvg(RIC.rib, 18) + 'Put ribbons on cards</button>' + (qAny() ? '<button type="button" class="st" data-v="locks">' + lnSvg(QIC.lock, 18) + 'Open questions</button>' : '');
      e.innerHTML = h; e.style.maxHeight = Math.round(innerHeight * 0.72) + 'px'; e.style.right = (LN && lnWide() ? 12 + lnPr() : 8) + 'px'; e.style.top = Math.round(hostRect().top + topIn() + 6) + 'px'; ['touchstart', 'wheel'].forEach(function (k) { e.addEventListener(k, function (x) { x.stopPropagation(); }, { passive: true }); });
      e.addEventListener('click', function (x) {
        x.stopPropagation(); var b = x.target.closest('[data-v]'), v = b && b.dataset.v, q; if (!v || v === '-') return; if (v === 'x') rbPopEnd(); else if (v === 'back') rbFind(); else if (v === 'stamp') rsOn(); else if (v === 'locks') { rbPopEnd(); if (LN) qList(); else rfOn('question'); }
        else if (v.slice(0, 2) === 'k:') { var k = ks[+v.slice(2)]; if (P.see === 'list') rbFind(k); else { rbPopEnd(); rfOn(k); } } else { q = V[+v]; rbPopEnd(); if (q.id) rfShow(q.id); else if (hooks.linOpen) hooks.linOpen(q.src); }
      }); setTimeout(function () { if (rbPop && rbPop.el === e) document.addEventListener('pointerdown', rbPop.away, true); }, 0);
    }
    function rfIds() { var T = biM(lnModel), L = [], seen = {}; (function go(k, d) { if (d > 60) return; (T.kids[k] || []).forEach(function (q) { if (seen[q.id]) return; seen[q.id] = 1; var n = T.N[q.id]; if (n && n.rb && QR.key(n.rb) === RF.key) L.push(q.id); go(q.id, d + 1); }); })(LN_TOP, 0); return L; } // in the order of Nest
    function rfOn(key, id) {
      rsOff(); rbShut(true); rfOff(true); RF = { key: key, L: [], at: 0, el: el('div', 'rb-bar rf', document.body) }; RF.L = rfIds(); if (!RF.L.length) { rfOff(); lnSay('None in this note.'); return; } RF.at = Math.max(0, RF.L.indexOf(id)); RF.el.setAttribute('role', 'toolbar'); RF.el.setAttribute('aria-label', 'Cards with this ribbon');
      RF.el.addEventListener('click', function (e) { e.stopPropagation(); var b = e.target.closest('[data-rf]'), k = b && b.dataset.rf; if (!k || !RF) return; if (k === 'x') { rfOff(); return; } RF.L = rfIds(); if (!RF.L.length) { rfOff(); return; } RF.at = (RF.at + (k === 'n' ? 1 : RF.L.length - 1)) % RF.L.length; rfDraw(); rfShow(RF.L[RF.at]); }); RF.el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      stage.classList.add('rb-find'); if (!LN) { select(null); eng.linDone(); } rfDraw(); rfSee(); rfShow(RF.L[RF.at]);
    }
    function rfDraw() { var n = biM(lnModel).N[RF.L[RF.at]], b = function (k, i, t) { return '<button type="button" data-rf="' + k + '" aria-label="' + t + '" title="' + t + '"' + (k !== 'x' && RF.L.length < 2 ? ' disabled' : '') + '>' + lnSvg(i, 22) + '</button>'; }; RF.el.innerHTML = '<div class="rb-hd"><i class="dt" style="background:' + QR.colour(n.rb) + '"></i><span><b>' + lnEsc(QR.word(n.rb)) + '</b>, ' + (RF.at + 1) + ' of ' + RF.L.length + '</span>' + b('p', RIC.bk, 'The one before') + b('n', RIC.fw, 'The next one') + b('x', LNI.x, 'Show all cards again') + '</div>'; }
    function rfSee() { if (LN) { LN.old = true; var idle = LN.idle; lnRender(); if (idle) lnIdle(); } qMarks(); }
    function rfAgain() { var id = RF.L[RF.at]; RF.L = rfIds(); if (!RF.L.length) { rfOff(); return; } RF.at = Math.max(0, RF.L.indexOf(id)); rfDraw(); rfSee(); } // the cards changed
    function rfShow(id) { if (LN) { LN.M = null; lnGo(lnPathTo(id)); return; } var n = biM(lnModel).N[id], r = n && n.r; if (!r) return; var z = Math.max(0.35, Math.min(1, view.z, (host.clientWidth - 60) / r.w)); if (view.z < 0.35) animateView(z, view.r, [r.x + r.w / 2 + M, r.y + Math.min(r.h, 400) / 2 + M], [host.clientWidth / 2, host.clientHeight * 0.45]); else spCentre({ x: r.x, y: r.y, w: r.w, h: Math.min(r.h, 400) }); }
    function rfOff(quiet) { if (!RF) return false; RF.el.remove(); RF = null; stage.classList.remove('rb-find'); if (!quiet) rfSee(); return true; }
    function rbBack() { return rbShut(true) || rbPopEnd() || rsOff() || rfOff(); } // the phone's Back
    function rbAllOff() { var f = RF; rbShut(true); rbPopEnd(); rsOff(); rfOff(true); if (f && !LN) qMarks(); }
    offs.push(function () { if (RE) { RE.dirty = false; rbShut(false); } rbPopEnd(); rsOff(); rfOff(true); clearTimeout(rbZT); });
    on(document, 'keydown', function (e) { if (e.key === 'Escape' && !e.defaultPrevented && !RE && (rbPop || RS || RF)) { e.preventDefault(); rbBack(); } });

    // ---- The space: parts of texts, and cards of other notes (3.103, #361) ----
    // A part is a new card with the words and the way back (an ordinary link in the text, as Collect makes), or live: a linked duplicate
    // that shows only these lines (pt, see QNPart). Cards of other notes are the note cards of Nest (qn: links, shown live, changed in
    // their own note). The app never writes into a note that isn't open: what is picked in another note waits on the device (PREF.space.wait,
    // each { n: the note, ab: its space, … }) and goes in when that note opens (spArrive). On the device too: how (words, ticks), part
    // (copy, live), last: the space used last, { n, ab, at }, rec: the ones before it; (3.104) come, over, ask, as, on, pinned: see below.
    var SPWAYS = [['lib', 'Notes, in full screen', [['list', 'A list'], ['leaf', 'Note by note']]], ['how', 'Picking a part in Nest', [['words', 'Words in the text'], ['ticks', 'Tick lines']]], ['part', 'A part is', [['copy', 'The words, with the way back'], ['live', 'A live part']]], ['come', 'In other notes', [['self', 'It comes along'], ['pin', 'Only when pinned']]], ['over', 'There it looks like', [['win', 'The window'], ['row', 'A slim row'], ['strip', 'Only a strip']]], ['ask', 'Put down as', [['set', 'Chosen in the space'], ['ask', 'It asks each time']]]];
    var spTo = null, spDead = false, spStripEl = null, spFromEl = null;
    function spUsed() { var A = SP && !SP.g ? spCur() : spTo === 'there' ? null : spCur(); if (!A || spDead) return; var l = spP().last; if (l && l.n === note.id && l.ab === A.id && Date.now() - l.at < 6e4) return; spP({ last: { n: note.id, ab: A.id, at: Date.now() }, rec: spRec(note.id, A.id) }); }
    var spLastC = null;
    function spLast() { var l = spP().last; if (!l || l.n === note.id || Date.now() - l.at > 2 * 864e5 && !(spP().come === 'pin' ? spP().pinned : spP().on) || !hooks.linSpace) return null; if (!spLastC || spLastC.k !== l.n + l.ab || Date.now() - spLastC.t > 3e4) spLastC = { k: l.n + l.ab, t: Date.now(), ok: !!hooks.linSpace(l.n, l.ab) }; return spLastC.ok ? l : null; } // the space of another note, used in the last two days
    function spRoute(here, carry, r) { // true: it is dealt with here. Into the window that is open; else, if a space of another note was in use, it asks once
      if (spRoute.go) return false; var l = spLast(), run = function () { spRoute.go = true; try { here(); } finally { spRoute.go = false; } };
      if (SP ? !SP.g : !l || spTo === 'here') return false; if (SP || spTo === 'there' || spFollows()) { spWait(carry()); return true; }
      var q = hooks.linSpace(l.n, l.ab), L = carry(), box = r || { left: innerWidth / 2 - 165, right: innerWidth / 2 + 165, top: innerHeight * 0.45, bottom: innerHeight * 0.45 }, me = spCur();
      ldCard('<b class="tt">To which space?</b><div class="sp-to"><button type="button" data-v="t">' + lnSvg(SPIC.space, 20) + '<span>' + lnEsc(q.nm) + ' in ' + lnEsc(q.title) + '<small>the one you used last</small></span></button><button type="button" data-v="h">' + lnSvg(SPIC.space, 20) + '<span>' + (me ? lnEsc(me.nm) + ' in this note' : 'A new space in this note') + '</span></button></div>', box, function (v) { spTo = v === 't' ? 'there' : 'here'; if (v === 't') spWait(L); else run(); });
      return true;
    }
    function spSrc(r, c) { return 'qn://note/' + encodeURIComponent(note.id) + '#' + [r.x, r.y, Math.max(1, r.w), Math.max(1, r.h)].map(function (v) { return Math.round(v); }).join(',') + (c ? '&c=' + c : ''); }
    function spCarry(ids, loose) { // cards of this note as note cards for another one
      var T = lnModel(), one = function (r, c, t) { var z = Math.min(1, 520 / Math.max(r.w, r.h * 1.2)); return { src: spSrc(r, c), ttl: t, i: null, w: Math.round(Math.max(220, r.w * z)), h: Math.round(Math.max(140, r.h * z + 34)) }; }, out = [];
      (ids || []).forEach(function (id) { var n = T.N[id]; if (!n || id === LN_DRAW) return; if (lnNoteOf(n)) { out.push({ src: n.it.src, ttl: lnTitle(n), w: n.r.w, h: n.r.h }); return; } var q = one(n.r, n.b && !(T.by[id] || []).length && !n.pic.length ? n.b.id : null, lnTitle(n)); q.i = id; out.push(q); });
      if (loose && loose.length) { var b = eng.linBounds(loose); if (b) out.push(one(b, null, String(note.title || '').trim() || 'Drawing')); } return out;
    }
    function spWait(L) { // picked here, for the space of another note
      var l = spP().last; if (!L.length || !l) return; if (LN) lnEditEnd(true); changed('text'); // (this note saved as it is, so the cards there show it)
      spP({ wait: (spP().wait || []).concat(L.map(function (q) { return Object.assign({ n: l.n, ab: l.ab, k: 'w' + window.Notes.shortId() }, q); })), last: Object.assign({}, l, { at: Date.now() }) }); spTo = 'there';
      if (spP().over !== 'strip' && !SP) { spP({ on: 1, pinned: 1 }); spOpen(true, l); } else if (SP && SP.g) { SP.look = true; spDraw(true); } spStripDraw(); if (SP && SP.g && SP.row.offsetWidth) SP.row.scrollLeft = 1e5;
    }
    function spWaits() { return (spP().wait || []).filter(function (q) { return q.n !== note.id; }); }
    function spStripDraw() {
      var L = spDead || SP && SP.g ? [] : spWaits(), q = L.length && hooks.linSpace && hooks.linSpace(L[0].n, L[0].ab); if (!q) { if (spStripEl) spStripEl.remove(); spStripEl = null; return; } var n = L.filter(function (x) { return x.n === L[0].n; }).length;
      if (!spStripEl) { spStripEl = el('div', 'sp-strip', document.body); spStripEl.setAttribute('role', 'status'); spStripEl.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); spStripEl.addEventListener('click', function (e) { var b = e.target.closest('[data-sp]'); if (b) { if (b.dataset.sp === 'drop') spDrop(); else spThere(); } }); }
      spStripEl.innerHTML = '<span>' + (n === 1 ? '1 thing waits' : n + ' things wait') + '<small>for ' + lnEsc(q.nm) + ' in ' + lnEsc(q.title) + '</small></span><button type="button" class="p" data-sp="there">Go there</button><button type="button" data-sp="drop" aria-label="Let them go" title="Let them go">' + lnSvg(SPIC.out, 20) + '</button>';
    }
    function spThere() { var q = SP && SP.g || spWaits()[0]; if (!q) return; if (LN) lnEditEnd(true); hooks.linOpen('qn://note/' + encodeURIComponent(q.n)); }
    function spDrop() {
      var q = SP && SP.g || spWaits()[0], was = spP().wait || []; if (!q) return; spP({ wait: was.filter(function (x) { return x.n !== q.n; }) }); spTo = null; if (SP && SP.g) { SP.pick = []; spDraw(true); } spStripDraw();
      if (hooks.notice) hooks.notice('Let go: nothing goes into the other note\u2019s space.');
    }
    function spArrive() {
      if (spDead) return; var all = spP().wait || [], L = all.filter(function (q) { return q.n === note.id; }); if (!L.length) { spStripDraw(); var fl = !SP && spFollows(); if (fl) spOpen(true, fl); return; } if (self.busy()) { setTimeout(spArrive, 500); return; }
      if (SP && SP.g) spOpen(false); view.sp = L[0].ab; if (!SP) spOpen(true); else if (spList().some(function (a) { return a.id === L[0].ab; })) { SP.ab = L[0].ab; SP.look = true; } spP({ wait: all.filter(function (q) { return q.n !== note.id; }) }); spPut2(L, null); SP.look = true; spDraw(true);
      lnSay(L.length > 1 ? L.length + ' things are in the space now.' : 'It is in the space now.');
    }
    // New cards in the space: q { md, … } words, or { src, ttl, w, h } a card of another note.
    function spPut2(L, at) {
      var made = [], here = null; if (LN) lnEditEnd(true); spEditEnd();
      spIn(function () {
        var ab = spNeed(), y = 0; if (at && at[2]) { var R0 = lnModel().N[ab].r; at = [at[0] + R0.x, at[1] + R0.y]; }
        L.forEach(function (q) {
          var nid, s, T = lnModel(), r;
          if (q.src) { here = Object.keys(T.N).filter(function (x) { return T.N[x].it && T.N[x].it.src === q.src && spIsIn(x, ab); })[0] || here; if (here && T.N[here].it && T.N[here].it.src === q.src) return; s = at ? { x: at[0] - 110, y: at[1] - 40 + y } : spSpot(ab, q.w, q.h); nid = eng.linMedia({ src: q.src, mk: 'note', ttl: q.ttl }, Math.max(0, Math.round(s.x)), Math.max(0, Math.round(s.y)), q.w, q.h, ab); LN.M = null; if (!nid) return; r = lnModel().N[nid].r; }
          else {
            if (q.pt) { var w = window.QNPart.which(q.md, q.pt).join(), tw = Object.keys(T.N).filter(function (x) { var b = T.N[x].b; return b && b.ld === q.ld && b.pt && spIsIn(x, ab) && window.QNPart.which(b.md, b.pt).join() === w; })[0]; if (tw) { here = tw; return; } }
            var o = Object.assign({}, q), st = o.st === 'sticky' ? 'sticky' : 'card'; ['n', 'ab', 'st', 'k', 'i'].forEach(function (k) { delete o[k]; }); if (!o.sc || st === 'card' && q.st !== 'card') delete o.sc;
            s = spSpot(ab, PAPER[st].w, PAPER[st].h); nid = lnBorn(st, s.x, s.y, null, o); LN.M = null; r = lnModel().N[nid].r; if (o.ld) { var nb = lnModel().N[nid].b; ldW[nb.id] = ldSig(nb); } s = at ? { x: at[0] - Math.min(r.w / 2, 120), y: at[1] - Math.min(r.h / 2, 50) + y } : spSpot(ab, r.w, r.h, nid); lnMove(nid, s.x, s.y); lnSetC(nid, ab);
          }
          if (at) { spHand(nid); y += r.h + 24; } made.push(nid);
        });
        if (made.length) spFit(ab);
      });
      if (!made.length) { if (here && SP) { spDraw(true); spFlash([here]); } lnSay('It is in this space already.'); return; }
      if (SP) SP.pick = []; spEnd(); if (SP) { spFlash(made); if (!at) spShow(made); } else lnSay((made.length > 1 ? made.length + ' cards are' : 'It is') + ' in the space now. The text stays as it is.');
    }
    function spBack(b, far) { var r = self.boxRect(b.id), t = lnTitle({ k: 'text', b: b }).replace(/[\[\]]/g, '').split(' '), w = t.slice(0, 5).join(' ') + (t.length > 5 ? '\u2026' : ''), nt = String(note.title || '').trim().replace(/[\[\]]/g, ''); return '[\u21a9 from ' + (far && nt ? nt + ' (\u201c' + w + '\u201d)' : 'the card \u201c' + w + '\u201d') + '](' + spSrc(r, b.id) + ')'; }
    function spBackOf(b) { var m = /\[\u21a9[^\]]*\]\((qn:\/\/note\/[^)\s]+)\)\s*$/.exec(bw(b)); return m ? m[1] : null; }
    function spBackGo(src) { // where the words came from
      var m = /^qn:\/\/note\/([^#\s]+)/.exec(src), c = (/[#&]c=([\w-]+)/.exec(src) || [])[1]; if (!m || decodeURIComponent(m[1]) !== String(note.id)) { hooks.linOpen(src); return; }
      if (!vBox(c)) { lnSay('The card these words came from isn\u2019t here any more.'); return; } if (LN) { var T = lnModel(), x = T.tb[c] || c; if (T.N[x]) lnGo(lnPathTo(x)); } else { self.showBox(c); spCentre(self.boxRect(c)); }
    }
    function spLine(b, pos) { // which line of the words shown a place in the editor is on
      var ed = editors[b.id].ed, d = ed.state.doc, $p = d.resolve(pos), e = $p.end(); d.nodesBetween(pos, Math.max(pos, e), function (n, p) { if (n.type.name === 'hardBreak' && p >= pos && p < e) e = p; });
      for (var i = $p.depth; i > 0; i--) if (/^table/.test($p.node(i).type.name)) throw 0; // (a table goes as its words)
      return Math.max(0, window.QNPart.lines(getMd(ed, d.cut(0, e))).length - 1);
    }
    function spSel(r) { // the words picked while typing (the small text menu)
      if (!active || !editors[active.box.id]) return; var b = active.box, ed = active.ed, s = ed.state.selection, d = ed.state.doc, V = [], md = '', S = ed.schema; if (s.empty) return;
      try { d.nodesBetween(s.from, s.to, function (n, p) { if (!n.isTextblock) return true; var a = Math.max(s.from, p + 1), z = Math.min(s.to, p + 1 + n.content.size); if (a > z || a === z && n.content.size) return false; var l0 = spLine(b, a), l1 = spLine(b, Math.max(a, z - (z > a ? 1 : 0))); for (var i = l0; i <= l1; i++) if (V.indexOf(i) < 0) V.push(i); return false; }); } catch (x) { V = null; }
      var $f = s.$from, $t = s.$to; try { md = $f.sameParent($t) && $f.parent.isTextblock && $t.pos - $f.pos < $f.parent.content.size ? getMd(ed, S.topNodeType.create(null, [S.nodes.paragraph.create(null, $f.parent.slice($f.parentOffset, $t.parentOffset).content)])) : getMd(ed, d.cut(s.from, s.to)); } catch (x) { md = d.textBetween(s.from, s.to, '\n\n', ' '); }
      if (!md.trim()) return; ed.view.dom.blur(); flushText(b.id); spWords([{ b: b, V: V, md: md.trim() }], null, r);
    }
    function spWords(L, at, r) { // L: [{ b: the text, V: which lines, md: the words themselves (ticks: the lines) }]
      flushAll(); L.forEach(function (q) {
        var t = bw(q.b), T = window.QNPart.lines(t), e = editors[q.b.id]; if (q.md != null && q.V && !e.pending) { var em = unprotect(getMd(e.ed), e.keep), E = window.QNPart.lines(em); if (E.length !== T.length) { var f = window.QNPart.follow(em, window.QNPart.make(em, q.V.filter(function (i) { return i < E.length; })), t); q.V = f && window.QNPart.which(t, f); } } // (the editor writes the same Markdown a little differently)
        if (q.V) q.V = q.V.filter(function (i) { return i < T.length; }).sort(function (a, b) { return a - b; }); if (q.md == null) q.md = window.QNPart.take(t, window.QNPart.make(t, q.V)); q.live = !!(q.V && q.V.length && !q.V.some(function (i) { return /^\s*\|/.test(T[i].s); }));
        if (q.live && ptOn(q.b)) { var W = window.QNPart.which(q.b.md, q.b.pt); q.V = q.V.map(function (i) { return W[i]; }); q.live = q.V.every(function (i) { return i != null; }); }
      });
      var copy = function (far) { return [{ md: L.map(function (q) { return q.md + '\n\n' + spBack(q.b, far); }).join('\n\n'), st: L[0].b.st || '', sc: L[0].b.sc || '' }]; };
      var here = function () {
        if (spP().part !== 'live' || L.some(function (q) { return !q.live; })) { spPut2(copy(), at); return; }
        spPut2(L.map(function (q) {
          var b = q.b, o = { md: b.md, st: b.st || '', sc: b.sc || '' }; if (!b.ld) b.ld = 'w' + window.Notes.shortId(); ldW[b.id] = ldSig(b); o.ld = b.ld; LDK.forEach(function (k) { if (k !== 'md' && b[k] != null) o[k] = clone(b[k]); });
          if (q.V.length < window.QNPart.lines(b.md).length) o.pt = window.QNPart.make(b.md, q.V); return o;
        }), at);
      };
      if (!spRoute(here, function () { return copy(true); }, r)) here();
    }
    // Its own words, from the window: for a linked card, or for a card of another note.
    function spOwn() {
      var id = SP.pick[0], n = lnModel().N[id], r = SP.ft.getBoundingClientRect(); if (!n) return; spEditEnd();
      if (n.b) { if (ldOwn(n.b)) ldWhich(n.b.id, r); else { ldOwnOn(n.b.id); SP.pick = [id]; spDraw(true); } return; }
      var nt = lcOf(n); if (nt) { if (nt.own) lcWhich(id, r); else lcOwn(id); } // (3.105) before, it became a card of this note
    }
    function spOnly() { // while typing: what is being written stays here; the others get back the words they had when the typing began
      var E = SP.E, b = E && E.b; if (!b || ldOwn(b)) return; clearTimeout(mdTimer); clearTimeout(textTimer); flushText(b.id); var k = b.ld;
      if (E.kin) JSON.parse(E.kin).forEach(function (o) { var q = vBox(o.id); if (!q || q.ld !== k || JSON.stringify(q.md) === JSON.stringify(o.md) && JSON.stringify(q.pt) === JSON.stringify(o.pt)) return; LDK.concat('pt').forEach(function (f) { if (o[f] == null) delete q[f]; else q[f] = o[f]; }); ldW[q.id] = ldSig(q); if (editors[q.id]) editors[q.id].ldOld = true; });
      ldKeep(b); var e = editors[b.id]; e.ldOld = e.part = false; e.base = null; e.last = null; boxes.forEach(function (q) { if (q !== b && editors[q.id] && editors[q.id].ldOld) ldPut(q); }); E.kin = null; layout(); changed('layout'); spFoot(); if (LN) { LN.M = null; LN.old = true; lnSoon(); }
      if (hooks.notice) hooks.notice('Only here now. The others have the words they had.');
    }
    // From a note: the list, with ticks for several notes, or cards in them.
    function spFromOff() { if (!spFromEl) return false; spFromEl.remove(); spFromEl = null; return true; }
    function spFrom() {
      spEditEnd(); spFromOff(); var v = spFromEl = el('div', 'sp-from', document.body), K = {}, open = {}, R = {}, q = ''; v.innerHTML = '<div role="dialog" aria-label="From a note"><header><b>From a note</b><button type="button" data-x aria-label="Close">' + lnSvg(SPIC.out, 20) + '</button></header><input type="search" placeholder="Find a note, or words in it" aria-label="Find a note"><div class="rows"></div><footer><span>They show here as they are in their own note, and change there.</span><button type="button" data-add disabled>Add</button></footer></div>';
      var rows = v.querySelector('.rows'), add = v.querySelector('[data-add]'), row = function (x) { R[x.src] = x; return '<button type="button" class="r" role="checkbox" data-k="' + lnEsc(x.src) + '" aria-checked="' + !!K[x.src] + '"><i></i><span><b>' + lnEsc(x.title) + '</b><small>' + lnEsc(x.sub || '') + '</small></span></button>'; };
      function draw() {
        var w = q.toLowerCase(), t = rows.scrollTop; rows.innerHTML = hooks.linNotes(q).map(function (x) {
          var on = open[x.id], ps = on ? hooks.linParts(x.id) : [], hit = w ? ps.filter(function (z) { return z.title.toLowerCase().indexOf(w) >= 0; }) : []; if (hit.length) ps = hit;
          return '<div class="nr">' + row(x) + '<button type="button" class="pt" data-o="' + lnEsc(x.id) + '" aria-expanded="' + !!on + '">Cards ' + (on ? '\u2303' : '\u2304') + '</button></div>' + (on ? ps.map(function (z) { return '<div class="nr in">' + row(z) + '</div>'; }).join('') || '<p>This note is one card: take the whole note.</p>' : '');
        }).join('') || '<p>No note with these words.</p>'; rows.scrollTop = t; var n = Object.keys(K).length; add.disabled = !n; add.textContent = n ? 'Add ' + n : 'Add';
      }
      v.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); v.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') spFromOff(); });
      v.querySelector('input').addEventListener('input', function (e) { q = e.target.value.trim(); rows.scrollTop = 0; draw(); });
      v.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (e.target === v || b && b.hasAttribute('data-x')) { spFromOff(); return; } if (!b) return;
        if (b.dataset.o) { if (open[b.dataset.o]) delete open[b.dataset.o]; else open[b.dataset.o] = 1; draw(); return; } if (b.dataset.k) { var k = b.dataset.k; if (K[k]) delete K[k]; else K[k] = R[k]; draw(); return; }
        if (b === add) { var L = Object.keys(K).map(function (k) { return { src: k, ttl: K[k].title, w: K[k].w, h: K[k].h }; }); spFromOff(); spPut2(L, null); }
      }); draw();
    }
    // ---- The space fills the screen, and other notes beside it (3.106.1, #368, #369) ----
    // spFull: it opens that way again until the note is closed. spL: the list of notes: on; q the words looked for, f the folder ('*': the
    // folders themselves), ex the notes opened to their cards, K what is ticked (src -> card), N the notes found, at: the note shown in
    // "Note by note", max how many are listed.
    var spFull = false, spL = { on: false, q: '', f: '', ex: {}, K: {}, R: {}, N: null, F: null, at: null, max: 30 }, spLT = 0;
    function spFullOn(on) { if (!SP || SP.g || !!SP.full === !!on) { if (SP) { SP.look = true; spDraw(true); } return; } spEditEnd(); SP.full = spFull = !!on; SP.look = true; spPlace(true); spFullDress(); spDraw(true); spLook(); }
    function spFullDress() {
      var b = SP.el.querySelector('[data-sp=big]'), t = SP.full ? 'Back to the small window' : 'Fill the screen'; b.innerHTML = lnSvg(SPIC[SP.full ? 'small' : 'big'], 20); b.title = t; b.setAttribute('aria-label', t); b.setAttribute('aria-pressed', String(!!SP.full));
      if (hooks.fbDock) hooks.fbDock(SP.full ? SP.el.querySelector('.sp-fb') : null); spHist(); if (spP().lh) SP.el.style.setProperty('--lh', spP().lh + 'px'); if (SP.full && spL.on) { spL.N = spL.F = null; spLibDraw(); }
    }
    function spHist() { if (!SP || !SP.full) return; SP.el.querySelector('[data-sp=undo]').disabled = hist.length < 2; SP.el.querySelector('[data-sp=redo]').disabled = !future.length; }
    function spBackKey() { // the phone's Back, and Escape: first the notes, then the small window
      if (!SP || !SP.full) return false; if (spPopOff()) return true; if (SP.E) { spEditEnd(); return true; } if (spL.on) { spNotes(); return true; } spFullOn(false); return true;
    }
    function spNotes() { spEditEnd(); spL.on = !spL.on; if (spL.on) { spL.N = spL.F = null; } SP.look = true; spPlace(); if (spL.on) spLibDraw(); spFoot(); spLook(); }
    function spLibHas() { var T = lnModel(), o = {}; if (!SP || !SP.ab) return o; Object.keys(T.N).forEach(function (x) { var it = T.N[x].it; if (it && /^qn:/.test(it.src || '') && spIsIn(x, SP.ab)) o[it.src] = 1; }); return o; }
    function spLibMarks() { if (!SP || !SP.full || !spL.on) return; var o = spLibHas(); [].forEach.call(SP.lib.querySelectorAll('[data-a]'), function (b) { var on = !!o[b.dataset.a]; b.classList.toggle('in-sp', on); b.setAttribute('aria-label', on ? 'In the space already' : 'Bring it in'); }); }
    function spLibDraw() {
      if (!SP || !SP.full || !spL.on) return; var v = SP.lib, L = spL, leaf = spP().lib === 'leaf', s0 = v.querySelector('.rows, .sp-leaf'), st = s0 ? s0.scrollTop : 0, k0 = v._k, inp = v.querySelector('input'), h = '';
      if (!L.F) L.F = hooks.linFolders ? hooks.linFolders() : []; if (!L.N) L.N = hooks.linNotes(L.q, { f: L.f === '*' ? '' : L.f, max: L.max });
      if (!inp) { v.innerHTML = '<div class="sp-grab"></div><input type="search" placeholder="Find a note, or words in it" aria-label="Find a note"><div class="sp-chips" role="group" aria-label="Folder"></div><div class="sp-in" style="display:contents"></div>'; inp = v.querySelector('input'); inp.value = L.q; }
      var fs = L.F.slice(0, 6), cur = L.F.filter(function (q) { return q.id === L.f; })[0]; if (cur && fs.indexOf(cur) < 0) fs.unshift(cur); var ch = v.querySelector('.sp-chips'), chip = function (id, t) { return '<button type="button" data-f="' + lnEsc(id) + '" aria-pressed="' + (L.f === id) + '">' + lnEsc(t) + '</button>'; };
      var chh = chip('', 'All') + fs.map(function (q) { return chip(q.id, q.nm); }).join('') + (L.F.length > fs.length ? chip('*', 'All folders') : ''); if (ch._h !== chh) { ch._h = chh; ch.innerHTML = chh; } ch.style.display = L.F.length > 1 ? '' : 'none';
      var add = function (x) { L.R[x.src] = x; return '<button type="button" class="ad" data-a="' + lnEsc(x.src) + '"><i><span class="a">' + lnSvg(SPIC.plus, 18) + '</span><span class="b">' + lnSvg(SPIC.ok, 20) + '</span></i></button>'; };
      var row = function (x, sub) { L.R[x.src] = x; return '<button type="button" class="r" role="checkbox" data-k="' + lnEsc(x.src) + '" aria-checked="' + !!L.K[x.src] + '"><i></i><span><b>' + lnEsc(x.title) + '</b><small>' + lnEsc(sub || '') + '</small></span></button>'; }, sub = function (x) { return (x.fo ? x.fo + ' \u00b7 ' : '') + (x.sub || ''); };
      if (L.f === '*') h = '<div class="rows">' + L.F.map(function (q) { return '<button type="button" class="fo" data-f="' + lnEsc(q.id) + '"><span>' + lnEsc(q.nm) + '</span><small>' + q.n + (q.n === 1 ? ' note' : ' notes') + '</small></button>'; }).join('') + '</div>';
      else if (!L.N.length) h = '<div class="rows"><p>No note with these words.</p></div>';
      else if (!leaf) {
        var w = L.q.toLowerCase(); h = '<div class="rows">' + L.N.map(function (x) {
          var on = L.ex[x.id], ps = on ? hooks.linParts(x.id) : [], hit = w ? ps.filter(function (z) { return z.title.toLowerCase().indexOf(w) >= 0; }) : []; if (hit.length) ps = hit;
          return '<div class="nr">' + row(x, sub(x)) + '<button type="button" class="pt" data-o="' + lnEsc(x.id) + '" aria-expanded="' + !!on + '">Cards ' + (on ? '\u2303' : '\u2304') + '</button>' + add(x) + '</div>' + (on ? ps.map(function (z) { return '<div class="nr in">' + row(z, z.sub) + add(z) + '</div>'; }).join('') || '<p>This note is one card: take the whole note.</p>' : '');
        }).join('') + (L.N.more ? '<button type="button" class="more" data-m="1">Show more notes</button>' : '') + '</div>';
      } else {
        var i = Math.max(0, L.N.map(function (x) { return x.id; }).indexOf(L.at)), x0 = L.N[i], ps0 = hooks.linParts(x0.id); L.at = x0.id; if (!ps0.length) ps0 = [x0];
        h = '<div class="sp-lt"><button type="button" data-t="-1" aria-label="The note before"' + (i ? '' : ' disabled') + '>' + lnSvg(SPIC.prev, 22) + '</button>' + row(x0, (x0.fo ? x0.fo + ' \u00b7 ' : '') + 'the whole note') + add(x0) + '<button type="button" data-t="1" aria-label="The next note"' + (i < L.N.length - 1 || L.N.more ? '' : ' disabled') + '>' + lnSvg(SPIC.next, 22) + '</button></div><div class="sp-leaf"><div>' + ps0.map(function (z) {
          L.R[z.src] = z; var q = hooks.linNote(z.src), c = el('div', 'lf'); c.setAttribute('role', 'checkbox'); c.tabIndex = 0; c.dataset.k = z.src; c.setAttribute('aria-checked', String(!!L.K[z.src])); c.setAttribute('aria-label', z.title); if (z.st) { c.dataset.st = z.st; dress(c, z.sc); }
          c.innerHTML = '<div>' + (q && q.words ? '' : '<h4>' + lnEsc(z.title) + '</h4>') + (q && q.html || '') + '</div><span class="ck"></span>' + add(z); return c.outerHTML;
        }).join('') + '</div></div>';
      }
      var n = Object.keys(L.K).length; if (n && L.f !== '*') h += '<div class="sp-go"><button type="button" class="p" data-go="1">Bring ' + n + ' in</button><button type="button" data-go="0">Untick</button></div>';
      v.querySelector('.sp-in').innerHTML = h; v._k = [leaf, L.f, L.q, leaf && L.at].join('|'); var s1 = v.querySelector('.rows, .sp-leaf'); if (s1 && k0 === v._k) s1.scrollTop = st; spLibMarks();
    }
    function spLibBring(ks, at) { // several at once, in the order they were ticked: one step for Undo
      var L = ks.map(function (k) { return spL.R[k] || spL.K[k]; }).filter(Boolean).map(function (x) { return { src: x.src, ttl: x.title, w: x.w, h: x.h }; }); if (!L.length) return; ks.forEach(function (k) { delete spL.K[k]; });
      spPut2(L, at || null); if (!at) spLook(); spLibDraw();
    }
    function spLibTouch() {
      var v = SP.lib, D = null, quiet = 0;
      v.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !e.target.matches('input')) return; e.stopPropagation(); if (e.target.matches('.lf') && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); e.target.click(); } if (e.target.matches('input') && (e.key === 'Enter' || e.key === 'Escape')) e.target.blur(); });
      v.addEventListener('input', function (e) { clearTimeout(spLT); spLT = setTimeout(function () { if (!SP || !SP.full) return; spL.q = e.target.value.trim(); spL.N = null; spL.at = null; spL.max = 30; if (spL.f === '*') spL.f = ''; spLibDraw(); }, 160); });
      v.addEventListener('click', function (e) {
        if (Date.now() - quiet < 350) return; var b = e.target.closest('button, .lf'), d = b && b.dataset, L = spL; if (!b) return; e.stopPropagation();
        if (d.a) { var ks = [d.a]; spLibBring(ks); return; }
        if (d.k) { if (L.K[d.k]) delete L.K[d.k]; else L.K[d.k] = L.R[d.k]; spLibDraw(); return; }
        if (d.o) { if (L.ex[d.o]) delete L.ex[d.o]; else L.ex[d.o] = 1; spLibDraw(); return; }
        if (d.f != null) { L.f = d.f; L.N = null; L.at = null; L.max = 30; spLibDraw(); return; }
        if (d.m) { L.max += 60; L.N = null; spLibDraw(); return; }
        if (d.go) { if (d.go === '1') spLibBring(Object.keys(L.K)); else { L.K = {}; spLibDraw(); } return; }
        if (d.t) { var i = L.N.map(function (x) { return x.id; }).indexOf(L.at) + +d.t; if (i >= L.N.length && L.N.more) { L.max += 60; L.N = hooks.linNotes(L.q, { f: L.f, max: L.max }); } if (L.N[i]) { L.at = L.N[i].id; spLibDraw(); } }
      });
      // Hold a card or a note and pull it over the space; if it is ticked, all that is ticked comes along. The bar on top: how high the list is.
      v.addEventListener('pointerdown', function (e) {
        if (D || e.button > 0) return; if (e.target.closest('.sp-grab')) { D = { id: e.pointerId, g: v.offsetHeight, y: e.clientY }; try { v.setPointerCapture(e.pointerId); } catch (x) {} return; }
        var c = e.target.closest('[data-k]'); if (!c || e.target.closest('.ad')) return; D = { id: e.pointerId, k: c.dataset.k, x: e.clientX, y: e.clientY, ev: e, ms: e.pointerType === 'mouse' }; D.t = setTimeout(lift, D.ms ? 250 : 340);
      });
      function lift() { if (!D || !SP) return; D.on = true; try { v.setPointerCapture(D.id); } catch (x) {} if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {} D.ks = spL.K[D.k] ? Object.keys(spL.K) : [D.k]; ghost(); }
      function over() { var r = SP.vw.getBoundingClientRect(); return D.ev.clientX >= r.left && D.ev.clientX <= r.right && D.ev.clientY >= r.top && D.ev.clientY <= r.bottom; }
      function ghost() { var o = over(); spGhost('lib', D.ev.clientX, D.ev.clientY, o ? 'Into the space' : ''); var t = (D.ks.length > 1 ? D.ks.length + ' cards' : (spL.R[D.k] || {}).title || ''); if (spGh.firstChild.textContent !== t) spGh.firstChild.textContent = t; SP.el.classList.toggle('take', o); }
      v.addEventListener('pointermove', function (e) {
        if (!D || e.pointerId !== D.id) return; if (D.g) { var h = Math.round(Math.max(190, Math.min(SP.el.offsetHeight - 260, D.g + D.y - e.clientY))); SP.el.style.setProperty('--lh', h + 'px'); D.h = h; return; }
        D.ev = e; if (!D.on) { if (Math.hypot(e.clientX - D.x, e.clientY - D.y) < 9) return; clearTimeout(D.t); if (D.ms) lift(); else { D = null; return; } } ghost();
      });
      function up(e) {
        if (!D || e.pointerId !== D.id) return; var d = D, o = d.on && over(); D = null; clearTimeout(d.t); if (d.g) { if (d.h) spP({ lh: d.h }); spLook(); return; } if (!d.on) return; quiet = Date.now(); spGhost(); SP.el.classList.remove('take');
        if (o && e.type === 'pointerup') spLibBring(d.ks, spAt(e.clientX, e.clientY));
      }
      v.addEventListener('pointerup', up); v.addEventListener('pointercancel', up); v.addEventListener('touchmove', function (e) { if (D && D.on) e.preventDefault(); }, { passive: false });
    }
    // ---- The space in Nest (3.106.1, #370): the whole of it under the card in hand, by a connector ("Also show here"), so it stays one space ----
    function spHere() {
      var A = spCur(); if (!A) return; spEditEnd(); var id = A.id, tid = LN && !LN.idle ? lnCur() : null, T = lnModel(), n = tid && T.N[tid]; if (!n || n.k === 'draw' || tid === id || spIsIn(tid, id) || lnUnder(tid, id)) tid = null;
      if (SP.full) { spFull = false; } spOpen(false); // out of the way: Nest is what is looked at now
      if (!LN) { lnPillOff(); lnOpen([id]); } if (!LN) return;
      if (tid && !(lnModel().kids[tid] || []).some(function (k) { return k.id === id; })) lnPutAll([lnPathTo(id)], tid, 'also', 'with'); if (!LN) return;
      if (tid && lnModel().ups[id].some(function (u) { return u.id === tid; })) { var p = LN.path.slice(); if (p[p.length - 1] !== tid) p = lnPathTo(tid); lnGo(p.concat(id)); return; }
      lnGo([id]); lnSay('The space stands at the top of the note. Pick a card in Nest first, and it goes under that one too.');
    }
    // A picture of an artboard on its card: everything on it in its place, small, with the connectors. A tap on a card in it picks that card in Nest.
    var pmKeep = {}, pmNo = 0, pmRO = window.ResizeObserver ? new ResizeObserver(function (L) { L.forEach(function (q) { pmFit(q.target); }); }) : null;
    function pmOn(n) { return n.k === 'ab' && (!!n.sp || lnP().abp === 'all'); }
    function pmAll(n) { var T = lnModel(), L = []; (function walk(c, d) { (T.by[c] || []).forEach(function (x) { L.push(T.N[x]); if (d < 20) walk(x, d + 1); }); })(n.id, 0); return L; }
    function pmBox(n) { var T = lnModel(), B = null; (T.by[n.id] || []).forEach(function (x) { var q = T.N[x], r = q.r; B = lnBoth(B, q.rb && q.b ? { x: r.x, y: r.y - 20, w: r.w, h: r.h + 20 } : r); }); /* (3.110) with its ribbon */ if (n.pic.length) B = lnBoth(B, eng.linBounds(n.pic)); return B && { x: B.x - 14, y: B.y - 14, w: B.w + 28, h: B.h + 28 }; }
    function pmRatio(B) { return Math.max(0.85, Math.min(3, B.w / B.h)); }
    function pmSig(n) { var L = pmAll(n), ids = {}; L.forEach(function (q) { ids[q.id] = 1; if (q.tb) ids[q.tb] = 1; }); return L.map(function (q) { return [q.id, q.r.x - n.r.x, q.r.y - n.r.y, q.r.w, q.r.h].join() + (q.rb ? JSON.stringify(q.rb) : ''); }).join('|') + JSON.stringify(links.filter(function (l) { return ids[l.a] && ids[l.b]; })); }
    function pmFit(e) { var b = e._b, w = e.clientWidth, h = e.clientHeight; if (!b || !w || !h) return; var s = Math.min(w / b.w, h / b.h), W = e.firstChild; W.style.transform = 'translate(' + ((w - b.w * s) / 2).toFixed(1) + 'px,' + ((h - b.h * s) / 2).toFixed(1) + 'px) scale(' + s.toFixed(4) + ')'; W.style.setProperty('--sz', s.toFixed(3)); }
    function pmMake(n, path, w) {
      var B = pmBox(n), key = lnKey(path), L, sig, old = pmKeep[key], bgs = {}; if (!B) return document.createTextNode(''); L = pmAll(n); eng.artboards().forEach(function (a) { if (a.bg) bgs[a.id] = window.QNInk.bgCss(a.bg); });
      sig = JSON.stringify([w, pmSig(n), bgs, lcP().sign, LN.el.style.getPropertyValue('--ink'), document.documentElement.dataset.shade, L.map(function (q) { var nt = q.k === 'item' ? lnNoteOf(q) : null; return [q.nm, q.b ? [bw(q.b), q.b.st, q.b.sc, q.b.r, q.b.ls, q.b.tk, !!editors[q.b.id].pending] : 0, nt ? [nt.html, nt.title, nt.sc, nt.st] : 0]; })]);
      if (old && old.sig === sig && old.pic.length === n.pic.length && n.pic.every(function (it, i) { return old.pic[i] === it; })) { pmMark(old.el); return old.el; }
      var e = el('div', 'lin-pm'), W = el('div', 'sp-w', e), R = {}, many = L.length > (n.sp ? 40 : 15), z = {}; e._b = { w: B.w, h: B.h }; e.style.aspectRatio = pmRatio(B).toFixed(3); if (bgs[n.id]) e.style.background = bgs[n.id];
      byDepth().forEach(function (b, i) { z[b.id] = i + 1; }); L = L.slice().sort(function (a, b) { var p = a.k === 'ab' ? -1 : a.b ? z[a.b.id] : 1e6, q = b.k === 'ab' ? -1 : b.b ? z[b.b.id] : 1e6; return p - q; });
      L.forEach(function (q) {
        var c; if (many && q.b) { c = el('div', 'sp-c sp-tx'); c.textContent = lnCut(q, 60); c.style.width = q.r.w + 'px'; c.style.height = q.r.h + 'px'; if (q.b.st) { c.dataset.st = q.b.st; c.style.background = q.b.sc || PAPER_C[q.b.st] || ''; } } else c = spEl(q, bgs); // (a full artboard: only names, they can't be read at this size)
        c.dataset.pi = q.id; c.style.left = (q.r.x - B.x) + 'px'; c.style.top = (q.r.y - B.y) + 'px'; R[q.id] = { x: q.r.x - B.x, y: q.r.y - B.y, w: q.r.w, h: q.r.h }; if (q.tb) R[q.tb] = R[q.id]; W.appendChild(c);
      });
      var pics = n.pic.filter(function (it) { return !/^qn:/.test(it.src || '') || eng.linLive(it); }), cv = pics.length && lnPic({ id: n.id + '|pm' + key, pic: pics }, w, w / pmRatio(B), B); if (cv) { cv.style.width = B.w + 'px'; cv.style.height = B.h + 'px'; cv.style.left = cv.style.top = '0'; W.appendChild(cv); }
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'sp-lk'); W.appendChild(svg); spLkDraw(svg, links.filter(function (l) { return R[l.a] && R[l.b]; }), function (x) { return R[x]; }, 'pmArr' + (++pmNo) + '-');
      var s = Math.min(w / B.w, w / pmRatio(B) / B.h); W.style.transform = 'scale(' + s.toFixed(4) + ')'; W.style.setProperty('--sz', s.toFixed(3)); if (pmRO) pmRO.observe(e); else setTimeout(function () { pmFit(e); }, 0);
      if (Object.keys(pmKeep).length > 80) pmKeep = {}; pmKeep[key] = { sig: sig, pic: n.pic.slice(), el: e }; pmMark(e); return e;
    }
    function pmMark(e) { // the card in hand, in every picture it is in
      if (!LN) return; var cur = LN.idle ? null : lnCur(); [].forEach.call(e ? e.querySelectorAll('[data-pi]') : LN.body.querySelectorAll('.lin-pm [data-pi]'), function (c) { var on = c.dataset.pi === cur; if (on !== c.classList.contains('on')) c.classList.toggle('on', on); });
    }
    function pmTap(c, ev) {
      var q = ev.target.closest('[data-pi]'), best = 17; if (!q) [].forEach.call(c.querySelectorAll('[data-pi]'), function (x) { var r = x.getBoundingClientRect(), d = Math.hypot(Math.max(r.left - ev.clientX, 0, ev.clientX - r.right), Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom)); if (d < best) { best = d; q = x; } });
      if (!q) return false; var T = lnModel(), id = q.dataset.pi, root = c.dataset.n, seen = {}, st = [[root]], p = null, n = 0; while (st.length && n++ < 3000) { var x = st.shift(), last = x[x.length - 1]; if (last === id) { p = x; break; } if (seen[last]) continue; seen[last] = 1; (T.kids[last] || []).forEach(function (k) { st.push(x.concat(k.id)); }); }
      if (!p) return false; lnPick(); if (T.N[root].sp && spkOff(T.N[root])) { (LN.spo = LN.spo || {})[root] = 1; LN.old = true; } p = c._p.concat(p.slice(1)); lnGo(p, lgOn() && !LN.lg.mid && LN.lg.n > 1 && p.length === c._p.length + 1 ? lnStayOf(c) : null); return true;
    }
    // ---- The space as a clipboard: it comes along, and things are put down from it (3.104, from chat) ----
    // Over another note (SP.g) the window shows the cards of the space as its own note was saved, and what waits to go in; there one
    // gathers, picks and puts down, the rest is done in its own note (Go there). Nothing new is saved in a note. On the device (PREF.space):
    // come (self, pin), on: it is out, pinned, over (win, row, strip) how it looks there, ask (set, ask), as (copy, back, live), rec: the
    // spaces used lately. An entry: { id, k: 'words' | 'ab' | 'pic' | 'draw' | 'note' | 'md', b, a, it, items, P: its note (spParse), r,
    // ttl, src: a link to the original, st, sc }. Putting down: spPutDown, each card by spPour (a new one, loose on the page), then its place.
    var SPAS = { copy: ['Plain copy', 'Just the card. Nothing ties it to the other note.', 'copy', 'Plain copy'], back: ['With the way back', 'A copy, with a link to where it came from.', 'back', 'Way back'], live: ['Live card', 'Shows the card of its own note, and follows every change there.', 'note', 'Live card'] };
    function spFollows() { var p = spP(), l; if (spDead || p.over === 'strip' || !(p.come === 'pin' ? p.pinned : p.on)) return null; l = spLast(); return l; }
    function spRec(n, ab) { return [{ n: n, ab: ab }].concat((spP().rec || []).filter(function (q) { return q.n !== n || q.ab !== ab; })).slice(0, 6); }
    function spBring() { var p = spP(), l = p.over !== 'strip' && (p.come === 'pin' ? p.pinned : spTo !== 'here') ? spLast() : null; spP({ on: 1 }); if (l) spOpen(true, l); else spOpen(true); }
    function spAway() { spP({ on: 0 }); spOpen(false); }
    function spPin() { var on1 = !spP().pinned; spP({ pinned: on1 ? 1 : 0 }); spHead(); lnSay(on1 ? 'Pinned: it comes along to every note.' : 'Not pinned: other notes open without it.'); }
    function spSwitch(l) { var q = { n: l.n, ab: l.ab, at: Date.now() }; spP({ last: q, on: 1, rec: spRec(l.n, l.ab) }); spTo = 'there'; spLastC = null; if (SP) spOpen(false); spOpen(true, q); }
    function spElse() { // for the list at the name: spaces of other notes, used lately
      var L = (spP().rec || []).filter(function (q) { return q.n !== note.id; }).map(function (q) { var s = hooks.linSpace && hooks.linSpace(q.n, q.ab); return s && { q: q, s: s }; }).filter(Boolean); if (!L.length) return '';
      return '<b>In other notes</b>' + L.map(function (x) { return '<button type="button" data-g="' + lnEsc(encodeURIComponent(x.q.n) + '|' + x.q.ab) + '"' + (SP.g && SP.g.n === x.q.n && SP.g.ab === x.q.ab ? ' aria-current="true"' : '') + '>' + lnSvg(SPIC.space, 19) + '<span>' + lnEsc(x.s.nm) + ' in ' + lnEsc(x.s.title) + '</span></button>'; }).join('');
    }
    function spHead() { var p = spP(), b = SP.el.querySelector('[data-sp=pin]'); b.style.display = p.come === 'pin' ? '' : 'none'; b.setAttribute('aria-pressed', String(!!p.pinned)); }
    // What is in a note, from what is saved of it (this one: as it is now).
    function spRaw(id) { return id === note.id ? { id: id, title: note.title, boxes: boxes, ink: ink, links: links } : hooks.linRaw ? hooks.linRaw(id) : null; }
    function spParse(raw) {
      var P = { raw: raw, A: [], I: [], M: {}, tb: {}, B: {} }; (raw.ink || []).forEach(function (l) { if (!l) return; (l._ab || []).forEach(function (a) { P.A.push(a); }); if (l.vis !== false) (l.items || []).forEach(function (i) { P.I.push(i); }); });
      (raw.boxes || []).forEach(function (b) { P.B[b.id] = b; }); P.A.forEach(function (a) { P.M[a.id] = a; if (a.tb) P.tb[a.tb] = a; }); return P;
    }
    function spIsCard(it) { return it.t === 'i' && !it.g && !it.mi && !it.mh; }
    function spIn2(P, b, ab) { for (var a = P.tb[b.id], x = a ? a.p : b.ab, n = 0; x && n++ < 60; x = P.M[x] && P.M[x].p) if (x === ab) return true; return false; }
    function spHref(n, r, c) { return 'qn://note/' + encodeURIComponent(n) + '#' + [r.x, r.y, Math.max(1, r.w), Math.max(1, r.h)].map(function (v) { return Math.round(v); }).join(',') + (c ? '&c=' + c : ''); }
    function spWordsOf(b) { return b.pt ? window.QNPart.of(b) : b.md || ''; }
    function spEnt(P, id, ab) { // one thing of a note; ab: the space it is in (the way back then leads to the original outside it)
      var a = P.M[id], b = a ? a.tb && P.B[a.tb] : P.B[id], it = !a && !b && P.I.filter(function (q) { return q.id === id; })[0], e = { id: id, P: P, a: a, b: b, it: it, n: P.raw.id }, k, o; if (!a && !b && !it || a && a.tb && !b) return null;
      if (b) { // a card, unless more than its words lies on it
        k = b.ld || b.lo; o = k && ab && P.raw.boxes.filter(function (q) { return q !== b && (q.ld === k || q.lo === k) && !spIn2(P, q, ab); })[0] || b; var oa = P.tb[o.id], r = oa || o;
        e.k = 'words'; e.st = a ? a.st || b.st : ''; e.sc = a && a.sc || b.sc || ''; e.r = a ? { x: a.x, y: a.y, w: a.w, h: a.h } : { x: b.x, y: b.y, w: b.w || 320, h: editors[b.id] && P.raw.id === note.id ? editors[b.id].el.offsetHeight : 60 };
        e.ttl = lnCut({ k: 'text', b: { md: spWordsOf(b) } }, 90); e.src = b.pt && o !== b ? spHref(e.n, e.r, b.id) : spHref(e.n, { x: r.x, y: r.y, w: r.w || 320, h: r.h || 60 }, o.id); e.over = !!a && (P.A.some(function (q) { return q.p === a.id; }) || P.I.some(function (q) { return q.ab === a.id; }) || P.raw.boxes.some(function (q) { return q.ab === a.id && !P.tb[q.id]; })); if (e.over) e.src = spHref(e.n, e.r);
        if (!b.pt) { if (o !== b) e.o = oa ? oa.id : o.id; } return e;
      }
      if (a) { e.k = 'ab'; e.r = { x: a.x, y: a.y, w: a.w, h: a.h }; e.ttl = a.n || 'Artboard'; e.src = spHref(e.n, e.r); return e; }
      e.r = { x: it.x, y: it.y, w: it.w, h: it.h }; if (it.mk === 'note' && /^qn:/.test(it.src || '')) { e.k = 'note'; e.src = it.src.replace(/&d=[\w-]+/, ''); var q = hooks.linNote && hooks.linNote(it.src); e.ttl = it.ttl || q && q.title || 'A note'; return e; }
      e.k = 'pic'; e.ttl = it.ttl || { video: 'Video', audio: 'Sound', link: 'Link', pdf: 'PDF page', file: 'File' }[it.mk] || 'Picture'; e.src = spHref(e.n, e.r); return e;
    }
    function spCards(raw, ab) { // what is in a space, in reading order; loose lines in it are one thing
      if (!raw) return []; var P = spParse(raw), S = P.M[ab] || P.A.filter(function (a) { return a.sp && !a.tb; }).pop(), L = [], D; if (!S) return [];
      P.A.forEach(function (a) { if (a.p === S.id && a.id !== S.id) L.push(spEnt(P, a.id, S.id)); }); raw.boxes.forEach(function (b) { if (!P.tb[b.id] && !b.st && b.ab === S.id && String(spWordsOf(b)).trim()) L.push(spEnt(P, b.id, S.id)); });
      P.I.forEach(function (it) { if (it.ab === S.id && spIsCard(it)) L.push(spEnt(P, it.id, S.id)); }); D = P.I.filter(function (it) { return it.ab === S.id && !spIsCard(it); });
      if (D.length) { var b = eng.linBounds(D); if (b) L.push({ id: '~', k: 'draw', P: P, items: D, n: raw.id, r: b, ttl: 'Drawing', src: spHref(raw.id, b) }); }
      L = L.filter(Boolean).sort(function (a, b) { return Math.abs(a.r.y - b.r.y) > 30 ? a.r.y - b.r.y : a.r.x - b.r.x; }); L.S = S; return L;
    }
    var spCntC = null;
    function spCount(g) { var r = spRaw(g.n), k = r && g.n + g.ab + r.updated + '|' + (r.v || 0); if (!k) return 0; if (!spCntC || spCntC.k !== k) spCntC = { k: k, n: spCards(r, g.ab).filter(function (e) { return e.k !== 'draw'; }).length }; return spCntC.n + spWaits().filter(function (x) { return x.n === g.n; }).length; }
    function spWaitEnt(q, i) { // what waits, as an entry
      var e = { id: q.k || 'w' + i, wait: q, ttl: q.md ? lnCut({ k: 'text', b: { md: q.md } }, 90) : q.ttl, r: { x: 0, y: 0, w: q.md ? PAPER[q.st === 'sticky' ? 'sticky' : 'card'].w : q.w, h: q.md ? 0 : q.h } };
      if (q.md) { e.k = 'md'; e.md = q.md; e.st = q.st === 'sticky' ? 'sticky' : 'card'; e.sc = q.st === 'sticky' ? q.sc || '' : ''; var m = spBackOf({ md: q.md }); e.from = m; } else { e.k = 'note'; e.src = q.src; e.i = q.i; } return e;
    }
    function spFromTitle(src) { var m = /^qn:\/\/note\/([^#\s]+)/.exec(src || ''), r = m && spRaw(decodeURIComponent(m[1])); return r ? String(r.title || '').trim() || 'Untitled' : ''; }
    function spHtml(md) { try { return LIB().md.render(String(md).replace(/\n*\[\u21a9[^\]]*\]\(qn:[^)\s]+\)\s*$/, '').slice(0, 1500)).replace(/<img[^>]*>/g, '').replace(/<a [^>]*>|<\/a>/g, '').replace(/>\s*\n\s*</g, '><').trim(); } catch (x) { return lnEsc(md); } }
    function spGuest(force) { // the window over another note
      var g = SP.g, raw = spRaw(g.n), C = spCards(raw, g.ab), W = spWaits().filter(function (x) { return x.n === g.n; }).map(spWaitEnt), L = C.concat(W), row = spP().over === 'row', q = hooks.linSpace(g.n, g.ab), ids = {}; L.forEach(function (e) { ids[e.id] = 1; }); SP.pick = SP.pick.filter(function (x) { return ids[x]; });
      var sig = [raw && raw.updated, raw && raw.v, W.map(function (e) { return e.id; }).join(), row, getComputedStyle(SP.el).getPropertyValue('--ink')].join('|'); if (!force && sig === SP.sig) return; SP.sig = sig; if (SP.rowWas !== row) { SP.rowWas = row; SP.look = true; }
      SP.nm.innerHTML = q ? lnEsc(q.nm) + ' <small>in ' + lnEsc(q.title) + '</small>' : 'Space'; spHead(); SP.empty.style.display = L.length ? 'none' : ''; SP.G = {}; L.forEach(function (e) { SP.G[e.id] = e; }); SP.gl = L; SP.els = {}; SP.R = {}; SP.up = {}; SP.lk = []; SP.own = [];
      if (row) {
        SP.row.innerHTML = L.map(function (e) { var w = e.k === 'words' ? spWordsOf(e.b) : e.md || '', t = spRest(w), c = e.st === 'sticky' ? e.sc || PAPER_C.sticky : e.st ? e.sc || PAPER_C[e.st] : ''; return '<button type="button" class="t" role="checkbox" data-g="' + lnEsc(e.id) + '" aria-checked="' + (SP.pick.indexOf(e.id) >= 0) + '"' + (c && /^#|^rgb/.test(c) ? ' style="background:' + lnEsc(c) + ';color:' + (lnDark(c) ? '#f7f3ea' : '#2b2723') + '"' : '') + '><i></i><b>' + lnEsc(e.ttl) + '</b><span>' + lnEsc(t || spKind(e)) + '</span><small>' + lnEsc(spFromTitle(e.from || e.src)) + (e.wait ? ' \u00b7 new' : '') + '</small></button>'; }).join('');
      } else {
        var S = C.S, w1 = SP.world; w1.textContent = ''; w1.classList.remove('ld-pick'); SP.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); SP.svg.setAttribute('class', 'sp-lk');
        L.forEach(function (e) {
          var paper = e.st, c = el('div', paper ? 'sp-c box' : e.k === 'words' ? 'sp-c box' : 'sp-c sp-it nt', w1), nt; c._n = e.id; c.style.width = e.r.w + 'px';
          if (e.k === 'words' && !e.over || e.k === 'md') { if (paper) { c.dataset.st = paper; if (e.sc) { c.style.setProperty('--qn-sc', e.sc); c.dataset.sc = lnDark(e.sc) ? 'dk' : 'lt'; } c.style.setProperty('--qn-mh', (e.r.h || 90) + 'px'); } el('div', 'ProseMirror', el('div', 'ed', c)).innerHTML = spHtml(e.md || spWordsOf(e.b)); }
          else { c.className = 'sp-c sp-it nt'; c.style.height = (e.r.h + (e.it && e.k === 'note' || e.wait ? 0 : 46)) + 'px'; nt = hooks.linNote ? hooks.linNote(e.k === 'note' && e.it ? e.it.src : e.k === 'note' ? e.src : spHref(e.n, e.r)) : null; var hd = el('b', '', c); hd.innerHTML = lnSvg(SPIC.note, 15) + '<span>' + lnEsc(nt && nt.words && nt.title || e.ttl) + '</span>'; if (nt && nt.html) el('div', 'lin-note' + (nt.words ? ' ed' : ''), c).innerHTML = nt.html; }
          var t = e.wait && spFromTitle(e.from || e.src); if (t && e.k === 'md') { var f = el('div', 'sp-fr', c); f.textContent = '\u21a9 from ' + t; } if (e.wait) el('span', 'sp-nw', c).textContent = 'New'; SP.els[e.id] = c; SP.up[e.id] = [];
        });
        var x = 0, y = 0, h = 0, left = 0, top = 0; C.forEach(function (e) { var c = SP.els[e.id], R = SP.R[e.id] = { x: e.r.x - S.x, y: e.r.y - S.y, w: e.r.w, h: Math.max(c.offsetHeight, e.k === 'words' ? 0 : e.r.h) }; if (e.b) SP.R[e.b.id] = R; c.style.left = R.x + 'px'; c.style.top = R.y + 'px'; top = Math.max(top, R.y + R.h); left = C[0] === e ? R.x : Math.min(left, R.x); });
        x = left = left || 24; y = C.length ? top + 30 : 24; W.forEach(function (e) { var c = SP.els[e.id], w = c.offsetWidth; if (x > left && x + w > left + Math.max(SPW, S ? S.w : 0) - 20) { x = left; y += h + 30; h = 0; } SP.R[e.id] = { x: x, y: y, w: w, h: c.offsetHeight }; c.style.left = x + 'px'; c.style.top = y + 'px'; x += w + 24; h = Math.max(h, c.offsetHeight); });
        SP.lk = (raw && raw.links || []).filter(function (l) { return SP.R[l.a] && SP.R[l.b]; }); w1.appendChild(SP.svg); spLinks(); spMark();
      }
      spFoot(); if (SP.look && !row) { SP.look = false; spLook(); } else if (!row) spPut();
    }
    function lnDark(c) { var m = /^#(..)(..)(..)/.exec(c || ''); return !!m && parseInt(m[1], 16) * 0.3 + parseInt(m[2], 16) * 0.59 + parseInt(m[3], 16) * 0.11 < 110; }
    function spKind(e) { return { ab: 'Artboard', pic: 'Picture', draw: 'Drawing', note: 'From a note' }[e.k] || ''; }
    function spRest(md) { return window.QNPart.lines(String(md).replace(/\n*\[\u21a9[^\]]*\]\(qn:[^)\s]+\)\s*$/, '')).slice(1, 5).map(function (q) { return lnTitle({ k: 'text', b: { md: q.s } }); }).filter(function (t) { return t && t !== 'Empty text'; }).join(' ').slice(0, 120); }
    // ---- its buttons ----
    function spUnder() { var id = LN && !LN.idle && lnCur(), n = id && id !== LN_DRAW && lnModel().N[id]; return n ? id : null; } // the card in hand: what is put down goes under it
    function spPutHtml(gs) {
      var n = SP.pick.length, p = spP(), all = gs ? SP.gl.length : 2, t = n ? (n === 1 ? 'Put it down' : 'Put ' + n + ' down') : all === 1 ? 'Put it down' : 'Put all down';
      return '<button type="button" data-sp="put"' + (gs ? ' class="p"' : '') + '>' + lnSvg(SPIC.put, 18) + '<em>' + t + '</em><em class="wh">' + lnEsc(spWhere()) + '</em></button>' + (p.ask === 'set' ? '<button type="button" class="as" data-sp="as" aria-label="Put down as: ' + SPAS[p.as][0] + '">' + SPAS[p.as][3] + lnSvg(SPIC.chev, 16) + '</button>' : '') + '<button type="button" data-sp="more" aria-label="More">' + lnSvg(SPIC.dots, 20) + '</button>';
    }
    function spWhere() { var id = spUnder(); return id ? 'under \u201c' + lnCut(lnModel().N[id], innerWidth >= 700 ? 24 : 12) + '\u201d' : SP.g ? 'here' : 'in the note'; }
    function spLabel() { var e = SP && SP.ft.querySelector('.wh'), t; if (!e || SP.D) return; t = spWhere(); if (e.textContent !== t) e.textContent = t; }
    function spPan() { [SP.ft, SP.row].forEach(function (e) { e.style.touchAction = e.scrollWidth > e.clientWidth + 1 ? '' : 'none'; }); } // all in sight: nothing to swipe along, and the browser would take the swipe and leave the note
    function spFootG() { SP.ft.innerHTML = SP.gl.length ? spPutHtml(true) : '<span>Nothing in it yet. Pull cards in, or tap To the space.</span>'; spPan(); }
    function spAsk(b, go) { // plain, with the way back, or live; go: what to do with the answer (none: it is kept for the next ones)
      var as = spP().as; ldCard('<b class="tt">Put down as</b><div class="sp-to">' + ['copy', 'back', 'live'].map(function (k) { return '<button type="button" data-v="' + k + '"' + (!go && k === as ? ' aria-current="true"' : '') + '>' + lnSvg(SPIC[SPAS[k][2]], 20) + '<span>' + SPAS[k][0] + '<small>' + SPAS[k][1] + '</small></span></button>'; }).join('') + '</div>', b.getBoundingClientRect ? b.getBoundingClientRect() : b, function (v) { if (go) go(v); else { spP({ as: v }); spFoot(); } });
    }
    function spChosen() { var L = SP.g ? SP.gl : null, p = SP.pick; if (L) return p.length ? L.filter(function (e) { return p.indexOf(e.id) >= 0; }) : L.slice(); var P = spParse(spRaw(note.id)); flushAll(); return p.length ? spOrder(p.map(function (id) { return spEnt(P, id, SP.ab); }).filter(Boolean)) : spCards(spRaw(note.id), SP.ab); }
    function spOrder(L) { return L.sort(function (a, b) { return Math.abs(a.r.y - b.r.y) > 30 ? a.r.y - b.r.y : a.r.x - b.r.x; }); }
    function spPutGo(L, z, b) { if (!L.length) return; spEditEnd(); var p = spP(); if (p.ask === 'ask') spAsk(b || SP.ft.getBoundingClientRect(), function (v) { spPutDown(L, v, z); }); else spPutDown(L, p.as, z); }
    function spMore(b) {
      var n = SP.pick.length, gs = SP.g, T = gs && SP.pick.every(function (i) { return SP.G[i] && SP.G[i].wait; }), W = gs && SP.gl.some(function (e) { return e.wait; }), V = function (k, i, t, s) { return '<button type="button" data-v="' + k + '">' + lnSvg(SPIC[i], 20) + '<span>' + t + (s ? '<small>' + s + '</small>' : '') + '</span></button>'; };
      ldCard('<b class="tt">' + (n ? n + ' picked' : 'Everything in it') + '</b><div class="sp-to">' + ((n || (gs ? SP.gl.length : 2)) < 2 ? '' : V('one', 'one', n ? 'These ' + n + ' in one card' : 'All in one card', 'put down in this note, with the way back to each')) + V('all', 'all', n ? 'Pick none' : 'Pick all') + (n && T ? V('out', 'out', 'Take out', 'it doesn\u2019t go into the space') : !n && W ? V('drop', 'out', 'Let the new ones go', 'they don\u2019t go into the space') : '') + '</div>', b.getBoundingClientRect(), function (v) {
        if (v === 'all') { SP.pick = n ? [] : gs ? SP.gl.map(function (e) { return e.id; }) : spKids(SP.ab).filter(function (x) { return SP.els[x]; }); SP.sig = null; spDraw(true); } else if (v === 'drop') spDrop(); else if (v === 'one') spOneCard(spChosen());
        else { var X = SP.pick.slice(), D = {}; SP.gl.forEach(function (e) { if (X.indexOf(e.id) >= 0) D[JSON.stringify(e.wait)] = 1; }); spP({ wait: (spP().wait || []).filter(function (q) { return !D[JSON.stringify(q)]; }) }); SP.pick = []; spDraw(true); spBtnDraw(); lnSay('Taken out. In the notes nothing changed.'); }
      });
    }
    // ---- putting down ----
    function spSame(r, a) { return Math.abs(a.x - r.x) < 2 && Math.abs(a.y - r.y) < 2 && Math.abs(a.w - r.w) < 2 && Math.abs(a.h - r.h) < 2; }
    function spReal(e) { // the thing a note card shows, in its own note (null: the whole note, or it isn't there any more)
      if (e.k !== 'note') return e; var m = /^qn:\/\/note\/([^#\s]+)(?:#(-?[\d.]+),(-?[\d.]+),([\d.]+),([\d.]+))?/.exec(e.src), c = (/[#&]c=([\w-]+)/.exec(e.src) || [])[1], raw = m && spRaw(decodeURIComponent(m[1])), P, q; if (!raw || !m[2] && !c) return null; P = spParse(raw);
      if (c) return P.B[c] ? spEnt(P, P.tb[c] ? P.tb[c].id : c) : null; if (e.i && (q = spEnt(P, e.i))) return q; var r = { x: +m[2], y: +m[3], w: +m[4], h: +m[5] };
      q = P.A.filter(function (a) { return spSame(r, a); })[0] || P.I.filter(function (i) { return spIsCard(i) && spSame(r, i); })[0]; return q ? spEnt(P, q.id) : null;
    }
    function spWay(e) { // the line with the way back
      var m = /^qn:\/\/note\/([^#\s]+)/.exec(e.src), far = decodeURIComponent(m[1]) !== note.id, t = String(e.ttl || '').replace(/[\[\]]/g, '').split(' '), w = t.slice(0, 5).join(' ') + (t.length > 5 ? '\u2026' : ''), nt = spFromTitle(e.src).replace(/[\[\]]/g, ''); return '[\u21a9 from ' + (far ? (nt || 'a note') + ' (\u201c' + w + '\u201d)' : 'the card \u201c' + w + '\u201d') + '](' + e.src + ')';
    }
    function spBare(md) { return String(md).replace(/\n*\[\u21a9[^\]]*\]\(qn:[^)\s]+\)\s*$/, ''); }
    function spPiece(e, way) { // the thing with everything on it, out of its note's saved state, loose at the corner of the page; its new id
      var P = e.P, S = {}, abs = [], bx = {}, its, B, dx = 24 - e.r.x, dy = 24 - e.r.y, root = null;
      if (e.k === 'draw') { var fr = { id: '~', n: 'Drawing', x: e.r.x - 14, y: e.r.y - 14, w: e.r.w + 28, h: e.r.h + 28 }; abs = [fr]; its = e.items.map(function (i) { return Object.assign({}, i, { ab: '~' }); }); B = []; dx += 14; dy += 14; }
      else if (e.a) { (function add(id, n) { if (S[id] || n > 60) return; S[id] = 1; abs.push(P.M[id]); P.A.forEach(function (a) { if (a.p === id) add(a.id, n + 1); }); })(e.a.id, 0); abs = abs.filter(function (a) { return !a.tb || P.B[a.tb]; }); B = P.raw.boxes.filter(function (b) { var a = P.tb[b.id]; return a ? S[a.id] : !b.st && b.ab && S[b.ab]; }); its = P.I.filter(function (i) { return i.ab && S[i.ab]; }); }
      else { B = e.b ? [e.b] : []; its = e.it ? [e.it] : []; }
      B.forEach(function (b) { bx[b.id] = 'b' + window.Notes.shortId(); }); var N = eng.linPour({ items: its, abs: abs, box: bx, dx: dx, dy: dy }), al, top; if (!N) return null; al = eng.activeLayer ? eng.activeLayer() : null; top = eng.topAnchor ? eng.topAnchor() : '';
      B.forEach(function (b) {
        var q = JSON.parse(JSON.stringify(b)); q.id = bx[b.id]; q.x += dx; q.y += dy; if (q.pt) { q.md = window.QNPart.of(b); ['ta', 'tb', 'hr'].forEach(function (k) { delete q[k]; }); } ['ld', 'lo', 'pt', 'lk', 'hp', 'l', 'g', 'co'].forEach(function (k) { delete q[k]; }); if (al && al !== ink[0].id) q.l = al;
        if (q.ab && N.ab[q.ab]) q.ab = N.ab[q.ab]; else delete q.ab; q.z = b.z && N.it[b.z] || (q.st === 'sheet' || q.st === 'kraft' ? '' : top); if (b === e.b) { delete q.gp; root = q; if (way) q.md = String(q.md || '').replace(/\s+$/, '') + '\n\n' + spWay(e); } boxes.push(q); var d = mountBox(q); if (q.st === 'sheet' || q.st === 'kraft') backPaper(d.el);
      });
      (P.raw.links || []).forEach(function (l) { var A1 = bx[l.a] || N.ab[l.a] || N.it[l.a], B1 = bx[l.b] || N.ab[l.b] || N.it[l.b]; if (A1 && B1) { var q = JSON.parse(JSON.stringify(l)); q.id = 'k' + window.Notes.shortId(); q.a = A1; q.b = B1; links.push(q); } }); applyBoxLayers(); layout(); LN.M = null;
      var nid = e.k === 'draw' ? N.ab['~'] : e.a ? N.ab[e.a.id] : e.b ? bx[e.b.id] : N.it[e.it.id]; if (e.a) eng.linSet(nid, { gp: null }); LN.M = null;
      if (root && root.st && way) { var h0 = root.h; vFit(root); root.h = Math.max(h0 || 0, root.h); if (root.h !== h0) eng.linSet(nid, { h: root.h }); layout(); LN.M = null; } // room for the line with the way back
      else if (way && !root && (e.a || e.k === 'draw')) { var s = lnSpotIn(nid, 240, 34), t = lnBorn('text', s.x, s.y, nid, { md: spWay(e), w: 240 }); LN.M = null; lnGrow(nid, lnModel().N[t].r); LN.M = null; }
      return nid;
    }
    function spPour(e, as, why) { // one card, new and loose; its id
      var x = spReal(e), nid, z; if (as === 'live' && e.k === 'md') { as = 'back'; why.words = 1; } if (as !== 'live' && !x) { as = 'live'; why.live = 1; }
      if (as === 'live') {
        var q = e.k === 'note' ? x : e, tid = q && (q.o || q.id); if (q && q.n === note.id && q.k !== 'draw' && lnModel().N[tid]) { nid = lnDup([tid], true, true, true); LN.M = null; return nid; } // of this note itself: a linked duplicate
        z = Math.min(1, 520 / Math.max(e.r.w, e.r.h * 1.2)); nid = eng.linMedia({ src: e.src, mk: 'note', ttl: e.ttl }, 24, 24, Math.round(Math.max(220, e.r.w * z)), Math.round(Math.max(140, e.r.h * z + 60)), null); LN.M = null; return nid;
      }
      if (x.k === 'md') { z = { md: as === 'copy' ? spBare(x.md) : x.md }; if (x.sc) z.sc = x.sc; nid = lnBorn(x.st, 24, 24, null, z); LN.M = null; return nid; }
      if (as === 'back' && x.k === 'pic') why.pic = 1; if (e.src && x !== e) x.src = e.src; return spPiece(x, as === 'back' && x.k !== 'pic');
    }
    function spTopSpot(w, h, skip) { // at the end of the note's top level: below everything but the spaces
      var T = lnModel(), B = null, sp = {}; spList().forEach(function (a) { sp[a.id] = 1; }); (T.by[LN_TOP] || []).forEach(function (id) { if (id !== skip && !sp[id]) B = lnBoth(B, T.N[id].r); }); if (T.loose.length) B = lnBoth(B, eng.linBounds(T.loose)); var x = B ? B.x : 40, y = B ? B.y + B.h + 40 : 60, tk = lnTaken(null, skip), q, i = 0; while ((q = lnHit(x, y, w, h, tk, 20)) && i++ < 400) y = q.y + q.h + 30; return { x: x, y: y };
    }
    function spFree() { // the middle of what the window leaves free, on the page
      var h = host.getBoundingClientRect(), W = host.clientWidth, H = host.clientHeight, cx = W / 2, cy = H / 2, q = SP && !SP.aside && SP.el.getBoundingClientRect(); if (q) { var a = [q.top - h.top - topIn(), H - (q.bottom - h.top), q.left - h.left, W - (q.right - h.left)], i = a.indexOf(Math.max.apply(null, a)); if (i === 0) cy = topIn() + a[0] / 2; else if (i === 1) cy = H - a[1] / 2; else if (i === 2) cx = a[2] / 2; else cx = W - a[3] / 2; } return point({ clientX: h.left + cx, clientY: h.top + cy });
    }
    function spPutDown(L, as, z, one, left) { // z: where (spZone): { par, how, at } in Nest, { page: [x, y] }; none: under the card in hand, or the end of the note; on the page the middle of the screen
      if (!L.length) return; if (LN) lnEditEnd(true); spEditEnd(); flushAll(); if (LN && z && z.par && !lnModel().N[z.par]) z = null;
      var got = [], why = {}, keep = LN && LN.path.slice(), tid = LN ? z ? z.par : spUnder() : z && z.under && biM(lnModel).N[z.under] ? z.under : null, say = '', how, box = null, now = spP();
      spIn(function () {
        L.forEach(function (e) { var id; try { id = one ? one() : spPour(e, as, why); } catch (x) { if (window.console) console.error(x); } LN.M = null; if (id && lnModel().N[id]) got.push(id); }); if (!got.length) return;
        if (tid) {
          var t = lnModel().N[tid], k0 = (lnModel().kids[tid] || []).filter(function (q) { return q.how; })[0]; how = t.k === 'text' || t.k === 'item' ? 'ln' : z && z.how || (k0 ? k0.how : lnP().how === 'ln' ? 'ln' : 'in'); say = lnCut(t, 26);
          if (t.k === 'item') { var fz = lnFrame(tid); if (keep) keep = keep.map(function (x) { return x === tid ? fz : x; }); tid = fz; LN.M = null; }
          got = got.map(function (id) {
            var n = lnModel().N[id], s, c; if (how === 'in') { s = lnSpotIn(tid, n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, tid); lnGrow(tid, lnModel().N[id].r); }
            else { if (n.k === 'item') { id = lnFrame(id); LN.M = null; n = lnModel().N[id]; } c = lnModel().N[tid].c; s = lnSpotBy(tid, n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, c); if (c) lnGrow(c, lnModel().N[id].r); lnLink(tid, id); } LN.M = null; return id;
          }); if (z && z.at) lnSetAt(got, tid, z.at); if (!keep) got.forEach(function (id) { box = lnBoth(box, lnModel().N[id].r); });
        } else if (z && z.near) { // (3.107) Bring in, on the page: into that artboard or paper, else beside the card
          var nc = z.near.c, ni = z.near.id; got.forEach(function (id) { var n = lnModel().N[id], s = nc ? lnSpotIn(nc, n.r.w, n.r.h, id) : lnSpotBy(ni, n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, nc); if (nc) lnGrow(nc, lnModel().N[id].r); LN.M = null; box = lnBoth(box, lnModel().N[id].r); });
        } else if (keep) got.forEach(function (id) { var n = lnModel().N[id], s = spTopSpot(n.r.w, n.r.h, id); lnMove(id, s.x, s.y); lnSetC(id, null); });
        else {
          var p = z && z.page || spFree(), y = null, c = null, c1 = false; got.forEach(function (id) {
            var n = lnModel().N[id], w = n.r.w, h = n.r.h, x = p[0] - (z ? Math.min(w / 2, 120) : w / 2), tk, q, i = 0; if (y == null) y = p[1] - (z ? Math.min(h / 2, 50) : 60);
            if (!z) { var T = lnModel(); if (!c1) Object.keys(T.N).forEach(function (k) { var a = T.N[k]; if (a.k === 'ab' && k !== id && !spIsIn(k, id) && x >= a.r.x && y >= a.r.y && x + w <= a.r.x + a.r.w && y <= a.r.y + a.r.h && (!c || a.r.w * a.r.h < T.N[c].r.w * T.N[c].r.h)) c = k; }); c1 = true; tk = lnTaken(c, id); while ((q = lnHit(x, y, w, h, tk, 16)) && i++ < 400) y = q.y + q.h + 24; }
            lnMove(id, Math.max(0, x), Math.max(0, y)); lnSetC(id, c); LN.M = null; if (c) lnGrow(c, lnModel().N[id].r); else if (z) { layout(); if (n.k !== 'ab') { var m = lnWith(id); eng.abPlace(m.items, m.boxes); LN.M = null; } spHand(id); } y += h + 24; box = lnBoth(box, lnModel().N[id].r);
          });
        }
      });
      if (!got.length) { lnSay('Nothing could be put down: is the layer locked?'); return; }
      if (SP) { SP.pick = []; SP.sig = null; } if (LN) { lnDone(null, keep); spDraw(true); spBtnDraw(); } else { spEnd(); if (box && (!z || z.near)) spSee(box); got.forEach(function (id) { var n = lnModel().N[id], e = n && n.b && editors[n.b.id]; if (e) { e.el.classList.remove('qn-flash'); void e.el.offsetWidth; e.el.classList.add('qn-flash'); } }); } if (SP && SP.g) spP({ last: Object.assign({}, now.last, { at: Date.now() }) });
      var msg = (got.length > 1 ? got.length + ' cards are' : 'It is') + (LN ? say ? ' now under \u201c' + say + '\u201d' : ' now at the end of the note' : ' in the note now') + (left ? '. ' + left + ' without words ' + (left > 1 ? 'were' : 'was') + ' left out' : why.live ? '. Some came live: a whole note, or a part that has changed, can\u2019t be copied' : why.words ? '. Picked words can\u2019t be live, so they came with the way back' : why.pic ? '. Pictures come without the way back' : '') + '.';
      if (LN && z && z.quiet && !why.live && !why.pic) lnTellEnd(); // (3.107) it stands right there
      else if (LN) lnTell(msg.replace(/\.$/, ''), function () { return got[0] && lnModel().N[got[0]] ? lnPathTo(got[0]) : null; }); else lnSay(msg + (z && z.near || why.live || why.words || why.pic ? '' : ' The space keeps ' + (got.length > 1 ? 'them.' : 'it.'))); return { got: got, tid: tid };
    }
    function spSee(r) { var a = spFree(), W = host.clientWidth / view.z, H = host.clientHeight / view.z; if (Math.abs(r.x + r.w / 2 - a[0]) > W * 0.3 || Math.abs(r.y + Math.min(r.h, H * 0.4) / 2 - a[1]) > H * 0.22) spCentre({ x: r.x, y: r.y, w: r.w, h: Math.min(r.h, H * 0.4) }); } // are they in sight?
    function spOneCard(L) { // one card with the words of all, each with its way back (what Collect's Make card does)
      var st = '', sc = '', left = 0, md = L.map(function (e) { var x = spReal(e), t = !x ? '' : x.k === 'md' ? x.md : x.k === 'words' ? String(spWordsOf(x.b)).replace(/\s+$/, '') + '\n\n' + spWay({ src: e.src, ttl: x.ttl }) : ''; if (!t.trim()) { left++; return ''; } if (!st) { st = (x.st === 'sticky' ? 'sticky' : 'card'); sc = st === 'sticky' ? x.sc : ''; } return t; }).filter(Boolean).join('\n\n');
      if (!md) { lnSay('There are no words in these.'); return; } spPutDown([1], '', null, function () { var q = { md: md }; if (sc) q.sc = sc; return lnBorn(st, 24, 24, null, q); }, left);
    }
    // ---- fingers, over another note: a card is pulled out, everything else moves the view ----
    function spPull(D, ev) {
      var z = spOver(ev.clientX, ev.clientY) ? null : spZone(ev, D.c); if (SP.els[D.c]) SP.els[D.c].classList.add('sp-out'); if (D.tile) D.tile.classList.add('sp-out'); if ((D.z && D.z.el) !== (z && z.el)) { if (D.z && D.z.el) D.z.el.classList.remove('sp-aim'); if (z && z.el) z.el.classList.add('sp-aim'); } if (z && z.page) z.say = 'Here'; D.z = z; spGhost(D.c, ev.clientX, ev.clientY, z ? z.say : '');
    }
    function spLet(D, ok) {
      if (D.c && SP.els[D.c]) SP.els[D.c].classList.remove('sp-out'); if (D.tile) D.tile.classList.remove('sp-out'); if (ok && !D.on) { if (!D.c) { if (!SP.pick.length) return; SP.pick = []; } else { var i = SP.pick.indexOf(D.c); if (i >= 0) SP.pick.splice(i, 1); else SP.pick.push(D.c); } if (!D.tile) spMark(); else D.tile.setAttribute('aria-checked', String(SP.pick.indexOf(D.c) >= 0)); spFoot(); }
      else if (ok && D.c && D.z && SP.G[D.c]) { spPutGo([SP.G[D.c]], D.z, { left: D.x2 || 40, right: (D.x2 || 40) + 200, top: innerHeight / 2, bottom: innerHeight / 2 }); return; } if (SP.dirty) spDraw();
    }
    function spEdge(W) { // swiped on past its first or last thing: the browser would leave the note
      var t0 = null; W.addEventListener('touchstart', function (e) { var t = e.touches[0]; t0 = { x: t.clientX, y: t.clientY, l: W.scrollLeft <= 1, r: W.scrollLeft >= W.scrollWidth - W.clientWidth - 1 }; }, { passive: true });
      W.addEventListener('touchmove', function (e) { var t = e.touches[0], dx = t0 && t.clientX - t0.x; if (!t0) return; if (e.cancelable && (dx > 0 && t0.l || dx < 0 && t0.r)) e.preventDefault(); }, { passive: false });
    }
    function spRowTouch() { // the slim row: along it swipes, up out of it pulls a card
      var W = SP.row, d = null; spEdge(W); spEdge(SP.ft); function aim() { if (d.z && d.z.el) d.z.el.classList.remove('sp-aim'); spGhost(); }
      function lift() { if (!d || d.on) return; d.on = true; SP.D = d; try { W.setPointerCapture(d.id); } catch (x) {} spPull(d, d.ev); }
      W.addEventListener('pointerdown', function (ev) { var t = ev.target.closest('.t'); if (!t || ev.button > 0 || d) return; if (LN) lnEditEnd(true); d = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, c: t.dataset.g, tile: t, ev: ev, mouse: ev.pointerType === 'mouse' }; d.t = setTimeout(lift, 330); });
      W.addEventListener('pointermove', function (ev) { if (!d || ev.pointerId !== d.id) return; d.ev = ev; var dx = Math.abs(ev.clientX - d.x), dy = Math.abs(ev.clientY - d.y); if (!d.on) { if (Math.hypot(dx, dy) < 9) return; clearTimeout(d.t); if (dy > dx || d.mouse || W.style.touchAction) lift(); else { d = null; return; } } spPull(d, ev); });
      function up(ev) { if (!d || ev.pointerId !== d.id) return; clearTimeout(d.t); var D = d; aim(); d = null; if (SP) SP.D = null; if (D.on) { W._no = Date.now(); if (SP) spLet(D, ev.type === 'pointerup'); else return; } }
      W.addEventListener('pointerup', up); W.addEventListener('pointercancel', up); W.addEventListener('touchmove', function (e) { if (d && d.on && e.cancelable) e.preventDefault(); }, { passive: false });
      W.addEventListener('click', function (e) { var t = e.target.closest('.t'); if (!t || Date.now() - (W._no || 0) < 300) return; spLet({ c: t.dataset.g, tile: t }, true); });
      W.addEventListener('wheel', function (e) { if (!e.deltaX && e.deltaY) W.scrollLeft += e.deltaY; }, { passive: true });
    }
    ['pointerup', 'keyup'].forEach(function (k) { on(document, k, function () { if (SP) { setTimeout(spLabel, 90); setTimeout(spLabel, 420); } }); }); // another card in hand: the button says so
    on(host, 'pointermove', function (ev) { var d = drag; if (d && ev.pointerId === d.id && (d.type === 'move' || d.type === 'ink' && eng.movingSel())) spPageMove(ev, d); });
    on(window, 'resize', function () { if (SP) { spPlace(); if (SP.E) keepCaret(); } }); if (window.visualViewport) on(window.visualViewport, 'resize', function () { if (SP) { spPlace(); if (SP.E) keepCaret(); } });
    on(document, 'pointerdown', function (e) { if (spPopEl && !(e.target.closest && e.target.closest('.sp-pop, .sp-nm'))) spPopOff(); if (SP && SP.E && e.target.closest && e.target.closest('#canvasHost, .lin')) spEditEnd(); }, true);
    on(document, 'keydown', function (e) { if (e.key !== 'Escape' || !SP) return; if (spPopOff()) { e.preventDefault(); e.stopPropagation(); } else if (SP.E) { e.preventDefault(); e.stopPropagation(); spEditEnd(); } else if (SP.pick.length && (SP.full || SP.el.contains(document.activeElement))) { SP.pick = []; spMark(); spFoot(); } else if (SP.full && !document.querySelector('.ldcard, .lc-back') && spBackKey()) { e.preventDefault(); e.stopPropagation(); } }, true);
        self.lineage = function () { return !!LN; };
    self.linCanvas = function () { if (LN) lnCanvas(lnCur()); };
    self.linType = function () { if (LN && lnCur()) { if (lnModel().N[lnCur()].b || lcOf(lnModel().N[lnCur()])) lnEdit(lnCur()); else lnSay('This card has no text of its own: + adds one.'); } };
    self.linRedraw = function () { if (LN) { LN.mid = null; lnFineOff(); LN.old = true; lnEditEnd(); lnRender(); } };

    // ---- Tidy (3.88, #300): every level of the page put in order, in one of two ways. Boxes: what is in an artboard sits in it side by
    // side in rows. Columns: each top artboard is a column, read top to bottom. Only places change (and an artboard gets the size of
    // what is in it): words, looks, sizes of cards, connectors and what is in what stay, and so does the order of the cards in Nest.
    // A card and the lines drawn on it, or a line that joins two cards, move as one piece. Linked cards (A to B on one level) stand
    // beside A, in Columns below it. An artboard with a background or of a ready size is moved whole. Locked things stay where they are; the rest goes round them. One step for Undo.
    // (3.98, #337) What was placed by hand (hp) stays too, with the drawings on it, and what is in it is still put in order; an artboard sized by hand (hs) keeps its size, or grows.
    var TD_GAP = [80, 40, 28, 20], TD_PAD = [40, 28, 20], TD_TOP = [0, 50, 34, 26], TD_LAB = 28, TD_LINK = 72;
    var TD_READY = [[412, 915], [1280, 800], [1440, 900], [1920, 1080], [794, 1123], [559, 794], [1080, 1080], [1080, 1920]]; // the ready sizes of an artboard (ABSIZE in app.js)
    function tdP(v) { return Object.assign({ way: '', shade: true }, hooks.tidyPref ? hooks.tidyPref(v) : v); }
    function tdReady(r) { var w = Math.round(r.w), h = Math.round(r.h); return TD_READY.some(function (s) { return s[0] === w && s[1] === h || s[0] === h && s[1] === w; }); }
    function tdPlan(cols) {
      var T = lnModel(), all = eng.linAll(), bgs = {}, D = { c: {}, i: new Map(), size: {} }, inAb = {};
      eng.artboards().forEach(function (a) { if (a.bg) bgs[a.id] = 1; });
      all.forEach(function (q) { var k = q.ab && T.N[q.ab] ? q.ab : LN_TOP; (inAb[k] = inAb[k] || []).push(q); });
      function at(L, i) { return L[Math.min(i, L.length - 1)]; }
      function locked(n) { var L = n.b && layerOfBox(n.b); return !!(n.lock || L && L.lock); }
      function whole(id) { return !!bgs[id] || tdReady(T.N[id].r); }
      function fits(id) { // it takes the size of what is in it. Paper only grows; an artboard with a background or a ready size (a slide, a web page) is a page of its own: moved whole, what is on it stays as it was made
        return T.N[id].k === 'ab' && !T.N[id].hs && !whole(id);
      }
      function touch(a, b, g) { return a.x < b.x + b.w + g && a.x + a.w + g > b.x && a.y < b.y + b.h + g && a.y + a.h + g > b.y; }
      function holds(r, x, y) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
      function pts(q) { // some points of a pen line, else null: its box says too little when it runs slantwise
        if (q.pt !== undefined) return q.pt; var p = (q.it.t === 's' || q.it.t === 'c') && Array.isArray(q.it.p) && q.it.p.length ? q.it.p : null; if (!p) return (q.pt = null);
        var n = Math.max(1, Math.floor(p.length / 40)); q.pt = p.filter(function (x, i) { return i % n === 0 || i === p.length - 1; }); return q.pt;
      }
      function near(q, r, g) { if (!touch(q.r, r, g)) return false; var p = pts(q), R = { x: r.x - g, y: r.y - g, w: r.w + 2 * g, h: r.h + 2 * g }; return !p || p.some(function (z) { return holds(R, z[0], z[1]); }); }
      function level(c, lvl) { // puts what is directly in c in order; returns c's new size, or null when there is nothing to do
        var ck = c || LN_TOP, ids = T.by[ck] || [], C = c && T.N[c], par = {}, fixed = [], g = at(TD_GAP, lvl), pad = at(TD_PAD, lvl - 1);
        if (c && (!ids.length || C.k === 'ab' && whole(c)) || lvl > 40) return null;
        function top(x) { while (par[x] !== x) x = par[x] = par[par[x]]; return x; }
        function join(a, b) { if (!(a in par)) par[a] = a; if (!(b in par)) par[b] = b; a = top(a); b = top(b); if (a !== b) par[b] = a; }
        var pins = [], lines = (inAb[ck] || []).filter(function (q) { if (!q.vis || T.N[q.id]) return false; if (q.lock) { fixed.push(q.r); pins.push(q.r); return false; } return true; });
        var cards = ids.filter(function (id) { var r = T.N[id].r; if (locked(T.N[id]) || pins.some(function (q) { return holds(r, q.x + q.w / 2, q.y + q.h / 2); })) { fixed.push(r); return false; } return true; }); // a card with something locked on it stays too
        cards.forEach(function (id) { par['c' + id] = 'c' + id; }); lines.forEach(function (q) { par['i' + q.id] = 'i' + q.id; });
        lines.forEach(function (q) { if (q.it.g) join('g' + q.it.g, 'i' + q.id); if (q.it.mi) join('i' + q.it.mi, 'i' + q.id); });
        // lines close together are one drawing
        for (var i = 0; i < lines.length; i++) for (var j = i + 1; j < lines.length; j++) if (touch(lines[i].r, lines[j].r, 16) && near(lines[i], lines[j].r, 16) && near(lines[j], lines[i].r, 16)) join('i' + lines[i].id, 'i' + lines[j].id);
        // a drawing on a card goes with that card; one that reaches from card to card holds them together
        lines.map(function (q) {
          var hit = cards.filter(function (id) { return near(q, T.N[id].r, 10); }), on = hit.filter(function (id) { return holds(T.N[id].r, q.r.x + q.r.w / 2, q.r.y + q.r.h / 2); });
          return [q, on.length ? [on.sort(function (a, b) { return T.N[a].r.w * T.N[a].r.h - T.N[b].r.w * T.N[b].r.h; })[0]] : hit];
        }).forEach(function (z) { z[1].forEach(function (id) { join('c' + id, 'i' + z[0].id); }); });
        cards.forEach(function (id) {
          var n = T.N[id], k = n.b ? n.b.g : n.it && n.it.g; if (k) join('g' + k, 'c' + id);
          if (n.k === 'text') cards.forEach(function (p) { var q = T.N[p]; if (q.k === 'item' && holds(q.r, n.r.x + Math.min(20, n.r.w / 2), n.r.y + n.r.h / 2)) join('c' + p, 'c' + id); }); // words written over a picture
        });
        // the pieces: { cards, its, x, y, w, h (with the new sizes of its artboards), off: where each part goes inside it }
        var P = {}, L = [], stay = [];
        function piece(k) { k = top(k); if (!P[k]) { P[k] = { cards: [], its: [], off: {}, w: 0, h: 0 }; L.push(P[k]); } return P[k]; }
        cards.forEach(function (id) { piece('c' + id).cards.push(id); }); lines.forEach(function (q) { piece('i' + q.id).its.push(q); });
        var home = {};
        L.forEach(function (p) {
          var keep = p.keep = p.cards.some(function (id) { return T.N[id].hp; }), parts = p.cards.map(function (id) { if (!keep) home[id] = p; return { id: id, r: T.N[id].r }; }).concat(p.its.map(function (q) { return { q: q, r: q.r }; })), grow = [];
          p.cards.forEach(function (id) { var n = T.N[id], s = n.k === 'ab' || n.k === 'paper' ? level(id, lvl + 1) : null; if (s) { D.size[id] = s; grow.push([id, n.r, s.w - n.r.w, s.h - n.r.h]); } });
          var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          parts.forEach(function (z) {
            var dx = 0, dy = 0; if (!keep) grow.forEach(function (q) { if (z.id === q[0]) return; if (z.r.x >= q[1].x + q[1].w - 1) dx += q[2]; if (z.r.y >= q[1].y + q[1].h - 1) dy += q[3]; });
            z.x = z.r.x + dx; z.y = z.r.y + dy; z.w = z.id && D.size[z.id] ? D.size[z.id].w : z.r.w; z.h = z.id && D.size[z.id] ? D.size[z.id].h : z.r.h;
            x0 = Math.min(x0, z.x); y0 = Math.min(y0, z.y); x1 = Math.max(x1, z.x + z.w); y1 = Math.max(y1, z.y + z.h);
          });
          p.x = x0; p.y = y0; p.w = x1 - x0; p.h = y1 - y0; p.parts = parts;
          p.lab = p.cards.some(function (id) { var n = T.N[id], z = parts.filter(function (q) { return q.id === id; })[0]; return n.k !== 'text' && n.k !== 'item' && z.y < y0 + TD_LAB; });
          p.col = p.cards.some(function (id) { return T.N[id].k === 'ab' || (T.by[id] || []).length; });
          if (keep) { var up = p.lab ? TD_LAB : 0, sr = { x: p.x, y: p.y - up, w: p.w, h: p.h + up }; stay.push(sr); fixed.push(sr); } // the rest goes round it
        });
        L = L.filter(function (p) { return !p.keep; });
        // their order: the cards as in Nest, linked ones after the card they hang under, drawings where they lie
        var tops = (T.kids[ck] || []).filter(function (k) { return k.how !== 'ln' && home[k.id]; }).map(function (k) { return k.id; }), isTop = {}, seen = [], order = [];
        tops.forEach(function (id) { if (seen.indexOf(home[id]) < 0) { seen.push(home[id]); order.push(home[id]); home[id].first = id; } isTop[id] = 1; });
        L.forEach(function (p) { p.tops = p.cards.filter(function (id) { return isTop[id]; }).length; });
        function under(p) { // the pieces linked under this one
          var out = []; p.cards.forEach(function (id) { T.kids[id].forEach(function (k) { var q = k.how === 'ln' && T.N[k.id].c === T.N[id].c && home[k.id]; if (q && seen.indexOf(q) < 0) { seen.push(q); q.first = k.id; out.push(q); } }); }); return out;
        }
        function gap(p) { var id = p.first, u = id && T.ups[id][0], K = u && T.kids[u.id] || []; return id && T.N[id].gp && K[0] && K[0].id !== id ? T.N[id].gp * GP_PX : 0; } // (3.100, #359) the space above it in Nest
        function tree(p) { // a piece with what is linked under it: { w, h, base, solo, lab, col, put: [[piece, x, y]] }
          var f = p.first && p.parts.filter(function (z) { return z.id === p.first; })[0], o = { gap: gap(p), w: p.w, h: p.h, base: f ? f.y - p.y : 0, solo: p.tops > 1, lab: p.lab, col: p.col, put: [[p, 0, 0]], p: p }, ks = under(p).map(tree), side = !cols || !c, x = side ? p.w + TD_LINK : 32, y = side ? 0 : p.h + g;
          ks.forEach(function (k, i) { if (i) y += k.gap; if (k.lab && (i || !side)) y += TD_LAB; k.put.forEach(function (z) { o.put.push([z[0], x + z[1], y + z[2]]); }); o.w = Math.max(o.w, x + k.w); o.h = Math.max(o.h, y + k.h); if (k.lab && !i && side) o.lab = true; y += k.h + (side ? Math.min(g, 40) : g); });
          return o;
        }
        var S = order.map(tree);
        L.filter(function (p) { return p.cards.length && seen.indexOf(p) < 0; }).sort(function (a, b) { return a.y - b.y || a.x - b.x; }).forEach(function (p) { if (seen.indexOf(p) >= 0) return; seen.push(p); S.push(tree(p)); }); // linked under something locked
        var draws = L.filter(function (p) { return !p.cards.length; });
        if (draws.length) {
          var Rq = {}, keys = S.map(function (s, i) { Rq['k' + i] = s.p; return 'k' + i; }), dk = draws.map(function (p, i) { Rq['d' + i] = p; return 'd' + i; }), mix = lnOrder(keys.concat(dk), Rq), was = keys.join(), dt = draws.map(tree);
          if (mix.filter(function (k) { return k[0] === 'k'; }).join() === was) S = mix.map(function (k) { return k[0] === 'k' ? S[+k.slice(1)] : dt[+k.slice(1)]; });
          else dt.sort(function (a, b) { return a.p.y - b.p.y || a.p.x - b.p.x; }).forEach(function (d) { var m = d.p.y + d.p.h / 2, n = 0; while (n < S.length && S[n].p.y + S[n].p.h / 2 <= m) n++; S.splice(n, 0, d); });
        }
        if (!S.length && !(c && stay.length)) return null;
        if (c && L.length === 1 && L[0].its.length && L[0].cards.length > 1 && !fixed.length && !L[0].cards.some(function (id) { return D.size[id]; }) && L[0].x >= C.r.x - 1 && L[0].y >= C.r.y - 1 && L[0].x + L[0].w <= C.r.x + C.r.w + 1 && L[0].y + L[0].h <= C.r.y + C.r.h + 1) return null; // all of it one drawing with words on it: a design
        // the rows
        var X0, Y0;
        if (c) { X0 = C.r.x + pad; Y0 = C.r.y + pad; if (C.b && String(C.b.md || '').trim()) { var pm = editors[C.b.id] && editors[C.b.id].el.querySelector('.ProseMirror'), last = pm && pm.lastElementChild; if (last) Y0 = Math.max(Y0, C.r.y + Math.min(C.r.h, last.offsetTop + last.offsetHeight + 16)); } }
        else { X0 = Math.max(0, Math.min.apply(null, L.concat(stay).map(function (p) { return p.x; }))); Y0 = Math.max(S[0].lab ? 40 : 0, Math.min.apply(null, L.concat(stay).map(function (p) { return p.y; }))); }
        function rowsOf(list, W) { var out = [], r = null, x = 0; list.forEach(function (s) { if (!r || s.solo || r.solo || x + g + s.gap + s.w > W + 0.5) { r = [s]; r.solo = s.solo; out.push(r); x = s.w; } else { r.push(s); x += g + s.gap + s.w; } }); return out; }
        function rowW(r) { return r.reduce(function (a, s, i) { return a + s.w + g + (i ? s.gap : 0); }, -g); }
        function rowH(r) { var b = Math.max.apply(null, r.map(function (s) { return s.base; })); return Math.max.apply(null, r.map(function (s) { return b - s.base + s.h; })); }
        function pack(list, ar) { // the width that gives the most even shape
          var lo = Math.max.apply(null, list.map(function (s) { return s.w; })), hi = rowW(list), best = null, bs = Infinity;
          for (var i = 0; i <= 40; i++) { var R = rowsOf(list, lo + (hi - lo) * i / 40), w = Math.max.apply(null, R.map(rowW)), h = R.reduce(function (a, r, i) { return a + rowH(r) + g + (i ? r[0].gap : 0) + (r.some(function (s) { return s.lab; }) ? TD_LAB : 0); }, 0), q = Math.max(w / ar, h) + 0.02 * (w + h); if (q < bs - 0.5) { bs = q; best = R; } }
          return best;
        }
        var rows = [];
        if (!S.length) rows = []; else if (!cols) rows = c && C.k === 'ab' && C.hs ? rowsOf(S, C.r.w - 2 * pad) : pack(S, c ? 1.15 : 1);
        else if (c) rows = S.map(function (s) { return [s]; });
        else { // the artboards of a run side by side; what stands between them in rows of its own
          var runs = [], wide = 0, dr = S.filter(function (s) { return !s.p.cards.length; }); S = S.filter(function (s) { return s.p.cards.length; }).concat(dr); // loose drawings at the end
          var i0 = 0, i1 = S.length - 1; while (i0 < S.length && !S[i0].col) i0++; while (i1 > i0 && !S[i1].col) i1--; for (; i0 < i1; i0++) if (!S[i0].col && S[i0 - 1].col && S[i0 + 1].col) S[i0].col = true; // one loose card between two artboards is a column too
          S.forEach(function (s) { var l = runs[runs.length - 1]; if (!l || l.col !== s.col) { l = [s]; l.col = s.col; runs.push(l); } else l.push(s); });
          runs.forEach(function (r) { if (r.col) wide = Math.max(wide, rowW(r)); });
          runs.forEach(function (r) { rows = rows.concat(r.col ? rowsOf(r, Infinity) : wide ? rowsOf(r, wide) : r.map(function (s) { return [s]; })); });
        }
        var y = Y0, right = X0, foot = Y0, put = [];
        if (stay.length && !cols && S.length) { // (3.98) in Boxes the rest flows round what stays, in the same order: beside it where there is room, else below
          var W = X0 + (c && C.k === 'ab' && C.hs ? C.r.w - 2 * pad : Math.max(Math.max.apply(null, rows.map(rowW)), Math.max.apply(null, stay.map(function (f) { return f.x + f.w; })) - X0)), i2 = 0, turns = 0; rows = [];
          while (i2 < S.length && turns++ < 4000) {
            var y1 = y + (S.slice(i2).some(function (s) { return s.lab; }) ? y > Y0 ? TD_LAB : Math.min(34, at(TD_TOP, lvl)) : 0) + (y > Y0 ? S[i2].gap : 0), x2 = X0, low = -1, under = Infinity;
            for (; i2 < S.length; i2++) {
              var s2 = S[i2], up2 = s2.lab ? TD_LAB : 0, hit2, tr = 0; if (low >= 0 && (s2.solo || S[i2 - 1].solo)) break; if (low >= 0) x2 += s2.gap;
              do { hit2 = fixed.filter(function (f) { return touch({ x: x2 - 10, y: y1 - up2, w: s2.w + 20, h: s2.h + up2 }, f, 2); })[0]; if (hit2) { under = Math.min(under, hit2.y + hit2.h); x2 = hit2.x + hit2.w + g; } } while (hit2 && tr++ < 400);
              if (x2 + s2.w > W + 0.5 && (x2 > X0 || low >= 0)) break; // no room left in this row
              put.push([s2, x2, y1]); right = Math.max(right, x2 + s2.w); low = Math.max(low, y1 + s2.h); x2 += s2.w + g;
            }
            if (low >= 0) { foot = Math.max(foot, low); y = low + g; } else y = Math.max(y + 1, under + g);
          }
        }
        rows.forEach(function (r) {
          if (y > Y0) y += r[0].gap;
          if (r.some(function (s) { return s.lab; })) y += y > Y0 ? TD_LAB : at(TD_TOP, lvl);
          var b = Math.max.apply(null, r.map(function (s) { return s.base; })), n = 0, hit;
          do { hit = 0; var x = X0; r.forEach(function (s, i) { if (i) x += s.gap; var q = { x: x, y: y + b - s.base, w: s.w, h: s.h }; fixed.forEach(function (f) { if (touch(q, f, 12)) hit = Math.max(hit, f.y + f.h); }); x += s.w + g; }); if (hit) y = hit + g; } while (hit && n++ < 200); // below what is locked there
          x = X0; r.forEach(function (s, i) { if (i) x += s.gap; put.push([s, x, y + b - s.base]); x += s.w + g; }); right = Math.max(right, x - g); y += rowH(r); foot = y; y += g;
        });
        put.forEach(function (z) {
          z[0].put.forEach(function (q) {
            var p = q[0], dx = Math.round(z[1] + q[1] - p.x), dy = Math.round(z[2] + q[2] - p.y);
            p.parts.forEach(function (k) { var d = [Math.round(k.x - k.r.x) + dx, Math.round(k.y - k.r.y) + dy]; if (k.id) D.c[k.id] = d; else D.i.set(k.q.it, d); });
          });
        });
        if (!c) return null;
        fixed.forEach(function (f) { right = Math.max(right, f.x + f.w); foot = Math.max(foot, f.y + f.h); });
        if (cols) put.forEach(function (z) { var id = z[0].put.length === 1 && z[0].p.parts.length === 1 && z[0].p.cards[0]; if (id && D.size[id] && fits(id)) D.size[id].w = Math.round(right - X0); }); // in a column, the artboards in it are as wide as the column
        var w = Math.ceil(right - C.r.x + pad), h = Math.ceil(foot - C.r.y + pad);
        return fits(c) ? { w: Math.max(w, 160), h: Math.max(h, 90) } : { w: Math.max(w, Math.round(C.r.w)), h: Math.max(h, Math.round(C.r.h)) };
      }
      level(null, 0);
      // from places in each artboard to places on the page: an artboard's own move goes to all that is in it, seen or not
      var G = {}, out = { ab: {}, box: {}, it: [], size: [], n: 0 };
      function go(id, n) { if (!id || !T.N[id]) return [0, 0]; if (G[id]) return G[id]; var u = n < 60 ? go(T.N[id].c, n + 1) : [0, 0], d = D.c[id] || [0, 0]; return (G[id] = [u[0] + d[0], u[1] + d[1]]); }
      function far(d) { return Math.abs(d[0]) > 1 || Math.abs(d[1]) > 1; } // (a pixel is only rounding)
      function mark(o, k, d) { if (d[0] || d[1]) { o[k] = d; if (far(d)) out.n++; } }
      Object.keys(T.N).forEach(function (id) {
        var n = T.N[id], d = go(id, 0); if (n.k === 'draw') return;
        if (n.k === 'ab' || n.k === 'paper') mark(out.ab, id, d); if (n.b) mark(out.box, n.b.id, d); if (n.k === 'item' && (d[0] || d[1])) { out.it.push([n.it, d]); if (far(d)) out.n++; }
        var s = D.size[id]; if (s && (Math.abs(s.w - n.r.w) > 1 || Math.abs(s.h - n.r.h) > 1)) { out.size.push([id, s]); out.n++; }
      });
      all.forEach(function (q) { if (T.N[q.id]) return; var u = go(q.ab, 0), d = D.i.get(q.it) || [0, 0], e = [u[0] + d[0], u[1] + d[1]]; if (e[0] || e[1]) { out.it.push([q.it, e]); if (far(e)) out.n++; } });
      boxes.forEach(function (b) { if (T.N[b.id] || T.tb[b.id]) return; if (b.ab) mark(out.box, b.id, go(b.ab, 0)); }); // a text on a hidden layer
      return out;
    }
    // (3.97.2) Paper keeps the height it got when something was put on it, or when it had more words. Tidy makes paper that is
    // much taller than what it holds shorter: any kind, never below its usual size, its words or what lies on it, and never
    // paper sized by hand (`hs`) or locked. Paper on paper first, so the one underneath can follow.
    function tdShorten() {
      var T = lnModel(), all = eng.linAll(), done = false;
      function deep(id) { var d = 0; while (T.N[id] && T.N[id].c && d < 40) { id = T.N[id].c; d++; } return d; }
      Object.keys(T.N).filter(function (id) { return T.N[id].k === 'paper'; }).sort(function (a, b) { return deep(b) - deep(a); }).forEach(function (id) {
        var q = lnModel().N[id]; if (!q || !q.b || !q.tb || !q.b.st || q.lock) return;
        var y = layerOfBox(q.b), e = editors[q.b.id], P = PAPER[q.b.st]; if (y && y.lock || !e || !P || eng.paperHs(q.b.id)) return;
        if (e.pending) e.make();
        var mh = e.el.style.getPropertyValue('--qn-mh'), now = e.el.offsetHeight; e.el.style.setProperty('--qn-mh', '0px'); var need = e.el.offsetHeight; e.el.style.setProperty('--qn-mh', mh); // as tall as its words alone
        var r = q.r, low = (lnModel().by[id] || []).map(function (x) { return lnModel().N[x].r; }).concat(all.filter(function (z) { var cx = z.r.x + z.r.w / 2, cy = z.r.y + z.r.h / 2; return z.ab === id || cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h; }).map(function (z) { return z.r; })).reduce(function (m, o) { return Math.max(m, o.y + o.h + 20 - r.y); }, 0);
        var to = Math.ceil(Math.max(P.h, need, low)); if (now <= to + 40) return;
        var w = Math.round(q.b.w || r.w); q.b.h = to; e.el.style.setProperty('--qn-mh', to + 'px'); eng.linSet(id, { w: w, h: to, mh: to }); layout(); done = true;
      });
      return done;
    }
    function tdRound(cols) {
      var M1, any = false, k = 0;
      while (k++ < 4 && (M1 = tdPlan(cols)).n) { // again when a wider paper needed less height for its words
        any = true; var by = {};
        boxes.forEach(function (b) { var d = M1.box[b.id]; if (!d) return; if (!b.w && editors[b.id]) b.w = Math.round(editors[b.id].el.offsetWidth); b.x += d[0]; b.y += d[1]; }); // (a box without a width of its own gets one from its place)
        var set = function (d) { var j = d.join(); return (by[j] = by[j] || { d: d, it: [], ab: [] }); };
        M1.it.forEach(function (q) { set(q[1]).it.push(q[0]); }); Object.keys(M1.ab).forEach(function (id) { set(M1.ab[id]).ab.push(id); });
        eng.linShiftAll(Object.keys(by).map(function (j) { return by[j]; }));
        var N = lnModel().N; M1.size.forEach(function (q) { var n = N[q[0]], w = Math.round(q[1].w), h = Math.round(q[1].h); if (n.b && n.tb) { n.b.w = w; n.b.h = h; eng.linSet(q[0], { w: w, h: h, mh: h }); } else eng.linSet(q[0], { w: w, h: h }); });
        layout();
      }
      return any;
    }
    // (3.98, #337, #338) What was placed or sized by hand, in reading order, the artboard before what is in it. Locked things
    // aren't in it: they stay anyway. Nor is the size of a page (a background, a ready size): Tidy never changes it.
    function tdHand() {
      var T = lnModel(), bg = {}, out = [], seen = {}; eng.artboards().forEach(function (a) { if (a.bg) bg[a.id] = 1; });
      function add(id, lv) {
        if (seen[id]) return; seen[id] = 1; var n = T.N[id], L = n.b && layerOfBox(n.b), hs = n.hs && (n.k === 'paper' || n.k === 'ab' && !bg[id] && !tdReady(n.r));
        if (n.k !== 'draw' && !n.lock && !(L && L.lock) && (n.hp || hs)) out.push({ id: id, n: n, nm: lnTitle(n), hp: n.hp, hs: hs, r: n.r });
        lnOrder(T.by[id] || [], T.R).forEach(function (x) { if (lv < 60) add(x, lv + 1); });
      }
      lnOrder(T.by[LN_TOP] || [], T.R).forEach(function (id) { add(id, 0); }); return out;
    }
    function tdAuto(list) { // these are automatic again: no marks, and paper has the usual size of its kind (or room for what is drawn on it; its words and cards make it taller by themselves)
      var all = eng.linAll(), N = lnModel().N;
      list.forEach(function (q) {
        var b = q.n.b, r = q.r, P = b && b.st && PAPER[b.st], e = b && editors[b.id]; if (q.n.k === 'text') delete b.hp;
        if (!q.hs || q.n.k !== 'paper' || !P || !e) return; if (e.pending) e.make();
        var w = P.w, h = P.h; all.forEach(function (z) { var cx = z.r.x + z.r.w / 2, cy = z.r.y + z.r.h / 2; if (N[z.id] || !(z.ab === q.id || cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h)) return; w = Math.max(w, z.r.x + z.r.w + 20 - r.x); h = Math.max(h, z.r.y + z.r.h + 20 - r.y); });
        w = Math.ceil(w); h = Math.ceil(h); b.w = w; b.h = h; e.el.style.setProperty('--qn-mh', h + 'px'); eng.linSet(q.id, { w: w, h: h, mh: h });
      });
      eng.handOff(list.filter(function (q) { return q.n.k === 'ab' || q.n.k === 'paper'; }).map(function (q) { return q.id; }), list.filter(function (q) { return q.n.k === 'item'; }).map(function (q) { return q.n.it; }));
      layout();
    }
    function tdLetGo() { mapStop(); flushAll(); select(null); eng.finishText(); eng.clearSelection(); if (eng.curveStop) eng.curveStop(); if (eng.vectorStop) eng.vectorStop(); if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur(); }
    function tidy(cols, on) { // on: what he ticked (by id), automatic again. Returns whether anything changed
      if (LN) return false; tdLetGo();
      record(); var off = on ? tdHand().filter(function (q) { return on[q.id]; }) : []; if (off.length) tdAuto(off);
      var any = tdRound(cols) || !!off.length;
      if (tdShorten()) { any = true; tdRound(cols); } // shorter paper: the rest closes up
      if (any) eng.linDone(); tdFit(cols); return any;
    }
    function tdFit(cols) { // all of it on the screen, never bigger than it is; Columns: all of them side by side, from the top
      var B = contentBox(); eng.artboards().forEach(function (a) { B = lnBoth(B, { x: a.x + M, y: a.y + M - 24, w: a.w, h: a.h + 24 }); }); if (!B) return;
      var F = freeArea(), c = Math.abs(Math.cos(view.r)), s = Math.abs(Math.sin(view.r)), zw = (F.w - 24) / (B.w * c + B.h * s), zh = (F.h - 24) / (B.w * s + B.h * c);
      if (cols && !view.r && zh < zw) { animateView(Math.min(1, zw), 0, [B.x + B.w / 2, B.y], [F.x + F.w / 2, F.y + 12]); return; }
      animateView(Math.min(1, zw, zh), view.r, [B.x + B.w / 2, B.y + B.h / 2], [F.x + F.w / 2, F.y + F.h / 2]);
    }
    // Its button, beside •••: there as soon as the page has two things to put in order.
    var tdBtn = el('button', 'qn-tidybtn hidden'), tdEl = null, tdT = 0;
    tdBtn.type = 'button'; tdBtn.title = 'Tidy the page'; tdBtn.setAttribute('aria-label', 'Tidy the page'); tdBtn.setAttribute('aria-haspopup', 'dialog');
    tdBtn.innerHTML = lnSvg('<rect x="3" y="4" width="8" height="7" rx="1.500"/><rect x="3" y="14" width="8" height="6" rx="1.500"/><rect x="14" y="4" width="7" height="4" rx="1.500"/><rect x="14" y="11" width="7" height="9" rx="1.500"/>', 22);
    (function () { var f = document.getElementById('menuFab'); if (f) f.insertAdjacentElement('afterend', tdBtn); else host.appendChild(tdBtn); })();
    tdBtn.addEventListener('click', function () { if (TC) tcOff(); else if (tdEl) tdOff(); else tdOpen(); });
    function tdSoon() { if (!tdT) tdT = setTimeout(tdSee, 250); }
    function tdSee() { tdT = 0; var n = eng.abIds().length; if (n < 2) { var t = {}; eng.artboards().forEach(function (a) { if (a.paper) t[a.id] = 1; }); n -= Object.keys(t).length; n += boxes.filter(function (b) { return b.st || String(b.md || '').trim(); }).length; } if (n < 2) n += eng.linItems().filter(function (q) { return q.card; }).length; tdBtn.classList.toggle('hidden', !!LN || n < 2); if (LN || n < 2) { tdOff(); tcOff(); } else if (TC) tcDraw(); }
    function tdPic(k) { // the pictures of the two ways
      var b = 'fill="none" stroke="currentColor" stroke-width="2"', a = 'fill="var(--accent)"', s = 'fill="var(--ab-shade)" stroke="currentColor" stroke-width="2"';
      return '<svg viewBox="0 0 96 60" aria-hidden="true">' + (k === 'boxes' ? '<rect x="4" y="4" width="88" height="52" rx="4" ' + s + '/><rect x="11" y="11" width="46" height="38" rx="3" ' + s + '/><rect x="17" y="17" width="15" height="11" rx="2" ' + a + '/><rect x="36" y="17" width="15" height="11" rx="2" ' + a + '/><rect x="17" y="32" width="15" height="11" rx="2" ' + a + '/><rect x="63" y="11" width="22" height="16" rx="2" ' + a + '/><rect x="63" y="32" width="22" height="16" rx="2" ' + a + '/>'
        : [4, 36, 68].map(function (x, i) { return '<rect x="' + x + '" y="4" width="24" height="' + [52, 40, 46][i] + '" rx="4" ' + s + '/>' + [10, 22, 34, 46].slice(0, [4, 3, 3][i]).map(function (y) { return '<rect x="' + (x + 5) + '" y="' + y + '" width="14" height="' + (i === 2 && y === 34 ? 11 : 7) + '" rx="1.500" ' + a + '/>'; }).join(''); }).join('')) + '</svg>';
    }
    function tdOpen() {
      tdOff(); flushAll(); var c = tdEl = el('div', 'td-card', document.body), P = tdP(), hn = tdHand().length; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Tidy the page');
      c.innerHTML = '<div class="tdh"><b>Tidy the page</b><button type="button" data-td="x" aria-label="Close">' + lnSvg(LNI.x, 18) + '</button></div><div class="tdw">' +
        [['boxes', 'Boxes', 'side by side, each inside its artboard'], ['cols', 'Columns', 'each big artboard a column, top to bottom']].map(function (q) { return '<button type="button" data-td="' + q[0] + '" aria-pressed="' + (P.way === q[0]) + '">' + tdPic(q[0]) + '<b>' + q[1] + '</b><small>' + q[2] + '</small></button>'; }).join('') +
        '</div>' + (hn ? '<button type="button" class="tds tdq" data-td="pick"><span>' + (hn === 1 ? '1 thing set by hand stays' : hn + ' things set by hand stay') + '<small>placed or sized by you</small></span><em>Choose \u203a</em></button>' : '') + '<button type="button" class="tds" role="switch" data-td="shade" aria-checked="' + !!P.shade + '"><span>A shade for each level</span><i></i></button><p>Artboards fit what is in them, and paper much taller than what is on it gets shorter. Looks stay. Undo brings it all back.</p>';
      tdBtn.setAttribute('aria-expanded', 'true');
      c.addEventListener('click', function (e) {
        var b = e.target.closest('[data-td]'), k = b && b.dataset.td; if (!k) return;
        if (k === 'x') { tdOff(); return; }
        if (k === 'pick') { tcOpen(); return; }
        if (k === 'shade') { var on = b.getAttribute('aria-checked') !== 'true'; tdP({ shade: on }); b.setAttribute('aria-checked', String(on)); tdShade(); return; }
        tdP({ way: k }); [].forEach.call(c.querySelectorAll('.tdw button'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        if (!tidy(k === 'cols')) lnSay(tdNone());
      });
      tdPlace();
    }
    function tdNone() { return tdHand().length ? 'Nothing moved: what you placed by hand stays. Choose in this card what may change.' : 'The page is tidy already.'; }
    // (3.98, #337, #338) Choosing what Tidy may change: a tick box on each thing set by hand, on the page or in a list. Ticked things are
    // automatic again. Meanwhile the tools step aside, and fingers and the pen only move, zoom and turn the page.
    function tcOpen() {
      if (LN || TC || !tdHand().length) return; tdOff(); tdLetGo();
      TC = { on: {}, look: null, raf: 0, m: {}, el: el('div', 'td-card tc-card', document.body), box: el('div', 'tc-marks', document.body) };
      TC.el.setAttribute('role', 'dialog'); TC.el.setAttribute('aria-label', 'Choose what Tidy may change');
      host.classList.add('td-on'); document.body.classList.add('td-pick'); tdBtn.setAttribute('aria-expanded', 'true');
      TC.el.addEventListener('click', function (e) {
        var b = e.target.closest('[data-tc]'), k = b && b.dataset.tc; if (!k || !TC) return;
        if (k === 'x') tcOff();
        else if (k === 'way') { tdP({ pick: b.dataset.v }); TC.look = null; tcDraw(); tcFit(); }
        else if (k === 'all' || k === 'none') { TC.on = {}; if (k === 'all') TC.list.forEach(function (q) { TC.on[q.id] = 1; }); tcTicks(); }
        else if (k === 'one') tcTick(b.dataset.id);
        else if (k === 'go') tcGo(b.dataset.id);
        else { var on = TC.on; tcOff(); tdP({ way: k }); if (!tidy(k === 'cols', on)) lnSay('Nothing moved: what you placed by hand stays.'); }
      });
      TC.box.addEventListener('click', function (e) { var b = e.target.closest('[data-id]'); if (b && TC) tcTick(b.dataset.id); });
      tcDraw(); tcFit();
    }
    function tcOff() { if (!TC) return; cancelAnimationFrame(TC.raf); TC.el.remove(); TC.box.remove(); TC = null; host.classList.remove('td-on'); document.body.classList.remove('td-pick'); tdBtn.setAttribute('aria-expanded', 'false'); }
    function tcTick(id) { if (TC.on[id]) delete TC.on[id]; else TC.on[id] = 1; tcTicks(); }
    var TCV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>';
    function tcEsc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
    function tcDraw() { // the card and the marks, from what is on the page now
      var L = TC.list = tdHand(), li = tdP().pick === 'list', was = TC.el.querySelector('.tcl'), top = was ? was.scrollTop : 0; if (!L.length) { tcOff(); return; }
      Object.keys(TC.on).forEach(function (id) { if (!L.some(function (q) { return q.id === id; })) delete TC.on[id]; });
      TC.el.innerHTML = '<div class="tdh"><b></b><span class="tcw">' + [['page', 'On the page', '<path d="M12 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/><path d="M14.500 6.500l2.500 2.500 4.500-5"/>'], ['list', 'In a list', '<path d="M4 7l1.500 1.500L8 5.500M4 15l1.500 1.500L8 13.500M12 7h8M12 15h8"/>']].map(function (q) { return '<button type="button" data-tc="way" data-v="' + q[0] + '" aria-pressed="' + ((q[0] === 'list') === li) + '" title="' + q[1] + '" aria-label="' + q[1] + '">' + lnSvg(q[2], 20) + '</button>'; }).join('') +
        '</span><button type="button" data-tc="x" aria-label="Close">' + lnSvg(LNI.x, 18) + '</button></div><p>Ticked: automatic again. The others stay as you made them.</p>' +
        (li ? '<div class="tcl">' + L.map(function (q) { return '<div><button type="button" class="tct" role="checkbox" data-tc="one" data-id="' + tcEsc(q.id) + '" aria-label="' + tcEsc(q.nm) + '"><i>' + TCV + '</i></button><button type="button" class="tcn" data-tc="go" data-id="' + tcEsc(q.id) + '" title="Show it on the page"><b>' + tcEsc(q.nm) + '</b><small>' + (q.hp && q.hs ? 'placed, sized' : q.hp ? 'placed' : 'sized') + '</small></button></div>'; }).join('') + '</div>' : '') +
        '<div class="tcf"><button type="button" data-tc="all">All</button><button type="button" data-tc="none">None</button><span></span><button type="button" class="p" data-tc="boxes">Boxes</button><button type="button" class="p" data-tc="cols">Columns</button></div>';
      if (li) TC.el.querySelector('.tcl').scrollTop = top;
      TC.m = {}; TC.box.innerHTML = ''; L.slice().sort(function (a, b) { return b.r.w * b.r.h - a.r.w * a.r.h; }).forEach(function (q) { // small things in front
        var o = el('div', 'tco', TC.box), t = null; if (!li) { t = el('button', 'tct', TC.box); t.type = 'button'; t.dataset.id = q.id; t.setAttribute('role', 'checkbox'); t.setAttribute('aria-label', q.nm); t.innerHTML = '<i>' + TCV + '</i>'; } TC.m[q.id] = { q: q, o: o, t: t };
      });
      tcTicks(); tdPlaceEl(TC.el); tcPlace();
    }
    function tcTicks() {
      var n = Object.keys(TC.on).length; TC.el.querySelector('.tdh b').textContent = 'Set by hand: ' + TC.list.length + ', ticked: ' + n;
      [TC.el, TC.box].forEach(function (p) { [].forEach.call(p.querySelectorAll('.tct'), function (b) { b.setAttribute('aria-checked', String(!!TC.on[b.dataset.id])); }); });
      var li = tdP().pick === 'list'; Object.keys(TC.m).forEach(function (id) { TC.m[id].o.classList.toggle('hidden', li && !TC.on[id] && TC.look !== id); });
    }
    function tcSoon() { if (!TC.raf) TC.raf = requestAnimationFrame(function () { if (TC) { TC.raf = 0; tcPlace(); } }); }
    function tcPlace() { // where the marks belong now
      var h = hostRect(); Object.keys(TC.m).forEach(function (id) {
        var m = TC.m[id], r = m.q.r, a = toScreen(r.x + M, r.y + M), c = toScreen(r.x + r.w + M, r.y + M);
        m.o.style.cssText = 'width:' + (r.w * view.z + 6).toFixed(1) + 'px;height:' + (r.h * view.z + 6).toFixed(1) + 'px;transform:translate(' + (h.left + a[0]).toFixed(1) + 'px,' + (h.top + a[1]).toFixed(1) + 'px) rotate(' + view.r + 'rad) translate(-3px,-3px)';
        if (m.t) m.t.style.transform = 'translate(' + (h.left + c[0]).toFixed(1) + 'px,' + (h.top + c[1]).toFixed(1) + 'px)';
      });
    }
    function tcShow(B, big) { // this part of the page into the room the card leaves
      var h = hostRect(), k = TC.el.getBoundingClientRect(), W = host.clientWidth, side = W > 900, x0 = side ? k.right - h.left + 16 : 0, y0 = topIn() + 34, x1 = W, y1 = side ? host.clientHeight - 70 : k.top - h.top - 12, w = Math.max(80, x1 - x0 - 44), H = Math.max(60, y1 - y0 - 8);
      var c = Math.abs(Math.cos(view.r)), s = Math.abs(Math.sin(view.r)), z = Math.min(1, w / (B.w * c + B.h * s), H / (B.w * s + B.h * c)); if (big) z = Math.min(z, Math.max(view.z, 0.4));
      animateView(z, view.r, [B.x + B.w / 2 + M, B.y + B.h / 2 + M], [(x0 + x1) / 2, (y0 + y1) / 2]);
    }
    function tcFit() { var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; TC.list.forEach(function (q) { x0 = Math.min(x0, q.r.x); y0 = Math.min(y0, q.r.y); x1 = Math.max(x1, q.r.x + q.r.w); y1 = Math.max(y1, q.r.y + q.r.h); }); tcShow({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }); }
    function tcGo(id) { var m = TC.m[id]; if (!m) return; TC.look = id; tcTicks(); [].forEach.call(TC.el.querySelectorAll('.tcn'), function (b) { b.classList.toggle('on', b.dataset.id === id); }); tcShow(m.q.r, true); }
    function tdPlace() { if (tdEl) tdPlaceEl(tdEl); if (TC) { tdPlaceEl(TC.el); tcPlace(); } }
    function tdPlaceEl(c) { var r = tdBtn.getBoundingClientRect(), f = document.getElementById('menuFab'), l = f ? f.getBoundingClientRect().left : r.left; c.style.left = Math.max(8, Math.min(innerWidth - c.offsetWidth - 8, l)) + 'px'; c.style.bottom = Math.max(8, innerHeight - r.top + 8) + 'px'; }
    function tdOff() { if (tdEl) tdEl.remove(); tdEl = null; if (!TC) tdBtn.setAttribute('aria-expanded', 'false'); }
    function tdShade() { stage.classList.toggle('no-ab-shade', !tdP().shade); if (MP) { mapChanged(); } }
    on(document, 'pointerdown', function (e) { if (tdEl && !e.target.closest('.td-card, .qn-tidybtn')) tdOff(); }, true);
    on(document, 'keydown', function (e) { if ((tdEl || TC) && e.key === 'Escape') { e.preventDefault(); tdOff(); tcOff(); } });
    on(window, 'resize', tdPlace);
    tdShade();
    if (hooks.names) eng.abNames(hooks.names()); // (3.98, #342)

    drawBtnsSoon();
    var shk = { t: 0, n: 0, last: 0 };
    on(window, 'devicemotion', function (e) {
      if (!phoneNow() || !host.isConnected) return;
      var a = e.acceleration, m;
      if (a && a.x != null) m = Math.hypot(a.x, a.y, a.z);
      else { var g = e.accelerationIncludingGravity; if (!g || g.x == null) return; m = Math.abs(Math.hypot(g.x, g.y, g.z) - 9.81); }
      if (m < 16) return;
      var t = Date.now();
      if (t - shk.t < 110) return; // the same jolt
      if (t - shk.t > 800) shk.n = 0;
      shk.t = t; shk.n++;
      if (shk.n >= 3 && t - shk.last > 1500 && !drag && !gest) { shk.n = 0; shk.last = t; if (hooks.shake) hooks.shake(); } // (3.81, #290) a shake starts and leaves View only (it switched Scroll / Free before)
    });

    function lnZoom(d) { if (!LN) return false; var b = LN.body.getBoundingClientRect(), x = b.width / 2, y = b.height / 2; lnZoomTo(lnZCut(d ? Math.round((lnZ() + d) * 10) / 10 : 1), x, y, x, y); lnZoomEnd(); return true; } // (3.84) in Nest: the size of everything in it (3.93; of the words only before)
    self.viewOps = {
      fit: function () { var b = contentBox(); if (b) fitStage({ x: b.x - 16, y: b.y - 16, w: b.w + 32, h: b.h + 32 }, 0); else animateView(1, 0, [host.clientWidth / 2, host.clientHeight / 2]); },
      actual: function () { if (lnZoom(0)) return; animateView(1, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      straighten: function () { animateView(view.z, 0, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      zoomIn: function () { if (lnZoom(0.1)) return; animateView(view.z * 1.5, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      zoomOut: function () { if (lnZoom(-0.1)) return; animateView(view.z / 1.5, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      area: function () { areaMode = true; host.classList.add('picking'); },
      map: function (on) { if (navOpen !== !!on) setNav(on); }, // left open, it is open in the next note too
      mapFull: function (on) { return !on && mwOff() || mapFull(on); }, mapUse: function () { mapUseSet(); }, space: function () { if (SP) { spPlace(true); spLook(); } }, spaceOpen: function (on) { spOpen(on); }, mapPlace: function () { mapPlace(); },
      gestures: function () { return 'pinch to zoom, two fingers to move, twist to turn, two-finger double tap to undo, three-finger double tap to redo'; },
      rotate: function (on) { rotateOn = !!on; },
      rib: function (P) { rbPage(P); }, ribs: function () { rbFind(); }, // (3.110)
      ask: function (P) { qPage(P); }, asks: function () { biOff(); qaOff(); if (LN) LN.old = true; layout(); if (LN) lnSoon(); }, // (3.109)
      bring: function (P) { biPage(P); }, bringOff: function () { biOff(); if (LN) { LN.old = true; lnSoon(); } }, sparkOff: function () { skOff(); if (LN) biEnds(); }, // (3.107, 3.108)
      spaceOff: function () { return qaOff() || biOff() || skBack() || spFromOff() || ldShut() || spBackKey(); }, // (3.103) the phone's Back
      tidyOff: function () { if (rbBack()) return true; if (!TC) return false; tcOff(); return true; }, // (3.98) the phone's Back
      info: function () { return { z: view.z, r: view.r, lk: !!view.lk, scroll: scrollMode() }; },
      lock: function () { view.lk = !view.lk; applyView(); return view.lk; },
      locked: function () { return !!view.lk; },
      scroll: function () { return scrollMode(); },
      toggleMode: toggleMode,
      followPref: function () { modeOv = null; delete view.mo; applyView(); drawBtns(); }
    };

    // ---------- Words picked with the lasso (3.91, #297) ----------
    // Select takes words out of a text: a loop that stays inside one text, or any loop with Select's Words button on. What is
    // picked is a list of words for each text box, as places in its editor (WD.w); it is only shown (CSS highlights, nothing is
    // added to the note) and it is let go when the text changes in any other way. ink.js asks boxApi().wd…; the row is .wd-row.
    var WD = null, wdRow = null, wdCard = null, wdD = null, WDN = 'qn-words';
    var WDI = { ask: '<path d="M8 9a4 4 0 1 1 5.500 3.700c-1 .5-1.500 1.100-1.500 2.300M12 19v.01"/>',
      copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>', cut: '<circle cx="6" cy="6.5" r="2.6"/><circle cx="6" cy="17.5" r="2.6"/><path d="M8.2 8L20 17.5M8.2 16L20 6.500"/>',
      one: '<rect x="10" y="9" width="11" height="12" rx="1.5"/><path d="M13 13h5M13 17h3M3 4h9M3 8h4M3 12h4"/>', each: '<rect x="12" y="2.5" width="9" height="5" rx="1"/><rect x="12" y="9.5" width="9" height="5" rx="1"/><rect x="12" y="16.5" width="9" height="5" rx="1"/><path d="M3 5h5M3 12h5M3 19h5"/>',
      space: '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="6.500" y="8" width="5" height="4" rx="1"/><rect x="13" y="12.500" width="5" height="4" rx="1"/>',
      wide: '<path d="M8 8l-5 4 5 4M16 8l5 4-5 4M3 12h18"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4"/>', col: '<path d="M4 7h9M4 12h6M4 17h6M17 11v9M12.500 15.500h9"/>',
      del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>', off: '<path d="M6 6l12 12M18 6L6 18"/>'
    };
    function wdP(v) { return Object.assign({ row: 'by', kind: 'sticky', keep: false }, hooks.wordPref ? hooks.wordPref(v) : null); }
    function wdTell(t) { if (hooks.notice) hooks.notice(t); }
    function wdOk(b) { var e = editors[b.id], L = layerOfBox(b); return !!(e && !b.lk && String(b.md || '').trim() && (!L || (L.vis !== false && !L.lock))); }
    // The text of one block, one character for each place in the editor: a line break is \n, a picture in the text \ufffc.
    function wdStr(node) { var s = ''; node.forEach(function (c) { if (c.isText) s += c.text; else for (var i = 0; i < c.nodeSize; i++) s += c.type.name === 'hardBreak' ? '\n' : '\ufffc'; }); return s; }
    function wdSplit(s) { // its words. Not in a piece of HTML set aside (\u27e6html 1\u27e7): that line only stands for it
      var out = [], re = /[^\s\u00a0\ufffc]+/g, m; if (/\u27e6(?:table|html) \d+/.test(s)) return out;
      while ((m = re.exec(s))) out.push([m.index, m.index + m[0].length]);
      return out;
    }
    function wdBlocks(ed, f) { ed.state.doc.descendants(function (node, pos) { if (!node.isTextblock) return true; var s = wdStr(node); f({ pos: pos, at: pos + 1, node: node, s: s, ws: wdSplit(s) }); return false; }); }
    function wdRange(view, a, z) { var s = view.domAtPos(a, 1), e = view.domAtPos(z, -1), r = document.createRange(); r.setStart(s.node, s.offset); r.setEnd(e.node, e.offset); return r; }
    function wdMid(view, p) { // the middle of a character on the page (right on a turned page too: only its middle is used)
      try { var r = wdRange(view, p, p + 1), l = r.getClientRects(), q = l.length ? l[l.length - 1] : r.getBoundingClientRect(); return q.height ? [q.left + q.width / 2, q.top + q.height / 2] : null; } catch (x) { return null; }
    }
    function wdFront(b, c) { // is this text what one sees there, or is it under another card?
      if (c[0] < 0 || c[1] < 0 || c[0] > innerWidth || c[1] > innerHeight) return true;
      var l = document.elementsFromPoint(c[0], c[1]); for (var i = 0; i < l.length; i++) { var x = l[i].closest && l[i].closest('.box'); if (x) return x === editors[b.id].el; }
      return true;
    }
    function wdCaught(b, poly, inPoly, m) { // the words of a box in the loop: at least half of a word (Partly: any of it, Fully: all of it)
      var ed = editors[b.id].ed, v = ed.view, out = [], all = 0, hr = hostRect(), near = false;
      var xs = [], ys = []; poly.forEach(function (q) { var s = toScreen(q[0] + M, q[1] + M); xs.push(s[0] + hr.left); ys.push(s[1] + hr.top); });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
      var off = function (r) { return r.right < x0 || r.left > x1 || r.bottom < y0 || r.top > y1; };
      if (!off(editors[b.id].el.getBoundingClientRect())) near = true;
      var under = near && boxes.some(function (o) { return o !== b && editors[o.id] && !off(editors[o.id].el.getBoundingClientRect()); }); // another card in the loop: it may cover some of the words
      wdBlocks(ed, function (k) {
        all += k.ws.length; if (!near || !k.ws.length) return;
        var d = v.nodeDOM(k.pos); if (!d || !d.getBoundingClientRect || off(d.getBoundingClientRect())) return;
        k.ws.forEach(function (w) {
          var a = wdMid(v, k.at + w[0]), z = w[1] - w[0] > 1 ? wdMid(v, k.at + w[1] - 1) : a; if (!a || !z) return;
          if (Math.max(a[1], z[1]) < y0 || Math.min(a[1], z[1]) > y1 || Math.max(a[0], z[0]) < x0 || Math.min(a[0], z[0]) > x1) return;
          var n = 0; for (var i = 0; i < 7; i++) { var q = self.pagePoint(a[0] + (z[0] - a[0]) * i / 6, a[1] + (z[1] - a[1]) * i / 6); if (inPoly(q[0], q[1], poly)) n++; }
          if (n >= (m === 'part' ? 1 : m === 'full' ? 7 : 4) && (!under || wdFront(b, [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2]))) out.push([k.at + w[0], k.at + w[1]]);
        });
      });
      return { w: out, all: all };
    }
    function wdLoop(poly, inPoly, c) { // a loop was drawn: true if it was about words. c: on (the Words button), op, m, okL, items (drawn things caught), sel (things are picked)
      var list = boxes.filter(function (b) { var L = layerOfBox(b); return wdOk(b) && c.okL(L ? L.id : null); }), got = {}, n = 0, more = !!WD && c.op !== 'new';
      if (!c.on) {
        if (c.items || c.op !== 'new' && !WD && c.sel || c.op === 'sub' && !WD) return false;
        if (!more) { // by itself: the loop stays inside one text, and is not round all of it
          var g = 24 / view.z, best = null;
          list.forEach(function (b) {
            var e = editors[b.id].el, w = e.offsetWidth, h = e.offsetHeight, cx = b.x + w / 2, cy = b.y + h / 2, co = Math.cos(-(b.r || 0)), si = Math.sin(-(b.r || 0));
            if (!poly.every(function (q) { var dx = q[0] - cx, dy = q[1] - cy; return Math.abs(dx * co - dy * si) <= w / 2 + g && Math.abs(dx * si + dy * co) <= h / 2 + g; })) return;
            if ([[-1, -1], [1, -1], [1, 1], [-1, 1]].every(function (k) { var dx = k[0] * w / 2, dy = k[1] * h / 2; return inPoly(cx + dx * co + dy * si, cy - dx * si + dy * co, poly); })) return; // all round it: the thing itself
            var r = wdCaught(b, poly, inPoly, c.m); if (r.w.length && !(!b.st && r.w.length === r.all) && (!best || r.w.length > best.r.w.length)) best = { b: b, r: r };
          });
          if (!best) return false;
          got[best.b.id] = best.r.w; wdSet(c.op, got); return true;
        }
      }
      list.forEach(function (b) { var r = wdCaught(b, poly, inPoly, c.m); if (r.w.length) { got[b.id] = r.w; n += r.w.length; } });
      if (!n) return !!more && !c.boxes; // nothing there: what is picked stays
      wdSet(c.op, got); return true;
    }
    function wdAt(p, any) { // the word under a point on the page: [box id, word], only a picked one unless any
      var hr = hostRect(), s = toScreen(p[0] + M, p[1] + M), hit = null, x = s[0] + hr.left, y = s[1] + hr.top;
      for (var i = boxes.length - 1; i >= 0 && !hit; i--) {
        var b = boxes[i]; if (!any && !(WD && WD.w[b.id]) || !wdOk(b)) continue;
        var r = editors[b.id].el.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        var v = editors[b.id].ed.view, at = v.posAtCoords({ left: x, top: y }); if (!at || !wdFront(b, [x, y])) continue;
        wdBlocks(editors[b.id].ed, function (k) {
          if (hit || at.pos < k.at || at.pos > k.at + k.s.length) return;
          k.ws.forEach(function (w) {
            if (hit || at.pos < k.at + w[0] || at.pos > k.at + w[1]) return;
            var on = [].some.call(wdRange(v, k.at + w[0], k.at + w[1]).getClientRects(), function (q) { return x >= q.left - 5 && x <= q.right + 5 && y >= q.top - 5 && y <= q.bottom + 5; });
            if (on) hit = [b.id, [k.at + w[0], k.at + w[1]]];
          });
        });
      }
      if (hit && !any && !WD.w[hit[0]].some(function (w) { return w[0] === hit[1][0]; })) return null;
      return hit;
    }
    function wdTap(p, op, okL) { // a tap on a word; false when there is none
      var h = wdAt(p, true); if (!h) return false; var b = vBox(h[0]), L = layerOfBox(b); if (!okL(L ? L.id : null)) return false;
      if (op === 'flip') op = WD && WD.w[h[0]] && WD.w[h[0]].some(function (w) { return w[0] === h[1][0]; }) ? 'sub' : 'add';
      var g = {}; g[h[0]] = [h[1]]; wdSet(op, g); return true;
    }
    function wdSet(op, got) {
      if (op === 'sub' && !WD) return;
      var W = op === 'new' || !WD ? {} : WD.w;
      Object.keys(got).forEach(function (id) {
        var has = {}; (W[id] || []).forEach(function (w) { has[w[0]] = w; }); got[id].forEach(function (w) { if (op === 'sub') delete has[w[0]]; else has[w[0]] = w; });
        var l = Object.keys(has).map(function (k) { return has[k]; }).sort(function (a, b) { return a[0] - b[0]; }); if (l.length) W[id] = l; else delete W[id];
      });
      if (!Object.keys(W).length) { wdOff(); return; }
      WD = { w: W, doc: {}, lv: 0, last: op === 'sub' ? null : Object.keys(got)[0] }; wdSeal(); wdShow();
      if (!wdP().told && wdRow.offsetTop < innerHeight - 200) { wdP({ told: 1 }); wdTell('Hold the picked words and pull them out, or use the row.'); } // (once on each device)
    }
    function wdSeal() { Object.keys(WD.w).forEach(function (id) { WD.doc[id] = editors[id].ed.state.doc; }); } // the texts as they are now
    function wdCheck() { if (WD && !wdD && Object.keys(WD.w).some(function (id) { var e = editors[id]; return !e || e.pending || e.ed.state.doc !== WD.doc[id]; })) wdOff(); }
    function wdOff() {
      if (wdD) wdDragOff();
      if (!WD && !wdRow) return; WD = null; if (wdRow) wdRow.remove(); wdRow = null; wdCardOff();
      if (window.CSS && CSS.highlights) { CSS.highlights.delete(WDN); CSS.highlights.delete(WDN + '-out'); }
    }
    // The bits picked, in reading order: each line of a text is one bit (a line: a paragraph, a list item, or up to a line break).
    function wdLines(id) {
      var ed = editors[id].ed, W = WD.w[id] || [], out = [];
      wdBlocks(ed, function (k) {
        var P = W.filter(function (w) { return w[0] >= k.at && w[1] <= k.at + k.s.length; }).map(function (w) { return [w[0] - k.at, w[1] - k.at]; }); if (!P.length) return;
        var i0 = 0, lines = k.s.split('\n').map(function (t) { var a = i0; i0 += t.length + 1; return { a: a, z: a + t.length }; });
        lines.forEach(function (l) {
          l.k = k; l.ws = k.ws.filter(function (w) { return w[0] >= l.a && w[1] <= l.z; }); l.p = P.filter(function (w) { return w[0] >= l.a && w[1] <= l.z; });
          l.whole = l.p.length > 0 && l.p.length === l.ws.length && k.s.slice(l.a, l.z).indexOf('\ufffc') < 0;
          l.runs = []; l.p.forEach(function (w) { var r = l.runs[l.runs.length - 1]; if (r && !k.s.slice(r[1], w[0]).trim()) r[1] = w[1]; else l.runs.push([w[0], w[1]]); }); // words side by side are one run
        });
        k.lines = lines; out.push(k);
      });
      return out;
    }
    function wdBits() {
      var out = [];
      cardOrder(Object.keys(WD.w)).forEach(function (b) {
        var ed = editors[b.id].ed, S = ed.schema;
        wdLines(b.id).forEach(function (k) {
          var $p = ed.state.doc.resolve(k.pos), par = $p.parent.type.name, li = (par === 'listItem' || par === 'taskItem') && $p.index() === 0 ? par : '';
          k.lines.forEach(function (l) {
            if (!l.p.length) return; var fr = null;
            l.runs.forEach(function (r) { var c = k.node.slice(r[0], r[1]).content; fr = fr ? fr.append(S.nodes.paragraph.create(null, S.text(' ')).content).append(c) : c; });
            var alone = l.whole && k.lines.length === 1;
            var node = alone && k.node.type.name !== 'paragraph' ? k.node.type.create(k.node.attrs, fr) : S.nodes.paragraph.create(null, fr), md = '';
            try { md = ed.storage.markdown.serializer.serialize(S.topNodeType.create(null, [node])).trim(); } catch (x) { md = node.textContent; }
            if (alone && li) md = (par === 'taskItem' ? '- [' + ($p.parent.attrs.checked ? 'x' : ' ') + '] ' : $p.node($p.depth - 1).type.name === 'orderedList' ? '1. ' : '- ') + md;
            out.push({ b: b, node: node, txt: l.runs.map(function (r) { return k.s.slice(r[0], r[1]); }).join(' '), md: md, li: alone && !!li });
          });
        });
      });
      return out;
    }
    function wdJoin(bits) { return bits.map(function (q, i) { return (i ? q.li && bits[i - 1].li ? '\n' : '\n\n' : '') + q.md; }).join(''); }
    function wdCount() { return Object.keys(WD.w).reduce(function (n, id) { return n + WD.w[id].length; }, 0); }
    // Taking the words out: the space, line or list item they leave is closed. Places are those of the text before anything in tr.
    function wdCutTr(tr, id) {
      var S = editors[id].ed.schema;
      wdLines(id).reverse().forEach(function (k) { // (last first: a list item goes once what is under it has gone)
        var left = k.lines.filter(function (l) { return !l.whole; }), at = function (p, s) { return tr.mapping.map(p, s); };
        if (!left.length) { // the whole block
          var p = at(k.pos, 1), $p = tr.doc.resolve(p), n = $p.nodeAfter, f = p, t = p + n.nodeSize, d = $p.depth, nm = $p.parent.type.name;
          if ((nm === 'listItem' || nm === 'taskItem') && $p.index() === 0 && $p.parent.childCount > 1) { tr.delete(p + 1, t - 1); return; } // a list item with more under it: its own words only
          while (d > 0 && $p.node(d).childCount === 1 && !/^table/.test($p.node(d).type.name)) { f = $p.before(d); t = $p.after(d); d--; }
          if ($p.node(d).childCount === 1) { if (f === p && n.type.name === 'paragraph') tr.delete(p + 1, t - 1); else tr.replaceWith(f, t, S.nodes.paragraph.create()); } else tr.delete(f, t); // (a text, or a table's cell, keeps an empty line)
          return;
        }
        var gone = new Array(k.s.length), i, on = function (a, z) { for (var j = a; j < z; j++) gone[j] = true; }, s = k.s;
        k.lines.forEach(function (l, j) { // a whole line goes with one of its line breaks
          if (l.whole) { on(l.a, l.z); on(j === 0 || k.lines.slice(0, j).every(function (x) { return x.whole; }) ? l.z : l.a - 1, j === 0 || k.lines.slice(0, j).every(function (x) { return x.whole; }) ? l.z + 1 : l.a); return; }
          l.runs.forEach(function (r) {
            var a = r[0], z = r[1], sp = function (c) { return c === ' ' || c === '\u00a0'; };
            if (!s.slice(l.a, a).replace(/./g, function (c, o) { return gone[l.a + o] ? '' : c; }).trim()) while (z < l.z && sp(s[z])) z++; // first in the line
            else if (!s.slice(z, l.z).trim() || (z < l.z && /[\s,.;:!?)\u0964]/.test(s[z]))) while (a > l.a && sp(s[a - 1]) && !gone[a - 1]) a--; // last in it, or before a space or a comma
            on(a, z);
          });
        });
        for (i = 0; i < gone.length;) { if (!gone[i]) { i++; continue; } var e = i; while (gone[e]) e++; tr.delete(at(k.at + i, 1), at(k.at + e, -1)); i = e; }
      });
      return tr;
    }
    function wdOne(f) { // several texts and cards changed: one step for Undo
      noRec++; try { f(); } finally { noRec--; } clearTimeout(textTimer); clearTimeout(mdTimer); changed('layout'); // (each part writes down the texts it changed; all of them would take long on a full page)
    }
    function wdCutAll(but) { // out of every text but one (that one is done with what goes into it); a plain text box left empty goes
      Object.keys(WD.w).forEach(function (id) { if (id === but) return; var ed = editors[id].ed, tr = ed.state.tr; wdCutTr(tr, id); ed.view.dispatch(tr); flushText(id); });
      Object.keys(WD.w).forEach(function (id) { var b = vBox(id); if (b && !b.st && b !== boxes[0] && !String(b.md || '').trim()) removeBox(id); });
    }
    function wdCopy(bits) {
      var t = bits.map(function (q) { return q.txt; }).join('\n'), h = '', n = wdCount(), ok = function () { wdTell('Copied ' + n + (n === 1 ? ' word.' : ' words.')); }, plain = function () { try { navigator.clipboard.writeText(t).then(ok, function () { fallbackCopy(t); ok(); }); } catch (e) { fallbackCopy(t); ok(); } };
      self.copiedText = t;
      try { bits.forEach(function (q) { var c = editors[q.b.id].ed.schema.cached.domSerializer, d = document.createElement('div'); d.appendChild(c.serializeNode(q.node)); h += d.innerHTML; }); } catch (x) { h = ''; }
      if (h && window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) try { navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([t], { type: 'text/plain' }), 'text/html': new Blob([h], { type: 'text/html' }) })]).then(ok, plain); return; } catch (x) {}
      plain();
    }
    function wdNew(md, x, y, kind, from) { // a card for words taken out: its kind as chosen, a sticky from a sticky in the same colour, on the same layer
      var st = kind === 'text' ? '' : kind, P = PAPER[st], b = { id: 'b' + window.Notes.shortId(), x: Math.max(0, Math.round(x)), y: Math.round(y), w: P ? P.w : 300, md: md };
      if (st) { b.st = st; b.h = P.h; var c = from && from.st === st && from.sc || (st === 'sticky' && hooks.stickyColour && hooks.stickyColour()); if (c) b.sc = c; }
      b.z = st === 'sheet' || st === 'kraft' ? '' : eng.topAnchor(); if (from && from.l) b.l = from.l; if (from && from.r) b.r = from.r;
      boxes.push(b); var e = mountBox(b); if (st === 'sheet' || st === 'kraft') backPaper(e.el); applyBoxLayers();
      if (st === 'sheet') { layout(); var k = Math.max(b.h, e.el.offsetHeight); b.h = k; } else if (st) vFit(b); else { fitW[b.id] = true; fitBox(b); }
      flushText(b.id); return b;
    }
    function wdFree(x, y, w, h, src, not) { // the first free place to the right, level with the words
      var R = eng.wdTaken().concat(boxes.filter(function (b) { return not.indexOf(b) < 0; }).map(function (b) { var e = editors[b.id].el; return { x: b.x, y: b.y, w: e.offsetWidth, h: e.offsetHeight }; }), eng.artboards().filter(function (a) { return !a.paper; }));
      R = R.filter(function (r) { return !(r.x <= src.x + 1 && r.y <= src.y + 1 && r.x + r.w >= src.r - 1 && r.y + r.h >= src.b - 1); }); // (not the artboard or sheet they are on)
      for (var i = 0; i < 300; i++) { var o = R.filter(function (r) { return x < r.x + r.w + 16 && x + w + 16 > r.x && y < r.y + r.h + 16 && y + h + 16 > r.y; }); if (!o.length) break; x = Math.max.apply(null, o.map(function (r) { return r.x + r.w; })) + 40; }
      return x;
    }
    function wdCards(each) { // All in one card, or A card for each line
      var P = wdP(), bits = wdBits(), ids = Object.keys(WD.w), src = { x: 1e9, y: 1e9, r: -1e9, b: -1e9 }, hr = hostRect(), top = 1e9, made = [];
      ids.forEach(function (id) { var r = self.boxRect(id); src.x = Math.min(src.x, r.x); src.y = Math.min(src.y, r.y); src.r = Math.max(src.r, r.x + r.w); src.b = Math.max(src.b, r.y + r.h); });
      wdRects().forEach(function (q) { top = Math.min(top, self.pagePoint(q.left, q.top)[1]); }); if (top > 1e8) top = src.y;
      wdOne(function () {
        var list = each ? bits.map(function (q) { return { md: q.md, b: q.b }; }) : [{ md: wdJoin(bits), b: bits[0].b }];
        if (!P.keep) wdCutAll();
        list.forEach(function (q) { made.push(wdNew(q.md, src.r + 40, top, P.kind, q.b)); });
        var S = made.map(function (b) { var e = editors[b.id].el; return { w: e.offsetWidth, h: e.offsetHeight }; }), cols = [[]], h = 0, H = 0;
        S.forEach(function (s, i) { if (h && h + s.h > 1000) { cols.push([]); h = 0; } cols[cols.length - 1].push(i); h += s.h + 24; H = Math.max(H, h - 24); }); // a long list goes on in the next column
        var W = cols.map(function (c) { return Math.max.apply(null, c.map(function (i) { return S[i].w; })); }), all = W.reduce(function (a, w) { return a + w + 28; }, -28), hold = made.slice(), x;
        x = wdFree(src.r + 40, top, all, H, src, hold);
        cols.forEach(function (c, j) { var y = top; c.forEach(function (i) { made[i].x = Math.round(x); made[i].y = Math.round(y); y += S[i].h + 24; }); x += W[j] + 28; });
        layout(); wdJoinIn(made);
      });
      wdOff(); wdSee(made);
      wdTell((P.keep ? 'Copied into ' : 'Moved to ') + (made.length === 1 ? 'a new card' : made.length + ' new cards') + ': picked, so you can move ' + (made.length === 1 ? 'it.' : 'them.'));
    }
    function wdJoinIn(made) { if (eng.wdJoin) eng.wdJoin(made.map(function (b) { return b.id; })); } // into the artboard they landed on
    function wdSee(made) { // the new cards picked, and in view (the top of them, if they are taller than the screen)
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; made.forEach(function (b) { var e = editors[b.id].el; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + e.offsetWidth); y1 = Math.max(y1, b.y + e.offsetHeight); });
      eng.selectBoxes(made.map(function (b) { return b.id; }));
      var W = host.clientWidth, H = host.clientHeight, pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(function (q) { return toScreen(q[0] + M, q[1] + M); }), t = topIn() + 50;
      if (pts.every(function (q) { return q[0] >= 0 && q[0] <= W && q[1] >= t - 50 && q[1] <= H - 70; })) return;
      var hh = Math.min((y1 - y0) / 2, (H / 2 - t) / view.z), ww = Math.min((x1 - x0) / 2, (W / 2 - 12) / view.z);
      centerOn(x0 + M + ww, y0 + M + hh);
    }
    function wdWide() { // to the whole sentence, then the whole line, then back to the words
      var was = WD.base || WD.w, lv = WD.lv, now, same = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); }, i = 0;
      do { lv = (lv + 1) % 3; now = lv ? wdGrow(was, lv) : was; } while (same(now, WD.w) && ++i < 3);
      if (same(now, WD.w)) { wdTell('These are whole lines already.'); return; }
      var l = WD.last; WD = { w: now, doc: {}, lv: lv, base: was, last: l }; wdSeal(); wdShow(); wdTell(['Only the words again', 'Whole sentences', 'Whole lines'][lv]);
    }
    function wdGrow(W, lv) {
      var out = {}; Object.keys(W).forEach(function (id) {
        out[id] = []; wdBlocks(editors[id].ed, function (k) {
          var i0 = 0; k.s.split('\n').forEach(function (t) { wdSents(t, lv).forEach(function (r) {
            var ws = k.ws.filter(function (w) { return w[0] >= i0 + r[0] && w[0] < i0 + r[1]; }); if (ws.some(function (w) { return W[id].some(function (q) { return q[0] === k.at + w[0]; }); })) ws.forEach(function (w) { out[id].push([k.at + w[0], k.at + w[1]]); });
          }); i0 += t.length + 1; });
        });
      }); return out;
    }
    function wdSents(t, lv) {
      if (lv === 2) return [[0, t.length]];
      if (window.Intl && Intl.Segmenter) return Array.from(new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(t), function (s) { return [s.index, s.index + s.segment.length]; });
      var out = [], re = /[^.!?\u0964]+[.!?\u0964]*\s*/g, m; while ((m = re.exec(t))) out.push([m.index, m.index + m[0].length]); return out;
    }
    function wdMark(kind, v) { // Highlight or colour, for every word picked; the words stay picked
      wdOne(function () {
        Object.keys(WD.w).forEach(function (id) {
          var ed = editors[id].ed, S = ed.schema, tr = ed.state.tr, hl = S.marks.highlight, ts = S.marks.textStyle;
          wdLines(id).forEach(function (k) { k.lines.forEach(function (l) { l.runs.forEach(function (r) {
            var f = k.at + r[0], t = k.at + r[1];
            if (kind === 'hl') { tr.removeMark(f, t, hl); if (v) tr.addMark(f, t, hl.create({ color: v })); return; }
            ed.state.doc.nodesBetween(f, t, function (n, p) { // the letters' size and font share a mark with their colour: they stay
              if (!n.isText) return; var a = Math.max(f, p), z = Math.min(t, p + n.nodeSize), m = ts.isInSet(n.marks), at = Object.assign({}, m ? m.attrs : {}, { color: v && v !== 'ink' ? v : null });
              if (Object.keys(at).some(function (q) { return at[q]; })) tr.addMark(a, z, ts.create(at)); else if (m) tr.removeMark(a, z, ts);
            });
          }); }); });
          ed.view.dispatch(tr); flushText(id);
        });
        wdSeal();
      });
      if (WD) wdShow();
    }
    // ---- How they look: a highlight over the words, and the row ----
    function wdRects() {
      var out = []; if (WD) (WD.rg || []).forEach(function (r) { [].push.apply(out, r.getClientRects()); }); // (asked for in every frame while the page moves: the ranges are kept, the texts not read again)
      return out;
    }
    function wdPaint() {
      WD.rg = []; Object.keys(WD.w).forEach(function (id) { var v = editors[id].ed.view; wdLines(id).forEach(function (k) { k.lines.forEach(function (l) { l.runs.forEach(function (r) { WD.rg.push(wdRange(v, k.at + r[0], k.at + r[1])); }); }); }); });
      if (!window.CSS || !CSS.highlights || !window.Highlight) return; var h = new Highlight(); WD.rg.forEach(function (r) { h.add(r); });
      CSS.highlights.delete(WDN); CSS.highlights.delete(WDN + '-out'); CSS.highlights.set(wdD && !wdP().keep ? WDN + '-out' : WDN, h);
    }
    function wdBtn(k, l, t) { return '<button type="button" data-wd="' + k + '" aria-label="' + l + '" title="' + (t || l) + '">' + lnSvg(WDI[k], 22) + '</button>'; }
    function wdShow() {
      wdPaint(); if (!wdRow) { wdRow = el('div', 'wd-row', document.body); wdRow.setAttribute('role', 'toolbar'); wdRow.setAttribute('aria-label', 'The words picked'); wdRow.addEventListener('click', wdClick); }
      var n = wdCount();
      wdRow.innerHTML = '<span aria-live="polite">' + n + (n === 1 ? ' word' : ' words') + '</span>' + wdBtn('copy', 'Copy') + wdBtn('cut', 'Cut') + '<i></i>' + wdBtn('one', 'All in one card') + wdBtn('each', 'A card for each line') + (hooks.ask ? wdBtn('ask', 'Ask', 'Ask: a question about these words') : '') + wdBtn('space', 'To the space', 'To the space: only these words; the text stays as it is') + '<i></i>' +
        wdBtn('wide', 'Widen', 'Widen: the whole sentence, then the whole line, then only the words again') + wdBtn('more', 'More');
      if (wdCard) wdCardDraw(); wdPlace();
    }
    function wdPlace(now) { // by the words, or low by the thumb; never over the tools, nor over the words picked if there is room
      if (!wdRow || !WD) return; if (wdD) { wdRow.style.visibility = 'hidden'; return; } wdRow.style.visibility = '';
      var W = innerWidth, H = innerHeight, w = wdRow.offsetWidth, h = wdRow.offsetHeight, lane = [6, W - 6], obs = [], low = wdP().row === 'low';
      [].forEach.call(document.querySelectorAll('#tools:not(.hidden) .tool-row, .tl-wheel:not(.mini), .tl-wscol, .tl-wslayers, .tl-wstop, #tools.opts .shelf, #penOpts:not(.hidden):not(.shv), #toolQuick:not(.hidden), #topChrome .bar, #tabBar, #menuFab, .qn-tidybtn, #viewCtl, .qn-map, .sp-win, .qn-modebtn, .qn-scrollbtn, .qn-spacebtn'), function (e) {
        var r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return; obs.push(r);
        if (r.width <= W * 0.4 && r.height > H * 0.25) { if (r.left + r.right > W) lane[1] = Math.min(lane[1], r.left - 8); else lane[0] = Math.max(lane[0], r.right + 8); }
      });
      if (lane[1] - lane[0] < w) lane = [6, W - 6];
      var q = wdRects().filter(function (r) { return r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; }), hit = function (x, y) { return obs.some(function (r) { return x < r.right + 4 && x + w > r.left - 4 && y < r.bottom + 4 && y + h > r.top - 4; }); };
      var over = function (x, y) { return q.reduce(function (a, r) { return a + Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + h, r.bottom + 2) - Math.max(y, r.top - 2)); }, 0); };
      var fx = function (x) { return Math.max(lane[0], Math.min(lane[1] - w, x)); }, best = null, bs = 1e12, tryIt = function (x, y, c) { x = fx(x); if (y < 6 || y + h > H - 6 || hit(x, y)) return; var s = over(x, y) * 10 + c; if (s < bs) { bs = s; best = [x, y]; } };
      if (!low && q.length) {
        var last = q[q.length - 1], first = q[0], mid = (last.left + last.right - w) / 2;
        tryIt(mid, last.bottom + 34, 0); tryIt(mid, last.bottom + 10, 5); tryIt((first.left + first.right - w) / 2, first.top - h - 12, 10); tryIt(last.right + 14, (last.top + last.bottom - h) / 2, 15); tryIt(last.left - w - 14, (last.top + last.bottom - h) / 2, 20);
        q.forEach(function (r, i) { tryIt((r.left + r.right - w) / 2, r.bottom + 10, 30 + i); });
      }
      if (!best) for (var y = H - h - 12, i = 0; i < 60 && !best; i++, y -= 8) { tryIt((lane[0] + lane[1] - w) / 2, y, 0); if (!best && !low) continue; }
      if (!best) best = [fx((W - w) / 2), H - h - 130];
      if (window.visualViewport && visualViewport.height < best[1] + h) best[1] = Math.max(6, visualViewport.height - h - 8);
      wdRow.style.left = Math.round(best[0]) + 'px'; wdRow.style.top = Math.round(best[1]) + 'px';
      if (wdCard) { // under the row, over it, or else beside it
        var cw = wdCard.offsetWidth, ch = wdCard.offsetHeight, cx = Math.max(6, Math.min(W - cw - 6, best[0] + w - cw)), cy = best[1] + h + 6;
        if (cy + ch > H - 6) { cy = best[1] - ch - 6; if (cy < 6) { cy = Math.max(6, Math.min(H - ch - 6, best[1] + h - ch)); if (best[0] + w + 6 + cw < W - 6) cx = best[0] + w + 6; else if (best[0] - cw - 6 > 6) cx = best[0] - cw - 6; } }
        wdCard.style.left = Math.round(cx) + 'px'; wdCard.style.top = Math.round(cy) + 'px';
      }
    }
    var wdRaf = 0; function wdSoon() { if (wdRow && !wdRaf) wdRaf = requestAnimationFrame(function () { wdRaf = 0; wdPlace(); }); }
    function wdCardOff() { if (wdCard) wdCard.remove(); wdCard = null; }
    function wdCardDraw() {
      var P = wdP(), T = function (k, v, l, on) { return '<button type="button" data-wd="' + k + '" data-v="' + v + '" aria-pressed="' + !!on + '">' + l + '</button>'; }, L = function (k, l) { return '<button type="button" class="ln" data-wd="' + k + '">' + lnSvg(WDI[k], 20) + l + '</button>'; };
      wdCard.innerHTML = L('col', spP().col !== 'bar' ? 'Collect (into the space)' : 'Collect (from several notes)') +
        '<b>Highlight</b><div>' + ['#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8'].map(function (x) { return '<button type="button" class="swatch" data-wd="hl" data-v="' + x + '" style="background:' + x + '" aria-label="Highlight colour"></button>'; }).join('') + '<button type="button" class="swatch none" data-wd="hl" data-v="" aria-label="No highlight" title="No highlight"></button><button type="button" class="swatch custom" data-wd="hlany" aria-label="Any highlight colour (opens Colours)" title="Any colour" style="background:conic-gradient(red,yellow,lime,cyan,blue,magenta,red)"></button>' + T('ink', '', 'Letters\u2026') + '</div>' +
        '<b>New cards are</b><div>' + [['sticky', 'Sticky'], ['card', 'Card'], ['sheet', 'Sheet'], ['kraft', 'Cardboard'], ['text', 'Plain text']].map(function (q) { return T('kind', q[0], q[1], P.kind === q[0]); }).join('') + '</div>' +
        '<b>When they go to a card</b><div>' + T('keep', '', 'They leave the text', !P.keep) + T('keep', '1', 'They stay here too', P.keep) + '</div>' +
        '<b>This row</b><div>' + T('row', 'by', 'By the words', P.row !== 'low') + T('row', 'low', 'Below', P.row === 'low') + '</div>' + L('del', 'Delete the words') + L('off', 'Let them go');
    }
    function wdSpace(at, r) { // (3.103, #361) the words picked go into the space; they stay in their texts
      var bits = wdBits(), ids = Object.keys(WD.w), L = cardOrder(ids).map(function (b) { var V = []; try { wdLines(b.id).forEach(function (k) { k.lines.forEach(function (l) { if (l.p.length) V.push(spLine(b, k.at + l.a)); }); }); } catch (x) { V = null; } return { b: b, V: V, md: wdJoin(bits.filter(function (q) { return q.b === b; })) }; }); wdOff(); spWords(L, at, r);
    }
    function wdClick(e) { var t = e.target.closest('[data-wd]'); if (t && WD) wdDo(t.dataset.wd, t.dataset.v, t); }
    function wdDo(k, v, t) {
      if (!WD) return; wdCheck(); if (!WD) return;
      if (k === 'copy') return wdCopy(wdBits());
      if (k === 'cut' || k === 'del') { var n = wdCount(); if (k === 'cut') wdCopy(wdBits()); wdOne(function () { wdCutAll(); }); wdOff(); if (k === 'del') wdTell('Deleted ' + n + (n === 1 ? ' word.' : ' words.') + ' Undo brings them back.'); return; }
      if (k === 'one' || k === 'each') return wdCards(k === 'each');
      if (k === 'ask') { var ab0 = wdBits(), ai0 = ab0[0] && ab0[0].b.id, at0 = ab0.map(function (q) { return q.txt; }).join(' '); wdOff(); if (ai0) qWords(ai0, at0); return; } // (3.109)
      if (k === 'wide') return wdWide(); if (k === 'space') return wdSpace(null, t.getBoundingClientRect()); // (3.103, #361)
      if (k === 'more') { if (wdCard) wdCardOff(); else { wdCard = el('div', 'wd-card', document.body); wdCard.addEventListener('click', wdClick); wdCardDraw(); wdPlace(); } return; }
      if (k === 'off') return wdOff();
      if (k === 'col' && spP().col !== 'bar') return wdSpace(null, t.getBoundingClientRect()); if (k === 'col') { var by = {}; wdBits().forEach(function (q) { (by[q.b.id] = by[q.b.id] || []).push(q.txt); }); var l = Object.keys(by).map(function (id) { return { id: id, text: by[id].join('\n\n') }; }); wdOff(); if (hooks.collect) hooks.collect(l); return; }
      if (k === 'hl') return wdMark('hl', v);
      if (k === 'hlany') { if (hooks.wordHighlight) hooks.wordHighlight(t, function (c) { if (WD) wdMark('hl', c); }); wdCardOff(); return; } // (3.92.2)
      if (k === 'ink') { if (hooks.wordColour) hooks.wordColour(t, function (c) { if (WD) wdMark('c', c); }); wdCardOff(); return; } // (the Colours card takes its place)
      if (k === 'kind') wdP({ kind: v }); if (k === 'keep') wdP({ keep: !!v }); if (k === 'row') wdP({ row: v });
      wdCardDraw(); wdPlace();
    }
    on(document, 'keydown', function (e) {
      var a = document.activeElement; if (!WD || a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return; var c = (e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase();
      if (e.key === 'Escape') { e.preventDefault(); if (wdD) wdDragOff(); else if (wdCard) wdCardOff(); else wdOff(); } else if (!c && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); wdDo('del'); } else if (c === 'c' || c === 'x') { e.preventDefault(); wdDo(c === 'c' ? 'copy' : 'cut'); }
    });
    on(document, 'pointerdown', function (e) { if (wdCard && !e.target.closest('.wd-card, .wd-row, #pop, .tl-colpop, .shpop')) wdCardOff(); }, true);
    on(window, 'resize', wdSoon);
    // ---- Pulling them out: held, then dragged onto the page (a new card there) or between the lines of a text ----
    function wdGrab(p) {
      if (!WD) return false; wdCheck(); if (!WD) return false; var bits = wdBits(), P = wdP(), g = el('div', 'wd-ghost', document.body);
      bits.slice(0, 4).forEach(function (q) { el('div', '', g).textContent = q.txt; }); if (bits.length > 4) el('small', '', g).textContent = '+ ' + (bits.length - 4) + ' more';
      if (P.kind === 'sticky') { var c = bits[0].b.st === 'sticky' && bits[0].b.sc || (hooks.stickyColour && hooks.stickyColour()); g.style.background = c || ''; g.classList.add('st'); }
      wdD = { g: g, line: el('div', 'wd-gap hidden', document.body), bits: bits, p0: p, far: false, to: null }; wdCardOff(); wdPaint(); wdPlace(); wdMove(p); return true;
    }
    function wdGaps(b) { // the places between the lines of a text: where on the screen, where in its editor
      var ed = editors[b.id].ed, v = ed.view, out = [], add = function (r, a) { if (r && r.height) out.push(Object.assign({ x: r.left, w: r.width, y: (r.top + r.bottom) / 2, t: r.top, b: r.bottom }, a)); };
      ed.state.doc.forEach(function (n, o) {
        if (/List$/.test(n.type.name)) { n.forEach(function (li, lo) { var d = v.nodeDOM(o + 1 + lo); add(d && d.getBoundingClientRect(), { at: o + 1 + lo, end: o + 1 + lo + li.nodeSize, li: li.type.name }); }); return; }
        var s = n.isTextblock ? wdStr(n) : '';
        if (s.indexOf('\n') > -1) { var i0 = 0, L = s.split('\n'); L.forEach(function (t, i) { var r = t.length ? wdRange(v, o + 1 + i0, o + 1 + i0 + t.length).getBoundingClientRect() : null; add(r, { at: i ? o + 1 + i0 : o, br: i > 0, end: i < L.length - 1 ? o + 1 + i0 + t.length + 1 : o + n.nodeSize, brE: i < L.length - 1 }); i0 += t.length + 1; }); return; }
        var e = v.nodeDOM(o); add(e && e.getBoundingClientRect && e.getBoundingClientRect(), { at: o, end: o + n.nodeSize });
      });
      return out;
    }
    function wdMove(p) {
      if (!wdD) return; var hr = hostRect(), s = toScreen(p[0] + M, p[1] + M), x = s[0] + hr.left, y = s[1] + hr.top, D = wdD, b = null, gap = null; D.p = p;
      if (Math.hypot(p[0] - D.p0[0], p[1] - D.p0[1]) > 8 / view.z) D.far = true;
      D.g.style.transform = 'translate(' + Math.round(x - 30) + 'px,' + Math.round(y - D.g.offsetHeight - 14) + 'px) rotate(-2deg)';
      if (D.far && !wdAt(p) && !spOver(x, y)) for (var i = boxes.length - 1; i >= 0 && !b; i--) {
        var c = boxes[i], L = layerOfBox(c), e = editors[c.id]; if (!e || e.pending || c.lk || L && (L.lock || L.vis === false)) continue; var r = e.el.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top || y > r.bottom || !wdFront(c, [x, y])) continue;
        var G = wdGaps(c); if (!G.length) { if (c.st) b = c; break; }
        G.forEach(function (q) { var up = Math.abs(y - q.t), dn = Math.abs(y - q.b); if (!gap || Math.min(up, dn) < gap.d) gap = { d: Math.min(up, dn), y: up <= dn ? q.t : q.b, x: q.x, w: q.w, at: up <= dn ? q.at : q.end, li: q.li, br: up <= dn ? q.br : q.brE, q: q }; });
        if (!c.st) { var rr = document.createRange(), d = e.ed.view.dom, wmax = 0; rr.selectNodeContents(d); [].forEach.call(rr.getClientRects(), function (k) { if (k.width < r.width - 8 && k.top < y + 40 && k.bottom > y - 40) wmax = Math.max(wmax, k.right); }); if (wmax && x > wmax + 40) { gap = null; break; } } // beside short lines of plain text: that is the page
        b = c;
      }
      D.sp = D.far && (spOver(x, y) ? 1 : spOnBtn(x, y) ? 2 : 0); spTake(!!D.sp, D.sp === 2); if (D.sp) { b = null; gap = null; D.xy = [x, y]; }
      var was = D.to && D.to.b; if (was && was !== b && editors[was.id]) editors[was.id].el.classList.remove('wd-into'); D.to = b ? { b: b, gap: gap } : null; if (b) editors[b.id].el.classList.add('wd-into');
      D.line.classList.toggle('hidden', !gap || !b); if (b && gap) { D.line.style.left = Math.round(gap.x) + 'px'; D.line.style.top = Math.round(gap.y - 1) + 'px'; D.line.style.width = Math.round(Math.max(40, gap.w)) + 'px'; }
    }
    function wdDragOff() { if (!wdD) return; var D = wdD; wdD = null; spTake(false); D.g.remove(); D.line.remove(); if (D.to && editors[D.to.b.id]) editors[D.to.b.id].el.classList.remove('wd-into'); if (WD) { wdPaint(); wdPlace(); } }
    function wdDrop(p) {
      if (!wdD) return; wdMove(p); var D = wdD, to = D.to, bits = D.bits, P = wdP(), made = null, back = !D.far || !D.sp && wdAt(p); wdDragOff(); wdCheck(); if (!WD || back) return; if (D.sp) { wdSpace(D.sp === 1 && SP && !SP.g ? spAt(D.xy[0], D.xy[1]) : null, { left: D.xy[0], top: D.xy[1], right: D.xy[0], bottom: D.xy[1] }); return; } // put back where it was
      if (!to) {
        wdOne(function () { var md = wdJoin(bits); if (!P.keep) wdCutAll(); made = wdNew(md, p[0] - 30 / view.z, p[1] - 30 / view.z, P.kind, bits[0].b); wdJoinIn([made]); });
        wdOff(); eng.selectBoxes([made.id]); return;
      }
      wdOne(function () {
        var id = to.b.id, ed = editors[id].ed, S = ed.schema, tr = ed.state.tr, own = !!WD.w[id], J = function (q) { return S.nodeFromJSON(q.node.toJSON()); }, para = function (q) { var n = J(q); return S.nodes.paragraph.create(null, n.content); };
        var empty = !ed.state.doc.textContent.trim() && ed.state.doc.childCount === 1 && !ed.state.doc.firstChild.content.size, g = to.gap;
        if (empty || !g) tr.replaceWith(0, ed.state.doc.content.size, bits.map(J));
        else if (g.li) tr.insert(g.at, bits.map(function (q) { return S.nodes[g.li].create(null, [para(q)]); }));
        else if (g.br) { var fl = []; bits.forEach(function (q) { para(q).content.forEach(function (n) { fl.push(n); }); fl.push(S.nodes.hardBreak.create()); }); tr.insert(g.at, fl); }
        else tr.insert(g.at, bits.map(J));
        if (own && !P.keep) wdCutTr(tr, id);
        ed.view.dispatch(tr); flushText(id); if (!P.keep) wdCutAll(id);
        if (to.b.st && to.b.st !== 'sheet') { var h = to.b.h; vFit(to.b); to.b.h = Math.max(h, to.b.h); } else fitBox(to.b);
      });
      wdOff();
    }

    // ---- What the app can ask of the canvas ----
    self.setTool = function (t) {
      var was = tool; tool = t;
      stage.dataset.tool = t;
      if (t !== 'select' && !(t === 'type' && was === 'type')) select(null); // (3.83.2) the Text card redrawn keeps the box picked
      if (!(INK[t] || t === 'text')) { eng.finishText(); eng.clearSelection(); if (eng.curveStop) eng.curveStop(); if (eng.vectorStop) eng.vectorStop(); }
      eng.setTool(t); // (#281) the engine is told about every tool: left on Curve or Vector it went on drawing their end dots
      var ae = document.activeElement;
      if (t !== 'type' && ae && stage.contains(ae) && !(t === 'text' && ae.classList.contains('ink-textedit'))) ae.blur();
    };
    self.ink = function () { return eng; };
    // (3.81, #290) View only: the app hides its buttons; here nothing on the page can be touched. Picked things are let go first.
    self.viewOnly = function (on, back) {
      if (on) { tcOff(); skOff(); rbAllOff(); }
      if (on && LN) lnClose(); // (3.84) just the page
      if (on) { mapFull(false); clearHold(); self.setTool('hand'); areaMode = false; host.classList.remove('picking'); if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur(); }
      viewOnly = !!on; host.classList.toggle('view-only', viewOnly);
      if (!on && back) self.setTool(back);
    };
    function pageShot(a, show, sc) { // a part of the page as a PNG
      var keepBox = {}; show.boxes.forEach(function (b) { keepBox[b] = 1; });
      var load = window.htmlToImage ? Promise.resolve() : new Promise(function (ok, bad) { var sp = document.createElement('script'); sp.src = 'screenshot.js'; sp.onload = ok; sp.onerror = bad; document.head.appendChild(sp); });
      var bg = getComputedStyle(stage).getPropertyValue('--paper').trim() || '#ffffff';
      return load.then(function () {
        return window.htmlToImage.toBlob(stage, {
          width: Math.max(1, Math.round(a.w * sc)), height: Math.max(1, Math.round(a.h * sc)), pixelRatio: 1, backgroundColor: bg,
          style: { transform: 'scale(' + sc + ') translate(' + (-(a.x + M)) + 'px,' + (-(a.y + M)) + 'px)', transformOrigin: '0 0' },
          filter: function (n) {
            if (!n || n.nodeType !== 1) return true;
            var c = n.classList;
            if (c && (c.contains('ink-ui') || c.contains('ink-live') || c.contains('ink-locks') || c.contains('ab-labels') || c.contains('sel') || c.contains('selbar') || c.contains('in-page') || c.contains('lhit') || c.contains('ld-mk') || c.contains('lc-mk'))) return false;
            var di = n.getAttribute('data-i'), pa = n.parentNode;
            if (di && pa && pa.getAttribute && pa.getAttribute('data-l')) return !!show.items[di];
            if (c && c.contains('box') && n.dataset && n.dataset.id) return !!keepBox[n.dataset.id];
            return true;
          }
        });
      });
    }
    // (3.52, #145) Exporting one artboard: a PNG picture of the page cut to its edge, made from the page itself by
    // html-to-image (screenshot.js, loaded the first time), at twice the size (at most 4096 px a side). Only the lines and
    // text boxes that show inside it are copied for the picture, so a busy page is still quick.
    self.exportArtboard = function (id) {
      var a = eng.artboards().filter(function (x) { return x.id === id; })[0]; if (!a) return Promise.resolve(null);
      flushAll();
      var sc = Math.max(0.25, Math.min(2, 4096 / Math.max(a.w, a.h))), show = eng.abShowing(a);
      if (hooks.notice) hooks.notice('Making the picture of ' + (a.n || 'the artboard') + '…');
      return pageShot(a, show, sc).then(function (blob) {
        if (!blob) throw new Error('no picture');
        var name = String(a.n || 'Artboard').replace(/[\\/:*?"<>|#%&]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Artboard';
        if (hooks.saveExport) hooks.saveExport(blob, name + '.png');
        else { var url = URL.createObjectURL(blob), ln = document.createElement('a'); ln.href = url; ln.download = name + '.png'; document.body.appendChild(ln); ln.click(); ln.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000); }
        return blob;
      }).catch(function (e) { if (hooks.notice) hooks.notice('The picture could not be made: ' + (e && e.message || e)); return null; });
    };
    // ---------- Present (3.106): the note as slides, in the app itself ----------
    // Read from Nest's tree: every card at the top of the note is a slide (an artboard fills the screen, a loose card stands large in
    // the middle), and what hangs under a card of a slide, or an artboard lying on it, is a slide under that card. Nothing is changed
    // on the page: the view goes from slide to slide, and what hasn't come yet is hidden by a style sheet of its own (prCss). app.js has
    // the screen (section Present). The notes for a slide are `sn` on the artboard's entry (Founder OK 1 Jan).
    // PR: { T: the tree, L: the slides [{ id, up, via: the card it hangs under }], st: the steps of each, was: how the page stood before }
    var PR = null, prCss = null, prAnim = 0;
    function prTree() { if (PR && PR.T) return PR; if (!PR) PR = { st: {} }; var h = LN; LN = null; try { PR.T = lnModel(); } finally { LN = h; } PR.L = prList(PR.T); PR.st = {}; return PR; }
    function prUnder(T, S) { // what is a slide under S: [{ id, via }]
      var out = [], seen = {};
      function on(id) { for (var x = id, n = 0; x && n++ < 60; x = T.N[x] && T.N[x].c) if (x === S) return true; return false; }
      (function go(id) {
        if (seen[id]) return; seen[id] = 1;
        (T.kids[id] || []).forEach(function (k) {
          var n = T.N[k.id]; if (!n || n.sp) return;
          if (!on(k.id)) out.push({ id: k.id, via: id }); else if (n.k === 'ab') out.push({ id: k.id, via: k.id }); else go(k.id);
        });
      })(S);
      return out;
    }
    function prList(T) {
      var out = [], seen = {}, sp = {}; Object.keys(T.N).forEach(function (k) { if (T.N[k].sp) sp[k] = 1; }); // a space is a place to work, not a slide
      function add(id, up, via) { if (seen[id] || sp[id]) return; seen[id] = 1; out.push({ id: id, up: up, via: via }); prUnder(T, id).forEach(function (u) { add(u.id, id, u.via); }); }
      var top = T.kids[LN_TOP].filter(function (k) { return !sp[k.id]; }), only = top.length === 1 && top[0].id === LN_DRAW;
      top.forEach(function (k) { if (k.id !== LN_DRAW || only) add(k.id, null, null); }); return out;
    }
    function prRect(id) { // on the page; plain text gets some air round it
      var n = prTree().T.N[id], r = n.r, g = n.k === 'text' ? 26 : n.k === 'draw' ? 20 : 0, t = n.b && n.b.r ? +n.b.r : 0;
      if (t) { var c = Math.abs(Math.cos(t)), q = Math.abs(Math.sin(t)), w = r.w * c + r.h * q, h = r.w * q + r.h * c; r = { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w: w, h: h }; }
      return { x: r.x - g, y: r.y - g, w: Math.max(20, r.w + 2 * g), h: Math.max(20, r.h + 2 * g) };
    }
    function prCam(id, F) { var r = prRect(id), k = prTree().T.N[id].k === 'ab' ? 1 : 0.86; return { z: clampZ(Math.min(F.w * k / r.w, F.h * k / r.h, prTree().T.N[id].k === 'ab' ? 99 : 6)), x: r.x + M + r.w / 2, y: r.y + M + r.h / 2 }; }
    function prAt(c, F) { view.r = 0; view.z = c.z; view.x = F.x + F.w / 2 - c.x * c.z; view.y = F.y + F.h / 2 - c.y * c.z; applyView(); }
    function prSteps(id) { // what comes one after the other: lists of CSS selectors; and the connectors that lead off the slide
      var P = prTree(); if (P.st[id]) return P.st[id];
      var T = P.T, ids = lnOrder((T.by[id] || []).filter(function (x) { return T.N[x]; }), T.R), G = [], at = {}, off = [], me = T.N[id], esc = window.CSS && CSS.escape ? CSS.escape : function (x) { return x; };
      function box(b) { return '.box[data-id="' + esc(b) + '"]'; }
      function lines(b) { // each line of a list in plain text is a step
        var e = editors[b.id] && editors[b.id].el; if (!e) return;
        [].forEach.call(e.querySelectorAll('.ProseMirror li'), function (li) { var p = '', x = li; while (x && x !== e) { p = ' > :nth-child(' + ([].indexOf.call(x.parentNode.children, x) + 1) + ')' + p; x = x.parentNode; } G.push([box(b.id) + p]); });
      }
      if (me.k === 'text' || me.k === 'paper' && me.b && !ids.length) lines(me.b);
      var first = ids.length && (T.N[ids[0]].k === 'text' || me.b && String(me.b.md || '').trim()) ? 0 : -1; // a heading is there from the start; without one, the first card is
      var sub = ids[1] && T.N[ids[0]].k === 'text' && T.N[ids[1]].k === 'text' && (function (a, b) { var e = editors[ids[1]]; return b.y - a.y - a.h < Math.max(40, a.h * 1.2) && e && !e.el.querySelector('.ProseMirror li'); })(T.N[ids[0]].r, T.N[ids[1]].r); // plain words right under the heading come with it
      ids.forEach(function (x, i) {
        var n = T.N[x], g = i === 0 && (n.k === 'text' || first < 0) || i === 1 && sub ? null : [], w = { boxes: [], items: n.pic.slice(), abs: [] }; (function all(y) { var q = T.N[y]; if (!q) return; if (q.b) w.boxes.push(q.b.id); if (q.k === 'ab' || q.k === 'paper') w.abs.push(y); (T.by[y] || []).forEach(all); })(x); // it and everything on it (lnWith has what is linked to it too)
        if (g) { w.boxes.forEach(function (b) { g.push(box(b)); }); w.items.forEach(function (it) { g.push('.ink-layer [data-i="' + esc(it.id) + '"]'); }); w.abs.forEach(function (a) { g.push('.ab-bgs [data-a="' + esc(a) + '"]'); }); if (g.length) G.push(g); }
        w.boxes.concat(w.abs).forEach(function (b) { at[b] = g ? G.length : 0; }); if (n.k === 'text') lines(n.b);
      });
      links.forEach(function (l) { var a = at[l.a], b = at[l.b], s = '.qn-links [data-lk="' + esc(l.id) + '"]'; if (a == null || b == null) { off.push(s); return; } var m = Math.max(a, b); if (m) G[m - 1].push(s); });
      return (P.st[id] = { G: G, off: off });
    }
    function prHide(id, k, alone) { var q = prSteps(id), L = alone ? q.off.slice() : []; q.G.slice(k).forEach(function (g) { L = L.concat(g); }); return L; }
    self.present = {
      on: function () { PR = null; var was = { v: Object.assign({}, view), lin: LN ? LN.path.slice() : null, idle: !!(LN && LN.idle), pic: eng.pictureOn() }, at = self.present.start(); was.at = at; PR.was = was; self.viewOnly(true); cancelAnimationFrame(anim); eng.picture(false); if (!prCss) { prCss = document.createElement('style'); prCss.id = 'prCss'; document.head.appendChild(prCss); } return at; },
      off: function (id, tool) { // back to how the page stood; in Nest the slide shown last is the card in hand
        if (!PR || !PR.was) return; cancelAnimationFrame(prAnim); var w = PR.was, moved = id && id !== w.at; PR = null; if (prCss) prCss.textContent = ''; eng.picture(w.pic); self.viewOnly(false, tool);
        Object.keys(w.v).forEach(function (k) { view[k] = w.v[k]; }); delete view.lg; applyView(); if (w.lin) { lnOpen(w.lin); if (LN) { if (moved && lnModel().N[id]) LN.path = lnPathTo(id); if (!w.idle || moved) LN.idle = false; lnRender(true); } }
      },
      fresh: function () { if (PR) { PR.T = null; } },
      list: function () { if (PR && !PR.was) PR = null; var P = prTree(); return P.L.map(function (q) { var n = P.T.N[q.id]; return { id: q.id, up: q.up, via: q.via, ab: n.k === 'ab', sn: n.k === 'ab' && n.sn || '', nm: lnTitle(n) }; }); },
      start: function () { // the card in hand, the artboard picked, else what is in the middle of the screen, else the first
        if (PR && !PR.was) PR = null; var P = prTree(), T = P.T, has = {}, c; P.L.forEach(function (q) { has[q.id] = 1; }); function up(id) { for (var n = 0; id && n++ < 60; id = T.N[id] && T.N[id].c) if (has[id]) return id; return null; }
        var ap = eng.abPicked(), id = LN ? !LN.idle && up(lnCur()) : up(ap ? ap.id : selected && selected.kind === 'box' ? T.tb[selected.id] || selected.id : null); if (id) return id; if (LN) return P.L.length ? P.L[0].id : null;
        c = toWorld(host.clientWidth / 2, host.clientHeight / 2); P.L.forEach(function (q) { var r = T.N[q.id].r; if (!q.up && c[0] - M >= r.x && c[0] - M <= r.x + r.w && c[1] - M >= r.y && c[1] - M <= r.y + r.h) id = q.id; }); return id || (P.L.length ? P.L[0].id : null);
      },
      go: function (id, F, slow, done) { // F: where on the screen the slide goes; slow: over the page
        cancelAnimationFrame(prAnim); var b = prCam(id, F); if (!slow) { prAt(b, F); if (done) done(); return; }
        var w = toWorld(F.x + F.w / 2, F.y + F.h / 2), a = { x: w[0], y: w[1], z: view.z }, t0 = 0, D = 950, far = Math.hypot((b.x - a.x) * Math.min(a.z, b.z) / F.w, (b.y - a.y) * Math.min(a.z, b.z) / F.h), dip = Math.min(1.6, Math.log(1 + Math.max(0, far))); // farther apart: seen from further off
        (function step(now) { now = now || performance.now(); if (!t0) t0 = now; var k = Math.min(1, (now - t0) / D), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(2 - 2 * k, 2) / 2, z = a.z * Math.pow(b.z / a.z, e) * Math.exp(-dip * Math.sin(Math.PI * k));
          prAt(k < 1 ? { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z: z } : b, F); if (k < 1) prAnim = requestAnimationFrame(step); else if (done) done(); })();
      },
      rect: function (id) { var r = prRect(id), a = toScreen(r.x + M, r.y + M); return { x: a[0], y: a[1], w: r.w * view.z, h: r.h * view.z, r: r }; },
      point: function (x, y) { var w = toWorld(x, y); return [w[0] - M, w[1] - M]; },
      steps: function (id) { return prSteps(id).G.length; },
      show: function (id, k, alone) { var L = prHide(id, k, alone), t = '.stage :is(.box, .ink-layer [data-i], .ab-bgs [data-a], .qn-links path, .box li) { transition: opacity .32s; }' + (L.length ? '\n' + L.join(',\n') + ' { opacity: 0 !important; }' : ''); if (prCss && prCss.textContent !== t) prCss.textContent = t; return t; },
      under: function (id, k) { // the cards on this slide that have slides under them, where they are on the screen; those not shown yet are left out
        var P = prTree(), by = {}, out = [], hid = prHide(id, k, false).join('\n'); P.L.forEach(function (q) { if (q.up === id) { if (!by[q.via]) out.push(by[q.via] = { via: q.via, ids: [] }); by[q.via].ids.push(q.id); } });
        out.forEach(function (o) { var n = P.T.N[o.via]; if (o.via === id) return; o.hid = hid.indexOf('"' + (n.b ? n.b.id : n.it ? n.it.id : n.id) + '"') >= 0 || n.k === 'ab' && hid.indexOf('"' + n.id + '"') >= 0; var a = toScreen(n.r.x + M, n.r.y + M); o.r = { x: a[0], y: a[1], w: n.r.w * view.z, h: n.r.h * view.z }; }); return out;
      },
      note: function (id, t) { eng.linSet(id, { sn: String(t || '').trim() ? String(t).slice(0, 8000) : null }); if (PR && PR.T && PR.T.N[id]) PR.T.N[id].sn = String(t || ''); changed('ink'); record(); },
      clone: function (id) { // a small living copy of the slide, for All slides, Next and the second window
        var r = prRect(id), show = eng.abShowing(r), kb = {}, out = document.createElement('div'), st = stage.cloneNode(false), lids = {}; show.boxes.forEach(function (b) { kb[b] = 1; }); links.forEach(function (l) { if (!prSteps(id).off.some(function (s) { return s.indexOf('"' + l.id + '"') > 0; })) lids[l.id] = 1; });
        out.className = 'pr-cl'; st.removeAttribute('id'); st.style.cssText = 'position:absolute;left:0;top:0;transform-origin:0 0;transform:translate(' + -(r.x + M) + 'px,' + -(r.y + M) + 'px);width:' + stage.offsetWidth + 'px;height:' + stage.offsetHeight + 'px;pointer-events:none'; out.style.cssText = 'position:absolute;left:0;top:0;overflow:hidden;transform-origin:0 0;width:' + r.w + 'px;height:' + r.h + 'px'; out.appendChild(st); out._w = r.w; out._h = r.h;
        function svgOf(e) { var c = e.cloneNode(false); [].forEach.call(e.childNodes, function (x) { if (x.nodeType !== 1) return; if (x.hasAttribute('data-i')) { if (show.items[x.getAttribute('data-i')]) c.appendChild(x.cloneNode(true)); } else if (x.hasAttribute('data-l')) c.appendChild(svgOf(x)); else c.appendChild(x.cloneNode(true)); }); return c; }
        [].forEach.call(stage.children, function (e) {
          var c = e.classList; if (c.contains('box')) { if (kb[e.dataset.id]) { var q = e.cloneNode(true); [].forEach.call(q.querySelectorAll('[contenteditable]'), function (x) { x.removeAttribute('contenteditable'); }); st.appendChild(q); } } else if (c.contains('ink-layer')) st.appendChild(svgOf(e));
          else if (c.contains('ab-bgs')) st.appendChild(e.cloneNode(true)); else if (c.contains('qn-links')) { var k = e.cloneNode(true); [].forEach.call(k.querySelectorAll('[data-lk],[data-lid]'), function (x) { if (!lids[x.getAttribute('data-lk')]) x.remove(); }); st.appendChild(k); }
        }); return out;
      },
      shot: function (id) { // (the picture takes an SVG over whole, without the style sheets: what leads off the slide is taken out of it for that long)
        flushAll(); var t = prCss ? prCss.textContent : '', r = prRect(id), off = prSteps(id).off.map(function (x) { return stage.querySelector(x); }).filter(Boolean); if (prCss) prCss.textContent = '';
        function back() { off.forEach(function (e) { e.removeAttribute('display'); }); if (prCss && PR) prCss.textContent = t; } off.forEach(function (e) { e.setAttribute('display', 'none'); });
        return pageShot(r, eng.abShowing(r), Math.min(4, 2000 / Math.max(r.w, r.h))).then(function (b) { back(); return { blob: b, w: r.w, h: r.h }; }, function (e) { back(); throw e; });
      },
      // A new slide: an ordinary artboard with ordinary texts and cards, right after this one (beside it where the slides stand side by
      // side, else below); what comes after it makes room. 640 by 360: 16:9, and letters of the usual size are big enough on it.
      make: function (after, lay) {
        if (LN) lnEditEnd(true); flushAll(); var id = null, edit = null, W = 640, H = 360, G = 60; lay = lay || { c: [] };
        spIn(function () {
          var T = lnModel(), L = prList(T), me = L.filter(function (q) { return q.id === after; })[0]; while (me && me.up) me = L.filter(function (q) { return q.id === me.up; })[0];
          var top = L.filter(function (q) { return !q.up; }).map(function (q) { return q.id; }), i = me ? top.indexOf(me.id) : top.length - 1, p = i >= 0 ? T.N[top[i]].r : null, side = false, x = 40, y = 40;
          function row(a, b) { return b.y < a.y + Math.min(a.h, b.h) * 0.5 && a.y < b.y + Math.min(a.h, b.h) * 0.5; }
          if (p) { var nx = top[i + 1] && T.N[top[i + 1]].r, pv = top[i - 1] && T.N[top[i - 1]].r; side = nx ? row(p, nx) && nx.x > p.x : !!pv && row(pv, p); x = side ? p.x + p.w + G : p.x; y = side ? p.y : p.y + p.h + G; if (!side) top.slice(0, i).forEach(function (k) { var q = T.N[k].r; if (row(p, q)) y = Math.max(y, q.y + q.h + G); }); }
          id = eng.linNew({ x: Math.round(x), y: Math.round(y), w: side ? W + G : W, h: side ? H : H + G }, null, lay.n || 'Slide'); LN.M = null; if (lay.bg) eng.linSet(id, { bg: lay.bg }); LN.M = null;
          var r = lnModel().N[id].r; lnRoom(id, side ? { x: r.x, y: r.y, w: 0, h: r.h } : { x: r.x, y: r.y, w: r.w, h: 0 }); LN.M = null; eng.linSet(id, { w: W, h: H }); LN.M = null; r = lnModel().N[id].r; if (side && p && p.h < H) { lnRoom(id, { x: r.x, y: r.y, w: r.w, h: p.h }); LN.M = null; }
          var ht = lnHit(r.x, r.y, r.w, r.h, lnTaken(null, id), 8), n = 0; while (ht && n++ < 200) { lnMove(id, r.x, ht.y + ht.h + G); LN.M = null; r = lnModel().N[id].r; ht = lnHit(r.x, r.y, r.w, r.h, lnTaken(null, id), 8); } // something locked in the way
          (lay.c || []).forEach(function (c, j) { var b = lnBorn(c.k || 'text', r.x + c.x, r.y + c.y, id, Object.assign({ md: c.md, w: c.w }, c.sc ? { sc: c.sc } : {})); LN.M = null; if (c.h && c.k) lnSize(b, c.w, c.h); if (!j) edit = b; });
        });
        PR = PR && PR.was ? PR : null; if (PR) PR.T = null; layout(); eng.linDone(); return { id: id, edit: edit };
      },
      visit: function (q) { // after making one: there, its first text ready to type in
        if (LN) { lnDone(q.edit || q.id); if (q.edit) lnEdit(q.edit); return; } var r = eng.abRect(q.id); if (r) fitRect({ x: r.x - 12, y: r.y - 12, w: r.w + 24, h: r.h + 24 }, false); var e = q.edit && editors[q.edit]; if (e) { if (hooks.autoTool) hooks.autoTool('type'); else self.setTool('type'); try { e.ed.view.dom.focus({ preventScroll: true }); e.ed.commands.selectAll(); } catch (x) {} }
      }
    };
    self.goArtboard = function (id) { var a = eng.artboards().filter(function (x) { return x.id === id; })[0]; if (a) { fitRect(a, true); eng.abSelect(id); } };
    self.resuming = function () { return !!away || !!(eng.awayPending && eng.awayPending()); };
    self.tool = function () { return tool; };
    self.penSeen = function () { return penSeen; };
    self.busy = function () { return !!drag || eng.busy(); };
    self.active = function () { return active && editors[active.box.id] ? active.ed : null; };
    // (3.28, #80) The Text card works on the box being typed in, or else the one typed in last.
    var lastBoxId = null;
    function lastBox() { var id = active ? active.box.id : lastBoxId; var b = boxes.filter(function (x) { return x.id === id; })[0]; return b && editors[b.id] ? b : null; }
    // (3.83.2, A4) A box picked after the last typing comes first: one tap on another box, and Size or Bold go there.
    function pickedBox() { if (!selected || selected.kind !== 'box' || pickAt < focusAt) return null; var b = boxes.filter(function (x) { return x.id === selected.id; })[0]; return b && editors[b.id] ? b : null; }
    self.textTarget = function () { var b = pickedBox() || lastBox(); return b ? { ed: editors[b.id].ed, typing: editors[b.id].el.contains(document.activeElement), ls: b.ls || null, ps: b.ps == null ? null : b.ps, tk: b.tk == null ? null : b.tk } : null; };
    // (3.35) Paper: change the box in use (st '' = plain text again), or add a new piece in the middle of the screen.
    self.paper = function (st, sc) {
      var b = (selected && selected.kind === 'box' && boxes.filter(function (x) { return x.id === selected.id; })[0]) || lastBox(); if (!b) return false;
      if (!st) { delete b.st; delete b.sc; delete b.h; }
      else { if (b.st !== st) { b.w = PAPER[st].w; b.h = PAPER[st].h; } b.st = st; if (sc) b.sc = sc; else if (st !== 'sticky') delete b.sc; if ((st === 'sheet' || st === 'kraft') && editors[b.id]) backPaper(editors[b.id].el); }
      layout(); drawSelection(); changed('layout'); record(); return true;
    };
    self.addPaper = function (st, sc) {
      var c = toWorld(host.clientWidth / 2, Math.max(topIn() + 40, host.clientHeight * 0.42)), P = PAPER[st];
      // Near the middle of the screen, in the first free spot (a sheet or cardboard may lie under it).
      var x0 = c[0] - M - P.w / 2, y0 = c[1] - M - P.h / 2, dx = P.w + 28, dy = P.h + 28, spots = [[0, 0], [1, 0], [0, 1], [-1, 0], [1, 1], [-1, 1], [2, 0], [0, -1], [2, 1], [-2, 0]];
      var taken = boxes.filter(function (o) { return o.st !== 'sheet' && o.st !== 'kraft' && editors[o.id]; }).map(function (o) { return [o.x, o.y, o.x + editors[o.id].el.offsetWidth, o.y + editors[o.id].el.offsetHeight]; });
      var free = spots.filter(function (q) { var x = x0 + q[0] * dx, y = y0 + q[1] * dy; return x >= 0 && y >= 0 && !taken.some(function (r) { return x < r[2] && x + P.w > r[0] && y < r[3] && y + P.h > r[1]; }); });
      // (#261) a spot that is all on the screen comes first (on a phone "one to the right" is mostly off it)
      var v0 = toWorld(0, 0), v1 = toWorld(host.clientWidth, host.clientHeight);
      var seen = free.filter(function (q) { var x = x0 + q[0] * dx + M, y = y0 + q[1] * dy + M; return x >= Math.min(v0[0], v1[0]) && x + P.w <= Math.max(v0[0], v1[0]) && y >= Math.min(v0[1], v1[1]) && y + P.h <= Math.max(v0[1], v1[1]); });
      var at = st === 'sheet' || st === 'kraft' ? [0, 0] : seen[0] || free[0] || [0, 0];
      var b = addBox(x0 + at[0] * dx, y0 + at[1] * dy, { st: st, sc: sc });
      layout(); changed('layout'); record(); return b;
    };
    self.paperOf = function () { var b = (selected && selected.kind === 'box' && boxes.filter(function (x) { return x.id === selected.id; })[0]) || lastBox(); return b ? { st: b.st || '', sc: b.sc || '' } : null; };
    self.boxSpacing = function (k, v) {
      var b = pickedBox() || lastBox(); if (!b) return false;
      if (v == null || v === '') delete b[k]; else b[k] = +v;
      layout(); changed('layout'); record(); return true;
    };
    self.flush = flushAll;
    self.clearTop = function () { // (#272) at the page's start with its title under the top buttons: bring the title below them
      var y = view.y - headH * view.z;
      if (!view.r && y > -12 && y < topIn() - 2) { view.y += topIn() - y; applyView(); }
    };
    self.undo = function () {
      if (RE) { var re = RE, rd0 = re.dirty; if (rd0) { re.ed.commands.setContent(re.first || ''); re.dirty = false; rbCol(re.was ? QR.colour(re.was) : re.c, true); return; } rbShut(false); } // (3.110)
      flushAll(); clearTimeout(textTimer); record();
      if (hist.length < 2) return;
      var t = typingAt(); future.push(hist.pop()); restore(hist[hist.length - 1]); typeOn(t);
    };
    // (3.93.1, #328) Undo and Redo make the texts again: whoever was typing goes on in the same one, where the words changed.
    function typingAt() {
      var sE = SP && SP.E, id = LC ? LC_ID : sE ? sE.b.id : LN ? LN.E && LN.E.b.id : active && editors[active.box.id] && active.box.id, e = id && editors[id]; if (!e) return null; var s = e.ed.state.selection; return { lc: LC && id === LC_ID ? { first: LC.first, ask: LC.ask } : null, id: id, nid: LC && id === LC_ID ? LC.id : sE ? sE.id : LN ? LN.E.id : null, sp: !!sE, from: s.from, to: s.to, doc: e.ed.state.doc.toJSON() };
    }
    function typeOn(t) {
      if (t && t.id === LC_ID) { lcAgain(t); return; } // (3.105)
      if (!t || !boxes.some(function (b) { return b.id === t.id; })) return; var e = editors[t.id]; if (!e) return;
      var ed = e.ed, n = ed.state.doc.content.size, sel = { from: Math.min(t.from, n), to: Math.min(t.to, n) };
      try { var was = ed.schema.nodeFromJSON(t.doc).content, now = ed.state.doc.content, a = was.findDiffStart(now), z = a == null ? null : was.findDiffEnd(now); if (z) sel.from = sel.to = Math.min(n, Math.max(a, z.b)); } catch (x) {}
      if (t.sp && SP) { spDraw(true); if (SP.els[t.nid]) spEdit(t.nid, null, sel); return; } // (3.102)
      if (LN) { LN.M = null; if (!lnModel().N[t.nid]) return; LN.old = true; lnRender(); if (lnCur() === t.nid) lnEdit(t.nid, null, sel); return; }
      try { ed.view.dom.focus({ preventScroll: true }); ed.commands.setTextSelection(sel); } catch (x) {}
    }
    // (3.40, #114) When the page is made again (a change from another device), undo keeps what came before.
    self.history = function () { return { hist: hist, future: future, branches: branches, pins: pins }; };
    self.adoptHistory = function (h) {
      if (!h || !h.hist || h.hist.length < 2) return;
      var s = snapshot(), last = h.hist[h.hist.length - 1];
      hist = h.hist.slice(); XS = s.x = last.x || null; branches = (h.branches || []).slice(); pins = (h.pins || []).slice();
      if (h.future && h.future.length) keepBranch(last, h.future.slice().reverse());
      if (!sameAs(s, last)) { s.at = Date.now(); s.tl = 'sync'; hist.push(s); }
      trimHist();
      future = [];
      hooks.history(hist.length > 1, false); spHist();
    };
    // ---- (3.51, #141) The History panel: every step, side branches and saved points; a tap goes straight to one ----
    self.histTree = function () { return { past: hist, ahead: future.slice().reverse(), branches: branches, pins: pins }; };
    self.jumpTo = function (target) {
      flushAll(); clearTimeout(textTimer); record();
      var i = hist.indexOf(target);
      if (i > -1) { if (i === hist.length - 1) return true; future = future.concat(hist.splice(i + 1).reverse()); restore(target); return true; }
      var a = future.indexOf(target);
      if (a > -1) { hist = hist.concat(future.splice(a).reverse()); trimHist(); restore(target); return true; }
      for (var bi = 0; bi < branches.length; bi++) {
        var b = branches[bi], k = b.steps.indexOf(target); if (k < 0) continue;
        var f = hist.indexOf(b.from); if (f < 0) { branches.splice(bi, 1); break; }
        var tail = hist.slice(f + 1).concat(future.slice().reverse()); // the line we leave becomes the side branch
        hist = hist.slice(0, f + 1).concat(b.steps.slice(0, k + 1)); future = b.steps.slice(k + 1).reverse();
        branches.splice(bi, 1); keepBranch(b.from, tail); trimHist();
        restore(target); return true;
      }
      for (var pi = 0; pi < pins.length; pi++) if (pins[pi].s === target) { // a saved point no longer in the steps: going back to it is a new step
        var back = {}; for (var key in target) back[key] = target[key];
        back.at = Date.now(); back.back = pins[pi].name; back.tl = '';
        if (future.length) keepBranch(hist[hist.length - 1], future.slice().reverse());
        future = []; hist.push(back); trimHist(); restore(back); return true;
      }
      return false;
    };
    self.pinNow = function (name) { flushAll(); clearTimeout(textTimer); record(); var s = hist[hist.length - 1], p = pins.filter(function (x) { return x.s === s; })[0]; if (p) p.name = name; else pins.push({ s: s, name: name }); hooks.history(hist.length > 1, future.length > 0); return s; };
    self.pinName = function (s, name) { pins = pins.filter(function (p) { return p.s !== s || (name && (p.name = name)); }); hooks.history(hist.length > 1, future.length > 0); };
    var labelOf = typeof WeakMap === 'function' ? new WeakMap() : null;
    var BRUSHN = { pen: 'Pen line', pencil: 'Pencil line', marker: 'Marker line', brush: 'Brush line', highlighter: 'Highlighter' };
    self.stepLabel = function (s, prev) { // what changed from prev to s, in a few words (worked out once per version, when shown)
      if (s.back) return 'Back to “' + s.back + '”';
      if (!prev) return 'Opened';
      var key = labelOf && labelOf.get(s); if (key && key.p === prev) return key.t;
      var t = stepLabel0(s, prev); if (labelOf) labelOf.set(s, { p: prev, t: t }); return t;
    };
    function itemName(it, n) {
      var t = it.t === 's' ? (it.cv ? 'Curve' : BRUSHN[it.b] || 'Line') : it.t === 'f' ? 'Fill' : it.t === 'x' ? 'Text art' : it.t === 'i' ? 'Image' : it.t === 'b' ? 'Shapes combined' : 'Drawing';
      return n > 1 ? t + ' ×' + n : t;
    }
    function stepLabel0(s, p) {
      var tl = String(s.tl || ''), tool = tl.split(':')[0];
      if (tl === 'sync') return 'Changed on another device';
      if (s.ink.length > p.ink.length) return 'Layer added';
      if (s.ink.length < p.ink.length) return 'Layer deleted';
      for (var i = 0; i < s.ink.length; i++) {
        var a = s.ink[i], b = p.ink[i];
        if (a.id !== b.id) return 'Layers reordered';
        if (a.vis !== b.vis) return a.vis === false ? 'Layer hidden' : 'Layer shown';
        if (a.lock !== b.lock) return a.lock ? 'Layer locked' : 'Layer unlocked';
        if (a.op !== b.op) return 'Layer opacity';
        if (a.name !== b.name || a.gname !== b.gname) return 'Layer renamed';
        if (a.blend !== b.blend || a.clip !== b.clip || a.gid !== b.gid) return 'Layer changed';
      }
      var abS = [], abP = []; s.ink.forEach(function (l) { if (l._ab) abS = abS.concat(l._ab); }); p.ink.forEach(function (l) { if (l._ab) abP = abP.concat(l._ab); }); // (3.52, #145)
      if (abS.length !== abP.length || abS.some(function (a, n) { return a !== abP[n]; })) {
        if (abS.length > abP.length) return 'Artboard added';
        if (abS.length < abP.length) return 'Artboard deleted';
        var ch = abS.filter(function (a, n) { return a !== abP[n]; })[0], was = abP.filter(function (a) { return ch && a.id === ch.id; })[0];
        if (ch && was && ch.n !== was.n) return 'Artboard renamed';
        if (ch && was && (ch.w !== was.w || ch.h !== was.h)) return 'Artboard resized';
        if (ch && was && JSON.stringify(ch.bg) !== JSON.stringify(was.bg)) return 'Artboard background'; // (3.87)
        return 'Artboard moved';
      }
      var before = new Set(), after = new Set(), add = [], del = [], same = 0;
      p.ink.forEach(function (l) { l.items.forEach(function (it) { before.add(it); }); });
      s.ink.forEach(function (l) { l.items.forEach(function (it) { after.add(it); if (!before.has(it)) add.push(it); }); });
      before.forEach(function (it) { if (!after.has(it)) del.push(it); });
      if (add.length || del.length) {
        var ids = {}; del.forEach(function (it) { ids[it.id] = it; });
        var mod = add.filter(function (it) { return ids[it.id]; });
        if (mod.length && mod.length === add.length && mod.length === del.length) { // the same things, changed
          if (tool === 'nudge') return tl === 'nudge:smooth' ? 'Smooth' : 'Nudge';
          if (tool === 'erase') return 'Erase';
          if (tool === 'curve') return 'Curve edited';
          if (tool === 'vector') return 'Path edited';
          var o = ids[mod[0].id], m = mod[0];
          if (JSON.stringify(m.fx) !== JSON.stringify(o.fx) && m.c === o.c) return 'Soft edge, shadow'; // (3.87)
          if (m.c !== o.c) return 'Colour';
          if (m.o !== o.o) return 'Opacity';
          if (m.t === 'x' && m.txt !== o.txt) return 'Text art edited';
          return mod.length > 1 ? 'Move ×' + mod.length : 'Move';
        }
        if (tool === 'erase') return del.length > 1 && !add.length ? 'Erase ×' + del.length : 'Erase';
        if (add.length && !del.length) return tool === 'lasso' && add.length > 1 ? 'Paste ×' + add.length : itemName(add[0], add.length);
        if (del.length && !add.length) return del.length > 1 ? 'Delete ×' + del.length : 'Delete';
        if (add.some(function (it) { return it.t === 'b'; })) return 'Shapes combined';
        return add.length === 1 && del.length > 1 ? 'Joined' : 'Change';
      }
      for (var gi = 0; gi < s.ink.length; gi++) if (JSON.stringify((s.ink[gi]._xt || {}).gl) !== JSON.stringify((p.ink[gi]._xt || {}).gl)) return 'Guide lines'; // (3.87)
      if (s.links !== p.links) return 'Connector';
      if (s.boxes !== p.boxes) {
        var A = JSON.parse(s.boxes), B = JSON.parse(p.boxes);
        if (A.length > B.length) return 'Text box added';
        if (A.length < B.length) return 'Text box deleted';
        for (var j = 0; j < A.length; j++) { var x = A[j], y = B[j]; if (!y || x.id !== y.id) return 'Text boxes'; if (x.md !== y.md) return 'Typing'; if (x.x !== y.x || x.y !== y.y) return 'Text box moved'; if (x.w !== y.w || x.h !== y.h) return 'Text box resized'; if (x.st !== y.st || x.sc !== y.sc) return 'Paper'; if (x.lk !== y.lk) return x.lk ? 'Locked' : 'Unlocked'; }
        return 'Text box changed';
      }
      for (var q = 0; q < s.ink.length; q++) if (s.ink[q].items.length !== p.ink[q].items.length || s.ink[q].items.some(function (it, n) { return it !== p.ink[q].items[n]; })) return 'Order changed';
      return 'Change';
    }
    self.redo = function () {
      if (!future.length) return;
      var t = typingAt(), s = future.pop(); hist.push(s); restore(s); typeOn(t);
    };
    function restore(s) {
      lcDrop(); // (3.105)
      boxes.length = 0; JSON.parse(s.boxes).forEach(function (b) { boxes.push(b); });
      ink.length = 0; copyLayers(s.ink).forEach(function (g) { ink.push(g); });
      links.length = 0; JSON.parse(s.links || '[]').forEach(function (l) { links.push(l); }); selLink = null; lcCross(s.x || null); // (3.105) what this step did in another note
      if (SP && SP.E) { if (SP.E.ro) SP.E.ro.disconnect(); SP.E = null; }
      if (LN) { LN.E = null; LN.crop = null; LN.el.classList.remove('ed'); } // (3.84) its editor goes with the page as it was
      ldW = {}; select(null); active = null; eng.reset(); renderAll(); ldAll(); ldItems();
      hooks.change('restore');
      hooks.history(hist.length > 1, future.length > 0); spHist();
    }
    // An image: at the caret, beside the text (both side by side), or in a new text box below.
    // An image as its own object on the page: in the middle of the screen, straight to it, at most about 60% of it.
    self.placeImage = function (src, nw, nh, step) { // step: the 2nd, 3rd… of several stands a little down and right (3.107.1, #385)
      var o = (step || 0) % 8 * 28, c = toWorld(host.clientWidth / 2 + o, host.clientHeight / 2 + o), cx = c[0] - M, cy = c[1] - M;
      var k = Math.min(host.clientWidth * 0.6 / view.z / nw, host.clientHeight * 0.6 / view.z / nh, 1 / view.z); // never blown up past its own size
      var w = Math.max(20, nw * k), h = Math.max(20, nh * k), a = -(view.r || 0);
      a = Math.atan2(Math.sin(a), Math.cos(a));
      if (hooks.autoTool) hooks.autoTool('lasso');
      eng.addImage(src, cx - (w / 2 * Math.cos(a) - h / 2 * Math.sin(a)), cy - (w / 2 * Math.sin(a) + h / 2 * Math.cos(a)), w, h, a);
    };
    // A video, sound, link or live page (3.20), in the middle of the screen; several PDF pages go one under another.
    self.placeMedia = function (spec, nw, nh, dy) {
      var c = toWorld(host.clientWidth / 2, host.clientHeight / 2), cx = c[0] - M, cy = c[1] - M + (dy || 0);
      var k = Math.min(host.clientWidth * 0.7 / view.z / nw, 1 / view.z), w = Math.max(40, nw * k), h = Math.max(30, nh * k), a = -(view.r || 0);
      a = Math.atan2(Math.sin(a), Math.cos(a));
      if (hooks.autoTool) hooks.autoTool('lasso');
      eng.addMedia(spec, cx - (w / 2 * Math.cos(a) - h / 2 * Math.sin(a)), cy - (w / 2 * Math.sin(a) + h / 2 * Math.cos(a)), w, h, a);
      return h;
    };
    // (3.62, #225) A sound clip with its top left corner at a place on the page (the world point tapped), for Voice › Audio only.
    self.placeMediaAt = function (spec, wx, wy, nw, nh) { var k = Math.min(1, host.clientWidth * 0.8 / view.z / nw); eng.addMedia(spec, wx - M, wy - M, Math.max(40, nw * k), Math.max(30, nh * k), 0); };
    // ---- Voice notes (3.53): cards made from speech, laid out in columns, joined by connectors ----
    // Cards are ordinary text boxes on Card paper; a card may remember its part of a recording (au: file, start, end
    // in seconds), kept in the box's marker in the note file.
    function vInfo(b) { var e = editors[b.id]; return { id: b.id, x: b.x, y: b.y, w: e ? e.el.offsetWidth : (b.w || 300), h: e ? e.el.offsetHeight : (b.h || 40), md: b.md || '', au: b.au ? auList(b) : null }; } // au: the list of parts (3.58)
    function vFit(b) { // Card paper keeps its size: make it as tall as what is written on it
      var e = editors[b.id]; if (!e || !b.st) return;
      if (e.pending) e.make();
      layout();
      var pm = e.el.querySelector('.ProseMirror'), last = pm && pm.lastElementChild; // the bottom of the last paragraph (not the editor, which fills the paper)
      if (last) b.h = Math.max(110, Math.ceil(last.offsetTop + last.offsetHeight + (last.offsetParent === pm ? pm.offsetTop : 0) + 30));
    }
    function vBox(id) { return boxes.filter(function (x) { return x.id === id; })[0]; }
    self.voiceBoxes = function () { return boxes.filter(function (b) { return editors[b.id]; }).map(vInfo); };
    self.voiceSpace = function () { // what the page already holds (text, drawings, artboards): left, top, right, bottom
      var r = null;
      function add(x, y, w, h) { if (!r) r = { x: x, y: y, r: x + w, b: y + h }; else { r.x = Math.min(r.x, x); r.y = Math.min(r.y, y); r.r = Math.max(r.r, x + w); r.b = Math.max(r.b, y + h); } }
      self.voiceBoxes().forEach(function (b) { if (b.md.trim() || b.id !== boxes[0].id) add(b.x, b.y, b.w, b.h); });
      var ib = eng.box ? eng.box() : null; if (ib) add(ib.x, ib.y, ib.w, ib.h);
      (eng.artboards ? eng.artboards() : []).forEach(function (a) { add(a.x, a.y, a.w, a.h); });
      return r;
    };
    self.pagePoint = function (cx, cy) { var r = hostRect(), w = toWorld(cx - r.left, cy - r.top); return [w[0] - M, w[1] - M]; };
    self.artboardList = function () { return eng.artboards ? eng.artboards() : []; };
    self.voiceCard = function (x, y, md, o) {
      o = o || {};
      var b = { id: 'b' + window.Notes.shortId(), x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), w: o.w || 300, md: md || '' };
      b.st = 'card'; b.h = PAPER.card.h; if (o.sc) b.sc = o.sc;
      if (o.au) setAu(b, o.au);
      if (eng && eng.topAnchor) b.z = eng.topAnchor();
      var al = eng && eng.activeLayer ? eng.activeLayer() : null; if (al && al !== ink[0].id) b.l = al;
      boxes.push(b); mountBox(b); applyBoxLayers(); vFit(b); layout(); changed('layout'); record();
      return vInfo(b);
    };
    self.voiceSet = function (id, md, au) { // new words for a card (each pause sends what was said since the last one)
      var b = vBox(id); if (!b) return null;
      b.md = md; if (au) setAu(b, au);
      var e = editors[id]; if (e) { e.ed.destroy(); e.el.remove(); delete editors[id]; }
      mountBox(b); applyBoxLayers(); vFit(b); layout(); changed('layout'); record();
      return vInfo(b);
    };
    // (3.56, #218) Words added to the end of a card: what was typed into it is kept (read from its editor first); a card
    // being typed in gets the words at its end without losing the caret.
    self.voiceAppend = function (id, t, au) {
      var b = vBox(id), e = editors[id]; if (!b) return null;
      if (e && active && active.box && active.box.id === id) {
        if (au) setAu(b, au);
        var doc = e.ed.state.doc, last = doc.lastChild, at = last && last.type.name === 'paragraph' ? doc.content.size - 1 : doc.content.size;
        e.ed.commands.insertContentAt(at, (last && last.textContent.trim() && at < doc.content.size ? ' ' : '') + t);
        flushText(id); auBtn(e.el, b); vFit(b); layout(); changed('text'); record();
        return vInfo(b);
      }
      if (e) flushText(id);
      var md = String(b.md || '').replace(/\s+$/, '');
      return self.voiceSet(id, md ? md + ' ' + t : t, au);
    };
    // (3.59) Collect: the words picked in the card being typed in, and where a card is (links back to it find it by id).
    self.pickedText = function () {
      if (!active || !editors[active.box.id]) return null;
      var ed = active.ed, sl = ed.state.selection; if (sl.empty) return null;
      var t = ed.state.doc.textBetween(sl.from, sl.to, '\n\n', ' ').replace(/[ \t]+\n/g, '\n').trim();
      return t ? { id: active.box.id, text: t } : null;
    };
    self.spaceCollect = function () { return spP().col !== 'bar'; }; self.canSpace = function () { return !!active && active.box.id !== RB_ID && !(SP && SP.E); }; self.spaceWords = function (r) { spSel(r); }; self.askWords = function () { qTyped(); }; self.canAsk = function () { return !!hooks.ask && !!active && boxes.indexOf(active.box) >= 0 && !(SP && SP.E); }; // (3.103, #361)
    self.boxRect = function (id) { var b = vBox(id); if (!b) return null; var e = editors[id]; return { x: b.x, y: b.y, w: e ? e.el.offsetWidth : (b.w || 300), h: e ? e.el.offsetHeight : (b.h || 60) }; };
    self.showBox = function (id) { var r = self.boxRect(id); if (!r) return false; centerOn(r.x + M + r.w / 2, r.y + M + r.h / 2); /* brought to the middle at the same zoom */ var e = editors[id]; if (e) { e.el.classList.remove('qn-flash'); void e.el.offsetWidth; e.el.classList.add('qn-flash'); setTimeout(function () { e.el.classList.remove('qn-flash'); }, 1600); } return true; };
    self.voicePicked = function () { // (3.57) the card picked or being typed in, if any: Voice records into it at once
      var ab = active && active.box && vBox(active.box.id), typing = ab && editors[ab.id] && editors[ab.id].el.contains(document.activeElement);
      var b = (typing && ab) || (selected && selected.kind === 'box' && vBox(selected.id)); // being typed in right now, or picked
      return b && editors[b.id] ? vInfo(b) : null;
    };
    self.voiceAt = function (x, y) { // the card (any text box) under a point on the page, for "Tap a spot" on a card
      var hit = self.voiceBoxes().filter(function (b) { return (b.md.trim() || b.id !== boxes[0].id) && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; });
      return hit.length ? hit[hit.length - 1] : null;
    };
    self.voiceMove = function (id, x, y) { var b = vBox(id); if (!b) return; b.x = Math.max(0, Math.round(x)); b.y = Math.max(0, Math.round(y)); layout(); changed('layout'); record(); };
    self.voiceLink = function (a, bId) {
      if (a === bId || !vBox(a) || !vBox(bId) || links.some(function (l) { return l.a === a && l.b === bId || l.a === bId && l.b === a; })) return false;
      var st = hooks.linkStyle ? hooks.linkStyle() : { e: '>', k: 'curve' };
      links.push(lkNew({ id: 'k' + window.Notes.shortId(), a: bId, b: a, e: st.e, k: st.k }, st)); // from the earlier point to the new one
      layout(); changed('layout'); record(); return true;
    };
    self.voiceAudio = function (ids, f) { // the recording reached Drive: its cards learn the file's name
      ids.forEach(function (id) { var b = vBox(id); if (b && b.au) { auList(b).forEach(function (q) { if (!q.f) q.f = f; }); if (editors[id]) auBtn(editors[id].el, b); } }); // (3.58) the part still waiting for its file
      changed('layout');
    };
    // (3.54) no whole-recording player on the page any more (▶ on each card is the one player)
    self.voiceRemove = function (id) { if (!vBox(id)) return; removeBox(id); layout(); record(); }; // the "Listening…" card when nothing was heard
    self.voiceShow = function (id, dy) { var i = vBox(id) && vInfo(vBox(id)); if (i) centerOn(i.x + M + i.w / 2, i.y + M + i.h / 2 + (dy || 0) / view.z); }; // dy: screen px kept clear below (the recording bar)
    self.insertImage = function (src, where) {
      var a = self.active() ? active : null;
      if (where === 'caret' && a) { a.ed.chain().focus().setImage({ src: src }).run(); flushText(a.box.id); changed('text'); return; }
      var b, c = contentRight();
      if (where === 'beside') {
        var ref = a ? a.box : boxes[0], refEl = editors[ref.id].el;
        if (!ref.w) ref.w = Math.max(140, Math.round((autoWidth() - ref.x) * 0.55));
        var x = ref.x + (ref.w || refEl.offsetWidth) + 16;
        b = addBox(x, ref.y);
        b.w = Math.max(140, autoWidth() - x);
      } else b = addBox(0, c.b + 24);
      var e = editors[b.id];
      e.ed.chain().focus().setImage({ src: src }).run();
      flushText(b.id); layout(); changed('layout');
      showPoint(b.x + 40, b.y + 40);
    };
    self.focusStart = function () { var f = editors[boxes[0].id]; if (f) f.ed.commands.focus('end'); };
    self.showRect = function (b) { fitRect(b, false); }; // a part of the page, filling the screen
    self.setPage = function (page) { note.page = page || ''; setPage(note.page); };
    self.destroy = function () {
      qaOff(); biOff(); skDead();
      lcEnd(true); // (3.105)
      spDead = true; clearTimeout(spLT); if (pmRO) pmRO.disconnect(); if (SP) { var spo = view.spo; spOpen(false); view.spo = spo; } clearTimeout(spT); spT = 1; spPopOff(); spGhost(); spFromOff(); if (spStripEl) { spStripEl.remove(); spStripEl = null; } // (3.102)
      wdOff();
      if (LN) { lnEditEnd(); cancelAnimationFrame(lnRaf); LN.el.remove(); LN = null; host.classList.remove('lineage'); if (hooks.lineage) hooks.lineage(false); } lnWatch(); lnMenuOff(); // (3.92.1, #313) the page area is shared: left hidden, the next note opened empty
      lnPillOff(); clearTimeout(tdT); tdT = 1; tdOff(); tcOff(); tdBtn.remove();
      flushAll();
      dropEditors();
      if (head) { if (headRO) headRO.disconnect(); head.classList.remove('in-page'); head.style.width = head.style.top = ''; wrap.insertBefore(head, host); }
      mapClose(); clearTimeout(viewTimer); clearTimeout(liftT); LF = null;
      if (eng && eng.destroy) eng.destroy();
      try { localStorage.setItem(VKEY, JSON.stringify(view)); } catch (e) {} // the view as left, Linear or free (3.27)
      editors = {}; host.innerHTML = ''; if (self._unbind) self._unbind();
    };
    self.relayout = layout;

    stage.dataset.tool = tool;
    stage.addEventListener('load', function () { requestAnimationFrame(layout); }, true); // images change a box's height
    stage.style.transformOrigin = '0 0';
    ldFirst(); renderAll(true); ldItems(); // (3.101)
    applyView();
    if (eng.abInit && eng.abInit()) { hist[0] = snapshot(); hist[0].at = Date.now(); } // (3.63, #238) paper as artboards, and what artboards from before hold (nothing to undo)
    on(window, 'resize', function () { layout(); drawBtnsSoon(); mapPlace(); lnMenuOff(); lnPillAt(); }); // an upright phone follows View › Scroll mode
    if (view.lg) lnOpen(view.lg); else seeSome(); // (3.84) left in Lineage: it opens there
    setTimeout(spArrive, 450); // (3.103, #361) what was picked for this note's space in other notes
    self._unbind = function () { offs.forEach(function (f) { f(); }); offs = []; };
  }

  function paper(b) { var c = b.sc || PAPER_C[b.st] || '#fffefa', P = PAPER[b.st] || PAPER.sticky; return { w: P.w, h: b.h || P.h, col: c, dk: darkC(c) }; } // (3.92.1, #321) for the picture of a note in the list
  window.QNCanvas = { paperC: PAPER_C, dark: darkC, NoteCanvas: NoteCanvas, paper: paper, protect: protect, unprotect: unprotect, inkSvg: function (ink, w, h) { return window.QNInk.thumb(ink, w, h); } };
})();
