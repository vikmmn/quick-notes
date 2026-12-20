/* (3.62.0, #242) Usage analytics: how the app is used, kept on this device so its design can follow how people really work.
   ON by default; Settings › Usage turns it off, shows what is kept, sends a summary, and deletes it all.
   WHAT IT KEEPS: counts, names, durations and positions only. The names are the app's own fixed ones (a button's data
   attribute or id, a tool, a setting key); a value is kept only if it is a number, a yes/no or a short code. It never
   reads note text, titles, words typed, search terms, file names, folder names, links or drawings, and no label a
   person could have typed: every name is cleaned to letters, digits and . _ : # = @ > - and cut short.
   WHERE: IndexedDB "qn-usage" on this device. A summary for each day (kept 90 days) and the last ~3,000 raw events.
   Nothing leaves the device unless the person sends it: with a feedback report (a short summary, like the speed log in
   perf.js) or with Settings › Usage › Send summary now (a feedback issue labelled "usage", private repository only).
   SMOOTHNESS: nothing here listens to pointer moves or frames. Taps, strokes and gestures are counted when they START or
   END (a few instructions, no layout reads); the rest comes from class changes on a few panels, the app's own calls
   (tool, workspace, screen) and long-task entries. Writing to storage happens in batches, only when the device is idle
   and no finger or pen is down (never while drawing), and when the page is hidden. */
