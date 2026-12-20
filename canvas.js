// Serendipity: the note canvas. Text boxes (rich text, saved as Markdown) and ink, placed anywhere.
// The page starts like Keep: one text box at the top left. Double-tap empty space for another text box,
// draw with the pen (an S Pen draws without switching tools), and move things with the Move tool.
(function () {
  'use strict';
  var M = 16;                 // margin around the content
  var LIB = function () { return window.QNLib; };

  // Blank lines between paragraphs. Markdown treats several blank lines as one, so an empty paragraph is
  // saved as a line holding only &nbsp; (Obsidian and other apps show it as an empty line too).
  var NBSP = '\u00a0', SPACER = '&nbsp;';
  function getMd(ed) {
    var doc = ed.state.doc, schema = ed.schema, kids = [], any = false;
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

  function el(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Drawing lives in ink.js (layers, brushes, erasers, lasso, nudge, fills).
  var INK = { pen: 1, curve: 1, vector: 1, erase: 1, lasso: 1, nudge: 1, fill: 1, guide: 1, artboard: 1 }; // (3.52, #145) artboard
  // (3.35) Paper on the page: its starting size (px). A sheet and cardboard go behind drawings, to draw and stick on.
  var PAPER = { sticky: { w: 200, h: 200 }, card: { w: 300, h: 180 }, sheet: { w: 520, h: 700 }, kraft: { w: 380, h: 280 } };

  // ---------- The canvas ----------
  function NoteCanvas(host, wrap, note, hooks) {
    var self = this;
    // Every listener on the shared page elements is removed again when the note closes. (Before 3.4 they stayed,
    // so each note opened in a session added another copy that handled every touch and pen movement again.)
    var offs = [];
    function on(t, type, fn, opt) { t.addEventListener(type, fn, opt); offs.push(function () { t.removeEventListener(type, fn, opt); }); }
    var stage = el('div', 'stage', host);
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
    var selBar = el('div', 'selbar hidden', stage);
    selBar.innerHTML = '<button type="button" data-act="delete">Delete</button>';

    var boxes = note.boxes;
    var zPos = {}, zIdx = {}, zTie = {}; // each text box's depth and place in the stack (worked out by ink.js)
    if (!Array.isArray(note.ink) || !note.ink.length) note.ink = [window.QNInk.newLayer()];
    var ink = note.ink;
    if (!Array.isArray(note.links)) note.links = [];
    var links = note.links; // (3.35) connectors: { id, a, b (box ids), e: end marks '>' | '<>' | '', k: 'curve' | 'line' }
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
        drawNavSoon(true); refreshSideSoon(true);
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
    var ZMIN = 0.01, ZMAX = 12, viewTimer = null, navRaf = 0;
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
        var s = window.getSelection(); if (!s || !s.rangeCount || !active) return;
        // (3.32, #84) Only while a text box really has the caret. After a tap outside, the keyboard closes and this ran on
        // a leftover selection, moving the page so the text jumped away from where it was left.
        var fe = document.activeElement; if (!fe || !fe.closest || !fe.closest('.box') || !stage.contains(fe)) return;
        var r = s.getRangeAt(0).getBoundingClientRect(); if (!r || (!r.height && !r.top)) return;
        var vv = window.visualViewport, top = (vv ? vv.offsetTop : 0), hgt = vv ? vv.height : innerHeight, hr = host.getBoundingClientRect();
        var lo = Math.max(hr.top + topIn(), top) + 40, hi = Math.min(hr.bottom, top + hgt) - 60;
        var fb = document.getElementById('fmtBar'); if (fb && fb.offsetHeight) { var ft = fb.getBoundingClientRect().top; if (ft > top) hi = Math.min(hi, ft - 28); } // (3.61, #244) the formatting bar (two rows) is part of what covers the page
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
    function applyView() {
      stage.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) rotate(' + view.r + 'rad) scale(' + view.z + ')';
      if (eng) eng.viewChanged();
      var sr = selected && itemRect(selected); if (sr) placeSelBar(sr);
      if (hooks.view) hooks.view({ z: view.z, r: view.r });
      clearTimeout(viewTimer); viewTimer = setTimeout(function () { try { localStorage.setItem(VKEY, JSON.stringify(view)); } catch (e) {} }, 400);
      drawNavSoon(); refreshSideSoon();
    }
    var eng = null;
    eng = new window.QNInk.Engine({
      center: function () { var w = toWorld(host.clientWidth / 2, host.clientHeight / 2); return [w[0] - M, w[1] - M, -(view.r || 0)]; }, // the middle of the screen, and the page's turn
      uiHost: host, toScreen: function (x, y) { return toScreen(x + M, y + M); }, zoom: function () { return view.z; },
      zoomTo: function (b) { fitRect(b, true); },
      layers: ink, svg: svg, stage: stage, margin: M, boxes: boxApi(),
      toPage: function (cx, cy) { var r = hostRect(), w = toWorld(cx - r.left, cy - r.top); return [w[0] - M, w[1] - M]; }, // (3.52, #145) a point on screen, on the page
      fingerScrolls: function () { return !fingerDraws(); },
      labelNow: function () { return !!(hooks.paperOn && hooks.paperOn()); }, // (3.77, #264) the Paper tool is in use (it works on the page as Text)
      labelDown: function (ev, a) { if (tool !== 'link' || !a) return false; linkStart(ev, a.tb || a.id); return true; }, // (3.63, #238) Connect from an artboard's name label
      artboard: function (k, a) { if (k === 'export') self.exportArtboard(a.id); else if (hooks.artboard) hooks.artboard(k, a); },
      changed: function () { changed('ink'); },
      notice: function (t) { if (hooks.notice) hooks.notice(t); },
      textLook: function (t) { if (hooks.textLook) hooks.textLook(t); },
      curveInfo: function (st) { if (hooks.curveInfo) hooks.curveInfo(st); },
      vectorInfo: function (st) { if (hooks.vectorInfo) hooks.vectorInfo(st); }, // (3.64) the Vector tool's card follows the path being edited
      vectorTpl: function (t, pen, live) { if (hooks.vectorTpl) hooks.vectorTpl(t, pen, live); }, // (3.66) the settings for new paths and shapes
      noteTitle: function () { return hooks.noteTitle ? hooks.noteTitle() : ''; }, // (3.69) an SVG file's name
      toTool: function (t) { if (hooks.autoTool) hooks.autoTool(t); else self.setTool(t); },
      toNewNote: hooks.toNewNote ? function (d, move) { return hooks.toNewNote(d, move); } : null,
      copyLink: hooks.copyLink ? function (b) { return hooks.copyLink(b); } : null,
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

    // A version for undo: the text boxes as text, the drawing as its layers and the (unchanging) items in them.
    // Items are shared between versions, never copied: ink.js swaps in a copy before changing one.
    function copyLayers(ls) { return ls.map(function (l) { var c = {}; for (var k in l) c[k] = l[k]; c.items = l.items.slice(); return c; }); }
    function snapshot() { return { boxes: JSON.stringify(boxes.map(function (b) { var o = { id: b.id, x: b.x, y: b.y, w: b.w, md: b.md }; if (b.l) o.l = b.l; if (b.r) o.r = b.r; if (b.g) o.g = b.g; if (b.co) o.co = b.co; if (b.z != null) o.z = b.z; if (b.ls) o.ls = b.ls; if (b.ps != null) o.ps = b.ps; if (b.tk != null) o.tk = b.tk; if (b.st) { o.st = b.st; o.sc = b.sc; o.h = b.h; } if (b.ab) o.ab = b.ab; if (b.au) { o.au = b.au; if (b.au2) o.au2 = b.au2; } return o; })), ink: copyLayers(ink), links: JSON.stringify(links) }; }
    function sameAs(a, b) {
      if (!b || a.boxes !== b.boxes || a.links !== b.links || a.ink.length !== b.ink.length) return false;
      for (var i = 0; i < a.ink.length; i++) {
        var x = a.ink[i], y = b.ink[i];
        if (x.id !== y.id || x.name !== y.name || x.gid !== y.gid || x.gname !== y.gname || x.vis !== y.vis || x.lock !== y.lock || x.op !== y.op || x.blend !== y.blend || x.clip !== y.clip || x._ab !== y._ab || x.items.length !== y.items.length) return false; // (3.52) _ab: artboards (a new list on each change)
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
    function record() {
      lastRec = Date.now();
      var s = snapshot();
      if (sameAs(s, hist[hist.length - 1])) return;
      s.at = lastRec; s.tl = hooks.histTag ? hooks.histTag() : eng.tool();
      if (future.length) keepBranch(hist[hist.length - 1], future.slice().reverse());
      hist.push(s); trimHist();
      future = [];
      hooks.history(hist.length > 1, false);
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
    function applyBoxLayers() {
      boxes.forEach(function (b) {
        var e = editors[b.id], L = layerOfBox(b); if (!e || !L) return;
        e.el.style.display = L.vis === false ? 'none' : '';
        var op = (L.op == null ? 1 : L.op) * (b.co || 1);
        e.el.style.opacity = op === 1 ? '' : op;
        e.el.classList.toggle('locked', !!L.lock);
        if (!e.pending && e.ed.setEditable && e.lockState !== !!L.lock) { e.lockState = !!L.lock; e.ed.setEditable(!L.lock, false); } // (#253) not typing: no undo step to save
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
      blocksC = null;
      if (eng && eng.abSync) { // (3.63, #238) paper and artboards kept in step; new things join what they were put on
        eng.abSync();
        var lids = {}; boxes.forEach(function (b) { lids[b.id] = 1; }); eng.abIds().forEach(function (id) { lids[id] = 1; });
        for (var k = links.length - 1; k >= 0; k--) if (!lids[links[k].a] || !lids[links[k].b]) links.splice(k, 1); // a connector goes with the thing at either end
      }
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
        if (b.st) { e.el.dataset.st = b.st; e.el.style.setProperty('--qn-mh', (b.h || PAPER[b.st].h) + 'px'); if (b.sc) e.el.style.setProperty('--qn-sc', b.sc); else e.el.style.removeProperty('--qn-sc'); }
        else if (e.el.dataset.st) { delete e.el.dataset.st; e.el.style.removeProperty('--qn-mh'); e.el.style.removeProperty('--qn-sc'); }
      });
      drawLinks();
      var c = contentRight();
      var W = Math.max(hostWH()[0], c.r + 2 * M + 160);
      var H = Math.max(hostWH()[1], c.b + 2 * M + 200);
      stage.style.width = W + 'px'; stage.style.height = H + 'px';
      placeHead();
      if (svg.getAttribute('width') !== String(W)) svg.setAttribute('width', W); if (svg.getAttribute('height') !== String(H)) svg.setAttribute('height', H); eng.size(W, H); // (3.48.0, #175) only when changed
      drawSelection(); drawNavSoon(true); refreshSideSoon(true);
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
      var pr = protect(b.md);
      var entry = editors[b.id] = { el: e, keep: pr.keep, pending: true };
      // (#266) Making an editor takes a while, and a busy board has dozens: `later` puts the plain words there for now.
      // makeWaiting() makes them a few at a time; anything that asks for .ed (or a press on the box) gets it at once.
      function make() {
      entry.pending = false; mount.textContent = '';
      var ed = LIB().makeEditor(mount, toEditor(pr.text), {
        placeholder: isFirst ? 'Note' : 'Text',
        onUpdate: function () {
          clearTimeout(mdTimer);
          mdTimer = setTimeout(function () { flushText(b.id); }, 250);
          hooks.change('typing');
          clearTimeout(textTimer);
          // An undo step every pause in typing, and at least every 2 seconds while typing on.
          if (Date.now() - lastRec > 2000) { flushText(b.id); record(); }
          else textTimer = setTimeout(function () { textStep(b.id); }, 700);
          requestAnimationFrame(layout);
        },
        onFocus: function () { active = { box: b, ed: ed }; lastBoxId = b.id; e.classList.add('focused'); hooks.focus(ed); },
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
            if (!isFirst && !b.st && boxes.indexOf(b) > -1 && !b.md.trim() && !e.contains(document.activeElement)) removeBox(b.id); // (paper stays, written on or not)
          }, 200);
        },
        onSelectionUpdate: function () { hooks.selection(ed); keepCaret(); },
        onTransaction: function () { hooks.selection(ed); }
      });
      Object.defineProperty(entry, 'ed', { value: ed, configurable: true, enumerable: true });
      // (3.30) What the editor makes of the text as it loads (its own way of writing the same Markdown). Saving that
      // back unchanged made opening a note count as an edit, which could collide with an edit on another device.
      try { entry.base = unprotect(getMd(ed), pr.keep); } catch (x) {}
      var L = layerOfBox(b); if (L && L.lock) { entry.lockState = true; ed.setEditable(false, false); }
      }
      if (!later) { make(); return entry; }
      var wait = el('div', 'ProseMirror ed-wait', mount);
      String(pr.text || '').split(/\n+/).forEach(function (line) { line = line.replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+\.)\s+/, '').replace(/[*_`~=]{2}|<[^>]*>/g, ''); if (line) el('p', '', wait).textContent = line; });
      Object.defineProperty(entry, 'ed', { configurable: true, enumerable: true, get: function () { make(); return entry.ed; } });
      entry.make = make;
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
    function flushText(id) {
      var b = boxes.filter(function (x) { return x.id === id; })[0], e = editors[id];
      if (!b || !e || e.pending) return; // not made yet: nothing can have been typed
      var md = unprotect(getMd(e.ed), e.keep);
      if (md !== b.md && md !== e.base) { b.md = md; e.base = null; hooks.change('text'); }
    }
    function flushAll() { if (eng && eng.finishText) eng.finishText(); clearTimeout(mdTimer); boxes.forEach(function (b) { flushText(b.id); }); }
    // What the Lasso needs from the text boxes: find them, move them, copy, delete, change layer.
    function boxApi() {
      function byId(id) { return boxes.filter(function (x) { return x.id === id; })[0]; }
      function usable(b) {
        var e = editors[b.id], L = layerOfBox(b);
        return e && (String(b.md || '').trim() || b.st) && (!L || (L.vis !== false && !L.lock)); // (3.60, #231, #232) paper can be picked empty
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
        papers: function () { return boxes.filter(function (b) { return b.st; }).map(function (b) { var e = editors[b.id]; return { id: b.id, x: b.x, y: b.y, w: b.w || (e ? e.el.offsetWidth : PAPER[b.st].w), h: b.h || PAPER[b.st].h, st: b.st, sc: b.sc || '' }; }); },
        setAb: function (id, ab) { var b = byId(id); if (!b) return; if (ab && !b.st) b.ab = ab; else delete b.ab; },
        // (3.63, #239) Turning a text box (paper stays straight: it is an artboard).
        turn: function (id, r) { var b = byId(id), e = editors[id]; if (!b || b.st) return; r = Math.atan2(Math.sin(r), Math.cos(r)); if (Math.abs(r) < 0.002) delete b.r; else b.r = Math.round(r * 1000) / 1000; if (e) e.el.style.transform = b.r ? 'rotate(' + b.r + 'rad)' : ''; },
        setTie: function (id, t) { zTie[id] = t; },
        setAnchor: function (id, z) { var b = byId(id); if (b) b.z = z || ''; },
        setPos: function (id, pos) { zPos[id] = pos; },
        setZ: function (id, z) { zIdx[id] = z; var e = editors[id]; if (e) e.el.style.zIndex = z; },
        rect: function (id) { var b = byId(id); return b ? rect(b) : null; },
        at: function (x, y, okL) {
          for (var i = boxes.length - 1; i >= 0; i--) { var b = boxes[i]; if (!usable(b) || okL && !okL(lid(b))) continue; var r = rect(b), q = unturn(r, x, y); if (q[0] >= r.x && q[0] <= r.x + r.w && q[1] >= r.y && q[1] <= r.y + r.h) return b.id; }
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
          b.x = Math.max(0, x); b.y = y; if (w) b.w = Math.round(w); // (3.60, #237) up is free: a card can go above the title (the page's top edge was a wall here, though the box's own grip never had it)
          e.el.style.left = (b.x + M) + 'px'; e.el.style.top = (b.y + M) + 'px'; if (w) e.el.style.width = b.w + 'px';
          if (h && b.st) { b.h = Math.max(60, Math.round(h)); e.el.style.setProperty('--qn-mh', b.h + 'px'); } // (3.60, #230, #233) paper: the frame's bottom and corner handles change its height (its minimum height)
        },
        isPaper: function (id) { var b = byId(id); return !!(b && b.st); },
        remove: function (ids) {
          ids.forEach(function (id) {
            var i = boxes.findIndex(function (x) { return x.id === id; }); if (i < 0) return;
            if (boxes.length === 1) { var e1 = editors[id]; if (e1) e1.ed.commands.clearContent(); boxes[0].md = ''; return; }
            var e = editors[id]; if (e) { e.ed.destroy(); e.el.remove(); delete editors[id]; }
            boxes.splice(i, 1);
            if (selected && selected.id === id) select(null);
          });
        },
        dup: function (ids, dx, dy) {
          return ids.map(function (id) {
            var b = byId(id); if (!b) return null;
            var c = { id: 'b' + window.Notes.shortId(), x: b.x + dx, y: b.y + dy, w: b.w, md: b.md, z: eng.topAnchor() };
            if (b.l) c.l = b.l;
            if (b.r) c.r = b.r;
            if (b.co) c.co = b.co;
            if (b.ls) c.ls = b.ls; if (b.ps != null) c.ps = b.ps; if (b.tk != null) c.tk = b.tk; // (3.60, #234) the whole box: text spacing,
            if (b.st) { c.st = b.st; if (b.sc) c.sc = b.sc; c.h = b.h; } // and the paper (kind, colour, height); connectors stay with the first
            boxes.push(c); mountBox(c); return c.id;
          }).filter(Boolean);
        },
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
          var t = cardOrder(ids).map(function (b) { flushText(b.id); return String(b.md || '').trim(); }).filter(Boolean).join('\n\n');
          if (!t) { if (hooks.notice) hooks.notice('These have no text.'); return; }
          var ok = function () { if (hooks.notice) hooks.notice('Copied the text of ' + ids.length + (ids.length === 1 ? ' card.' : ' cards, in reading order.')); };
          try { navigator.clipboard.writeText(t).then(ok, function () { fallbackCopy(t); ok(); }); } catch (e) { fallbackCopy(t); ok(); }
          self.copiedText = t;
        },
        combine: function (ids, keep) {
          var list = cardOrder(ids); if (list.length < 2) return null;
          list.forEach(function (b) { flushText(b.id); });
          var md = list.map(function (b) { return String(b.md || '').trim(); }).filter(Boolean).join('\n\n'), parts = [];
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
        exportBoxes: function (ids) { return ids.map(function (id) { flushText(id); var b = byId(id); return b ? JSON.parse(JSON.stringify(b)) : null; }).filter(Boolean); },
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
      if (!r) return;
      selBox.style.left = (r.x + M - 6) + 'px'; selBox.style.top = (r.y + M - 6) + 'px';
      selBox.style.width = (r.w + 12) + 'px'; selBox.style.height = (r.h + 12) + 'px';
      placeSelBar(r);
      selBar.querySelector('[data-act=delete]').classList.toggle('hidden', selected.kind === 'box' && boxes[0].id === selected.id && boxes.length === 1);
    }
    function placeSelBar(r) { // (#267) paper wears its name label above it: Delete sits above that, not over it
      var named = selected.kind === 'box' && boxes.some(function (b) { return b.id === selected.id && b.st; });
      selBar.style.left = (r.x + M - 6) + 'px'; selBar.style.top = Math.max(0, r.y + M - (named ? 36 + 36 / view.z : 44)) + 'px';
    }
    function select(sel) { selected = sel; drawSelection(); }

    // ---- Connectors (3.35): lines between text boxes and paper that follow them when they move ----
    // With the Connect tool, drag from one thing to another; drag out to empty space for a new note there, already
    // joined (for brain maps). Tap a line (Connect, Text or Hand) for its bar: arrow ends, curved/straight, delete.
    var SVGNS = 'http://www.w3.org/2000/svg';
    var lnk = document.createElementNS(SVGNS, 'svg'); lnk.setAttribute('class', 'qn-links'); stage.appendChild(lnk);
    lnk.innerHTML = '<defs><marker id="qnArr-' + note.id + '" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker></defs><g class="lk"></g><path class="ltemp hidden"/>';
    var lkG = lnk.querySelector('.lk'), lkTemp = lnk.querySelector('.ltemp'), selLink = null, ARR = 'url(#qnArr-' + note.id + ')';
    var linkBar = el('div', 'linkbar hidden', stage);
    linkBar.innerHTML = '<button type="button" data-le=">" title="Arrow at the end">→</button><button type="button" data-le="<>" title="Arrows at both ends">↔</button><button type="button" data-le="" title="No arrows">—</button>' +
      '<button type="button" data-lk title="Curved or straight">Curve</button><button type="button" data-ldel>Delete</button>';
    linkBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    linkBar.addEventListener('click', function (e) {
      var bt = e.target.closest('button'), l = selLink && links.filter(function (x) { return x.id === selLink; })[0]; if (!bt || !l) return;
      if (bt.hasAttribute('data-ldel')) { links.splice(links.indexOf(l), 1); selLink = null; }
      else if (bt.hasAttribute('data-lk')) l.k = l.k === 'line' ? 'curve' : 'line';
      else l.e = bt.dataset.le;
      drawLinks(); changed('layout'); record();
    });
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
    function drawLinks() {
      if (!lkG) return; // (layout before this part of the canvas is set up)
      var W = stage.offsetWidth, H = stage.offsetHeight; lnk.setAttribute('width', W); lnk.setAttribute('height', H);
      var h = '', bar = null;
      links.forEach(function (l) {
        var a = boxRect(l.a), b = boxRect(l.b); if (!a || !b) return;
        var p1 = edgeTo(a, b.x + b.w / 2, b.y + b.h / 2, 6), p2 = edgeTo(b, a.x + a.w / 2, a.y + a.h / 2, 6), d = linkPath(p1, p2, l.k !== 'line');
        var on = l.id === selLink, e = l.e == null ? '>' : l.e;
        h += '<path class="lline' + (on ? ' on' : '') + '" d="' + d + '"' + (e ? ' marker-end="' + ARR + '"' : '') + (e === '<>' ? ' marker-start="' + ARR + '"' : '') + '/>' +
          '<path class="lhit" data-lid="' + l.id + '" d="' + d + '"/>';
        if (on) bar = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, l];
      });
      lkG.innerHTML = h;
      linkBar.classList.toggle('hidden', !bar);
      if (bar) {
        linkBar.style.left = (bar[0] - 90) + 'px'; linkBar.style.top = (bar[1] - 52) + 'px';
        var e2 = bar[2].e == null ? '>' : bar[2].e;
        [].forEach.call(linkBar.querySelectorAll('[data-le]'), function (bt) { bt.setAttribute('aria-pressed', bt.dataset.le === e2 ? 'true' : 'false'); });
        linkBar.querySelector('[data-lk]').textContent = bar[2].k === 'line' ? 'Straight' : 'Curve';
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
      links.push({ id: 'k' + window.Notes.shortId(), a: d.from, b: to, e: st.e, k: st.k });
      layout(); changed('layout'); record();
    }
    selBar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    selBar.addEventListener('click', function (e) {
      if (!e.target.closest('[data-act=delete]') || !selected) return;
      removeBox(selected.id);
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
        drag = null; typeTaps = []; handTaps = []; taps = []; clearTimeout(handTimer);
        try { host.releasePointerCapture(h.id); } catch (x) {}
        if (tool === 'hand') { handType({ box: h.box, cx: h.x, cy: h.y, p: point({ clientX: h.x, clientY: h.y }) }); return; }
        if (selected) select(null);
        var te = editors[h.box]; if (!te) return;
        var tp = null; try { tp = te.ed.view.posAtCoords({ left: h.x, top: h.y }); } catch (x) {}
        te.ed.commands.focus(tp ? tp.pos : 'end');
      }, 450) };
    }
    on(host, 'pointerdown', function (ev) {
      if (viewOnly) { // (3.81, #290) View only: whatever is under it, a finger, the pen or the mouse moves the page and nothing else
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
        if (onBox && !onGrip && !onResize) linkStart(ev, onBox.dataset.id); else if (ae) linkStart(ev, ae.tb || ae.id); else if (!onGrip && !onResize) startPan(ev);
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
      if (inkTool && !(isFinger && !fingerDraws() && inkTool !== 'guide' && inkTool !== 'artboard')) { // (a finger can always move a guide; with the Artboard tool the engine decides: outlines and handles yes, empty space moves the page)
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
            drag = { type: 'move', item: sb, sx: ev.clientX, sy: ev.clientY, ox: sb.x, oy: sb.y, ow: sb.w, id: ev.pointerId, typeTap: tTap };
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
        if (tool !== 'type' && hooks.autoTool) { hooks.autoTool('type'); tool = 'type'; }
        // Just below the first text, a double tap carries on at its end (like Keep); elsewhere it starts new text.
        var f0 = editors[boxes[0].id], b0 = boxes[0];
        if (f0 && p[1] > b0.y + f0.el.offsetHeight - 10 && p[1] < b0.y + f0.el.offsetHeight + 90 && p[0] > b0.x - 20 && p[0] < b0.x + f0.el.offsetWidth) { f0.ed.commands.focus('end'); return; }
        addBox(p[0] - 4, p[1] - 14); changed('layout');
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
      if (hooks.autoTool) hooks.autoTool('type'); else self.setTool('type');
      tool = 'type';
      var e = h.box && editors[h.box];
      if (e) {
        var pos = null; try { pos = e.ed.view.posAtCoords({ left: h.cx, top: h.cy }); } catch (x) {}
        e.ed.commands.focus(pos ? pos.pos : 'end');
        return;
      }
      addBox(h.p[0] - 4, h.p[1] - 14); changed('layout');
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
      if (drag.type === 'ink' && drag.pickPan && ev.pointerId === drag.id) {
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
        drag.item.x = drag.ox + dd[0];
        drag.item.y = drag.oy + dd[1];
        layout();
      } else if (drag.type === 'resize') {
        drag.item.w = Math.max(120, (drag.ow || 200) + dd[0]);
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
      var d = drag; drag = null;
      if (d.type === 'link') { linkEnd(d, ev); return; }
      if (d.type === 'ink') { drag = d; inkMove(ev); drag = null; eng.up(point(ev)); if (d.restore) eng.setTool(d.restore); if (d.lag != null && window.QNPerf) QNPerf.rec(1, d.lag); return; }
      if (d.type === 'move' || d.type === 'resize') {
        if (d.abd) { // (3.63) paper moved as an artboard (one undo step, recorded by the engine)
          var amv = ev.type === 'pointercancel' ? (eng.abDragCancel(d.abd), false) : eng.abDragEnd(d.abd);
          if (d.typeTap) { if (amv) typeTaps = []; else typeTapUp(d.typeTap); }
          return;
        }
        var mv = d.item.x !== d.ox || d.item.y !== d.oy || d.item.w !== d.ow || d.item.h !== d.oh;
        if (mv && d.type === 'move' && !d.item.st && eng.abPlace) eng.abPlace([], [d.item.id]); // (3.63) dragged in or out of an artboard
        if (mv) changed('layout');
        if (d.typeTap) { if (mv) typeTaps = []; else typeTapUp(d.typeTap); }
      }
    }
    on(host, 'pointerup', endPointer);
    // (3.43, #166) Holding the pen or a finger still on the page makes Android open its long-press menu, which takes the
    // pointer away and drops the stroke half way. Not on text (where it selects words) and not on the navigator map.
    on(host, 'contextmenu', function (ev) { if (!ev.target.closest || !ev.target.closest('.box, .ProseMirror, input, textarea, .qn-side')) ev.preventDefault(); }, true);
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
      drag = null; taps = []; clearTimeout(self._tapTimer); cancelAnimationFrame(anim); handTaps = []; clearTimeout(handTimer);
      var t1 = Date.now(), t0 = t1; for (var tk in touches) t0 = Math.min(t0, touches[tk].t0 || t1);
      // first / last: when the first and the latest finger came down (for the tap test); pen: a pen stroke is going on
      gest = { t: t1, first: t0, last: t1, max: tcount(), moved: false, transformed: false, pen: !!(drag && drag.type === 'ink' && !drag.finger) };
      // While two fingers move and zoom, the page is drawn once and the picture moved and scaled (it sharpens again
      // when the fingers lift), so big drawings don't have to be redrawn at every step of a pinch.
      stage.style.willChange = 'transform';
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
      var g = gest; gest = null;
      stage.style.willChange = '';
      // (3.44.1, #185) One tap: two fingers undo, three redo (a double tap, from 3.18, was not what was asked for). It is a
      // tap only if every finger came down together (within 200 ms), nothing moved or zoomed, all lifted within 400 ms,
      // no pen stroke is going on or ended just now (a hand resting by the pen), and the system did not cancel the touches.
      // (Drawing with a finger and then adding another one is slower than 200 ms, so it is no tap either.)
      if (!g.moved && !g.transformed) {
        var now = Date.now(), n = Math.min(3, g.max);
        if (n >= 2 && !viewOnly && !g.pen && !g.bad && g.last - g.first < 200 && now - g.first < 400 && now - penAt > 600) {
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
    on(host, 'pointerdown', function (ev) {
      if (ev.pointerType === 'pen') penAt = Date.now(); // (3.44.1) a hand resting by the pen is not a tap
      if (ev.pointerType !== 'touch' || ev.target.closest('.qn-nav, .inkbar, .pkbar, .selbar, .qn-side, .qn-scrollbtn, .qn-modebtn')) return;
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
      if (gest) { moveGesture(); ev.stopImmediatePropagation(); ev.preventDefault(); }
    }, true);
    function touchUp(ev) {
      if (ev.pointerType !== 'touch' || !touches[ev.pointerId]) return;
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
    function showPoint(x, y) { // page coordinates
      var sp = toScreen(x + M, y + M), W = host.clientWidth, H = host.clientHeight;
      if (sp[0] < 30 || sp[1] < 30 || sp[0] > W - 30 || sp[1] > H - 30) animateView(view.z, view.r, [x + M, y + M]);
    }

    // ---- Zoom into an area: drag a box across it ----
    var areaEl = null;
    on(host, 'pointerdown', function (ev) {
      if (!areaMode || ev.target.closest('.qn-nav, .qn-side, .qn-modebtn, .qn-scrollbtn')) return;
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

    var blocksC = null; // (3.45) the navigator's parts; Linear mode's arrows that also used them are gone
    function blocks() { // everything there is, in stage coordinates: text boxes one by one, drawings by area
      if (blocksC) return blocksC;
      var out = [];
      boxes.forEach(function (b) {
        var e = editors[b.id]; if (!e || !(b.md && b.md.trim())) return;
        var L = layerOfBox(b); if (L && L.vis === false) return;
        out.push({ x: b.x + M, y: b.y + M, w: e.el.offsetWidth, h: e.el.offsetHeight, box: b });
      });
      eng.blocks(320).forEach(function (q) { out.push({ x: q.x + M, y: q.y + M, w: q.w, h: q.h }); });
      eng.artboards().forEach(function (a) { out.push({ x: a.x + M, y: a.y + M, w: a.w, h: a.h, ab: a }); }); // (3.52, #145)
      return (blocksC = out);
    }
    // ---- The navigator: a map of the whole page with a frame for the screen (3.27 to 3.44 also had a map per side,
    // opened from Linear mode's arrows; gone with Linear mode in 3.45) ----
    var sideEl = null;
    function hideSide() { if (sideEl) { sideEl.remove(); sideEl = null; } }
    // (3.43, #154/#157) The navigator map (d 'all') is the same in Linear mode and on the free canvas, and it follows the
    // screen: when the page moves under it, it is made again a moment later at the same size and scroll.
    // (3.70, #60) Scrolling with the navigator open was jerky: the whole map (every line of the page and every text box,
    // measured) was made again 250 ms after each pause in the move, often while the finger was still on the page. Now a
    // move only shifts the outline of the screen and the frame on the map, once per frame; the map is made again only
    // when the screen goes past its edge (after the move ends), or a moment after the page itself changes.
    var sideTimer = 0, sideRaf = 0;
    function refreshSideSoon(content) {
      if (!sideEl || sideEl.dataset.d !== 'all' || !sideEl._re) return;
      if (content) { clearTimeout(sideTimer); sideTimer = setTimeout(function () { if (sideEl && sideEl._re) sideEl._re(); }, 700); return; }
      if (sideRaf) return;
      sideRaf = requestAnimationFrame(function () {
        sideRaf = 0;
        if (!sideEl || !sideEl._re) return;
        if (sideEl._view && sideEl._view()) return;
        clearTimeout(sideTimer); sideTimer = setTimeout(function () { if (sideEl && sideEl._re) sideEl._re(); }, 250);
      });
    }
    function centerOn(px, py) { // free canvas: bring this point of the page to the middle of the screen (zoom and turn kept)
      var W = host.clientWidth / 2, H = host.clientHeight / 2, c = Math.cos(view.r), sn = Math.sin(view.r);
      view.x = W - (px * c - py * sn) * view.z; view.y = H - (px * sn + py * c) * view.z; applyView();
    }
    function wrapLines(t, n) { // a box's text as lines of about n characters, for the map
      var out = [];
      String(t || '').split('\n').forEach(function (para) {
        if (!para) { out.push(''); return; }
        while (para.length > n) { var cut = para.lastIndexOf(' ', n); if (cut < n * 0.5) cut = n; out.push(para.slice(0, cut)); para = para.slice(cut).replace(/^ /, ''); }
        out.push(para);
      });
      return out;
    }
    function escX(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    // (3.44) The drawings for the map. Zoomed out, a pen line is far thinner than a pixel and the map looked empty:
    // below half size every shape gets a hairline edge in its own colour, one pixel wide at any zoom.
    function mapInk(s) {
      var m = window.QNInk.svgFor(ink, 'sd-', M, M, true);
      if (s >= 0.5) return m;
      return m.replace(/<path([^>]*?) fill="(#[0-9a-fA-F]{3,8}|rgba?\([^)"]*\)|var\(--[^)"]*\)|[a-z]+)"/g, function (all, pre, col) {
        return col === 'none' || /stroke=/.test(pre) ? all : '<path' + pre + ' fill="' + col + '" stroke="' + col + '" stroke-width="1" vector-effect="non-scaling-stroke"';
      });
    }
    function showSide(d, sv) {
      // (3.37, #94) sv: how far the map was widened with its arrows (screens each way) and zoomed with two fingers.
      sv = sv || { n: 0, s: 0, e: 0, w: 0, z: 1, fr: null };
      hideSide();
      var W = host.clientWidth, H = host.clientHeight, pad = 24;
      var c4 = [toWorld(0, 0), toWorld(W, 0), toWorld(W, H), toWorld(0, H)]; // the part on screen now, in page coordinates
      var a = [Math.min(c4[0][0], c4[1][0], c4[2][0], c4[3][0]), Math.min(c4[0][1], c4[1][1], c4[2][1], c4[3][1])];
      var b = [Math.max(c4[0][0], c4[1][0], c4[2][0], c4[3][0]), Math.max(c4[0][1], c4[1][1], c4[2][1], c4[3][1])];
      var R = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      // (3.39, #98) The map takes in the whole page, not just that side: one finger moves around it to the parts
      // round about, two fingers zoom it (the ‹ ˄ ˅ › buttons are gone). It opens looking at that side.
      blocks().forEach(function (q) { R.x0 = Math.min(R.x0, q.x); R.y0 = Math.min(R.y0, q.y); R.x1 = Math.max(R.x1, q.x + q.w); R.y1 = Math.max(R.y1, q.y + q.h); });
      // (3.27.1, #82/#83) The map always takes in the screen you are on too, so a part that lies half here and half
      // to the side can be picked as a whole, and the outline of "here" is never cut off at the map's edge.
      R.x0 = Math.min(R.x0, a[0]); R.x1 = Math.max(R.x1, b[0]); R.y0 = Math.min(R.y0, a[1]); R.y1 = Math.max(R.y1, b[1]);
      R.x0 -= pad; R.y0 -= pad; R.x1 += pad; R.y1 += pad;
      var sw0 = b[0] - a[0], sh0 = b[1] - a[1];
      R.x0 -= sv.w * sw0; R.x1 += sv.e * sw0; R.y0 -= sv.n * sh0; R.y1 += sv.s * sh0;
      var rw = R.x1 - R.x0, rh = R.y1 - R.y0;
      var hr0 = host.getBoundingClientRect(), tl0 = document.getElementById('tools'), tr0 = tl0 && !tl0.classList.contains('hidden') ? tl0.getBoundingClientRect() : null;
      var dr = tr0 && tr0.width ? Math.max(8, hr0.right - tr0.left + 6) : 8; // the tool rail's room on the right
      var pw = sv.pw || Math.max(200, Math.min(W - dr - 64, 360)), ph = sv.ph || Math.round(H * (d === 'all' ? 0.5 : 0.62));
      // (3.40, #115) The navigator opens showing the whole page (width and height); two fingers zoom in from there.
      var fit = d === 'all' ? Math.min((pw - 2) / rw, (ph - 50) / rh) : (pw - 2) / rw;
      var s = sv.s ? Math.max(0.004, Math.min(4, sv.s)) : Math.max(0.004, Math.min(2, Math.max(d === 'all' ? 0.004 : 0.12, Math.min(1, fit)) * sv.z)); // (3.43, #154/#156) sv.s: the map's own scale, kept as it was // (3.41.3, #130) a very large page still fits in the map (before: stopped at 3%, so the map came out cropped and scrolled)
      // (3.44, #184) Never zoomed in so far that the frame (the screen) is bigger than the map's window: a frame that
      // covered the whole window took every touch, so the map could not be moved or a new place picked.
      if (d === 'all') s = Math.max(Math.min(s, 0.75 * Math.min((pw - 2) / (b[0] - a[0]), (ph - 50) / (b[1] - a[1]))), Math.min(s, 0.004));
      var txt = boxes.map(function (bx) {
        var e = editors[bx.id]; if (!e || !(bx.md && bx.md.trim())) return '';
        var L = layerOfBox(bx); if (L && L.vis === false) return '';
        var x = bx.x + M, y = bx.y + M, w = e.el.offsetWidth, h = e.el.offsetHeight;
        if (x > R.x1 || x + w < R.x0 || y > R.y1 || y + h < R.y0) return '';
        var fs = 16, lines = wrapLines(e.el.innerText, Math.max(8, Math.floor(w / (fs * 0.52)))), maxL = Math.max(1, Math.floor(h / (fs * 1.45)));
        return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="6" fill="var(--rule)" opacity=".45"/>' +
          '<text x="' + (x + 4) + '" y="' + y + '" font-size="' + fs + '" fill="var(--ink)">' + lines.slice(0, maxL).map(function (l) { return '<tspan x="' + (x + 4) + '" dy="' + (fs * 1.4) + '">' + escX(l) + '</tspan>'; }).join('') + '</text>';
      }).join('');
      // (3.33, #86) Where the screen is now: a faint outline. The frame on top of it can be moved (drag it, or tap a
      // part to bring it there) to choose what the screen will show; a double tap goes there.
      var here = '<rect class="sd-here" x="' + a[0] + '" y="' + a[1] + '" width="' + (b[0] - a[0]) + '" height="' + (b[1] - a[1]) + '" fill="none" stroke="var(--muted, #888)" stroke-opacity=".5" stroke-width="' + (1.5 / s) + '" stroke-dasharray="' + (4 / s) + ' ' + (4 / s) + '" rx="' + (8 / s) + '"/>';
      // (3.52, #145) Artboards on the map: their edges and names, and a row of them to jump to.
      var abs = eng.artboards();
      var abMap = abs.map(function (q) {
        return '<rect x="' + (q.x + M) + '" y="' + (q.y + M) + '" width="' + q.w + '" height="' + q.h + '" fill="none" stroke="var(--accent)" stroke-width="' + (1.5 / s) + '"/>' +
          '<text x="' + (q.x + M) + '" y="' + (q.y + M - 4 / s) + '" font-size="' + (12 / s) + '" fill="var(--accent)">' + escX(q.n || 'Artboard') + '</text>';
      }).join('');
      sideEl = el('div', 'qn-side', host);
      sideEl.dataset.d = d;
      sideEl.innerHTML = '<div class="sd-head">' + '<b>Map</b>' + '<span>Drag the frame, double tap</span>' +
        ('<button type="button" class="sd-z" data-g="zo" aria-label="Zoom the map out">−</button><button type="button" class="sd-z" data-g="zi" aria-label="Zoom the map in">+</button>') + // (3.44, #183) Linear mode: two fingers zoom the map, no buttons
        '<button type="button" class="sd-x" aria-label="' + (d === 'all' ? 'Close the navigator' : 'Close') + '">×</button></div>' +
        '<div class="sd-scroll"><svg width="' + Math.round(rw * s) + '" height="' + Math.round(rh * s) + '" viewBox="' + R.x0 + ' ' + R.y0 + ' ' + rw + ' ' + rh + '">' +
        txt + mapInk(s) + abMap + here + '</svg></div>' +
        (abs.length ? '<div class="sd-abs"><span>Artboards</span>' + abs.map(function (q) { return '<button type="button" data-abgo="' + escX(q.id) + '">' + escX(q.n || 'Artboard') + '</button>'; }).join('') + '</div>' : '');
      // (3.44, #182) The window keeps one size whatever the map's zoom; a smaller map sits in its middle.
      sideEl.style.width = pw + 'px';
      var sc = sideEl.querySelector('.sd-scroll'); sc.style.height = (ph - 50 - (abs.length ? 36 : 0)) + 'px';
      Array.prototype.forEach.call(sideEl.querySelectorAll('[data-abgo]'), function (bt) {
        bt.addEventListener('click', function () { swallowTap(); hideSide(); self.goArtboard(bt.dataset.abgo); if (d === 'all') setTimeout(function () { if (navOpen && !sideEl) showSide('all', { s: s, pw: pw, ph: ph }); }, 520); });
      });
      var svW = Math.round(rw * s), svH = Math.round(rh * s), ox = Math.max(0, Math.floor((sc.clientWidth - svW) / 2)), oy = Math.max(0, Math.floor((sc.clientHeight - svH) / 2));
      sc.querySelector('svg').style.margin = oy + 'px 0 0 ' + ox + 'px'; sc.querySelector('svg').style.display = 'block';
      var v = d.charAt(0), h0 = d.length === 2 ? d.charAt(1) : d;
      if (v === 'n') sideEl.style.top = (topIn() + 52) + 'px'; else if (v === 's') sideEl.style.bottom = '64px'; else sideEl.style.top = Math.max(topIn() + 8, (H - ph) / 2) + 'px';
      // Beside its arrow, and never under the tool rail or off the screen.
      var lx = h0 === 'e' ? W - dr - 48 - pw : h0 === 'w' ? 56 : (W - dr - pw) / 2;
      sideEl.style.left = Math.max(8, Math.min(W - dr - pw - 4, lx)) + 'px';
      if (d === 'all') { sideEl.style.top = ''; sideEl.style.bottom = '64px'; sideEl.style.left = Math.max(8, W - dr - pw - 12) + 'px'; }
      // Open where the screen meets that side: the edge of "here" a third of the way in, the side beyond it.
      var cw = sc.clientWidth, ch = sc.clientHeight;
      var cx = ox + ((a[0] + b[0]) / 2 - R.x0) * s - cw / 2, cy = oy + ((a[1] + b[1]) / 2 - R.y0) * s - ch / 2;
      if (h0 === 'e') cx = ox + (b[0] - R.x0) * s - cw * 0.3; else if (h0 === 'w') cx = ox + (a[0] - R.x0) * s - cw * 0.7;
      if (v === 's') cy = oy + (b[1] - R.y0) * s - ch * 0.3; else if (v === 'n') cy = oy + (a[1] - R.y0) * s - ch * 0.7;
      sc.scrollTop = Math.max(0, cy); sc.scrollLeft = Math.max(0, cx);
      sideEl.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); if (ev.pointerType !== 'mouse') ev.preventDefault(); }); // (3.32, #87) no stray tap events reach the page under the map
      sideEl.querySelector('.sd-x').addEventListener('click', function () { if (d === 'all') setNav(false); else hideSide(); });
      function again(ch) { var n = Object.assign({}, sv, ch, { fr: { x: fr.x, y: fr.y }, pw: pw, ph: ph }); showSide(d, n); }
      Array.prototype.forEach.call(sideEl.querySelectorAll('.sd-head [data-g]'), function (bt) {
        bt.addEventListener('click', function () {
          var g = bt.dataset.g, ch = {};
          if (g === 'zi') ch.s = s * 1.5; else if (g === 'zo') ch.s = s / 1.5; else ch[g] = sv[g] + 1;
          again(ch);
        });
      });
      var lastTap = null;
      // The frame: what the screen will show; a double tap brings its middle to the middle of the screen.
      sc.style.position = 'relative';
      var fw = b[0] - a[0], fh = b[1] - a[1], fr = sv.fr ? { x: sv.fr.x, y: sv.fr.y } : { x: a[0], y: a[1] };
      var frEl = el('div', 'sd-frame', sc); frEl.innerHTML = '<span>Double tap to go</span>';
      frEl.style.width = (fw * s) + 'px'; frEl.style.height = (fh * s) + 'px';
      function placeFr() {
        fr.x = Math.max(R.x0 - fw / 2, Math.min(R.x1 - fw / 2, fr.x));
        fr.y = Math.max(R.y0 - fh / 2, Math.min(R.y1 - fh / 2, fr.y));
        frEl.style.left = (ox + (fr.x - R.x0) * s) + 'px'; frEl.style.top = (oy + (fr.y - R.y0) * s) + 'px';
        frEl.classList.toggle('moved', Math.abs(fr.x - a[0]) > 2 || Math.abs(fr.y - a[1]) > 2);
      }
      placeFr();
      if (sv.keep) { sc.scrollLeft = Math.max(0, ox + (sv.keep.x - R.x0) * s); sc.scrollTop = Math.max(0, oy + (sv.keep.y - R.y0) * s); sideEl.style.animation = 'none'; }
      if (sv.fr) { sc.scrollLeft = Math.max(0, ox + (fr.x + fw / 2 - R.x0) * s - sc.clientWidth / 2); sc.scrollTop = Math.max(0, oy + (fr.y + fh / 2 - R.y0) * s - sc.clientHeight / 2); }
      function goFr() { lastTap = null; swallowTap(); hideSide(); centerOn(fr.x + fw / 2, fr.y + fh / 2); if (d === 'all') setTimeout(function () { if (navOpen && !sideEl) showSide('all', { s: s, pw: pw, ph: ph }); }, 520); } // the navigator stays open, at the same zoom (3.43, #154)
      function mapTap(ev, inFrame) {
        var t = Date.now();
        if (lastTap && t - lastTap.t < 420 && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 40) { goFr(); return; }
        lastTap = { t: t, x: ev.clientX, y: ev.clientY };
        if (inFrame) return;
        // A tap brings the frame there, centred on the tap.
        var r = sc.querySelector('svg').getBoundingClientRect();
        var px = R.x0 + (ev.clientX - r.left) / s, py = R.y0 + (ev.clientY - r.top) / s;
        fr.x = px - fw / 2; fr.y = py - fh / 2; placeFr();
      }
      var fd = null;
      frEl.addEventListener('pointerdown', function (ev) {
        ev.stopPropagation(); ev.preventDefault();
        frEl.setPointerCapture(ev.pointerId);
        fd = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: fr.x, oy: fr.y, moved: false };
      });
      frEl.addEventListener('pointermove', function (ev) {
        if (!fd || ev.pointerId !== fd.id) return;
        var dx = ev.clientX - fd.sx, dy = ev.clientY - fd.sy;
        if (!fd.moved && Math.hypot(dx, dy) < 6) return;
        fd.moved = true; lastTap = null;
        fr.x = fd.ox + dx / s; fr.y = fd.oy + dy / s; placeFr();
        // Near the map's edge, the map scrolls along.
        var cr = sc.getBoundingClientRect(), e = 28;
        if (ev.clientY > cr.bottom - e) sc.scrollTop += 8; else if (ev.clientY < cr.top + e) sc.scrollTop -= 8;
        if (ev.clientX > cr.right - e) sc.scrollLeft += 8; else if (ev.clientX < cr.left + e) sc.scrollLeft -= 8;
      });
      function frUp(ev) { if (!fd || ev.pointerId !== fd.id) return; var m = fd.moved; fd = null; if (!m && ev.type === 'pointerup') mapTap(ev, true); }
      frEl.addEventListener('pointerup', frUp); frEl.addEventListener('pointercancel', frUp);
      // Two fingers on the map: zoom it (the map is made again at the new size when the fingers lift).
      var pins = {}, pinch = null, svgEl = sc.querySelector('svg');
      function pd(q) { var k = Object.keys(q); return k.length < 2 ? 0 : Math.hypot(q[k[0]].x - q[k[1]].x, q[k[0]].y - q[k[1]].y); }
      sc.addEventListener('pointerdown', function (ev) {
        pins[ev.pointerId] = { x: ev.clientX, y: ev.clientY }; sc._down = { x: ev.clientX, y: ev.clientY };
        if (Object.keys(pins).length === 2) sc._down = null; // (3.40) the pinch itself is read from touches below
      });
      sc.addEventListener('pointermove', function (ev) {
        if (!pins[ev.pointerId]) return; pins[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
        if (pinch && pinch.d0 > 10) { ev.preventDefault(); pinch.k = Math.max(0.2, Math.min(5, pd(pins) / pinch.d0)); svgEl.style.transformOrigin = '50% 50%'; svgEl.style.transform = 'scale(' + pinch.k + ')'; }
      });
      function pinEnd(ev) {
        delete pins[ev.pointerId];
        if (pinch && !Object.keys(pins).length) { var k = pinch.k; pinch = null; if (Math.abs(k - 1) > 0.05) again({ s: s * k }); else svgEl.style.transform = ''; }
      }
      sc.addEventListener('pointercancel', pinEnd);
      // (3.40, #115) Two fingers anywhere on the map, the frame too, zoom it: read from touch events, because the
      // browser takes a pointer away as soon as the map starts to scroll and the frame keeps its own pointers.
      var tp = null;
      function tdist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
      sideEl.addEventListener('touchstart', function (ev) {
        if (ev.touches.length !== 2 || !ev.target.closest || !ev.target.closest('.sd-scroll')) return;
        ev.preventDefault(); fd = null; lastTap = null;
        var r = svgEl.getBoundingClientRect(), mx = (ev.touches[0].clientX + ev.touches[1].clientX) / 2, my = (ev.touches[0].clientY + ev.touches[1].clientY) / 2;
        tp = { d0: Math.max(10, tdist(ev.touches)), k: 1, ox: r.width ? (mx - r.left) / r.width * 100 : 50, oy: r.height ? (my - r.top) / r.height * 100 : 50 };
      }, { passive: false, capture: true });
      sideEl.addEventListener('touchmove', function (ev) {
        if (!tp || ev.touches.length < 2) return; ev.preventDefault();
        tp.k = Math.max(0.2, Math.min(5, tdist(ev.touches) / tp.d0));
        svgEl.style.transformOrigin = tp.ox + '% ' + tp.oy + '%'; svgEl.style.transform = 'scale(' + tp.k + ')';
      }, { passive: false, capture: true });
      function tEnd(ev) {
        if (!tp || ev.touches.length >= 2) return; var k = tp.k; tp = null;
        if (Math.abs(k - 1) > 0.05) again({ s: s * k }); else svgEl.style.transform = '';
      }
      sideEl.addEventListener('touchend', tEnd, true); sideEl.addEventListener('touchcancel', tEnd, true);
      sc.style.touchAction = 'pan-x pan-y';
      sc.addEventListener('pointerup', function (ev) {
        if (pinch || Object.keys(pins).length > 1) { pinEnd(ev); return; }
        delete pins[ev.pointerId];
        var dn = sc._down; sc._down = null;
        if (!dn || Math.hypot(ev.clientX - dn.x, ev.clientY - dn.y) > 10) return; // it scrolled
        mapTap(ev, false);
      });
      // (3.43, #154) Arrows at the map's edges show there is more that way; a tap scrolls the map along.
      var edges = {};
      ['n', 's', 'e', 'w'].forEach(function (k) {
        var eb = el('button', 'sd-edge hidden', sideEl); eb.type = 'button'; eb.dataset.e = k; eb.textContent = { n: '˄', s: '˅', e: '›', w: '‹' }[k];
        eb.setAttribute('aria-label', 'More this way');
        eb.addEventListener('click', function (ev) { ev.stopPropagation(); sc.scrollBy({ left: (k === 'e' ? 1 : k === 'w' ? -1 : 0) * sc.clientWidth * 0.6, top: (k === 's' ? 1 : k === 'n' ? -1 : 0) * sc.clientHeight * 0.6, behavior: 'smooth' }); });
        edges[k] = eb;
      });
      function edgesUp() {
        var t = sc.offsetTop, h = sc.clientHeight;
        edges.n.style.top = (t + 4) + 'px'; edges.s.style.top = (t + h - 30) + 'px'; edges.e.style.top = edges.w.style.top = (t + h / 2 - 13) + 'px';
        edges.n.classList.toggle('hidden', sc.scrollTop <= 2); edges.s.classList.toggle('hidden', sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2);
        edges.w.classList.toggle('hidden', sc.scrollLeft <= 2); edges.e.classList.toggle('hidden', sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2);
      }
      sc.addEventListener('scroll', edgesUp); edgesUp();
      // (3.70, #60) The page moved: the outline of the screen and the frame follow, nothing else is made again (false: the
      // screen is past the map's edge, so the map must be made again).
      if (d === 'all') sideEl._view = function () {
        var W2 = host.clientWidth, H2 = host.clientHeight, q4 = [toWorld(0, 0), toWorld(W2, 0), toWorld(W2, H2), toWorld(0, H2)];
        var na = [Math.min(q4[0][0], q4[1][0], q4[2][0], q4[3][0]), Math.min(q4[0][1], q4[1][1], q4[2][1], q4[3][1])];
        var nb = [Math.max(q4[0][0], q4[1][0], q4[2][0], q4[3][0]), Math.max(q4[0][1], q4[1][1], q4[2][1], q4[3][1])];
        if (na[0] < R.x0 || na[1] < R.y0 || nb[0] > R.x1 || nb[1] > R.y1) return false;
        var hr = svgEl.querySelector('.sd-here');
        if (hr) { hr.setAttribute('x', na[0]); hr.setAttribute('y', na[1]); hr.setAttribute('width', nb[0] - na[0]); hr.setAttribute('height', nb[1] - na[1]); }
        var moved = frEl.classList.contains('moved');
        a = na; b = nb;
        if (!moved && !fd) { fw = b[0] - a[0]; fh = b[1] - a[1]; frEl.style.width = (fw * s) + 'px'; frEl.style.height = (fh * s) + 'px'; fr.x = a[0]; fr.y = a[1]; placeFr(); }
        return true;
      };
      if (d === 'all') sideEl._re = function () {
        if (fd || tp || frEl.classList.contains('moved')) return; // not while the frame is being placed or the map pinched
        showSide('all', { s: s, pw: pw, ph: ph, keep: { x: R.x0 + (sc.scrollLeft - ox) / s, y: R.y0 + (sc.scrollTop - oy) / s } });
      };
    }
    // (3.32, #87) The double tap that jumps there must not also start typing in the text box now under the finger:
    // for a moment, the page ignores the click that follows and takes the focus back if a box grabbed it.
    function swallowTap() {
      var eat = function (e) { e.preventDefault(); e.stopPropagation(); };
      var had = !!(document.activeElement && stage.contains(document.activeElement) && document.activeElement.closest('.box'));
      ['click', 'mousedown', 'mouseup', 'dblclick'].forEach(function (k) { document.addEventListener(k, eat, true); });
      setTimeout(function () {
        ['click', 'mousedown', 'mouseup', 'dblclick'].forEach(function (k) { document.removeEventListener(k, eat, true); });
        var ae = document.activeElement; if (ae && stage.contains(ae) && ae.closest('.box') && !had) ae.blur();
      }, 450);
    }
    // ---- The navigator's button, and the Scroll / Free button beside it (3.45), bottom right ----
    var scrollBtn = el('button', 'qn-scrollbtn hidden', host);
    scrollBtn.type = 'button';
    scrollBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    scrollBtn.addEventListener('click', function () { toggleMode(); });
    var modeBtn = el('button', 'qn-modebtn hidden', host);
    // (3.39, #100) One button, bottom right, always there: it opens and closes the navigator.
    modeBtn.type = 'button'; modeBtn.title = 'Navigator: a map of the page';
    modeBtn.setAttribute('aria-label', 'Navigator: a map of the page');
    modeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg><span>Map</span>';
    modeBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    modeBtn.addEventListener('click', function () { setNav(!navOpen); });
    var navOpen = false;
    function drawBtnsSoon() { requestAnimationFrame(drawBtns); }
    function drawBtns() { // the Scroll / Free button says which one this note is in
      modeBtn.classList.remove('hidden'); scrollBtn.classList.remove('hidden');
      var sm = scrollMode(); if (scrollBtn.dataset.sm === String(sm)) return;
      scrollBtn.dataset.sm = String(sm); scrollBtn.setAttribute('aria-pressed', sm ? 'true' : 'false');
      scrollBtn.title = sm ? 'Scroll mode: one finger moves the page straight up and down or straight across. Tap for the free canvas.' : 'Free canvas: one finger moves the page any way. Tap for Scroll mode.';
      scrollBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
        (sm ? '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>' : '<path d="M5 19L19 5M5 5l14 14M12 3v18M3 12h18"/>') + '</svg><span>' + (sm ? 'Scroll' : 'Free') + '</span>';
    }
    function setNav(on) {
      navOpen = !!on; hideSide();
      navOn = false; navEl.classList.add('hidden'); navContent = null;
      if (navOpen) showSide('all');
      modeBtn.setAttribute('aria-pressed', navOpen ? 'true' : 'false');
      if (hooks.navPref) hooks.navPref(navOpen);
    }
    function toggleMode() { // (3.45) Scroll mode or the free canvas, for this note; the view itself stays where it is
      modeOv = scrollMode() ? 'free' : 'lin'; view.mo = modeOv;
      applyView(); drawBtns();
      if (hooks.notice) hooks.notice(scrollMode() ? 'Scroll mode: one finger moves the page straight up and down or straight across. Pinch to zoom.' : 'Free canvas: move, zoom and turn as you like.');
    }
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

    // ---- The navigator: a small map of the whole page; tap or drag in it to go there ----
    var navOn = false, navEl = el('div', 'qn-nav hidden', host), navContent = null, navBox = null;
    navEl.innerHTML = '<div class="nv-head"></div><svg preserveAspectRatio="xMidYMid meet"></svg>';
    var navSvg = navEl.querySelector('svg');
    // The map's picture of the page is rebuilt a moment after drawing stops, not after every stroke.
    var navTimer = null;
    function drawNavSoon(contentToo) {
      if (!navOn) return;
      if (contentToo) { clearTimeout(navTimer); navTimer = setTimeout(function () { navContent = null; drawNavSoon(); }, 700); return; }
      if (!navRaf) navRaf = requestAnimationFrame(drawNav);
    }
    function drawNav() {
      navRaf = 0;
      if (!navOn) return;
      var W = host.clientWidth, H = host.clientHeight;
      var vp = [toWorld(0, 0), toWorld(W, 0), toWorld(W, H), toWorld(0, H)];
      if (!navContent) {
        navBox = contentBox();
        navContent = boxes.map(function (b) {
          var e = editors[b.id]; if (!e || !(b.md && b.md.trim())) return '';
          return '<rect x="' + (b.x + M) + '" y="' + (b.y + M) + '" width="' + e.el.offsetWidth + '" height="' + e.el.offsetHeight + '" rx="6" fill="var(--rule)"/>';
        }).join('') + window.QNInk.svgFor(ink, 'nv-', M, M, true);
      }
      var xs = vp.map(function (q) { return q[0]; }), ys = vp.map(function (q) { return q[1]; });
      var b = navBox || { x: xs[0], y: ys[0], w: 1, h: 1 };
      var x0 = Math.min(b.x, Math.min.apply(null, xs)), y0 = Math.min(b.y, Math.min.apply(null, ys));
      var x1 = Math.max(b.x + b.w, Math.max.apply(null, xs)), y1 = Math.max(b.y + b.h, Math.max.apply(null, ys));
      var pad = Math.max(x1 - x0, y1 - y0) * 0.06;
      navSvg.setAttribute('viewBox', (x0 - pad) + ' ' + (y0 - pad) + ' ' + (x1 - x0 + 2 * pad) + ' ' + (y1 - y0 + 2 * pad));
      var sw = (x1 - x0 + 2 * pad) / 160;
      navSvg.innerHTML = navContent + '<polygon points="' + vp.map(function (q) { return q[0] + ',' + q[1]; }).join(' ') + '" fill="var(--accent)" fill-opacity=".12" stroke="var(--accent)" stroke-width="' + (2 * sw) + '"/>';
    }
    function navGo(ev) {
      var m = navSvg.getScreenCTM(); if (!m) return;
      var pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
      var W = host.clientWidth / 2, H = host.clientHeight / 2, c = Math.cos(view.r), s = Math.sin(view.r);
      view.x = W - (pt.x * c - pt.y * s) * view.z; view.y = H - (pt.x * s + pt.y * c) * view.z; applyView();
    }
    var navDrag = false;
    navEl.addEventListener('pointerdown', function (ev) { ev.stopImmediatePropagation(); if (ev.target.closest('.nv-head')) return; ev.preventDefault(); navDrag = true; navEl.setPointerCapture(ev.pointerId); navGo(ev); });
    navEl.addEventListener('pointermove', function (ev) { ev.stopImmediatePropagation(); if (navDrag) navGo(ev); });
    navEl.addEventListener('pointerup', function (ev) { ev.stopImmediatePropagation(); navDrag = false; });

    self.viewOps = {
      fit: function () { var b = contentBox(); if (b) fitStage({ x: b.x - 16, y: b.y - 16, w: b.w + 32, h: b.h + 32 }, 0); else animateView(1, 0, [host.clientWidth / 2, host.clientHeight / 2]); },
      actual: function () { animateView(1, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      straighten: function () { animateView(view.z, 0, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      zoomIn: function () { animateView(view.z * 1.5, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      zoomOut: function () { animateView(view.z / 1.5, view.r, toWorld(host.clientWidth / 2, host.clientHeight / 2)); },
      area: function () { areaMode = true; host.classList.add('picking'); },
      navigator: function (on) { setNav(on && !scrollMode()); }, // (a note opening in Scroll mode, as on an upright phone, doesn't open the big map by itself)
      gestures: function () { return 'pinch to zoom, two fingers to move, twist to turn, two-finger double tap to undo, three-finger double tap to redo'; },
      rotate: function (on) { rotateOn = !!on; },
      info: function () { return { z: view.z, r: view.r, lk: !!view.lk, scroll: scrollMode() }; },
      lock: function () { view.lk = !view.lk; applyView(); return view.lk; },
      locked: function () { return !!view.lk; },
      scroll: function () { return scrollMode(); },
      toggleMode: toggleMode,
      followPref: function () { modeOv = null; delete view.mo; applyView(); drawBtns(); }
    };

    // ---- What the app can ask of the canvas ----
    self.setTool = function (t) {
      tool = t;
      stage.dataset.tool = t;
      if (t !== 'select') select(null);
      if (!(INK[t] || t === 'text')) { eng.finishText(); eng.clearSelection(); if (eng.curveStop) eng.curveStop(); if (eng.vectorStop) eng.vectorStop(); }
      eng.setTool(t); // (#281) the engine is told about every tool: left on Curve or Vector it went on drawing their end dots
      var ae = document.activeElement;
      if (t !== 'type' && ae && stage.contains(ae) && !(t === 'text' && ae.classList.contains('ink-textedit'))) ae.blur();
    };
    self.ink = function () { return eng; };
    // (3.81, #290) View only: the app hides its buttons; here nothing on the page can be touched. Picked things are let go first.
    self.viewOnly = function (on, back) {
      if (on) { clearHold(); self.setTool('hand'); areaMode = false; host.classList.remove('picking'); if (document.activeElement && host.contains(document.activeElement)) document.activeElement.blur(); }
      viewOnly = !!on; host.classList.toggle('view-only', viewOnly);
      if (!on && back) self.setTool(back);
    };
    // (3.52, #145) Exporting one artboard: a PNG picture of the page cut to its edge, made from the page itself by
    // html-to-image (screenshot.js, loaded the first time), at twice the size (at most 4096 px a side). Only the lines and
    // text boxes that show inside it are copied for the picture, so a busy page is still quick.
    self.exportArtboard = function (id) {
      var a = eng.artboards().filter(function (x) { return x.id === id; })[0]; if (!a) return Promise.resolve(null);
      flushAll();
      var sc = Math.max(0.25, Math.min(2, 4096 / Math.max(a.w, a.h))), show = eng.abShowing(a), keepBox = {};
      show.boxes.forEach(function (b) { keepBox[b] = 1; });
      if (hooks.notice) hooks.notice('Making the picture of ' + (a.n || 'the artboard') + '…');
      var load = window.htmlToImage ? Promise.resolve() : new Promise(function (ok, bad) { var sp = document.createElement('script'); sp.src = 'screenshot.js'; sp.onload = ok; sp.onerror = bad; document.head.appendChild(sp); });
      var bg = getComputedStyle(stage).getPropertyValue('--paper').trim() || '#ffffff';
      return load.then(function () {
        return window.htmlToImage.toBlob(stage, {
          width: Math.max(1, Math.round(a.w * sc)), height: Math.max(1, Math.round(a.h * sc)), pixelRatio: 1, backgroundColor: bg,
          style: { transform: 'scale(' + sc + ') translate(' + (-(a.x + M)) + 'px,' + (-(a.y + M)) + 'px)', transformOrigin: '0 0' },
          filter: function (n) {
            if (!n || n.nodeType !== 1) return true;
            var c = n.classList;
            if (c && (c.contains('ink-ui') || c.contains('ink-live') || c.contains('ink-locks') || c.contains('ab-labels') || c.contains('sel') || c.contains('selbar') || c.contains('in-page'))) return false;
            var di = n.getAttribute('data-i'), pa = n.parentNode;
            if (di && pa && pa.getAttribute && pa.getAttribute('data-l')) return !!show.items[di];
            if (c && c.contains('box') && n.dataset && n.dataset.id) return !!keepBox[n.dataset.id];
            return true;
          }
        });
      }).then(function (blob) {
        if (!blob) throw new Error('no picture');
        var name = String(a.n || 'Artboard').replace(/[\\/:*?"<>|#%&]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Artboard';
        if (hooks.saveExport) hooks.saveExport(blob, name + '.png');
        else { var url = URL.createObjectURL(blob), ln = document.createElement('a'); ln.href = url; ln.download = name + '.png'; document.body.appendChild(ln); ln.click(); ln.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000); }
        return blob;
      }).catch(function (e) { if (hooks.notice) hooks.notice('The picture could not be made: ' + (e && e.message || e)); return null; });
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
    self.textTarget = function () { var b = lastBox(); return b ? { ed: editors[b.id].ed, typing: editors[b.id].el.contains(document.activeElement), ls: b.ls || null, ps: b.ps == null ? null : b.ps, tk: b.tk == null ? null : b.tk } : null; };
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
      var b = lastBox(); if (!b) return false;
      if (v == null || v === '') delete b[k]; else b[k] = +v;
      layout(); changed('layout'); record(); return true;
    };
    self.flush = flushAll;
    self.clearTop = function () { // (#272) at the page's start with its title under the top buttons: bring the title below them
      var y = view.y - headH * view.z;
      if (!view.r && y > -12 && y < topIn() - 2) { view.y += topIn() - y; applyView(); }
    };
    self.undo = function () {
      flushAll(); clearTimeout(textTimer); record();
      if (hist.length < 2) return;
      future.push(hist.pop()); restore(hist[hist.length - 1]);
    };
    // (3.40, #114) When the page is made again (a change from another device), undo keeps what came before.
    self.history = function () { return { hist: hist, future: future, branches: branches, pins: pins }; };
    self.adoptHistory = function (h) {
      if (!h || !h.hist || h.hist.length < 2) return;
      var s = snapshot(), last = h.hist[h.hist.length - 1];
      hist = h.hist.slice(); branches = (h.branches || []).slice(); pins = (h.pins || []).slice();
      if (h.future && h.future.length) keepBranch(last, h.future.slice().reverse());
      if (!sameAs(s, last)) { s.at = Date.now(); s.tl = 'sync'; hist.push(s); }
      trimHist();
      future = [];
      hooks.history(hist.length > 1, false);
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
      if (s.links !== p.links) return 'Connector';
      if (s.boxes !== p.boxes) {
        var A = JSON.parse(s.boxes), B = JSON.parse(p.boxes);
        if (A.length > B.length) return 'Text box added';
        if (A.length < B.length) return 'Text box deleted';
        for (var j = 0; j < A.length; j++) { var x = A[j], y = B[j]; if (!y || x.id !== y.id) return 'Text boxes'; if (x.md !== y.md) return 'Typing'; if (x.x !== y.x || x.y !== y.y) return 'Text box moved'; if (x.w !== y.w || x.h !== y.h) return 'Text box resized'; if (x.st !== y.st || x.sc !== y.sc) return 'Paper'; }
        return 'Text box changed';
      }
      for (var q = 0; q < s.ink.length; q++) if (s.ink[q].items.length !== p.ink[q].items.length || s.ink[q].items.some(function (it, n) { return it !== p.ink[q].items[n]; })) return 'Order changed';
      return 'Change';
    }
    self.redo = function () {
      if (!future.length) return;
      var s = future.pop(); hist.push(s); restore(s);
    };
    function restore(s) {
      boxes.length = 0; JSON.parse(s.boxes).forEach(function (b) { boxes.push(b); });
      ink.length = 0; copyLayers(s.ink).forEach(function (g) { ink.push(g); });
      links.length = 0; JSON.parse(s.links || '[]').forEach(function (l) { links.push(l); }); selLink = null;
      select(null); active = null; eng.reset(); renderAll();
      hooks.change('restore');
      hooks.history(hist.length > 1, future.length > 0);
    }
    // An image: at the caret, beside the text (both side by side), or in a new text box below.
    // An image as its own object on the page: in the middle of the screen, straight to it, at most about 60% of it.
    self.placeImage = function (src, nw, nh) {
      var c = toWorld(host.clientWidth / 2, host.clientHeight / 2), cx = c[0] - M, cy = c[1] - M;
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
      links.push({ id: 'k' + window.Notes.shortId(), a: bId, b: a, e: st.e, k: st.k }); // from the earlier point to the new one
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
      flushAll();
      dropEditors();
      if (head) { if (headRO) headRO.disconnect(); head.classList.remove('in-page'); head.style.width = head.style.top = ''; wrap.insertBefore(head, host); }
      clearTimeout(navTimer); clearTimeout(viewTimer);
      if (eng && eng.destroy) eng.destroy();
      try { localStorage.setItem(VKEY, JSON.stringify(view)); } catch (e) {} // the view as left, Linear or free (3.27)
      editors = {}; host.innerHTML = ''; if (self._unbind) self._unbind();
    };
    self.relayout = layout;

    stage.dataset.tool = tool;
    stage.addEventListener('load', function () { requestAnimationFrame(layout); }, true); // images change a box's height
    stage.style.transformOrigin = '0 0';
    renderAll(true);
    applyView();
    if (eng.abInit && eng.abInit()) { hist[0] = snapshot(); hist[0].at = Date.now(); } // (3.63, #238) paper as artboards, and what artboards from before hold (nothing to undo)
    on(window, 'resize', function () { layout(); drawBtnsSoon(); }); // an upright phone follows View › Scroll mode
    self._unbind = function () { offs.forEach(function (f) { f(); }); offs = []; };
  }

  window.QNCanvas = { NoteCanvas: NoteCanvas, protect: protect, unprotect: unprotect, inkSvg: function (ink, w, h) { return window.QNInk.thumb(ink, w, h); } };
})();