(function () {
  'use strict';
  var DBN = 'qn-usage', EVKEEP = 3000, DAYS = 90, MAXK = 120, IDLE_MS = 120000, FLUSH_MS = 20000;
  // Every tool and button the app has, so "never used" can be worked out from what was used.
  var KNOWN = ['tool=hand', 'tool=type', 'tool=text', 'tool=paper', 'tool=link', 'tool=pen', 'tool=curve', 'tool=vector', 'tool=erase', 'tool=lasso', 'tool=nudge', 'tool=fill', 'tool=guide', 'tool=artboard', 'act=image', 'act=voice', 'act=transcribe', 'act=layers', 'histBtn', 'qn-scrollbtn', 'qn-modebtn'];
  var A = { on: function () { return true; }, ctx: function () { return {}; }, view: function () { return null; }, pref: function () { return {}; }, shape: function () { return null; } };
  var on = false, day = null, olds = [], evq = [], first = {}, evSeq = 0, dirty = false, retained = false, snap = null;
  var downs = 0, lastDownT = 0, lastInput = 0, flushT = 0, prefT = 0;
  var cur = { tool: '', ws: '', screen: 'list', hidden: false, mark: 0, smark: 0, hiddenAt: 0, started: false };
  var lastAct = '', lastActT = 0, lastActP = 0, prevTool = '', lastToolT = 0, taps = [], dn = null, mvO = null;

  // ---- small helpers ----
  function tok(s, n) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9_.:#=@>-]/g, '').slice(0, n || 32); }
  function dayKey(t) { var d = new Date(t || Date.now()); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function newDay(k) { return { d: k, n: 0, sec: 0, nsec: 0, tool: {}, ws: {}, act: {}, opt: {}, pan: {}, fr: {}, mv: {}, inp: {}, lay: {}, shape: {}, voice: {}, seq: {}, slow: {}, slowMax: {}, ctx: {}, cnt: {} }; }
  function D() { var k = dayKey(); if (!day || day.d !== k) { if (day) { settle(Date.now()); olds.push(day); } day = newDay(k); } return day; }
  function room(o, k) { if (o[k] !== undefined) return k; var n = 0; for (var q in o) if (++n >= MAXK) return '(other)'; return k; }
  function inc(o, k, by) { k = room(o, k); o[k] = (o[k] || 0) + (by || 1); }
  function inc2(o, k, a, b) { k = room(o, k); var x = o[k] || (o[k] = [0, 0]); x[0] += a; x[1] += b; }
  function mx(o, k, v) { k = room(o, k); if (!(o[k] >= v)) o[k] = v; }
  function ev(t, a, b, c) { evq.push([Date.now(), t, a == null ? null : a, b == null ? null : b, c == null ? null : c]); if (evq.length > 800) evq.splice(0, evq.length - 800); touch(); }
  function touch() { dirty = true; sched(); }
  function firstUse(name) { if (!first[name]) { first[name] = dayKey(); } }

  // ---- storage ----
  var dbp = null, loaded = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no indexedDB'));
      var r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = function () { var d = r.result; d.createObjectStore('ev'); d.createObjectStore('day', { keyPath: 'd' }); d.createObjectStore('meta'); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
    dbp.catch(function () { dbp = null; });
    return dbp;
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function add(into, from, pk) { // sums numbers and [n, x] pairs; a name ending in Max keeps the larger
    for (var k in from) {
      var v = from[k];
      if (typeof v === 'number') into[k] = (/Max$/.test(k) || /Max$/.test(pk || '')) ? Math.max(into[k] || 0, v) : (into[k] || 0) + v;
      else if (Array.isArray(v)) { var x = into[k] || (into[k] = v.map(function () { return 0; })); for (var i = 0; i < v.length; i++) x[i] = (x[i] || 0) + (+v[i] || 0); }
      else if (v && typeof v === 'object') add(into[k] || (into[k] = {}), v, k);
    }
    return into;
  }
  function load() {
    return db().then(function (d) {
      var tx = d.transaction(['day', 'meta'], 'readonly');
      return Promise.all([req(tx.objectStore('day').get(dayKey())), req(tx.objectStore('meta').get('first')), req(tx.objectStore('meta').get('seq'))]);
    }).then(function (r) {
      if (r[0]) { var mine = D(); day = add(r[0], mine); day.d = mine.d; }
      var f = r[1] || {}; for (var k in first) f[k] = f[k] || first[k]; first = f;
      evSeq = Math.max(+r[2] || 0, evSeq);
    }).catch(function () {});
  }
  function sched() {
    if (flushT || !on) return;
    flushT = setTimeout(function () {
      flushT = 0;
      if (busy() || Date.now() - lastDownT < 2500) return sched(); // never while a finger or pen is working
      if (window.requestIdleCallback) requestIdleCallback(function () { flush(); }, { timeout: 15000 }); else flush();
    }, FLUSH_MS);
  }
  function flush() {
    if (!evq.length && !dirty && !olds.length) return Promise.resolve();
    var batch = evq, wr = olds; evq = []; olds = []; dirty = false;
    if (!loaded) loaded = load();
    return loaded.then(db).then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(['ev', 'day', 'meta'], 'readwrite'), es = tx.objectStore('ev'), ds = tx.objectStore('day'), ms = tx.objectStore('meta');
        batch.forEach(function (e) { es.put(e, ++evSeq); });
        if (evSeq > EVKEEP) es.delete(IDBKeyRange.upperBound(evSeq - EVKEEP));
        wr.forEach(function (x) { ds.put(x); }); ds.put(D());
        ms.put(first, 'first'); ms.put(evSeq, 'seq');
        if (!retained) { retained = true; ds.delete(IDBKeyRange.upperBound(dayKey(Date.now() - DAYS * 864e5), true)); }
        tx.oncomplete = function () { res(); }; tx.onerror = tx.onabort = function () { rej(tx.error); };
      });
    }).catch(function () { evq = batch.concat(evq).slice(-800); olds = wr.concat(olds); dirty = true; });
  }
  function allDays() { // every kept day (today's from memory), oldest first
    return flush().then(function () { return loaded; }).then(db).then(function (d) { return req(d.transaction('day', 'readonly').objectStore('day').getAll()); })
      .catch(function () { return []; }).then(function (list) {
        var k = D().d, out = list.filter(function (x) { return x.d !== k; });
        olds.forEach(function (x) { if (!out.some(function (y) { return y.d === x.d; })) out.push(x); });
        out.push(D()); out.sort(function (a, b) { return a.d < b.d ? -1 : 1; }); return out;
      });
  }

  // ---- the clock: time in the tool, workspace and app, counted only while the app is in front and being used ----
  function settle(now) {
    if (!cur.started) return;
    var d = day || D();
    if (!cur.hidden && cur.smark) { var e = Math.min(now, lastInput + IDLE_MS); if (e > cur.smark) d.sec += (e - cur.smark) / 1000; }
    if (!cur.hidden && cur.screen === 'note' && cur.mark) {
      var e2 = Math.min(now, lastInput + IDLE_MS), dt = e2 > cur.mark ? (e2 - cur.mark) / 1000 : 0;
      if (dt) { d.nsec += dt; if (cur.tool) inc2(d.tool, cur.tool, 0, dt); if (cur.ws) inc2(d.ws, cur.ws, 0, dt); }
    }
    cur.mark = cur.smark = now;
  }
  function startSession() {
    var c = A.ctx() || {}, d = D(); cur.started = true; cur.hidden = false; cur.mark = cur.smark = Date.now(); lastInput = Date.now();
    d.n++;
    ['dev', 'orient', 'layout', 'skin', 'shade', 'screen', 'online', 'motion', 'input'].forEach(function (k) { if (c[k] != null && c[k] !== '') inc(d.ctx, tok(k + ':' + c[k], 28)); });
    ev('s', tok(c.dev), tok(c.layout), tok(c.skin) + '/' + tok(c.shade));
    if (c.ws) cur.ws = tok(c.ws); if (c.tool) { cur.tool = tok(c.tool); firstUse('tool=' + cur.tool); }
    cur.screen = c.view === 'note' ? 'note' : 'list';
  }
  function pause() { if (!cur.started || cur.hidden) return; var now = Date.now(); settle(now); cur.hidden = true; cur.hiddenAt = now; ev('e', Math.round(D().sec)); }
  function resume() {
    if (!cur.started || !cur.hidden) return; var now = Date.now(); cur.hidden = false;
    if (now - cur.hiddenAt > 5 * 60000) startSession(); else { cur.mark = cur.smark = now; lastInput = now; }
  }
  document.addEventListener('visibilitychange', function () { if (!on) return; if (document.visibilityState === 'hidden') { pause(); flush(); } else resume(); });
  window.addEventListener('pagehide', function () { if (on) { pause(); flush(); } });

  // ---- naming what was tapped: the app's own fixed names only ----
  // Only keys whose values come from the app's own fixed lists (tool ids, action names, workspace keys, option names). A data-v
  // is read only next to a data-set (a chip of a settings card); other data-v values can be a person's own label.
  var VALUED = { act: 1, tool: 1, ws: 1, wsv: 1, set: 1, vq: 1, tq: 1, t: 1, b: 1, hact: 1, brush: 1, finger: 1, pc: 1, lo: 1 };
  var KEYS = ['act', 'tool', 'ws', 'wsv', 'set', 'vq', 'tq', 'hact', 'brush', 'finger', 'pc', 't', 'b', 'lo', 'wc', 'colpop', 'wspick', 'puck', 'snap', 'big'];
  function nameOf(el) {
    var ds = el.dataset || {};
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i]; if (ds[k] === undefined) continue;
      var v = ds[k];
      if (VALUED[k] && v !== '' && v.length <= 24 && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(v)) {
        if (k === 'set' && ds.v !== undefined && ds.v.length <= 12 && /^[A-Za-z0-9_.-]+$/.test(ds.v)) return tok(k + '=' + v + '=' + ds.v, 40);
        return tok(k + '=' + v);
      }
      if (!VALUED[k] || v === '') return tok(k);
    }
    if (el.id && /^[A-Za-z][A-Za-z0-9_-]{0,30}$/.test(el.id)) return tok(el.id);
    for (var j = 0; j < el.classList.length; j++) if (el.classList[j].indexOf('qn-') === 0) return tok(el.classList[j]);
    if (el.classList.contains('swatch')) return 'swatch';
    return '';
  }
  var REG = [['#penOpts', 'card'], ['#penQuick', 'quick'], ['#toolQuick', 'quick'], ['#layersPanel', 'layers'], ['#histPanel', 'history'], ['#tools', 'rail'], ['#tabBar', 'tabs'], ['#tabList', 'tabs'], ['#tabCntW', 'tabs'], ['#topChrome', 'top'], ['#fmtBar', 'format'], ['#viewCtl', 'view'], ['#viewMenu', 'viewmenu'],
    ['#noteMenu', 'notemenu'], ['#sheet', 'sheet'], ['#drawer', 'drawer'], ['#collectBar', 'collect'], ['#vbar', 'voicebar'], ['#whatsNew', 'whatsnew'], ['#menuFab', 'menu'], ['#canvasWrap', 'page'], ['#listView', 'list']];
  function region(t) { if (!t || !t.closest) return 'other'; for (var i = 0; i < REG.length; i++) if (t.closest(REG[i][0])) return REG[i][1]; return 'other'; }
  var BARS = { rail: 1, top: 1, tabs: 1, format: 1, view: 1 };
  var INTERACTIVE = 'button, [role="button"], a, input, select, textarea, label, summary, [data-act], [data-tool], [data-ws], [data-wsv], .swatch';
  var EDITOR = '.ProseMirror, [contenteditable="true"], .ink-textedit';

  // ---- friction and actions ----
  function friction(kind, detail) { inc(D().fr, tok(kind + (detail ? ':' + detail : ''), 40)); ev('f', tok(kind), tok(detail)); }
  function action(name, reg, ok) {
    if (!name) name = reg + ':button';
    var now = Date.now(), d = D();
    if (lastAct && now - lastActT < 20000) inc(d.seq, tok(lastAct + '>' + name, 60));
    if (name === 'undoBtn' && lastAct && lastAct !== 'undoBtn' && lastAct !== 'redoBtn' && now - lastActT < 3000) friction('undo3', lastAct);
    inc2(d.act, name, 1, ok === false ? 1 : 0); firstUse(name); ev('a', name, ok === false ? 0 : 1);
    lastAct = name; lastActT = now; lastActP = performance.now();
  }
  function tapRapid(x, y, now, reg) {
    taps.push([x, y, now]); if (taps.length > 3) taps.shift();
    if (taps.length === 3 && now - taps[0][2] < 1000 && Math.hypot(taps[2][0] - taps[0][0], taps[2][1] - taps[0][1]) < 30) { friction('rapid', reg); taps = []; }
  }
  function zBucket(z) { var b = [10, 25, 50, 75, 100, 150, 200, 300, 500, 800, 1500], p = Math.round(z * 100), k = b[0]; for (var i = 0; i < b.length; i++) if (p >= b[i] * 0.8) k = b[i]; return k; }
  function busy() { if (downs > 0 && Date.now() - lastDownT > 30000) downs = 0; return downs > 0; } // a lost pointerup can never hold writing back for long
  document.addEventListener('pointerdown', function (e) {
    if (!on) return; downs++; lastDownT = lastInput = Date.now();
    if (downs > 1) { if (dn) dn.multi = true; return; } // a second finger: a gesture, judged when the last one lifts
    var t = e.target, reg = region(t);
    dn = { x: e.clientX, y: e.clientY, t: e.timeStamp, reg: reg, name: '', dead: false, v0: null, id: e.pointerId, multi: false };
    if (reg === 'page') {
      var d = D(); inc(d.inp, tok((cur.tool || 'none') + ':' + e.pointerType)); // pen / finger / mouse share per tool
      if (e.pointerType === 'pen' && (e.buttons & 34)) inc(d.cnt, 'penBtn');
      try { dn.v0 = A.view(); } catch (x) {}
    } else {
      var b = t.closest && t.closest(INTERACTIVE);
      if (b && !(t.closest && t.closest(EDITOR))) dn.name = nameOf(b) || (reg + ':button');
      else if (BARS[reg] && !b && !(t.closest && t.closest(EDITOR))) dn.dead = true;
    }
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', function (e) {
    if (!on) return; downs = Math.max(0, downs - 1); lastInput = Date.now();
    if (downs > 0) return; var q = dn; dn = null; if (!q) return;
    var dt = e.timeStamp - q.t, dist = Math.hypot(e.clientX - q.x, e.clientY - q.y), now = Date.now();
    if (q.reg === 'page') {
      if (q.v0) { // zoom, turn and pan: compared when the last finger lifts, never while it moves
        var v1 = null; try { v1 = A.view(); } catch (x) {}
        if (v1 && v1.z && q.v0.z) {
          var d = D(), dz = Math.abs(Math.log(v1.z / q.v0.z)), dr = Math.abs(v1.r - q.v0.r);
          if (dz > 0.03) { inc(d.mv, 'zoom'); inc(d.mv, 'z:' + zBucket(v1.z)); ev('m', 'zoom', zBucket(v1.z)); }
          if (dr > 0.05) { inc(d.mv, 'turn'); ev('m', 'turn'); }
          if (dz <= 0.03 && dr <= 0.05 && dist > 24 && (cur.tool === 'hand' || q.multi || e.pointerType === 'touch')) { inc(d.mv, v1.scroll ? 'scroll' : 'pan'); }
        }
      }
      if (!q.multi && dt < 400 && dist < 12) tapRapid(e.clientX, e.clientY, now, 'page');
      return;
    }
    if (q.multi || dt > 600 || dist > 14) return; // not a tap
    if (q.name) { action(q.name, q.reg); tapRapid(e.clientX, e.clientY, now, q.reg); }
    else if (q.dead) { inc(D().cnt, 'dead:' + q.reg); friction('dead', q.reg); }
  }, { capture: true, passive: true });
  document.addEventListener('pointercancel', function () {
    if (!on) return; downs = Math.max(0, downs - 1); if (downs > 0) return; var q = dn; dn = null;
    inc(D().cnt, 'cancel:' + (q ? q.reg : 'other'));
  }, { capture: true, passive: true });

  // ---- errors and slow moments, each tied to the action just before it (names and numbers only, never the message) ----
  window.addEventListener('error', function (e) {
    if (!on) return; var n = e.error && e.error.name ? e.error.name : 'Error', f = String(e.filename || '').split(/[?#]/)[0].split('/').pop();
    inc(D().cnt, tok('err:' + n + '@' + f + ':' + (e.lineno || 0), 48)); ev('x', tok(n), tok(f), e.lineno || 0);
  });
  window.addEventListener('unhandledrejection', function (e) { if (!on) return; var n = e.reason && e.reason.name ? e.reason.name : 'Rejection'; inc(D().cnt, tok('rej:' + n, 40)); });
  try {
    new PerformanceObserver(function (l) {
      if (!on) return;
      l.getEntries().forEach(function (e) {
        if (e.duration < 150 || !lastAct) return;
        if (e.startTime - lastActP < 800 && e.startTime >= lastActP - 50) { var d = D(); inc(d.slow, lastAct); mx(d.slowMax, lastAct, Math.round(e.duration)); friction('slow', lastAct); }
      });
    }).observe({ entryTypes: ['longtask'] });
  } catch (e) {}

  // ---- panels and cards: opened, how long they stayed, closed within two seconds ----
  var PANELS = [['toolcard', '#tools', function (e) { return e.classList.contains('opts'); }], ['layers', '#layersPanel'], ['history', '#histPanel'], ['sheet', '#sheetBack'], ['viewmenu', '#viewMenu'], ['notemenu', '#noteMenu'],
    ['newmenu', '#newMenu'], ['drawer', '#drawerBack'], ['whatsnew', '#whatsNew'], ['format', '#fmtBar'], ['collect', '#collectBar']];
  function watchPanels() {
    if (watchPanels.done || !window.MutationObserver) return; watchPanels.done = true;
    PANELS.forEach(function (p) {
      var el = document.querySelector(p[1]); if (!el) return;
      var test = p[2] || function (e) { return !e.classList.contains('hidden'); }, st = { open: !!test(el), at: Date.now() };
      new MutationObserver(function () {
        if (!on) return; var o = !!test(el); if (o === st.open) return; st.open = o; var now = Date.now(), d = D();
        if (o) { st.at = now; inc2(d.pan, p[0], 1, 0); ev('p', p[0], 'o'); }
        else { var s = (now - st.at) / 1000; inc2(d.pan, p[0], 0, s); ev('p', p[0], 'c', Math.round(s * 10) / 10); if (s < 2) { inc(d.pan, p[0] + '.quick'); friction('quickclose', p[0]); } }
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });
  }

  // ---- settings changed: compared a moment after the app saves them (never at the moment of a slider drag) ----
  var SKIP = /key|token|secret|pass|email|account|name|title|text|label|folder|search|recent|url|seen|hint|toast|^mv$|wheelAt|voiceNew|^fb|^wn|^q$|^tool$|^ws$|^picked$|^usage/i;
  function flat(o, p, out, depth) {
    for (var k in o) {
      var kk = p ? p + '.' + k : k, v = o[k]; if (SKIP.test(kk)) continue;
      if (typeof v === 'boolean' || (typeof v === 'number' && isFinite(v))) out[kk] = v;
      else if (typeof v === 'string') { if (/^[A-Za-z0-9_.#-]{0,24}$/.test(v)) out[kk] = v; }
      else if (v && typeof v === 'object' && !Array.isArray(v) && depth < 3) flat(v, kk, out, depth + 1);
    }
    return out;
  }
  function fmt(v) { return v === undefined ? 'unset' : typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' ? Math.round(v * 1000) / 1000 : tok(v, 24); }
  function prefScan() {
    prefT = 0; if (!on) return;
    var now = {}; try { flat(A.pref() || {}, '', now, 0); } catch (e) { return; }
    if (snap) { var n = 0, d = D(); for (var k in now) if (snap[k] !== now[k] && n++ < 30) { inc(d.opt, tok(k, 40)); ev('o', tok(k, 40), fmt(snap[k]), fmt(now[k])); firstUse('opt:' + tok(k, 36)); } }
    snap = now;
  }

  // ---- what the app tells it ----
  var U = window.QNUsage = {
    start: function (api) { for (var k in api) A[k] = api[k]; U.sync(); },
    enabled: function () { return on; },
    sync: function () { // after the switch in Settings changes (or at start)
      var want = !!A.on(); if (want === on) return; on = want;
      if (on) { watchPanels(); if (!cur.started) startSession(); else resume(); if (!loaded) loaded = load(); setTimeout(prefScan, 800); }
      else { pause(); flush(); }
    },
    tool: function (t) {
      if (!on) return; t = tok(t); if (!t || t === cur.tool) return; var now = Date.now(); settle(now); var from = cur.tool;
      if (prevTool === t && now - lastToolT < 3000) friction('back3', from + '>' + t);
      prevTool = from; lastToolT = now; cur.tool = t; inc2(D().tool, t, 1, 0); firstUse('tool=' + t); ev('t', from, t);
    },
    ws: function (w) { if (!on) return; w = tok(w); if (!w || w === cur.ws) return; settle(Date.now()); ev('w', cur.ws, w); cur.ws = w; inc2(D().ws, w, 1, 0); firstUse('ws=' + w); },
    screen: function (s) { // 'note' or 'list'
      if (!on || s === cur.screen) return; settle(Date.now()); cur.screen = s; if (s === 'note') { inc(D().mv, 'noteOpen'); ev('n', 'open'); } else ev('n', 'list');
    },
    leave: function () { // a note is about to close: its shape, as counts only
      if (!on) return; var s = null; try { s = A.shape(); } catch (e) {} if (!s) return; var d = D();
      inc(d.shape, 'notes'); for (var k in s) { var v = +s[k]; if (v > 0) { inc(d.shape, k, v); mx(d.shape, k + 'Max', v); } }
    },
    act: function (name, ok) { if (on) action(tok(name, 40), 'app', ok); },
    count: function (name, n) { if (on) inc(D().cnt, tok(name, 40), n || 1); },
    move: function (name) { if (on) inc(D().mv, tok(name, 24)); },
    layout: function (name, part) {
      if (!on) return; var d = D(); inc(d.lay, tok(name, 32));
      if (part && part.x != null) ev('l', tok(name, 24), Math.round(part.x * 10) / 10, Math.round(part.y * 10) / 10); else if (part && part.c) ev('l', tok(name, 24), 'cols', part.c);
    },
    voice: function (eng, secs) { if (on && secs > 0) inc(D().voice, tok(eng, 16), Math.round(secs)); },
    prefChanged: function () { if (on && !prefT) prefT = setTimeout(function () { prefT = 0; if (window.requestIdleCallback) requestIdleCallback(prefScan, { timeout: 4000 }); else prefScan(); }, 1500); },
    flush: flush,
    privacy: function () {
      return {
        kept: ['When you use the app: how long, how often, on which kind of screen, in which look, layout and workspace.',
          'Which tool you switch to and from, and how long you stay in each tool and workspace.',
          'Which buttons you tap (the app’s own names for them, like “undo”), whether it worked, and what you tap next.',
          'Which settings you change (the setting’s name, the old and the new value: a number, yes/no or a short code).',
          'Which panels and cards open, and for how long; where you move bars; zoom, turn and scroll counts.',
          'Whether the pen, a finger or a mouse was used with each tool.',
          'Signs of trouble: undo right after an action, a tool switched back at once, taps that do nothing, errors (their type and the file), slow moments and the action before them.',
          'How big your notes are, as counts only (text boxes, cards, lines, pictures, clips, artboards, connectors).',
          'Voice: minutes per engine.'],
        never: ['Anything you write or draw, titles, words, search words, file or folder names, links, names of people, your Google account, the notes themselves.'],
        where: 'On this device only (a summary for each of the last 90 days and the last ~3,000 events). It leaves the device only inside a feedback report you send, or when you tap Send summary now.'
      };
    },
    stats: function () {
      return allDays().then(function (days) {
        var ev0 = Math.min(EVKEEP, evSeq + evq.length), acts = 0, bytes = 0; days.forEach(function (x) { for (var k in x.act) acts += x.act[k][0]; bytes += JSON.stringify(x).length; });
        return { days: days.length, events: ev0, actions: acts, bytes: bytes + ev0 * 36, today: D() };
      });
    },
    clear: function () {
      evq = []; olds = []; day = newDay(dayKey()); first = {}; evSeq = 0; snap = null; dirty = false; lastAct = ''; taps = [];
      return db().then(function (d) { return new Promise(function (res) { var tx = d.transaction(['ev', 'day', 'meta'], 'readwrite'); ['ev', 'day', 'meta'].forEach(function (s) { tx.objectStore(s).clear(); }); tx.oncomplete = tx.onerror = tx.onabort = function () { res(); }; }); }).catch(function () {}).then(function () { if (on) setTimeout(prefScan, 300); });
    },
    lines: function () { return allDays().then(function (days) { return report(days, false); }); }, // a short block for a feedback report
    text: function () { return allDays().then(function (days) { return report(days, true).join('\n'); }); }
  };

  // ---- the summary ----
  function hm(s) { s = Math.round(s || 0); if (s < 90) return s + 's'; if (s < 5400) return Math.round(s / 60) + 'm'; return Math.floor(s / 3600) + 'h' + ('0' + Math.round((s % 3600) / 60)).slice(-2); }
  function top(o, n, f) { return Object.keys(o || {}).map(function (k) { return [k, f ? f(o[k]) : o[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, n); }
  function join(list, f) { return list.map(f).join(', ') || '–'; }
  function report(days, full) {
    var T = {}, used = {}, L = [], firstDay = days.length ? days[0].d : '', lastDay = days.length ? days[days.length - 1].d : '';
    days.forEach(function (x) { add(T, x); });
    var span = days.length;
    L.push('Usage (' + (full ? 'all kept' : 'all kept, ' + span + ' day' + (span === 1 ? '' : 's')) + (firstDay ? ', ' + firstDay + ' to ' + lastDay : '') + '): ' + (T.n || 0) + ' sessions, ' + hm(T.sec) + ' in the app, ' + hm(T.nsec) + ' in notes');
    L.push('Tools by time: ' + join(top(T.tool, full ? 14 : 6, function (v) { return v[1]; }), function (p) { return p[0] + ' ' + hm(p[1]) + ' (' + (T.tool[p[0]][0] | 0) + 'x)'; }));
    L.push('Workspaces: ' + join(top(T.ws, 5, function (v) { return v[1]; }), function (p) { return p[0] + ' ' + hm(p[1]); }));
    L.push('Actions: ' + join(top(T.act, full ? 24 : 8, function (v) { return v[0]; }), function (p) { var f = T.act[p[0]][1]; return p[0] + ' ' + p[1] + (f ? ' (' + f + ' failed)' : ''); }));
    L.push('Friction: ' + join(top(T.fr, full ? 20 : 8), function (p) { return p[0] + ' ' + p[1]; }) + (T.cnt && (T.cnt.penBtn || T.cnt.palm) ? ' · pen button ' + (T.cnt.penBtn || 0) + ', touches ignored ' + (T.cnt.palm || 0) : ''));
    var errs = top(T.cnt, 40).filter(function (p) { return /^(err|rej):/.test(p[0]); });
    if (errs.length) L.push('Errors: ' + join(errs.slice(0, full ? 12 : 3), function (p) { return p[0] + ' ' + p[1]; }));
    L.push('Panels (opens, avg s): ' + join(top(T.pan, full ? 14 : 5, function (v) { return Array.isArray(v) ? v[0] : 0; }).filter(function (p) { return Array.isArray(T.pan[p[0]]); }), function (p) { var v = T.pan[p[0]]; return p[0] + ' ' + v[0] + ' (' + (v[0] ? Math.round(v[1] / v[0]) : 0) + 's)'; }));
    L.push('Movement: ' + join(top(T.mv, full ? 20 : 7), function (p) { return p[0] + ' ' + p[1]; }));
    var inp = {}; Object.keys(T.inp || {}).forEach(function (k) { var t = k.split(':').pop() || '?'; inp[t] = (inp[t] || 0) + T.inp[k]; });
    L.push('Input at strokes and taps on the page: ' + join(top(inp, 4), function (p) { return p[0] + ' ' + p[1]; }));
    var never = KNOWN.filter(function (k) { return !first[k]; }); L.push('Never used (since ' + (firstDay || 'now') + '): ' + (never.join(', ') || '–'));
    L.push('Screens: ' + join(top(T.ctx, full ? 16 : 6), function (p) { return p[0] + ' ×' + p[1]; }));
    if (T.slow && Object.keys(T.slow).length) L.push('Slow after: ' + join(top(T.slow, full ? 10 : 4), function (p) { return p[0] + ' ' + p[1] + 'x (worst ' + ((T.slowMax || {})[p[0]] || 0) + ' ms)'; }));
    if (T.shape && T.shape.notes) { var n = T.shape.notes, s = T.shape; L.push('Notes closed: ' + n + '; average per note ' + join(top(s, 20).filter(function (p) { return p[0] !== 'notes' && !/Max$/.test(p[0]); }).slice(0, 8), function (p) { return p[0] + ' ' + Math.round(p[1] / n * 10) / 10; })); }
    if (T.voice && Object.keys(T.voice).length) L.push('Voice minutes: ' + join(top(T.voice, 5), function (p) { return p[0] + ' ' + Math.round(p[1] / 60 * 10) / 10; }));
    if (!full) return L.filter(function (l) { return l.length < 520; }).map(function (l) { return l.slice(0, 480); });
    L.push('Next action after an action: ' + join(top(T.seq, 30), function (p) { return p[0] + ' ' + p[1]; }));
    L.push('Settings changed: ' + join(top(T.opt, 25), function (p) { return p[0] + ' ' + p[1]; }));
    L.push('Layout: ' + join(top(T.lay, 16), function (p) { return p[0] + ' ' + p[1]; }));
    L.push('First use: ' + join(Object.keys(first).sort(function (a, b) { return first[a] < first[b] ? -1 : 1; }).slice(0, 30), function (k) { return k + ' ' + first[k].slice(5); }));
    L.push('Other counts: ' + join(top(T.cnt, 14).filter(function (p) { return !/^(err|rej):/.test(p[0]); }), function (p) { return p[0] + ' ' + p[1]; }));
    L.push('By day (sessions, time in app, actions): ' + days.slice(-30).map(function (x) { var a = 0; for (var k in x.act) a += x.act[k][0]; return x.d.slice(5) + ' ' + x.n + '/' + hm(x.sec) + '/' + a; }).join(' · '));
    // The whole text must fit the feedback relay (8,000 characters): the least important lines go first.
    var out = L.map(function (l) { return l.slice(0, 900); }), size = function () { return out.join('\n').length; };
    while (size() > 7400 && out.length > 6) out.splice(out.length - 2, 1);
    return out;
  }
})();
